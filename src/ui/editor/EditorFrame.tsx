import { ArrowLeft, Check } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { type Key, Wizard, WizardPanel, WizardPanels, WizardStep, WizardStepList } from 'react-aria-components';
import { type PortalLanguageCode, portalLangProps, translatePlaceHeading } from '../../domain/factoryTranslation';
import { Button } from '../components/Button';
import { DeferredMenu } from '../components/DeferredMenu';
import { EDITOR, STEP_HELP, STEPS } from '../copy/terms';
import { completedSteps, type StepStatus } from './stepStatus';
import type { StepKey } from './steps';

export type EditorPlace = StepKey | 'check' | 'costing';
type SaveState = 'saved' | 'unsaved_changes' | 'saving' | 'error';
export type MoreAction = { key: string; label: string; isDisabled?: boolean };

export type EditorFrameProps = {
  packName: string;
  styleCode: string;
  saveState: SaveState;
  hasConflict: boolean;
  isReadOnly: boolean;
  onSave(): void;
  onBack(): void;
  place: EditorPlace;
  onPlaceChange(place: EditorPlace): void;
  visibleStepKeys?: StepKey[];
  status: Record<StepKey, StepStatus>;
  /** "3 things missing" or "Ready to send", shown under "Check and send". */
  checkSummary: string;
  showCosting: boolean;
  costingMode?: 'staff' | 'brand';
  moreActions: MoreAction[];
  onMoreAction(key: string): void;
  /** Undo and Redo (Plan 3, Task 3) sit before Save. */
  barTools?: ReactNode;
  /** "Undone." and, when the change was made elsewhere, where you are now. */
  undoStatus?: string;
  /** Plain notices under the bar: recovery copy, save conflicts, the template line. */
  notices?: ReactNode;
  /** A tool open in place of the step, such as "Bring in a file". */
  tool?: { title: string; onClose(): void };
  /** Display-only language override for overseas factory portal headings (never mutates stored specs). */
  portalLanguage?: PortalLanguageCode;
  children: ReactNode;
};

const PLACE_NAMES: Record<EditorPlace, string> = {
  ...(Object.fromEntries(STEPS.map((step) => [step.key, step.name])) as Record<StepKey, string>),
  check: EDITOR.check,
  costing: EDITOR.costing,
};

const PLACE_LINES: Record<EditorPlace, string> = {
  ...(Object.fromEntries(STEPS.map((step) => [step.key, step.line])) as Record<StepKey, string>),
  check: EDITOR.checkLine,
  costing: EDITOR.costingLine,
};

const isStep = (place: EditorPlace): place is StepKey => STEPS.some((step) => step.key === place);

const SAVE_WORDS: Record<SaveState, string> = {
  saved: EDITOR.saved,
  unsaved_changes: EDITOR.unsaved,
  saving: EDITOR.saving,
  error: EDITOR.saveFailed,
};

const placeButton =
  'flex min-h-11 w-full cursor-pointer flex-col items-start justify-center gap-0.5 rounded-button px-3 py-2 text-left outline-hidden ' +
  'data-hovered:bg-wash hover:bg-wash aria-[current]:bg-raised aria-[current]:font-semibold ' +
  'focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus';

/**
 * The editor's frame (Plan 3, Task 2): a one-row bar with the pack's name, its
 * save state in words and the one main button, Save; the seven steps on React
 * Aria's Wizard, any of which can be chosen in any order, ticked when the
 * engine's checks say they are done; then "Check and send" and, for staff,
 * "Costing". Below 1024px the steps sit behind one "Step 2 of 7" menu.
 */
export function EditorFrame(props: EditorFrameProps) {
  const {
    packName,
    styleCode,
    saveState,
    hasConflict,
    isReadOnly,
    onSave,
    onBack,
    place,
    onPlaceChange,
    visibleStepKeys,
    status,
    checkSummary,
    showCosting,
    costingMode = 'staff',
    moreActions,
    onMoreAction,
    barTools,
    undoStatus,
    notices,
    tool,
    portalLanguage = 'en',
    children,
  } = props;
  const costingName = costingMode === 'brand' ? EDITOR.brandCosting : EDITOR.costing;
  const costingLine = costingMode === 'brand' ? EDITOR.brandCostingLine : EDITOR.costingLine;
  const costingHelp = costingMode === 'brand' ? STEP_HELP.brandCosting : STEP_HELP.costing;
  const rawPlaceName = (key: EditorPlace) => (key === 'costing' ? costingName : PLACE_NAMES[key]);
  const placeName = (key: EditorPlace) => translatePlaceHeading(key, rawPlaceName(key), portalLanguage);
  const placeLine = (key: EditorPlace) => (key === 'costing' ? costingLine : PLACE_LINES[key]);
  const placeHelp = (key: EditorPlace) => (key === 'costing' ? costingHelp : STEP_HELP[key]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  // The fade marks a change of step; the editor's first screen paints at once, so its
  // largest paint is its first (Lighthouse measured 87 with a fade on opening, 4 Dec 2026).
  const [hasMoved, setHasMoved] = useState(false);
  const firstPlace = useRef(place);
  useEffect(() => {
    if (place !== firstPlace.current || tool) setHasMoved(true);
  }, [place, tool]);
  const movedByButton = useRef(false);
  const ids = useId();
  const visibleSteps = visibleStepKeys
    ? STEPS.filter((step) => visibleStepKeys.includes(step.key) || step.key === place)
    : STEPS;
  const visibleKeys = visibleSteps.map((step) => step.key);
  const stepIndex = visibleSteps.findIndex((step) => step.key === place);
  const places: EditorPlace[] = [...visibleKeys, 'check', ...(showCosting ? ['costing' as const] : [])];
  const placeIndex = places.indexOf(place);
  const previous = placeIndex > 0 ? places[placeIndex - 1] : null;
  const next = placeIndex >= 0 && placeIndex < places.length - 1 ? places[placeIndex + 1] : null;

  // After Back or Next, focus goes to the new place's heading so a screen reader says where you are.
  const lastPlaceRef = useRef(place);
  useEffect(() => {
    if (lastPlaceRef.current === place) return;
    lastPlaceRef.current = place;
    if (!movedByButton.current) return;
    movedByButton.current = false;
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.scrollIntoView({ block: 'nearest' });
  }, [place]);

  // Opening or closing a tool also moves focus to the heading of what is now shown.
  const toolTitle = tool?.title ?? null;
  const shownTool = useRef(toolTitle);
  useEffect(() => {
    if (shownTool.current === toolTitle) return;
    shownTool.current = toolTitle;
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.scrollIntoView({ block: 'nearest' });
  }, [toolTitle]);

  const go = (target: EditorPlace) => {
    movedByButton.current = true;
    onPlaceChange(target);
  };

  const saveLabel = hasConflict
    ? EDITOR.reviewChanges
    : saveState === 'saving'
      ? EDITOR.saving
      : saveState === 'error'
        ? EDITOR.retrySave
        : EDITOR.save;
  const stateWords = isReadOnly ? EDITOR.readOnly : hasConflict ? EDITOR.conflict : SAVE_WORDS[saveState];

  const more: MoreAction[] = [...moreActions];

  const content = (
    <section
      key={tool ? `tool:${tool.title}` : place}
      data-testid="step-panel"
      aria-labelledby={`${ids}-title`}
      className={`flex min-w-0 flex-col gap-4 sm:gap-6 ${hasMoved ? 'motion-safe:animate-step-in' : ''}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2
            id={`${ids}-title`}
            ref={headingRef}
            tabIndex={-1}
            {...(!tool ? portalLangProps(portalLanguage) : undefined)}
            className="scroll-mt-[var(--scroll-offset-gap)] text-title leading-tight font-bold text-text outline-hidden"
          >
            {tool ? tool.title : placeName(place)}
          </h2>
          {!tool && portalLanguage !== 'en' && (
            <p className="text-meta text-muted" data-testid="translated-heading-original" lang="en" dir="ltr">
              Original: {rawPlaceName(place)}
            </p>
          )}
          {!tool && <p className="text-label text-muted">{placeLine(place)}</p>}
        </div>
        {tool ? (
          <Button size="small" onPress={tool.onClose}>
            {EDITOR.close(tool.title)}
          </Button>
        ) : (
          <Button
            size="small"
            variant="quiet"
            aria-label={EDITOR.help}
            aria-expanded={helpOpen}
            aria-controls={helpOpen ? `${ids}-help` : undefined}
            onPress={() => setHelpOpen((open) => !open)}
          >
            {EDITOR.helpShort}
          </Button>
        )}
      </div>
      {!tool && helpOpen && (
        <p id={`${ids}-help`} className="max-w-prose rounded-card bg-wash p-4">
          {placeHelp(place)}
        </p>
      )}
      {children}
      {!tool && (previous || next) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {previous ? <Button onPress={() => go(previous)}>{EDITOR.backStep}</Button> : <span />}
          {next && (
            <Button onPress={() => go(next)}>
              {portalLanguage === 'en' ? (
                EDITOR.next(placeName(next))
              ) : (
                <>
                  Next: <span {...portalLangProps(portalLanguage)}>{placeName(next)}</span>
                </>
              )}
            </Button>
          )}
        </div>
      )}
    </section>
  );

  const gridClass =
    'grid min-w-0 gap-4 px-3 py-4 sm:gap-6 sm:px-6 sm:py-6 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-10';

  const sidebar = (
    <div data-testid="editor-steps" className="flex min-w-0 flex-col gap-2">
      <div className="lg:hidden">
        <DeferredMenu
          label={EDITOR.steps}
          trigger={
            <Button className="w-full justify-between" data-testid="step-menu">
              <span className="truncate">
                {isStep(place) ? (
                  <>
                    {EDITOR.stepOf(stepIndex + 1, visibleSteps.length)}:{' '}
                    <span {...portalLangProps(portalLanguage)}>{placeName(place)}</span>
                  </>
                ) : (
                  <span {...portalLangProps(portalLanguage)}>{placeName(place)}</span>
                )}
              </span>
              <span aria-hidden>▾</span>
            </Button>
          }
          onAction={(key) => onPlaceChange(key as EditorPlace)}
          items={places.map((key) => ({
            id: key,
            textValue: placeName(key),
            content: (
              <span className="flex min-w-0 flex-col py-1">
                <span {...portalLangProps(portalLanguage)} className={key === place ? 'font-semibold' : undefined}>
                  {placeName(key)}
                </span>
                <span className="text-meta text-muted">
                  {isStep(key) ? status[key].summary : key === 'check' ? checkSummary : costingLine}
                </span>
              </span>
            ),
          }))}
        />
      </div>
      <div className="flex flex-col gap-1 max-lg:hidden">
        <WizardStepList aria-label={EDITOR.steps} className="flex flex-col gap-1">
          {visibleSteps.map((step) => {
            const isStepActive = !tool && place === step.key;
            return (
              <WizardStep
                key={step.key}
                id={step.key}
                aria-describedby={`${ids}-${step.key}-status`}
                className={`group flex min-h-11 cursor-pointer items-start gap-3 rounded-button px-3 py-2 text-left outline-hidden data-hovered:bg-wash ${
                  isStepActive ? 'bg-raised' : ''
                } data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus`}
              >
                {({ isCompleted, stepNumber }) => (
                  <>
                    <span
                      aria-hidden
                      className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full font-mono text-meta ${
                        isStepActive ? 'bg-btn-bg text-btn-text' : 'bg-wash'
                      } ${isCompleted && !isStepActive ? 'text-accent' : ''}`}
                    >
                      {isCompleted ? <Check className="size-4" strokeWidth={3} /> : stepNumber}
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span
                        data-step-name
                        {...portalLangProps(portalLanguage)}
                        className={`text-label ${isStepActive ? 'font-semibold' : ''}`}
                      >
                        {placeName(step.key)}
                      </span>
                      <span id={`${ids}-${step.key}-status`} aria-hidden className="text-meta text-muted">
                        {status[step.key].summary}
                      </span>
                    </span>
                  </>
                )}
              </WizardStep>
            );
          })}
        </WizardStepList>
        <div className="mt-2 flex flex-col gap-1">
          {places
            .filter((key) => !isStep(key))
            .map((key) => (
              <button
                key={key}
                type="button"
                aria-current={!tool && key === place ? 'step' : undefined}
                onClick={() => onPlaceChange(key)}
                className={placeButton}
              >
                <span {...portalLangProps(portalLanguage)} className="text-label">
                  {placeName(key)}
                </span>
                <span className="text-meta font-normal text-muted">{key === 'check' ? checkSummary : costingLine}</span>
              </button>
            ))}
        </div>
      </div>
    </div>
  );

  return (
    <div data-testid="editor-frame" className="flex min-w-0 flex-col bg-bg font-display text-body text-text">
      <div
        data-testid="editor-bar"
        className="sticky top-0 z-20 flex min-h-14 items-center gap-2 bg-surface px-2 sm:gap-3 sm:px-6 lg:min-h-16"
      >
        <Button variant="quiet" size="small" onPress={onBack} aria-label={EDITOR.back}>
          <ArrowLeft aria-hidden className="size-5" />
          <span aria-hidden className="max-lg:hidden">
            {EDITOR.back}
          </span>
        </Button>
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="truncate text-body leading-snug font-bold">{packName}</h1>
          <p className="truncate text-meta text-muted">
            <span className="font-mono">{styleCode}</span>
            <span aria-hidden> · </span>
            <span role="status" aria-live="polite">
              {stateWords}
            </span>
            <span data-testid="undo-status" role="status" aria-live="polite">
              {undoStatus ? ` · ${undoStatus}` : ''}
            </span>
          </p>
        </div>
        {barTools}
        <DeferredMenu
          label={`${EDITOR.more} for ${packName}`}
          trigger={
            <Button size="small" variant="quiet">
              {EDITOR.more}
            </Button>
          }
          disabledKeys={more.filter((action) => action.isDisabled).map((action) => action.key)}
          onAction={(key) => onMoreAction(String(key))}
          items={more.map((action) => ({ id: action.key, textValue: action.label, content: action.label }))}
        />
        {!isReadOnly && (
          <Button variant="primary" size="small" onPress={onSave} isDisabled={saveState === 'saving' || hasConflict}>
            {saveLabel}
          </Button>
        )}
      </div>

      {notices}

      {isStep(place) && !tool ? (
        <Wizard
          selectedKey={place}
          onSelectionChange={(key: Key) => {
            if (isStep(key as EditorPlace)) onPlaceChange(key as StepKey);
          }}
          allowsSelectingIncompleteSteps
          completedKeys={completedSteps(status, visibleKeys)}
          orientation="vertical"
          className={gridClass}
        >
          {sidebar}
          <div className="min-w-0">
            <WizardPanels>
              {visibleSteps.map((step) => (
                <WizardPanel key={step.key} id={step.key} className="outline-hidden">
                  {step.key === place && content}
                </WizardPanel>
              ))}
            </WizardPanels>
          </div>
        </Wizard>
      ) : (
        <div className={gridClass}>
          <Wizard
            selectedKey={null}
            onSelectionChange={(key: Key) => {
              if (isStep(key as EditorPlace)) onPlaceChange(key as StepKey);
            }}
            allowsSelectingIncompleteSteps
            completedKeys={completedSteps(status, visibleKeys)}
            orientation="vertical"
            className="min-w-0"
          >
            {sidebar}
            {/* Keeps React Aria WizardStep aria-controls IDs valid while Check and send, Costing, or a tool is shown. */}
            <div hidden>
              <WizardPanels>
                {visibleSteps.map((step) => (
                  <WizardPanel key={step.key} id={step.key} />
                ))}
              </WizardPanels>
            </div>
          </Wizard>
          <div className="min-w-0">{content}</div>
        </div>
      )}
    </div>
  );
}
