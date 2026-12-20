import { useMemo, useState } from 'react';
import { applicableSizeCodes, complianceFindings, isTextileMaterial } from '../../../domain/complianceEngine';
import {
  ChildSafetySchema,
  MaterialComplianceSchema,
  PFAS_STATUS_LABELS,
  PfasStatusSchema,
  RslStatusSchema,
  TARGET_MARKET_LABELS,
  TargetMarketSchema,
} from '../../../domain/complianceSchemas';
import { COUNTRY_NAMES } from '../../../domain/labelSheetEngine';
import { buildPassportData } from '../../../domain/passportEngine';
import type { TechPackProject } from '../../../domain/schemas';
import { downloadBlob } from '../../../services/browserDownload';
import { Button } from '../../components/Button';
import { CheckboxGroup, CheckboxRow } from '../../components/CheckboxRow';
import { Select, SelectItem } from '../../components/Select';
import { StatusChip } from '../../components/StatusChip';
import { TechnicalDetailsDisclosure } from '../../components/TechnicalDetailsDisclosure';
import { TextField } from '../../components/TextField';
import { MARKETS_STEP } from '../../copy/terms';
import { MaterialComplianceSheet } from './MaterialComplianceSheet';
import {
  addProductionOrder,
  readProfile,
  removeProductionOrder,
  requiredMarketRecords,
  setGarmentWeight,
  toggleMarket,
  updateMaterialCompliance,
  updateProductionOrder,
} from './marketChanges';
import { PassportSheet } from './PassportSheet';

export type MarketsStepProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  isRunApparelPack?: boolean;
  onChange(next: TechPackProject): void;
};

const now = () => new Date().toISOString();
const COUNTRY_OPTIONS = Object.entries(COUNTRY_NAMES).toSorted((a, b) => a[1].localeCompare(b[1]));

/**
 * Step 6, Markets and rules (Plan 3, Task 8).
 * Pick where the style will be sold, then fill only the records those markets
 * ask for — one group per material, each explaining why in one plain line.
 * Every box updates immediately on change so Cmd/Ctrl+S saves without blur.
 */
export function MarketsStep({ project, isReadOnly, isRunApparelPack = false, onChange }: MarketsStepProps) {
  const [weightDrafts, setWeightDrafts] = useState<Record<string, string>>({});
  const [editingMaterialId, setEditingMaterialId] = useState<string | null>(null);
  const [passportOpen, setPassportOpen] = useState(false);
  const [showSupplierNames, setShowSupplierNames] = useState(!isRunApparelPack);

  const profile = readProfile(project);
  const req = useMemo(() => requiredMarketRecords(project), [project]);
  const sizes = useMemo(() => applicableSizeCodes(project), [project]);
  const materials = project.materials ?? [];
  const findings = useMemo(() => complianceFindings(project), [project]);
  const passport = useMemo(
    () => (req.needsEuPassport ? buildPassportData(project, undefined, { showSupplierNames }) : null),
    [project, req.needsEuPassport, showSupplierNames],
  );
  const editingMaterial = materials.find((m) => m.id === editingMaterialId) ?? null;

  return (
    <div className="flex flex-col gap-8" data-testid="markets-step">
      {/* 1. Where will you sell it? */}
      <section aria-labelledby="markets-where-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
        <div className="flex flex-col gap-1">
          <h3 id="markets-where-title" className="text-body font-bold">
            {MARKETS_STEP.whereTitle}
          </h3>
          <p className="text-label text-muted">{MARKETS_STEP.whereHelp}</p>
        </div>

        <CheckboxGroup legend={MARKETS_STEP.whereTitle} hideLegend className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {TargetMarketSchema.options.map((market) => (
            <CheckboxRow
              key={market}
              label={TARGET_MARKET_LABELS[market]}
              isSelected={profile.targetMarkets.includes(market)}
              isDisabled={isReadOnly}
              onChange={(selected) => onChange(toggleMarket(project, market, selected, now()))}
            />
          ))}
        </CheckboxGroup>

        {profile.targetMarkets.includes('CUSTOM') && (
          <TextField
            label="Which other country or region?"
            placeholder="e.g. Brazil, South Korea, South Africa"
            value={profile.customMarketLabel ?? ''}
            maxLength={120}
            isReadOnly={isReadOnly}
            onChange={(customMarketLabel) =>
              onChange({
                ...project,
                compliance: { ...profile, customMarketLabel },
                updatedAt: now(),
              })
            }
          />
        )}

        {!req.hasAnyMarket && <p className="text-label text-muted">{MARKETS_STEP.noMarkets}</p>}

        <div className="pt-2">
          <CheckboxRow
            label="This garment is for children under 14"
            description="Only tick this for youth or kids’ styles so RUN APPAREL can apply drawstring and child-safety checks."
            isSelected={Boolean(profile.childSafety?.isChildrensProduct)}
            isDisabled={isReadOnly}
            onChange={(isChildrensProduct) =>
              onChange({
                ...project,
                compliance: {
                  ...profile,
                  childSafety: ChildSafetySchema.parse({
                    ...(profile.childSafety ?? {}),
                    isChildrensProduct,
                  }),
                },
                updatedAt: now(),
              })
            }
          />
        </div>
      </section>

      {/* Detailed market compliance records tucked into progressive disclosure so customers start with 2 simple questions */}
      {req.hasAnyMarket && (
        <TechnicalDetailsDisclosure
          title="Detailed market & compliance records (optional — RUN APPAREL can help complete these)"
          hint="Garment weights per size, chemical / PFAS declarations, mill certificates, production batch numbers, and EU Digital Product Passport."
        >
          {/* 2. Garment weights per size (shown only when EU, US, UK or CA chosen) */}
          {req.needsWeights && (
            <section
              aria-labelledby="markets-weights-title"
              className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
            >
              <div className="flex flex-col gap-1">
                <h3 id="markets-weights-title" className="text-body font-bold">
                  {MARKETS_STEP.weightsTitle}
                </h3>
                <p className="text-label text-muted">{MARKETS_STEP.weightsWhy}</p>
              </div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                {sizes.map((code) => {
                  const saved = profile.garmentWeightsGrams[code];
                  const value = code in weightDrafts ? weightDrafts[code] : saved === undefined ? '' : String(saved);
                  return (
                    <TextField
                      key={code}
                      label={`Size ${code}`}
                      inputMode="decimal"
                      placeholder="g"
                      value={value}
                      isReadOnly={isReadOnly}
                      onChange={(raw) => {
                        setWeightDrafts((prev) => ({ ...prev, [code]: raw }));
                        onChange(setGarmentWeight(project, code, raw, now()));
                      }}
                      onBlur={() =>
                        setWeightDrafts((prev) => {
                          const next = { ...prev };
                          delete next[code];
                          return next;
                        })
                      }
                    />
                  );
                })}
              </div>
            </section>
          )}

          {/* 3. One group per material (shown when any market chosen) */}
          {req.hasAnyMarket && (
            <section
              aria-labelledby="markets-materials-title"
              className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
            >
              <div className="flex flex-col gap-1">
                <h3 id="markets-materials-title" className="text-body font-bold">
                  {MARKETS_STEP.materialsTitle} ({materials.length})
                </h3>
                <p className="text-label text-muted">{req.needsPfas ? MARKETS_STEP.pfasWhy : MARKETS_STEP.rslWhy}</p>
              </div>

              {materials.length === 0 ? (
                <p className="text-label text-muted">{MARKETS_STEP.noMaterials}</p>
              ) : (
                <div className="flex flex-col gap-4">
                  {materials.map((material) => {
                    const record = material.compliance ?? MaterialComplianceSchema.parse({});
                    const textile = isTextileMaterial(material);
                    const hasCotton = material.compositionFibers.some((f) => /cotton/i.test(f.fiberName));
                    return (
                      <article key={material.id} className="flex flex-col gap-4 rounded-card bg-raised p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-body font-bold">
                            <span className="font-mono">{material.materialCode}</span> · {material.materialName}
                          </h4>
                          <Button size="small" onPress={() => setEditingMaterialId(material.id)}>
                            {MARKETS_STEP.editRecords}
                          </Button>
                        </div>

                        <div className="grid gap-4 sm:grid-cols-2">
                          {req.needsPfas && textile && (
                            <Select
                              label={`PFAS status for ${material.materialCode}`}
                              description={MARKETS_STEP.pfasWhy}
                              value={record.pfasStatus}
                              isDisabled={isReadOnly}
                              onChange={(v) =>
                                v &&
                                onChange(
                                  updateMaterialCompliance(
                                    project,
                                    material.id,
                                    (r) => ({ ...r, pfasStatus: PfasStatusSchema.parse(String(v)) }),
                                    now(),
                                  ),
                                )
                              }
                            >
                              {PfasStatusSchema.options.map((opt) => (
                                <SelectItem key={opt} id={opt}>
                                  {PFAS_STATUS_LABELS[opt]}
                                </SelectItem>
                              ))}
                            </Select>
                          )}
                          {req.needsRsl && (
                            <Select
                              label={`Restricted substances for ${material.materialCode}`}
                              description={MARKETS_STEP.rslWhy}
                              value={record.rslStatus}
                              isDisabled={isReadOnly}
                              onChange={(v) =>
                                v &&
                                onChange(
                                  updateMaterialCompliance(
                                    project,
                                    material.id,
                                    (r) => ({ ...r, rslStatus: RslStatusSchema.parse(String(v)) }),
                                    now(),
                                  ),
                                )
                              }
                            >
                              <SelectItem id="not_assessed">Not checked yet</SelectItem>
                              <SelectItem id="conforms">Passes limits</SelectItem>
                              <SelectItem id="does_not_conform">Does not pass</SelectItem>
                            </Select>
                          )}
                        </div>

                        <p className="text-label text-muted">
                          {record.certificates.length} certificates · {record.testReports.length} lab reports ·{' '}
                          {record.supplyChain.length} suppliers
                          {req.needsCottonOrigin && hasCotton ? ' · Needs raw cotton origin' : ''}
                        </p>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 4. Production orders & batch numbers (shown when EU or SA chosen) */}
          {req.needsBatches && (
            <section
              aria-labelledby="markets-batches-title"
              className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h3 id="markets-batches-title" className="text-body font-bold">
                    {MARKETS_STEP.batchesTitle} ({profile.productionOrders.length})
                  </h3>
                  <p className="text-label text-muted">{MARKETS_STEP.batchesWhy}</p>
                </div>
                {!isReadOnly && (
                  <Button size="small" onPress={() => onChange(addProductionOrder(project, now()))}>
                    {MARKETS_STEP.addOrder}
                  </Button>
                )}
              </div>

              {profile.productionOrders.length === 0 ? (
                <p className="text-label text-muted">{MARKETS_STEP.noOrders}</p>
              ) : (
                <div className="flex flex-col gap-4">
                  {profile.productionOrders.map((order, idx) => (
                    <article key={order.id} className="flex flex-col gap-4 rounded-card bg-raised p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-body font-bold">Order {idx + 1}</h4>
                        {!isReadOnly && (
                          <Button
                            size="small"
                            variant="quiet"
                            onPress={() => onChange(removeProductionOrder(project, order.id, now()))}
                          >
                            Remove
                          </Button>
                        )}
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        <TextField
                          label="Order reference"
                          value={order.orderReference}
                          maxLength={60}
                          isReadOnly={isReadOnly}
                          onChange={(orderReference) =>
                            onChange(updateProductionOrder(project, order.id, { orderReference }, now()))
                          }
                        />
                        <TextField
                          label="Batch or lot number"
                          value={order.batchOrLotNumber}
                          maxLength={60}
                          isReadOnly={isReadOnly}
                          onChange={(batchOrLotNumber) =>
                            onChange(updateProductionOrder(project, order.id, { batchOrLotNumber }, now()))
                          }
                        />
                        <TextField
                          label="Quantity"
                          inputMode="numeric"
                          value={order.quantity === null ? '' : String(order.quantity)}
                          maxLength={9}
                          isReadOnly={isReadOnly}
                          onChange={(raw) => {
                            const qty = Number.parseInt(raw, 10);
                            onChange(
                              updateProductionOrder(
                                project,
                                order.id,
                                { quantity: Number.isFinite(qty) && qty >= 0 ? qty : null },
                                now(),
                              ),
                            );
                          }}
                        />
                        <TextField
                          label="Factory"
                          value={order.factoryName}
                          maxLength={140}
                          isReadOnly={isReadOnly}
                          onChange={(factoryName) =>
                            onChange(updateProductionOrder(project, order.id, { factoryName }, now()))
                          }
                        />
                        <Select
                          label="Factory country"
                          value={order.factoryCountryCode || 'none'}
                          isDisabled={isReadOnly}
                          onChange={(v) =>
                            onChange(
                              updateProductionOrder(
                                project,
                                order.id,
                                { factoryCountryCode: v && v !== 'none' ? String(v) : '' },
                                now(),
                              ),
                            )
                          }
                        >
                          <SelectItem id="none">Not stated</SelectItem>
                          {COUNTRY_OPTIONS.map(([code, name]) => (
                            <SelectItem key={code} id={code}>
                              {`${name} (${code})`}
                            </SelectItem>
                          ))}
                        </Select>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* 5. EU Digital Product Passport (shown only when EU chosen) */}
          {req.needsEuPassport && passport && (
            <section
              aria-labelledby="markets-passport-title"
              className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h3 id="markets-passport-title" className="text-body font-bold">
                    {MARKETS_STEP.passportTitle}
                  </h3>
                  <p className="text-label text-muted">{MARKETS_STEP.passportWhy}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="small" onPress={() => setPassportOpen(true)}>
                    {MARKETS_STEP.editPassport}
                  </Button>
                  <Button
                    size="small"
                    onPress={() => {
                      const blob = new Blob(
                        [JSON.stringify(buildPassportData(project, undefined, { showSupplierNames }), null, 2)],
                        { type: 'application/json' },
                      );
                      downloadBlob(blob, `${project.style.styleCode}-product-passport-draft.json`);
                    }}
                  >
                    {MARKETS_STEP.downloadPassport}
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-3 rounded-card bg-raised p-4">
                <CheckboxRow
                  label="Include supplier, factory and certificate-holder names"
                  description={
                    isRunApparelPack
                      ? 'Off by default on RUN APPAREL packs: keeps stage and country only.'
                      : 'On by default: names in this pack belong to your workspace.'
                  }
                  isSelected={showSupplierNames}
                  onChange={setShowSupplierNames}
                />
                <p className="text-label text-muted">
                  {passport.annexIII.e_complianceDocumentation.length} documents ·{' '}
                  {passport.annexIII.i_facilities.length} facilities · {passport.product.batches.length} batch numbers
                </p>
              </div>
            </section>
          )}
        </TechnicalDetailsDisclosure>
      )}

      {/* 6. Live checks summary */}
      {req.hasAnyMarket && (
        <section
          aria-labelledby="markets-findings-title"
          className="flex flex-col gap-3 rounded-card bg-surface p-5 sm:p-6"
        >
          <h3 id="markets-findings-title" className="text-body font-bold">
            {MARKETS_STEP.findingsTitle} ({findings.length})
          </h3>
          {findings.length === 0 ? (
            <p className="text-label text-accent">{MARKETS_STEP.allClear}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {findings.map((item) => (
                <li key={item.id} className="flex flex-col gap-1 rounded-card bg-raised p-4 text-label">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-text">{item.title}</span>
                    <StatusChip
                      tone={item.severity === 'error' ? 'error' : item.severity === 'warning' ? 'warning' : 'todo'}
                    >
                      {item.severity === 'error' ? 'Blocking' : item.severity === 'warning' ? 'Needs check' : 'Note'}
                    </StatusChip>
                  </div>
                  <p className="text-muted">{item.remediationHint}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <MaterialComplianceSheet
        project={project}
        material={editingMaterial}
        requirements={req}
        isReadOnly={isReadOnly}
        onChange={onChange}
        onClose={() => setEditingMaterialId(null)}
      />

      <PassportSheet
        project={project}
        isOpen={passportOpen}
        isReadOnly={isReadOnly}
        onChange={onChange}
        onClose={() => setPassportOpen(false)}
      />
    </div>
  );
}
