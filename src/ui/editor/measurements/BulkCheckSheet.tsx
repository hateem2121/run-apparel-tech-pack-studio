import { useEffect, useState } from 'react';
import type {
  GradingMethod,
  MeasurementUnit,
  PointOfMeasure,
  VerificationMethod,
  WorkspaceRole,
} from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { CheckboxRow } from '../../components/CheckboxRow';
import { parseMeasureInput } from '../../components/measureInput';
import { Select, SelectItem } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { StatusMessage } from '../../components/StatusMessage';
import { TextField } from '../../components/TextField';
import {
  GRADING_METHOD_LABELS,
  VERIFICATION_METHOD_LABELS,
  VERIFICATION_STATUS_LABELS,
} from './measurementTableHelpers';

export type BulkCheckSheetProps = {
  isOpen: boolean;
  onOpenChange(open: boolean): void;
  rows: PointOfMeasure[];
  unit?: MeasurementUnit;
  initialSelectedIds?: string[];
  actorRole: WorkspaceRole;
  onRecordCheck(pomIds: string[], method: VerificationMethod, basis: string): string | null;
  onSetFinishedGarment(pomIds: string[]): void;
  onResetChecks(pomIds: string[]): void;
  onApplyTolerances?: (
    pomIds: string[],
    patch: { toleranceMinus?: number | null; tolerancePlus?: number | null },
  ) => void;
  onApplyGrading?: (
    pomIds: string[],
    patch: { gradingMethod?: GradingMethod; stepIncrement?: number | null },
  ) => void;
};

export function BulkCheckSheet({
  isOpen,
  onOpenChange,
  rows,
  unit,
  initialSelectedIds,
  actorRole,
  onRecordCheck,
  onSetFinishedGarment,
  onResetChecks,
  onApplyTolerances,
  onApplyGrading,
}: BulkCheckSheetProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [method, setMethod] = useState<VerificationMethod>('customer_self_check');
  const [basis, setBasis] = useState('');
  const [tolMinusText, setTolMinusText] = useState('');
  const [tolPlusText, setTolPlusText] = useState('');
  const [gradingMethod, setGradingMethod] = useState<GradingMethod>('incremental');
  const [stepText, setStepText] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedIds(initialSelectedIds ?? []);
    setTolMinusText('');
    setTolPlusText('');
    setGradingMethod('incremental');
    setStepText('');
    setFeedback(null);
  }, [isOpen, initialSelectedIds]);

  const selectedSet = new Set(selectedIds);
  const allSelected = rows.length > 0 && rows.every(r => selectedSet.has(r.id));
  const isStaff = actorRole === 'staff' || actorRole === 'admin';
  const resolvedUnit = unit ?? rows[0]?.unit ?? 'cm';
  const methodOptions: VerificationMethod[] = [
    'customer_self_check',
    'sample_garment_measure',
    'pattern_cad_check',
    'supplier_datasheet',
    ...(isStaff ? (['staff_technical_review', 'factory_pp_sample'] as const) : []),
  ];

  const toggleAll = (checked: boolean) => {
    setSelectedIds(checked ? rows.map(r => r.id) : []);
  };

  const toggleOne = (id: string, checked: boolean) => {
    setSelectedIds(prev => (checked ? [...new Set([...prev, id])] : prev.filter(x => x !== id)));
  };

  const handleApplyCheck = () => {
    const err = onRecordCheck(selectedIds, method, basis);
    if (err) {
      setFeedback({ tone: 'error', text: err });
    } else {
      setFeedback({
        tone: 'ok',
        text: `Checked ${selectedIds.length} ${selectedIds.length === 1 ? 'measurement' : 'measurements'}. Save the pack to keep it.`,
      });
    }
  };

  const handleApplyTolerances = () => {
    if (!onApplyTolerances || selectedIds.length === 0) return;
    const hasMinus = tolMinusText.trim() !== '';
    const hasPlus = tolPlusText.trim() !== '';
    if (!hasMinus && !hasPlus) {
      setFeedback({ tone: 'error', text: 'Enter a smaller (−) or larger (+) tolerance to apply.' });
      return;
    }
    const patch: { toleranceMinus?: number | null; tolerancePlus?: number | null } = {};
    if (hasMinus) {
      const parsed = parseMeasureInput(tolMinusText, true);
      if ('error' in parsed) {
        setFeedback({ tone: 'error', text: `Smaller by (−): ${parsed.error}` });
        return;
      }
      patch.toleranceMinus = parsed.value;
    }
    if (hasPlus) {
      const parsed = parseMeasureInput(tolPlusText, false);
      if ('error' in parsed) {
        setFeedback({ tone: 'error', text: `Larger by (+): ${parsed.error}` });
        return;
      }
      patch.tolerancePlus = parsed.value;
    }
    onApplyTolerances(selectedIds, patch);
    setFeedback({
      tone: 'ok',
      text: `Updated tolerances on ${selectedIds.length} ${selectedIds.length === 1 ? 'measurement' : 'measurements'}.`,
    });
  };

  const handleApplyGrading = () => {
    if (!onApplyGrading || selectedIds.length === 0) return;
    const patch: { gradingMethod?: GradingMethod; stepIncrement?: number | null } = { gradingMethod };
    if (gradingMethod !== 'manual' && gradingMethod !== 'not_applicable') {
      const parsed = parseMeasureInput(stepText, true);
      if ('error' in parsed) {
        setFeedback({ tone: 'error', text: `Step (+/-): ${parsed.error}` });
        return;
      }
      patch.stepIncrement = parsed.value;
    }
    onApplyGrading(selectedIds, patch);
    setFeedback({
      tone: 'ok',
      text: `Updated grading on ${selectedIds.length} ${selectedIds.length === 1 ? 'measurement' : 'measurements'}.`,
    });
  };

  return (
    <Sheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title="Bulk check measurements"
      width="wide"
    >
      <div className="flex flex-col gap-5">
        <p className="text-[15px] text-muted">
          Select measurements below, then record checks, apply shared tolerances, or set a uniform grading rule and step.
        </p>

        <StatusMessage
          message={feedback?.text ?? null}
          tone={feedback?.tone === 'error' ? 'error' : 'success'}
          className={`rounded-card bg-wash p-3 text-[15px] ${
            feedback?.tone === 'ok' ? 'text-text' : 'text-danger'
          }`}
        />

        <div className="flex flex-col gap-2 rounded-card bg-surface p-4">
          <CheckboxRow
            label={`Select all (${rows.length})`}
            isSelected={allSelected}
            onChange={toggleAll}
          />
          <div className="flex max-h-56 flex-col gap-1 overflow-y-auto pt-1">
            {rows.map(pom => (
              <CheckboxRow
                key={pom.id}
                label={`${pom.pomCode} · ${pom.name}`}
                description={VERIFICATION_STATUS_LABELS[pom.baseSizeValue.verificationStatus]}
                isSelected={selectedSet.has(pom.id)}
                onChange={checked => toggleOne(pom.id, checked)}
              />
            ))}
          </div>
        </div>

        {onApplyTolerances && (
          <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
            <h3 className="m-0 text-[16px] font-semibold text-text">Tolerances ({resolvedUnit})</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                label="Smaller by (−)"
                inputMode="decimal"
                placeholder="e.g. 0.5"
                value={tolMinusText}
                onChange={setTolMinusText}
              />
              <TextField
                label="Larger by (+)"
                inputMode="decimal"
                placeholder="e.g. 0.5"
                value={tolPlusText}
                onChange={setTolPlusText}
              />
            </div>
            <div>
              <Button size="small" isDisabled={selectedIds.length === 0} onPress={handleApplyTolerances}>
                Apply tolerances ({selectedIds.length})
              </Button>
            </div>
          </div>
        )}

        {onApplyGrading && (
          <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
            <h3 className="m-0 text-[16px] font-semibold text-text">Grading rule & step</h3>
            <Select
              label="Grading rule"
              value={gradingMethod}
              onChange={key => {
                if (key !== null) setGradingMethod(String(key) as GradingMethod);
              }}
            >
              {(Object.entries(GRADING_METHOD_LABELS) as Array<[GradingMethod, string]>).map(([val, text]) => (
                <SelectItem key={val} id={val}>
                  {text}
                </SelectItem>
              ))}
            </Select>
            {gradingMethod !== 'manual' && gradingMethod !== 'not_applicable' && (
              <TextField
                label={`Step (+/-) (${resolvedUnit})`}
                inputMode="decimal"
                placeholder="e.g. 1.5"
                value={stepText}
                onChange={setStepText}
              />
            )}
            <div>
              <Button size="small" isDisabled={selectedIds.length === 0} onPress={handleApplyGrading}>
                Apply grading ({selectedIds.length})
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
          <h3 className="m-0 text-[16px] font-semibold text-text">Verification check</h3>
          <Select
            label="How did you check them?"
            value={method}
            onChange={key => {
              if (key !== null) setMethod(String(key) as VerificationMethod);
            }}
          >
            {methodOptions.map(opt => (
              <SelectItem key={opt} id={opt}>
                {VERIFICATION_METHOD_LABELS[opt]}
              </SelectItem>
            ))}
          </Select>

          <TextField
            label="Check note or sample reference"
            placeholder="e.g. Measured proto sample #1"
            value={basis}
            onChange={setBasis}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap gap-2">
            <Button isDisabled={selectedIds.length === 0} onPress={handleApplyCheck}>
              Record check ({selectedIds.length})
            </Button>
            <Button
              variant="quiet"
              isDisabled={selectedIds.length === 0}
              onPress={() => {
                onSetFinishedGarment(selectedIds);
                setFeedback({
                  tone: 'ok',
                  text: `Set ${selectedIds.length} rows to finished garment.`,
                });
              }}
            >
              Set finished garment
            </Button>
            <Button
              variant="quiet"
              isDisabled={selectedIds.length === 0}
              onPress={() => {
                onResetChecks(selectedIds);
                setFeedback({ tone: 'ok', text: `Reset checks on ${selectedIds.length} rows.` });
              }}
            >
              Reset check
            </Button>
          </div>
          <Button variant="primary" onPress={() => onOpenChange(false)}>
            Done
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
