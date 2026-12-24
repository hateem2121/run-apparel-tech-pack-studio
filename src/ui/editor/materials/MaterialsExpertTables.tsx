import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import { type ClipboardEvent, useMemo, useState } from 'react';
import { validateMaterialFiberComposition } from '../../../domain/manufacturingEngine';
import {
  type BomConsumptionUnit,
  type BomEntry,
  createUserTraceableNumber,
  createUserTraceableString,
  type MaterialSpec,
  type TechPackProject,
} from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { DecimalCellInput } from '../../components/DecimalField';
import { ScrollableRegion } from '../../components/ScrollableRegion';
import { StatusMessage } from '../../components/StatusMessage';
import { MATERIALS_STEP } from '../../copy/terms';
import {
  applyPartUnit,
  type MaterialPasteColumn,
  needsPartUnitConfirm,
  type PartPasteColumn,
  pasteMaterialsFromGrid,
  pastePartsFromGrid,
  setPartAmount,
  setPartWaste,
  UNIT_SELECT_LABELS,
  updateMaterial,
  updateMaterialCode,
  updatePart,
} from './materialChanges';

const features = tableFeatures({});
const matCol = createColumnHelper<typeof features, MaterialSpec>();
const partCol = createColumnHelper<typeof features, BomEntry>();
const now = () => new Date().toISOString();

const cellInput =
  'min-h-11 w-full min-w-0 rounded-button border border-line-control bg-raised px-3 text-label text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus';

const cellNumberInput =
  'min-h-11 w-full min-w-[72px] rounded-button border border-line-control bg-raised px-3 text-right font-mono text-label text-text tabular-nums outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus';

export type MaterialsExpertTablesProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onAddMaterial(): void;
  onEditMaterial(mat: MaterialSpec): void;
  onAddPart(): void;
  onEditPart(part: BomEntry): void;
  onOpenSizeAmounts(part: BomEntry): void;
  onRequestUnitChange(part: BomEntry, nextUnit: BomConsumptionUnit): void;
  onRequestRemovePart(part: BomEntry): void;
};

export function MaterialsExpertTables({
  project,
  isReadOnly,
  actorId,
  onChange,
  onAddMaterial,
  onEditMaterial,
  onAddPart,
  onEditPart,
  onOpenSizeAmounts,
  onRequestUnitChange,
  onRequestRemovePart,
}: MaterialsExpertTablesProps) {
  const materials = project.materials ?? [];
  const parts = project.bomEntries;
  const [status, setStatus] = useState('');

  const matColumns = useMemo(() => [matCol.display({ id: 'code', header: 'Code' })], []);
  const matTable = useTable({ features, columns: matColumns, data: materials });
  const matRows = matTable.getRowModel().rows.map((r) => r.original);

  const partColumns = useMemo(() => [partCol.display({ id: 'code', header: 'Code' })], []);
  const partTable = useTable({ features, columns: partColumns, data: parts });
  const partRows = partTable.getRowModel().rows.map((r) => r.original);

  const handleMaterialPaste = (event: ClipboardEvent<HTMLInputElement>, rowIndex: number, col: MaterialPasteColumn) => {
    if (isReadOnly) return;
    const text = event.clipboardData.getData('text/plain');
    if (!text.includes('\t') && !text.includes('\n')) return;
    event.preventDefault();
    const res = pasteMaterialsFromGrid(project, rowIndex, col, text, actorId, now());
    if (res.changed > 0) {
      onChange(res.project);
      setStatus(`Pasted ${res.changed} material ${res.changed === 1 ? 'cell' : 'cells'}.`);
    }
  };

  const handlePartPaste = (event: ClipboardEvent<HTMLInputElement>, rowIndex: number, col: PartPasteColumn) => {
    if (isReadOnly) return;
    const text = event.clipboardData.getData('text/plain');
    if (!text.includes('\t') && !text.includes('\n')) return;
    event.preventDefault();
    const res = pastePartsFromGrid(project, rowIndex, col, text, actorId, now());
    if (res.changed > 0) {
      onChange(res.project);
      setStatus(`Pasted ${res.changed} part ${res.changed === 1 ? 'cell' : 'cells'}.`);
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <section
        aria-labelledby="expert-materials-heading"
        className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h3 id="expert-materials-heading" className="text-body font-bold">
              {MATERIALS_STEP.materialsTitle} ({materials.length})
            </h3>
            <p className="text-label text-muted">{MATERIALS_STEP.excelPasteHelp}</p>
          </div>
          {!isReadOnly && (
            <Button size="small" onPress={onAddMaterial}>
              {MATERIALS_STEP.addMaterial}
            </Button>
          )}
        </div>

        {matRows.length === 0 ? (
          <p className="text-label text-muted">{MATERIALS_STEP.noMaterials}</p>
        ) : (
          <ScrollableRegion aria-label="Materials table" showScrollHint data-testid="materials-expert-table">
            <table className="w-full border-collapse text-left text-label" aria-label="Materials table">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th
                    scope="col"
                    data-sticky-col=""
                    className="sticky left-0 z-10 min-w-28 border-r border-line bg-surface px-2 py-2 font-semibold"
                  >
                    Code
                  </th>
                  <th scope="col" className="min-w-44 px-2 py-2 font-semibold">
                    Material name
                  </th>
                  <th scope="col" className="min-w-24 px-2 py-2 font-semibold">
                    Weight
                  </th>
                  <th scope="col" className="min-w-24 px-2 py-2 font-semibold">
                    Width
                  </th>
                  <th scope="col" className="min-w-28 px-2 py-2 font-semibold">
                    Fibre mix
                  </th>
                  <th scope="col" className="min-w-28 whitespace-nowrap px-2 py-2 font-semibold">
                    Details
                  </th>
                </tr>
              </thead>
              <tbody>
                {matRows.map((mat, rowIndex) => {
                  const check = validateMaterialFiberComposition(mat);
                  const fibreText =
                    check.status === 'empty_draft'
                      ? 'Not entered'
                      : `${check.totalPercentage}%${check.status === 'valid_complete_100' ? ' · ready' : ' · aim for 100%'}`;
                  return (
                    <tr key={mat.id} className="border-b border-line">
                      <td className="sticky left-0 z-10 border-r border-line bg-surface px-2 py-2">
                        <input
                          type="text"
                          disabled={isReadOnly}
                          aria-label={`Material code for ${mat.materialCode}`}
                          value={mat.materialCode}
                          onPaste={(e) => handleMaterialPaste(e, rowIndex, 'materialCode')}
                          onChange={(e) => onChange(updateMaterialCode(project, mat.id, e.target.value, now()))}
                          className={`${cellInput} font-mono`}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="text"
                          disabled={isReadOnly}
                          aria-label={`Material name for ${mat.materialCode}`}
                          value={mat.materialName}
                          onPaste={(e) => handleMaterialPaste(e, rowIndex, 'materialName')}
                          onChange={(e) =>
                            onChange(
                              updateMaterial(
                                project,
                                mat.id,
                                (m) => ({ ...m, materialName: e.target.value }),
                                now(),
                                actorId,
                              ),
                            )
                          }
                          className={cellInput}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <DecimalCellInput
                          disabled={isReadOnly}
                          ariaLabel={`Weight for ${mat.materialCode}`}
                          value={mat.weightSpec.value}
                          onPaste={(e) => handleMaterialPaste(e, rowIndex, 'weightSpec')}
                          onCommit={(val) =>
                            onChange(
                              updateMaterial(
                                project,
                                mat.id,
                                (m) => ({ ...m, weightSpec: createUserTraceableNumber(val, actorId, now()) }),
                                now(),
                                actorId,
                              ),
                            )
                          }
                          className={cellNumberInput}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <DecimalCellInput
                          disabled={isReadOnly}
                          ariaLabel={`Width for ${mat.materialCode}`}
                          value={mat.usableWidth.value}
                          onPaste={(e) => handleMaterialPaste(e, rowIndex, 'usableWidth')}
                          onCommit={(val) =>
                            onChange(
                              updateMaterial(
                                project,
                                mat.id,
                                (m) => ({ ...m, usableWidth: createUserTraceableNumber(val, actorId, now()) }),
                                now(),
                                actorId,
                              ),
                            )
                          }
                          className={cellNumberInput}
                        />
                      </td>
                      <td className="px-2 py-2 text-label text-muted">{fibreText}</td>
                      <td className="whitespace-nowrap px-2 py-2">
                        <Button
                          size="small"
                          variant="quiet"
                          className="whitespace-nowrap"
                          onPress={() => onEditMaterial(mat)}
                        >
                          {MATERIALS_STEP.edit(mat.materialCode)}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollableRegion>
        )}
      </section>

      <section
        aria-labelledby="expert-parts-heading"
        className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h3 id="expert-parts-heading" className="text-body font-bold">
              {MATERIALS_STEP.partsTitle} ({parts.length})
            </h3>
            <p className="text-label text-muted">{MATERIALS_STEP.excelPasteHelp}</p>
          </div>
          {!isReadOnly && (
            <Button size="small" onPress={onAddPart}>
              {MATERIALS_STEP.addPart}
            </Button>
          )}
        </div>

        {partRows.length === 0 ? (
          <p className="text-label text-muted">{MATERIALS_STEP.noParts}</p>
        ) : (
          <ScrollableRegion aria-label="Parts (BOM) table" showScrollHint data-testid="parts-expert-table">
            <table className="w-full border-collapse text-left text-label" aria-label="Parts (BOM) table">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th
                    scope="col"
                    data-sticky-col=""
                    className="sticky left-0 z-10 min-w-28 border-r border-line bg-surface px-2 py-2 font-semibold"
                  >
                    Part code
                  </th>
                  <th scope="col" className="min-w-40 px-2 py-2 font-semibold">
                    Part name
                  </th>
                  <th scope="col" className="min-w-36 px-2 py-2 font-semibold">
                    Where it goes
                  </th>
                  <th scope="col" className="min-w-40 px-2 py-2 font-semibold">
                    What it is made of
                  </th>
                  <th scope="col" className="min-w-36 px-2 py-2 font-semibold">
                    Material
                  </th>
                  <th scope="col" className="min-w-24 px-2 py-2 font-semibold">
                    Weight
                  </th>
                  <th scope="col" className="min-w-24 px-2 py-2 font-semibold">
                    Amount
                  </th>
                  <th scope="col" className="min-w-28 px-2 py-2 font-semibold">
                    Unit
                  </th>
                  <th scope="col" className="min-w-24 px-2 py-2 font-semibold">
                    Waste %
                  </th>
                  <th scope="col" className="min-w-44 px-2 py-2 font-semibold">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {partRows.map((part, rowIndex) => {
                  return (
                    <tr key={part.id} className="border-b border-line">
                      <td className="sticky left-0 z-10 border-r border-line bg-surface px-2 py-2">
                        <input
                          type="text"
                          disabled={isReadOnly}
                          aria-label={`Part code for row ${rowIndex + 1}`}
                          value={part.partCode}
                          onPaste={(e) => handlePartPaste(e, rowIndex, 'partCode')}
                          onChange={(e) =>
                            onChange(updatePart(project, part.id, (p) => ({ ...p, partCode: e.target.value }), now()))
                          }
                          className={`${cellInput} font-mono`}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="text"
                          disabled={isReadOnly}
                          aria-label={`Part name for ${part.partCode}`}
                          value={part.componentName}
                          onPaste={(e) => handlePartPaste(e, rowIndex, 'componentName')}
                          onChange={(e) =>
                            onChange(
                              updatePart(project, part.id, (p) => ({ ...p, componentName: e.target.value }), now()),
                            )
                          }
                          className={cellInput}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="text"
                          disabled={isReadOnly}
                          aria-label={`Where ${part.partCode} goes`}
                          value={part.placement}
                          onPaste={(e) => handlePartPaste(e, rowIndex, 'placement')}
                          onChange={(e) =>
                            onChange(updatePart(project, part.id, (p) => ({ ...p, placement: e.target.value }), now()))
                          }
                          className={cellInput}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="text"
                          disabled={isReadOnly}
                          aria-label={`What ${part.partCode} is made of`}
                          value={part.composition.value ?? ''}
                          onPaste={(e) => handlePartPaste(e, rowIndex, 'composition')}
                          onChange={(e) =>
                            onChange(
                              updatePart(
                                project,
                                part.id,
                                (p) => ({
                                  ...p,
                                  composition: createUserTraceableString(e.target.value, actorId, now()),
                                }),
                                now(),
                              ),
                            )
                          }
                          className={cellInput}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <select
                          disabled={isReadOnly}
                          aria-label={`Linked material for ${part.partCode}`}
                          value={part.materialId ?? ''}
                          onChange={(e) => {
                            const nextMat = materials.find((m) => m.id === e.target.value);
                            onChange(
                              updatePart(
                                project,
                                part.id,
                                (p) => ({
                                  ...p,
                                  materialId: nextMat?.id,
                                  materialCode: nextMat?.materialCode ?? '',
                                  verificationStatus: 'unverified',
                                }),
                                now(),
                              ),
                            );
                          }}
                          className={cellInput}
                        >
                          <option value="">No linked material</option>
                          {materials.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.materialCode} · {m.materialName}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="text"
                          disabled={isReadOnly}
                          aria-label={`Weight for ${part.partCode}`}
                          value={part.weightSpec.value ?? ''}
                          onPaste={(e) => handlePartPaste(e, rowIndex, 'weightSpec')}
                          onChange={(e) =>
                            onChange(
                              updatePart(
                                project,
                                part.id,
                                (p) => ({
                                  ...p,
                                  weightSpec: createUserTraceableString(e.target.value, actorId, now()),
                                }),
                                now(),
                              ),
                            )
                          }
                          className={cellInput}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <DecimalCellInput
                          disabled={isReadOnly}
                          ariaLabel={`Amount for ${part.partCode}`}
                          value={part.consumptionPerUnit.value ?? part.quantityPerUnit?.value ?? null}
                          onPaste={(e) => handlePartPaste(e, rowIndex, 'amount')}
                          onCommit={(val) => onChange(setPartAmount(project, part.id, val, actorId, now()))}
                          className={cellNumberInput}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <select
                          disabled={isReadOnly}
                          aria-label={`Unit for ${part.partCode}`}
                          value={part.consumptionUnit}
                          onChange={(e) => {
                            const nextUnit = e.target.value as BomConsumptionUnit;
                            if (needsPartUnitConfirm(part, nextUnit)) {
                              onRequestUnitChange(part, nextUnit);
                            } else {
                              onChange(applyPartUnit(project, part.id, nextUnit, actorId, now()));
                            }
                          }}
                          className={cellInput}
                        >
                          {Object.entries(UNIT_SELECT_LABELS).map(([id, label]) => (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-2">
                        <DecimalCellInput
                          disabled={isReadOnly}
                          ariaLabel={`Waste for ${part.partCode}`}
                          value={part.wasteAllowancePct?.value ?? null}
                          max={100}
                          onPaste={(e) => handlePartPaste(e, rowIndex, 'wastePct')}
                          onCommit={(val) => onChange(setPartWaste(project, part.id, val, actorId, now()))}
                          className={cellNumberInput}
                        />
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">
                        <div className="flex items-center gap-1">
                          <Button
                            size="small"
                            variant="quiet"
                            className="whitespace-nowrap"
                            onPress={() => onEditPart(part)}
                          >
                            {MATERIALS_STEP.edit(part.partCode)}
                          </Button>
                          <Button
                            size="small"
                            variant="quiet"
                            className="whitespace-nowrap"
                            onPress={() => onOpenSizeAmounts(part)}
                          >
                            {MATERIALS_STEP.bySize}
                          </Button>
                          {!isReadOnly && (
                            <Button
                              size="small"
                              variant="quiet"
                              className="whitespace-nowrap"
                              onPress={() => onRequestRemovePart(part)}
                            >
                              {MATERIALS_STEP.remove(part.partCode)}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollableRegion>
        )}
      </section>

      <StatusMessage message={status} tone="info" className="text-label text-muted" />
    </div>
  );
}
