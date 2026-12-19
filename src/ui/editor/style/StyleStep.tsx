import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Disclosure, DisclosurePanel, Label, RadioButton, RadioField, RadioGroup, Text } from 'react-aria-components';
import { planBaseSizeChange } from '../../../domain/measurementEngine';
import type { SizeEntry, TechPackProject } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { MediaAttachmentStrip } from '../../components/MediaAttachmentStrip';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { TextField } from '../../components/TextField';
import { KIND_NAMES, STYLE_STEP, termLabel } from '../../copy/terms';
import type { EditorView } from '../EditorFrame';
import { addSize, FIT_NAMES, moveSize, removeSize, setStyleField, type StyleField } from './styleChanges';

export type StyleStepProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  view: EditorView;
  onChange(next: TechPackProject): void;
};

const now = () => new Date().toISOString();

const FIT_OPTIONS = Object.entries(FIT_NAMES).map(([id, label]) => ({ id, label }));

const TYPING_COMMIT_DELAY_MS = 120;

/**
 * Buffers rapid keystrokes locally so typing into a large pack paints in a single
 * frame without re-rendering the entire editor shell on every character, while
 * flushing on blur, unmount, or after a brief pause (120ms).
 */
const BufferedStyleTextField = memo(function BufferedStyleTextField({
  label,
  description,
  multiline,
  value,
  isReadOnly,
  isRequired,
  errorMessage,
  onCommit,
  onBlur,
}: {
  label: string;
  description?: string;
  multiline?: boolean;
  value: string;
  isReadOnly: boolean;
  isRequired?: boolean;
  errorMessage?: (currentValue: string) => string | null;
  onCommit(nextValue: string): void;
  onBlur?: () => void;
}) {
  const [localValue, setLocalValue] = useState(value);
  const localRef = useRef(localValue);
  localRef.current = localValue;
  const committedRef = useRef(value);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const timerRef = useRef<number | null>(null);

  const cancelTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const flush = useCallback(() => {
    cancelTimer();
    const pending = localRef.current;
    if (pending !== committedRef.current) {
      committedRef.current = pending;
      onCommitRef.current(pending);
    }
  }, [cancelTimer]);

  // Sync external updates (undo/redo, project switch, restore revision).
  useEffect(() => {
    if (value !== committedRef.current) {
      cancelTimer();
      committedRef.current = value;
      localRef.current = value;
      setLocalValue(value);
    }
  }, [value, cancelTimer]);

  useEffect(() => () => flush(), [flush]);

  const handleChange = useCallback(
    (next: string) => {
      localRef.current = next;
      setLocalValue(next);
      cancelTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        flush();
      }, TYPING_COMMIT_DELAY_MS);
    },
    [cancelTimer, flush],
  );

  const handleBlur = useCallback(() => {
    flush();
    onBlur?.();
  }, [flush, onBlur]);

  return (
    <TextField
      label={label}
      description={description}
      multiline={multiline}
      value={localValue}
      onChange={handleChange}
      onBlur={handleBlur}
      isReadOnly={isReadOnly}
      isRequired={isRequired}
      errorMessage={errorMessage ? errorMessage(localValue) : undefined}
    />
  );
});

const StyleSizesSection = memo(function StyleSizesSection({
  sizes,
  baseId,
  isReadOnly,
  onSelectBase,
  onOpenSizes,
}: {
  sizes: SizeEntry[];
  baseId: string | null;
  isReadOnly: boolean;
  onSelectBase(id: string): void;
  onOpenSizes(): void;
}) {
  return (
    <section aria-labelledby="style-sizes-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
      <h3 id="style-sizes-title" className="text-body font-bold">{STYLE_STEP.sizes}</h3>
      <RadioGroup
        value={baseId}
        onChange={id => { if (id !== baseId) onSelectBase(id); }}
        isDisabled={isReadOnly}
        orientation="horizontal"
        className="flex flex-col gap-3"
      >
        <Label className="text-body font-semibold">{termLabel('startingSize')}</Label>
        <Text slot="description" className="text-[15px] text-muted">{STYLE_STEP.startingSizeHelp}</Text>
        <div className="flex flex-wrap gap-2">
          {sizes.map(size => (
            <RadioField key={size.id} value={size.id} isDisabled={size.applicable === false}>
              <RadioButton className="flex min-h-11 min-w-14 cursor-pointer items-center justify-center rounded-button bg-raised px-4 font-mono text-body outline-hidden data-hovered:bg-wash data-selected:bg-btn-bg data-selected:text-btn-text data-disabled:cursor-not-allowed data-disabled:opacity-50 data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-offset-2 data-focus-visible:outline-focus">
                {size.code}
              </RadioButton>
            </RadioField>
          ))}
        </div>
      </RadioGroup>
      {!isReadOnly && (
        <div>
          <Button size="small" onPress={onOpenSizes}>{STYLE_STEP.editSizes}</Button>
        </div>
      )}
    </section>
  );
});

/**
 * Step 1, Style and sizes (Plan 3, Task 4): the product's name, code and short
 * summary, its sizes with the starting size, and "More about it". Simple view
 * keeps the extra fields behind one button; Expert view shows them all.
 */
export function StyleStep({ project, isReadOnly, actorId, view, onChange }: StyleStepProps) {
  const sizes = useMemo(() => [...project.sizeSystem.sizes].sort((a, b) => a.sortOrder - b.sortOrder), [project.sizeSystem.sizes]);
  const base = sizes.find(size => size.isBaseSize) ?? sizes[0];
  const [pendingBase, setPendingBase] = useState<string | null>(null);
  const [sizesOpen, setSizesOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [newSize, setNewSize] = useState('');
  const [sizeMessage, setSizeMessage] = useState<string | null>(null);
  const [summaryTouched, setSummaryTouched] = useState(() => Boolean(project.style.productSummary.trim()));
  useEffect(() => {
    setSummaryTouched(Boolean(project.style.productSummary.trim()));
  }, [project.id]);
  const handleSelectBase = useCallback((id: string) => setPendingBase(id), []);
  const handleOpenSizes = useCallback(() => {
    setSizeMessage(null);
    setSizesOpen(true);
  }, []);
  const plan = useMemo(
    () => (pendingBase ? planBaseSizeChange(project, pendingBase, actorId) : null),
    [pendingBase, project, actorId],
  );
  const style = project.style;
  const projectRef = useRef(project);
  projectRef.current = project;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const set = (field: StyleField) => (value: string) => onChangeRef.current(setStyleField(projectRef.current, field, value, now()));
  const commitStyleName = useCallback((value: string) => onChangeRef.current(setStyleField(projectRef.current, 'styleName', value, now())), []);
  const commitStyleCode = useCallback((value: string) => onChangeRef.current(setStyleField(projectRef.current, 'styleCode', value, now())), []);
  const commitSummary = useCallback((value: string) => {
    setSummaryTouched(true);
    onChangeRef.current(setStyleField(projectRef.current, 'productSummary', value, now()));
  }, []);
  const handleSummaryBlur = useCallback(() => setSummaryTouched(true), []);
  const nameError = useCallback((current: string) => (current.trim() ? null : STYLE_STEP.needName), []);
  const codeError = useCallback((current: string) => (current.trim() ? null : STYLE_STEP.needCode), []);
  const summaryError = useCallback(
    (current: string) => (summaryTouched && !current.trim() ? STYLE_STEP.needSummary : null),
    [summaryTouched],
  );
  const kind = KIND_NAMES[style.categoryId as keyof typeof KIND_NAMES] ?? style.categoryId;

  const renderMoreFields = () => (
    <div className="grid gap-6 sm:grid-cols-2">
      <TextField label={STYLE_STEP.season} value={style.seasonOrCollection} onChange={set('seasonOrCollection')} isReadOnly={isReadOnly} />
      <SelectWithCustom
        label={STYLE_STEP.fit}
        options={FIT_OPTIONS}
        customOptionId="custom"
        selectedKey={style.targetGenderOrFit}
        customValue={style.customFitLabel ?? ''}
        customFieldLabel="Describe your fit or target customer"
        customPlaceholder="e.g. Boxy cropped oversized"
        isDisabled={isReadOnly}
        onSelectChange={val => set('targetGenderOrFit')(val)}
        onCustomChange={customFitLabel =>
          onChange({ ...project, style: { ...project.style, customFitLabel }, updatedAt: now() })
        }
      />
      <TextField label={STYLE_STEP.country} value={style.countryOfOriginTarget} onChange={set('countryOfOriginTarget')} isReadOnly={isReadOnly} />
      <TextField label={STYLE_STEP.folder} value={project.organization.folder} onChange={set('folder')} isReadOnly={isReadOnly} />
    </div>
  );

  return (
    <div className="flex flex-col gap-8" data-testid="style-step">
      <p className="text-[15px] text-muted">
        {STYLE_STEP.kind(style.categoryId === 'custom_category' && style.customCategoryName ? style.customCategoryName : kind)}
      </p>

      {style.categoryId === 'custom_category' && (
        <TextField
          label="Custom garment or product type"
          placeholder="e.g. Technical Parka, Dog Harness"
          value={style.customCategoryName ?? ''}
          maxLength={80}
          isReadOnly={isReadOnly}
          onChange={customCategoryName =>
            onChange({ ...project, style: { ...project.style, customCategoryName }, updatedAt: now() })
          }
        />
      )}

      <div className="grid gap-6 sm:grid-cols-2">
        <BufferedStyleTextField
          label="Product name"
          value={style.styleName}
          onCommit={commitStyleName}
          isReadOnly={isReadOnly}
          isRequired
          errorMessage={nameError}
        />
        <BufferedStyleTextField
          label="Style code"
          value={style.styleCode}
          onCommit={commitStyleCode}
          isReadOnly={isReadOnly}
          isRequired
          errorMessage={codeError}
        />
        <div className="sm:col-span-2">
          <BufferedStyleTextField
            label={STYLE_STEP.summary}
            description={STYLE_STEP.summaryHelp}
            multiline
            value={style.productSummary}
            onCommit={commitSummary}
            onBlur={handleSummaryBlur}
            isReadOnly={isReadOnly}
            isRequired
            errorMessage={summaryError}
          />
        </div>
      </div>

      <StyleSizesSection
        sizes={sizes}
        baseId={base?.id ?? null}
        isReadOnly={isReadOnly}
        onSelectBase={handleSelectBase}
        onOpenSizes={handleOpenSizes}
      />

      <MediaAttachmentStrip
        projectId={project.id}
        assetIds={project.style.referenceImageAssetIds ?? []}
        category="reference_image"
        label="Reference garment photos or moodboard (optional)"
        helpText="Upload photos of a reference garment, inspiration images, or rough sketches."
        isReadOnly={isReadOnly}
        onChange={referenceImageAssetIds =>
          onChange({
            ...project,
            style: { ...project.style, referenceImageAssetIds },
            updatedAt: now(),
          })
        }
      />

      {view === 'expert' ? (
        <section aria-labelledby="style-more-title" className="flex flex-col gap-4">
          <h3 id="style-more-title" className="text-body font-bold">{STYLE_STEP.more}</h3>
          {renderMoreFields()}
        </section>
      ) : (
        <Disclosure isExpanded={moreOpen} onExpandedChange={setMoreOpen} className="flex flex-col data-expanded:gap-4">
          <div>
            <Button slot="trigger" size="small" variant="quiet">{STYLE_STEP.more} ▾</Button>
          </div>
          <DisclosurePanel>{moreOpen ? renderMoreFields() : null}</DisclosurePanel>
        </Disclosure>
      )}

      {plan && (
        <Dialog title={STYLE_STEP.baseTitle(plan.nextSize.code)} isOpen isDismissable onOpenChange={open => { if (!open) setPendingBase(null); }}>
          {close => (
            <div className="flex flex-col gap-4">
              <p>{STYLE_STEP.baseKeeps(plan.nextSize.code, plan.previousSize?.code ?? base?.code ?? '')}</p>
              {plan.missing > 0 && <p>{STYLE_STEP.baseBlank(plan.missing, plan.nextSize.code)}</p>}
              {plan.changes.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <p>{STYLE_STEP.baseChanges(plan.changes.length)}</p>
                  <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto pl-5 text-[15px]">
                    {plan.changes.map(change => (
                      <li key={`${change.pomId}-${change.size}`} className="list-disc">
                        {change.name}, size {change.size}: {change.before === null ? 'blank' : `${change.before} ${change.unit}`} → {change.after === null ? 'blank' : `${change.after} ${change.unit}`}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p>{STYLE_STEP.baseNoChanges}</p>
              )}
              <div className="flex flex-wrap justify-end gap-3">
                <Button onPress={close}>{STYLE_STEP.cancel}</Button>
                <Button
                  variant="primary"
                  onPress={() => {
                    onChange({ ...plan.draft, updatedAt: now() });
                    close();
                  }}
                >
                  {STYLE_STEP.useSize(plan.nextSize.code)}
                </Button>
              </div>
            </div>
          )}
        </Dialog>
      )}

      {sizesOpen && (
        <Dialog
          title={STYLE_STEP.sizesTitle}
          isOpen={sizesOpen}
          isDismissable
          onOpenChange={open => {
            if (!open) {
              if (newSize.trim()) {
                const result = addSize(project, newSize, '', actorId, now());
                if ('project' in result) onChange(result.project);
              }
              setNewSize('');
              setSizeMessage(null);
            }
            setSizesOpen(open);
          }}
        >
        {close => (
          <div className="flex flex-col gap-6">
            <ul className="flex flex-col gap-1">
              {sizes.map((size, idx) => {
                const isStart = size.id === base?.id;
                return (
                  <li key={size.id} className="flex min-h-11 items-center justify-between gap-2">
                    <span className="font-mono">{size.code}{size.label && size.label !== size.code ? ` · ${size.label}` : ''}</span>
                    <div className="flex items-center gap-1">
                      <Button
                        size="small"
                        variant="quiet"
                        isDisabled={idx === 0}
                        aria-label={`Move ${size.code} earlier`}
                        onPress={() => {
                          const result = moveSize(project, size.id, -1, actorId, now());
                          if ('project' in result) onChange(result.project);
                        }}
                      >
                        ↑
                      </Button>
                      <Button
                        size="small"
                        variant="quiet"
                        isDisabled={idx === sizes.length - 1}
                        aria-label={`Move ${size.code} later`}
                        onPress={() => {
                          const result = moveSize(project, size.id, 1, actorId, now());
                          if ('project' in result) onChange(result.project);
                        }}
                      >
                        ↓
                      </Button>
                      <Button
                        size="small"
                        variant="quiet"
                        isDisabled={isStart || sizes.length <= 1}
                        aria-describedby={isStart ? 'style-start-cannot-go' : undefined}
                        onPress={() => {
                          const result = removeSize(project, size.id, actorId, now());
                          if ('error' in result) setSizeMessage(result.error);
                          else {
                            setSizeMessage(null);
                            onChange(result.project);
                          }
                        }}
                      >
                        {STYLE_STEP.remove(size.code)}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p id="style-start-cannot-go" className="text-[15px] text-muted">{STYLE_STEP.cannotRemoveStart}</p>
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={event => {
                event.preventDefault();
                const result = addSize(project, newSize, '', actorId, now());
                if ('error' in result) setSizeMessage(result.error);
                else {
                  setSizeMessage(null);
                  setNewSize('');
                  onChange(result.project);
                }
              }}
            >
              <div className="min-w-0 flex-1 basis-40">
                <TextField label={STYLE_STEP.newSize} description={STYLE_STEP.newSizeHelp} value={newSize} onChange={setNewSize} />
              </div>
              <Button type="submit">{STYLE_STEP.addSize}</Button>
            </form>
            <p role="status" aria-live="polite" className="text-[15px] text-danger">{sizeMessage}</p>
            <div className="flex justify-end">
              <Button variant="primary" onPress={close}>{STYLE_STEP.done}</Button>
            </div>
          </div>
        )}
      </Dialog>
      )}
    </div>
  );
}
