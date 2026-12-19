import { useEffect, useState } from 'react';
import type { PointOfMeasure, VerificationMethod, WorkspaceRole } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { CheckboxRow } from '../../components/CheckboxRow';
import { Select, SelectItem } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { StatusMessage } from '../../components/StatusMessage';
import { TextField } from '../../components/TextField';
import {
  VERIFICATION_METHOD_LABELS,
  VERIFICATION_STATUS_LABELS,
} from './measurementTableHelpers';

export type BulkCheckSheetProps = {
  isOpen: boolean;
  onOpenChange(open: boolean): void;
  rows: PointOfMeasure[];
  initialSelectedIds?: string[];
  actorRole: WorkspaceRole;
  onRecordCheck(pomIds: string[], method: VerificationMethod, basis: string): string | null;
  onSetFinishedGarment(pomIds: string[]): void;
  onResetChecks(pomIds: string[]): void;
};

export function BulkCheckSheet({
  isOpen,
  onOpenChange,
  rows,
  initialSelectedIds,
  actorRole,
  onRecordCheck,
  onSetFinishedGarment,
  onResetChecks,
}: BulkCheckSheetProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [method, setMethod] = useState<VerificationMethod>('customer_self_check');
  const [basis, setBasis] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedIds(initialSelectedIds ?? []);
    setFeedback(null);
  }, [isOpen, initialSelectedIds]);

  const selectedSet = new Set(selectedIds);
  const allSelected = rows.length > 0 && rows.every(r => selectedSet.has(r.id));
  const isStaff = actorRole === 'staff' || actorRole === 'admin';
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

  return (
    <Sheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title="Bulk check measurements"
      width="wide"
    >
      <div className="flex flex-col gap-5">
        <p className="text-[15px] text-muted">
          Tick the measurements you have checked, say how you checked them, then record the check.
        </p>

        <StatusMessage
          message={feedback?.text ?? null}
          tone={feedback?.tone === 'error' ? 'error' : 'success'}
          className={`rounded-card bg-wash p-3 text-[15px] ${
            feedback?.tone === 'ok' ? 'text-text' : 'text-danger'
          }`}
        />

        <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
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

        <div className="flex flex-col gap-2 rounded-card bg-surface p-4">
          <CheckboxRow
            label={`Select all (${rows.length})`}
            isSelected={allSelected}
            onChange={toggleAll}
          />
          <div className="flex max-h-64 flex-col gap-1 overflow-y-auto pt-1">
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
