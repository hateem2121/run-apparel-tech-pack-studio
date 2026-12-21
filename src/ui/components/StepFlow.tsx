import { Check } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { type Key, Wizard, WizardPanel, WizardPanels, WizardStep, WizardStepList } from 'react-aria-components';
import { Button } from './Button';

export type FlowStep = {
  id: string;
  title: string;
  content: ReactNode;
  /** Leave out for a step with nothing to fill in. */
  isComplete?: boolean;
  /** Shown beside Next while the step is not complete, such as "Type a product name to go on." */
  whyNotComplete?: string;
  /** Optional custom label for the Next button on this step (e.g. "Send for review"). */
  nextLabel?: string;
  /** Optional test id on the Next button for this step. */
  nextTestId?: string;
  /** Hide the Back button on this step (e.g. a final receipt after saving). */
  hideBack?: boolean;
  /** Prevent jumping back to this step in the step list. */
  isDisabled?: boolean;
  /** Optional inline content rendered alongside the step heading (e.g. summary chips). */
  headerAccessory?: ReactNode;
  /** Tighten vertical spacing inside this step panel so dense tables fit above the fold. */
  compact?: boolean;
};

export type StepFlowProps = {
  /** Names the whole flow, such as "New tech pack". */
  label: string;
  steps: FlowStep[];
  finishLabel: string;
  finishTestId?: string;
  onFinish(): void;
  isFinishing?: boolean;
  /** Optional controlled step key for flows whose steps load async data. */
  selectedKey?: Key;
  onSelectionChange?(key: Key): void;
  /** Optional async gate before moving to the next step; return false to stay on the current step. */
  onBeforeNext?(fromStepId: string): boolean | Promise<boolean>;
  isAdvancing?: boolean;
  /** Something to show beside Back, such as a quiet "Cancel". */
  extraAction?: ReactNode;
};

/**
 * A few short steps, one at a time, on React Aria's Wizard. Next stays off
 * until the step is complete and says why; the last step's button finishes.
 * Big screens show the step list; phones show "Step 2 of 3" instead.
 */
export function StepFlow({
  label,
  steps,
  finishLabel,
  finishTestId,
  onFinish,
  isFinishing,
  selectedKey,
  onSelectionChange,
  onBeforeNext,
  isAdvancing,
  extraAction,
}: StepFlowProps) {
  const [uncontrolled, setUncontrolled] = useState<Key>(steps[0].id);
  const current = selectedKey ?? uncontrolled;
  const setCurrent = (next: Key) => {
    if (selectedKey === undefined) setUncontrolled(next);
    onSelectionChange?.(next);
  };
  const movedByNext = useRef(false);
  const rootId = useId();
  const index = Math.max(
    0,
    steps.findIndex((step) => step.id === current),
  );
  const step = steps[index];
  const isLast = index === steps.length - 1;
  const currentComplete = step.isComplete !== false;
  const manySteps = steps.length > 3;

  // A step counts as done once it has been passed or is complete now, in order;
  // steps not reached yet stay unticked.
  const completedKeys: Key[] = [];
  for (const [i, each] of steps.entries()) {
    if (i > index || each.isComplete === false) break;
    completedKeys.push(each.id);
  }

  // After Next, focus goes to the new step's heading so a screen reader reads where you are.
  useEffect(() => {
    if (!movedByNext.current) return;
    movedByNext.current = false;
    document.getElementById(`${rootId}-${String(current)}`)?.focus();
  }, [current, rootId]);

  const handleCustomNext = async () => {
    if (!currentComplete || isAdvancing || isLast) return;
    if (onBeforeNext) {
      const ok = await onBeforeNext(step.id);
      if (!ok) return;
    }
    movedByNext.current = true;
    setCurrent(steps[index + 1].id);
  };

  return (
    <Wizard
      selectedKey={current}
      onSelectionChange={setCurrent}
      completedKeys={completedKeys}
      className="flex min-h-0 flex-1 flex-col gap-6 short:gap-2.5"
    >
      <p
        className={`shrink-0 font-mono text-meta text-muted ${manySteps ? 'md:hidden short:block' : 'sm:hidden short:block'}`}
      >
        Step {index + 1} of {steps.length}
      </p>
      <WizardStepList
        aria-label={label}
        className={`flex shrink-0 gap-2 short:hidden ${manySteps ? 'max-md:hidden flex-wrap' : 'max-sm:hidden'}`}
      >
        {steps.map((each) => (
          <WizardStep
            key={each.id}
            id={each.id}
            isDisabled={each.isDisabled}
            className="group flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-button px-2 text-label text-muted outline-hidden data-current:font-semibold data-current:text-text data-disabled:cursor-not-allowed data-hovered:text-text data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus"
          >
            {({ isCompleted, isCurrent, stepNumber }) => (
              <>
                <span
                  aria-hidden
                  className={`flex size-7 shrink-0 items-center justify-center rounded-full font-mono text-meta ${
                    isCurrent ? 'bg-btn-bg text-btn-text' : 'bg-wash'
                  } ${isCompleted && !isCurrent ? 'text-accent' : ''}`}
                >
                  {isCompleted && !isCurrent ? <Check className="size-4" strokeWidth={3} /> : stepNumber}
                </span>
                <span>{each.title}</span>
              </>
            )}
          </WizardStep>
        ))}
      </WizardStepList>

      <WizardPanels
        data-step-flow-panels
        className="-mx-1.5 min-h-0 flex-1 overflow-y-auto px-1.5 pt-0.5 pb-6 short:pb-2"
      >
        {steps.map((each) => (
          <WizardPanel
            key={each.id}
            id={each.id}
            className={`flex flex-col outline-hidden short:gap-2.5 motion-safe:animate-step-in ${
              each.compact ? 'gap-3' : 'gap-6'
            }`}
          >
            {each.headerAccessory ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                <h3
                  id={`${rootId}-${each.id}`}
                  tabIndex={-1}
                  className="font-display text-title font-bold text-text outline-hidden short:text-subhead"
                >
                  {each.title}
                </h3>
                {each.headerAccessory}
              </div>
            ) : (
              <h3
                id={`${rootId}-${each.id}`}
                tabIndex={-1}
                className="font-display text-title font-bold text-text outline-hidden short:text-subhead"
              >
                {each.title}
              </h3>
            )}
            {each.content}
          </WizardPanel>
        ))}
      </WizardPanels>

      {/* Dedicated footer sibling below the scrolling step body so Next stays anchored with zero content bleed-through. */}
      <div className="flex shrink-0 flex-col gap-3 border-t border-line bg-raised pt-3 pb-safe-8 sm:pb-8 short:gap-1.5 short:pt-2 short:pb-safe-3">
        {!currentComplete && step.whyNotComplete && (
          <p className="text-label text-muted" aria-live="polite">
            {step.whyNotComplete}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2">
            {index > 0 && !step.hideBack && (
              <Button slot="previous" isDisabled={isAdvancing || isFinishing}>
                Back
              </Button>
            )}
            {extraAction}
          </div>
          {isLast ? (
            <Button
              variant="primary"
              data-testid={finishTestId}
              isDisabled={!currentComplete || isFinishing}
              onPress={onFinish}
            >
              {finishLabel}
            </Button>
          ) : onBeforeNext ? (
            <Button
              variant="primary"
              data-testid={step.nextTestId}
              isDisabled={!currentComplete || isAdvancing}
              onPress={() => void handleCustomNext()}
            >
              {step.nextLabel ?? 'Next'}
            </Button>
          ) : (
            <Button
              slot="next"
              variant="primary"
              data-testid={step.nextTestId}
              onPress={() => {
                movedByNext.current = true;
              }}
            >
              {step.nextLabel ?? 'Next'}
            </Button>
          )}
        </div>
      </div>
    </Wizard>
  );
}
