import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Disclosure, DisclosurePanel, Label, RadioButton, RadioField, RadioGroup, Text } from 'react-aria-components';
import type { TechPackProject } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { MediaAttachmentStrip } from '../../components/MediaAttachmentStrip';
import { SkeletonModalOverlay } from '../../components/Skeleton';
import { TextField } from '../../components/TextField';
import { useLastNonNull } from '../../components/useLastNonNull';
import { KIND_NAMES, STYLE_STEP, termLabel } from '../../copy/terms';
import {
  type ConsumeFocusTarget,
  focusElementSafely,
  type PendingFocusTarget,
  resolveStyleFocusField,
  type StyleFocusField,
  VALIDATION_HIGHLIGHT_MS,
  VALIDATION_HIGHLIGHT_RING,
} from '../focusTarget';
import { FIT_NAMES, type StyleField, setStyleField } from './styleFields';

const LazyDialog = lazy(() => import('../../components/Dialog').then((module) => ({ default: module.Dialog })));
const LazySelectWithCustom = lazy(() =>
  import('../../components/SelectWithCustom').then((module) => ({ default: module.SelectWithCustom })),
);

type MeasurementEngineModule = typeof import('../../../domain/measurementEngine');
let measurementEngineModule: MeasurementEngineModule | null = null;
let measurementEngineLoad: Promise<MeasurementEngineModule> | null = null;
const loadMeasurementEngine = () =>
  (measurementEngineLoad ??= import('../../../domain/measurementEngine').then(
    (module) => (measurementEngineModule = module),
    (error) => {
      measurementEngineLoad = null;
      throw error;
    },
  ));

type StyleChangesModule = typeof import('./styleChanges');
let styleChangesModule: StyleChangesModule | null = null;
let styleChangesLoad: Promise<StyleChangesModule> | null = null;
const loadStyleChanges = () =>
  (styleChangesLoad ??= import('./styleChanges').then(
    (module) => (styleChangesModule = module),
    (error) => {
      styleChangesLoad = null;
      throw error;
    },
  ));

export type StyleStepProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  focusTarget?: PendingFocusTarget | null;
  onConsumeFocusTarget?: ConsumeFocusTarget;
};

const now = () => new Date().toISOString();

/**
 * Step 1, Style and sizes (Plan 3, Task 4): the product's name, code and short
 * summary, its sizes with the starting size, and a local collapsible "More about it"
 * disclosure for optional metadata.
 */
export function StyleStep({
  project,
  isReadOnly,
  actorId,
  onChange,
  focusTarget,
  onConsumeFocusTarget,
}: StyleStepProps) {
  const sizes = useMemo(
    () => [...project.sizeSystem.sizes].sort((a, b) => a.sortOrder - b.sortOrder),
    [project.sizeSystem.sizes],
  );
  const base = sizes.find((size) => size.isBaseSize) ?? sizes[0];
  const [pendingBase, setPendingBase] = useState<string | null>(null);
  const [measurementEngineReady, setMeasurementEngineReady] = useState(() => measurementEngineModule !== null);
  const [sizesOpen, setSizesOpen] = useState(false);
  const [openedDialogs, setOpenedDialogs] = useState({ base: false, sizes: false });
  const [moreExpanded, setMoreExpanded] = useState(false);
  const [newSize, setNewSize] = useState('');
  const [sizeMessage, setSizeMessage] = useState<string | null>(null);
  const [summaryTouched, setSummaryTouched] = useState(() => Boolean(project.style.productSummary.trim()));
  const [highlightedField, setHighlightedField] = useState<StyleFocusField | null>(null);
  const summaryWrapRef = useRef<HTMLDivElement>(null);
  const customCategoryWrapRef = useRef<HTMLDivElement>(null);
  const lastConsumedNonceRef = useRef<number | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;

  const lastProjectIdRef = useRef(project.id);
  const productSummaryTrimmed = project.style.productSummary.trim();
  useEffect(() => {
    if (lastProjectIdRef.current === project.id) return;
    lastProjectIdRef.current = project.id;
    setSummaryTouched(Boolean(productSummaryTrimmed));
  }, [project.id, productSummaryTrimmed]);

  useEffect(() => {
    if (!highlightedField) return;
    const timer = window.setTimeout(() => setHighlightedField(null), VALIDATION_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightedField]);

  useEffect(() => {
    if (!focusTarget) return;
    if (focusTarget.section !== 'style' && focusTarget.section !== 'overview' && focusTarget.section !== 'general') {
      return;
    }
    if (lastConsumedNonceRef.current === focusTarget.nonce) return;
    lastConsumedNonceRef.current = focusTarget.nonce;

    const targetField = resolveStyleFocusField(focusTarget, project.style.categoryId);
    if (!targetField) {
      onConsumeFocusTarget?.(focusTarget.nonce, true);
      return;
    }

    setHighlightedField(targetField);
    requestAnimationFrame(() => {
      const wrap = targetField === 'customCategoryName' ? customCategoryWrapRef.current : summaryWrapRef.current;
      focusElementSafely(wrap, { isReadOnly, fallbackEl: wrap });
    });
    onConsumeFocusTarget?.(focusTarget.nonce, false);
  }, [focusTarget, isReadOnly, onConsumeFocusTarget, project.style.categoryId]);
  useEffect(() => {
    if (pendingBase) setOpenedDialogs((prev) => (prev.base ? prev : { ...prev, base: true }));
  }, [pendingBase]);

  useEffect(() => {
    if (sizesOpen) setOpenedDialogs((prev) => (prev.sizes ? prev : { ...prev, sizes: true }));
  }, [sizesOpen]);

  useEffect(() => {
    if (!pendingBase || measurementEngineModule) return;
    let cancelled = false;
    void loadMeasurementEngine().then(() => {
      if (!cancelled) setMeasurementEngineReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [pendingBase]);

  const plan = useMemo(
    () =>
      pendingBase && measurementEngineReady && measurementEngineModule
        ? measurementEngineModule.planBaseSizeChange(project, pendingBase, actorId)
        : null,
    [pendingBase, measurementEngineReady, project, actorId],
  );
  const activePlan = useLastNonNull(plan);

  const runStyleChange = (apply: (mod: StyleChangesModule, current: TechPackProject) => void) => {
    if (styleChangesModule) {
      apply(styleChangesModule, projectRef.current);
      return;
    }
    void loadStyleChanges().then((mod) => apply(mod, projectRef.current));
  };
  const style = project.style;
  const set = (field: StyleField) => (value: string) => onChange(setStyleField(project, field, value, now()));
  const kind = KIND_NAMES[style.categoryId as keyof typeof KIND_NAMES] ?? style.categoryId;

  const moreFields = (
    <div className="grid gap-6 sm:grid-cols-2">
      <TextField
        label={STYLE_STEP.season}
        value={style.seasonOrCollection}
        onChange={set('seasonOrCollection')}
        isReadOnly={isReadOnly}
      />
      <Suspense
        fallback={
          <div className="flex flex-col gap-2" aria-hidden="true">
            <span className="text-body font-semibold text-text">{STYLE_STEP.fit}</span>
            <div className="skeleton-shimmer min-h-11 w-full rounded-button border border-line-control bg-raised" />
          </div>
        }
      >
        <LazySelectWithCustom
          label={STYLE_STEP.fit}
          options={Object.entries(FIT_NAMES).map(([id, label]) => ({ id, label }))}
          customOptionId="custom"
          selectedKey={style.targetGenderOrFit}
          customValue={style.customFitLabel ?? ''}
          customFieldLabel="Describe your fit or target customer"
          customPlaceholder="e.g. Boxy cropped oversized"
          isDisabled={isReadOnly}
          onSelectChange={(val) => set('targetGenderOrFit')(val)}
          onCustomChange={(customFitLabel) =>
            onChange({ ...project, style: { ...project.style, customFitLabel }, updatedAt: now() })
          }
        />
      </Suspense>
      <TextField
        label={STYLE_STEP.country}
        value={style.countryOfOriginTarget}
        onChange={set('countryOfOriginTarget')}
        isReadOnly={isReadOnly}
      />
      <TextField
        label={STYLE_STEP.folder}
        value={project.organization.folder}
        onChange={set('folder')}
        isReadOnly={isReadOnly}
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-8" data-testid="style-step">
      <p className="text-label text-muted">
        {STYLE_STEP.kind(
          style.categoryId === 'custom_category' && style.customCategoryName ? style.customCategoryName : kind,
        )}
      </p>

      {style.categoryId === 'custom_category' && (
        <div
          ref={customCategoryWrapRef}
          tabIndex={-1}
          data-validation-highlight={highlightedField === 'customCategoryName' ? 'true' : undefined}
          className={`rounded-card outline-hidden ${highlightedField === 'customCategoryName' ? VALIDATION_HIGHLIGHT_RING : ''}`}
        >
          <TextField
            id="style-custom-category-name"
            label="Custom garment or product type"
            placeholder="e.g. Technical Parka, Dog Harness"
            value={style.customCategoryName ?? ''}
            maxLength={80}
            isReadOnly={isReadOnly}
            onChange={(customCategoryName) =>
              onChange({ ...project, style: { ...project.style, customCategoryName }, updatedAt: now() })
            }
            onBlur={() => {
              if (highlightedField === 'customCategoryName') setHighlightedField(null);
            }}
          />
        </div>
      )}

      <div className="grid gap-6 sm:grid-cols-2">
        <TextField
          label="Product name"
          value={style.styleName}
          onChange={set('styleName')}
          isReadOnly={isReadOnly}
          isRequired
          errorMessage={style.styleName.trim() ? null : STYLE_STEP.needName}
        />
        <TextField
          label="Style code"
          value={style.styleCode}
          onChange={set('styleCode')}
          isReadOnly={isReadOnly}
          isRequired
          errorMessage={style.styleCode.trim() ? null : STYLE_STEP.needCode}
        />
        <div
          ref={summaryWrapRef}
          tabIndex={-1}
          data-validation-highlight={highlightedField === 'productSummary' ? 'true' : undefined}
          className={`rounded-card sm:col-span-2 outline-hidden ${highlightedField === 'productSummary' ? VALIDATION_HIGHLIGHT_RING : ''}`}
        >
          <TextField
            id="style-product-summary"
            label={STYLE_STEP.summary}
            description={STYLE_STEP.summaryHelp}
            multiline
            value={style.productSummary}
            onChange={(value) => {
              setSummaryTouched(true);
              set('productSummary')(value);
            }}
            onBlur={() => {
              setSummaryTouched(true);
              if (highlightedField === 'productSummary') setHighlightedField(null);
            }}
            isReadOnly={isReadOnly}
            isRequired
            errorMessage={summaryTouched && !style.productSummary.trim() ? STYLE_STEP.needSummary : null}
          />
        </div>
      </div>

      <section aria-labelledby="style-sizes-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
        <h3 id="style-sizes-title" className="text-body font-bold">
          {STYLE_STEP.sizes}
        </h3>
        <RadioGroup
          value={base?.id ?? null}
          onChange={(id) => {
            if (id !== base?.id) setPendingBase(id);
          }}
          isDisabled={isReadOnly}
          orientation="horizontal"
          className="flex flex-col gap-3"
        >
          <Label className="text-body font-semibold">{termLabel('startingSize')}</Label>
          <Text slot="description" className="text-label text-muted">
            {STYLE_STEP.startingSizeHelp}
          </Text>
          <div className="flex flex-wrap gap-2">
            {sizes.map((size) => (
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
            <Button
              size="small"
              onPress={() => {
                setSizeMessage(null);
                setSizesOpen(true);
                void loadStyleChanges();
              }}
            >
              {STYLE_STEP.editSizes}
            </Button>
          </div>
        )}
      </section>

      <MediaAttachmentStrip
        projectId={project.id}
        assetIds={project.style.referenceImageAssetIds ?? []}
        category="reference_image"
        label="Reference garment photos or moodboard (optional)"
        helpText="Upload photos of a reference garment, inspiration images, or rough sketches."
        isReadOnly={isReadOnly}
        onChange={(referenceImageAssetIds) =>
          onChange({
            ...project,
            style: { ...project.style, referenceImageAssetIds },
            updatedAt: now(),
          })
        }
      />

      <Disclosure
        isExpanded={moreExpanded}
        onExpandedChange={setMoreExpanded}
        className="flex flex-col data-expanded:gap-4"
      >
        <div>
          <Button slot="trigger" size="small" variant="quiet">
            {STYLE_STEP.more} ▾
          </Button>
        </div>
        <DisclosurePanel>{moreExpanded ? moreFields : null}</DisclosurePanel>
      </Disclosure>

      {openedDialogs.base && (
        <Suspense fallback={<SkeletonModalOverlay label="Opening size change preview…" />}>
          <LazyDialog
            title={activePlan ? STYLE_STEP.baseTitle(activePlan.nextSize.code) : ''}
            isOpen={Boolean(plan)}
            isDismissable
            onOpenChange={(open) => {
              if (!open) setPendingBase(null);
            }}
          >
            {(close) =>
              activePlan && (
                <div className="flex flex-col gap-4">
                  <p>
                    {STYLE_STEP.baseKeeps(activePlan.nextSize.code, activePlan.previousSize?.code ?? base?.code ?? '')}
                  </p>
                  {activePlan.missing > 0 && (
                    <p>{STYLE_STEP.baseBlank(activePlan.missing, activePlan.nextSize.code)}</p>
                  )}
                  {activePlan.changes.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      <p>{STYLE_STEP.baseChanges(activePlan.changes.length)}</p>
                      <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto pl-5 text-label">
                        {activePlan.changes.map((change) => (
                          <li key={`${change.pomId}-${change.size}`} className="list-disc">
                            {change.name}, size {change.size}:{' '}
                            {change.before === null ? 'blank' : `${change.before} ${change.unit}`} →{' '}
                            {change.after === null ? 'blank' : `${change.after} ${change.unit}`}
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
                        if (!plan) return;
                        onChange({ ...plan.draft, updatedAt: now() });
                        close();
                      }}
                    >
                      {STYLE_STEP.chooseSize(activePlan.nextSize.code)}
                    </Button>
                  </div>
                </div>
              )
            }
          </LazyDialog>
        </Suspense>
      )}

      {openedDialogs.sizes && (
        <Suspense fallback={<SkeletonModalOverlay label="Opening sizes…" />}>
          <LazyDialog
            title={STYLE_STEP.sizesTitle}
            isOpen={sizesOpen}
            isDismissable
            onOpenChange={(open) => {
              if (!open) {
                const pendingCode = newSize.trim();
                if (pendingCode) {
                  runStyleChange(({ addSize }, current) => {
                    const result = addSize(current, pendingCode, '', actorId, now());
                    if ('project' in result) onChange(result.project);
                  });
                }
                setNewSize('');
                setSizeMessage(null);
              }
              setSizesOpen(open);
            }}
          >
            {(close) => (
              <div className="flex flex-col gap-6">
                <ul className="flex flex-col gap-1">
                  {sizes.map((size, idx) => {
                    const isStart = size.id === base?.id;
                    return (
                      <li key={size.id} className="flex min-h-11 items-center justify-between gap-2">
                        <span className="font-mono">
                          {size.code}
                          {size.label && size.label !== size.code ? ` · ${size.label}` : ''}
                        </span>
                        <div className="flex items-center gap-1">
                          <Button
                            size="small"
                            variant="quiet"
                            isDisabled={idx === 0}
                            aria-label={`Move ${size.code} earlier`}
                            onPress={() => {
                              runStyleChange(({ moveSize }, current) => {
                                const result = moveSize(current, size.id, -1, actorId, now());
                                if ('project' in result) onChange(result.project);
                              });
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
                              runStyleChange(({ moveSize }, current) => {
                                const result = moveSize(current, size.id, 1, actorId, now());
                                if ('project' in result) onChange(result.project);
                              });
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
                              runStyleChange(({ removeSize }, current) => {
                                const result = removeSize(current, size.id, actorId, now());
                                if ('error' in result) setSizeMessage(result.error);
                                else {
                                  setSizeMessage(null);
                                  onChange(result.project);
                                }
                              });
                            }}
                          >
                            {STYLE_STEP.remove(size.code)}
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <p id="style-start-cannot-go" className="text-label text-muted">
                  {STYLE_STEP.cannotRemoveStart}
                </p>
                <form
                  className="flex flex-wrap items-end gap-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const pendingCode = newSize;
                    runStyleChange(({ addSize }, current) => {
                      const result = addSize(current, pendingCode, '', actorId, now());
                      if ('error' in result) setSizeMessage(result.error);
                      else {
                        setSizeMessage(null);
                        setNewSize('');
                        onChange(result.project);
                      }
                    });
                  }}
                >
                  <div className="min-w-0 flex-1 basis-40">
                    <TextField
                      label={STYLE_STEP.newSize}
                      description={STYLE_STEP.newSizeHelp}
                      value={newSize}
                      onChange={setNewSize}
                    />
                  </div>
                  <Button type="submit">{STYLE_STEP.addSize}</Button>
                </form>
                <p role="status" aria-live="polite" className="text-label text-danger">
                  {sizeMessage}
                </p>
                <div className="flex justify-end">
                  <Button variant="primary" onPress={close}>
                    {STYLE_STEP.done}
                  </Button>
                </div>
              </div>
            )}
          </LazyDialog>
        </Suspense>
      )}
    </div>
  );
}
