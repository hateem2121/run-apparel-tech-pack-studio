import { Paperclip } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  certificateLabel,
  certificateState,
  isTextileMaterial,
  normalizeFiberKey,
} from '../../../domain/complianceEngine';
import {
  CERTIFICATE_SCHEME_LABELS,
  type CertificateRecord,
  CertificateSchemeSchema,
  MaterialComplianceSchema,
  PFAS_STATUS_LABELS,
  PfasStatusSchema,
  RslStatusSchema,
  SELECTABLE_CERTIFICATE_SCHEMES,
  SUPPLY_CHAIN_TIER_LABELS,
  type SupplyChainEntry,
  SupplyChainTierSchema,
  TEST_SCOPE_LABELS,
  type TestReport,
  TestScopeSchema,
} from '../../../domain/complianceSchemas';
import { COUNTRY_NAMES } from '../../../domain/labelSheetEngine';
import type { MaterialSpec, TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { blobToBase64 } from '../../../services/browserUpload';
import { Button } from '../../components/Button';
import { DecimalField } from '../../components/DecimalField';
import { FileUploadButton } from '../../components/FileUploadButton';
import { normalizeOptionalIsoDate } from '../../components/measureInput';
import { Select, SelectItem } from '../../components/Select';
import { SelectWithCustom } from '../../components/SelectWithCustom';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import { TextField } from '../../components/TextField';
import { useLastNonNull } from '../../components/useLastNonNull';
import { MARKETS_STEP } from '../../copy/terms';
import {
  addMaterialCertificate,
  addMaterialSupplier,
  addMaterialTestReport,
  type MarketRequirementsSummary,
  setMaterialFiberSourcing,
  updateMaterialCompliance,
} from './marketChanges';

const now = () => new Date().toISOString();
const COUNTRY_OPTIONS = Object.entries(COUNTRY_NAMES).toSorted((a, b) => a[1].localeCompare(b[1]));

const CERT_STATE_LABEL = {
  valid: { text: 'Valid', tone: 'done' as const },
  expiring: { text: 'Expires soon', tone: 'warning' as const },
  expired: { text: 'Expired', tone: 'error' as const },
  no_expiry: { text: 'No end date', tone: 'todo' as const },
};

export function MaterialComplianceSheet({
  project,
  material,
  requirements,
  isReadOnly,
  onChange,
  onClose,
}: {
  project: TechPackProject;
  material: MaterialSpec | null;
  requirements: MarketRequirementsSummary;
  isReadOnly: boolean;
  onChange(next: TechPackProject): void;
  onClose(): void;
}) {
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const activeMaterial = useLastNonNull(material);
  const materialId = material?.id ?? null;

  useEffect(() => {
    if (!materialId) return;
    setUploadStatus(null);
  }, [materialId]);

  const record = activeMaterial ? (activeMaterial.compliance ?? MaterialComplianceSchema.parse({})) : null;
  const today = new Date().toISOString().slice(0, 10);
  const textile = activeMaterial ? isTextileMaterial(activeMaterial) : false;

  const commitChange = (next: TechPackProject) => {
    if (!material) return;
    onChange(next);
  };

  const attachFile = async (file: File | undefined): Promise<string | undefined> => {
    if (!material || !file) return undefined;
    setUploadStatus(`Uploading ${file.name}…`);
    try {
      const { asset } = await techPackApiClient.uploadProjectAsset(project.id, {
        fileName: file.name,
        mimeType: file.type || 'application/pdf',
        contentBase64OrUtf8: await blobToBase64(file),
        encoding: 'base64',
        assetCategory: 'specification_doc',
        isSubmissionShared: true,
      });
      setUploadStatus(`Attached ${asset.fileName}. Save the pack to keep it.`);
      return asset.id;
    } catch (err) {
      setUploadStatus(err instanceof Error ? err.message : 'File upload failed.');
      return undefined;
    }
  };

  const patchCert = (id: string, patch: Partial<CertificateRecord>) => {
    if (!material) return;
    onChange(
      updateMaterialCompliance(
        project,
        material.id,
        (r) => ({ ...r, certificates: r.certificates.map((c) => (c.id === id ? { ...c, ...patch } : c)) }),
        now(),
      ),
    );
  };

  const patchReport = (id: string, patch: Partial<TestReport>) => {
    if (!material) return;
    onChange(
      updateMaterialCompliance(
        project,
        material.id,
        (r) => ({ ...r, testReports: r.testReports.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
        now(),
      ),
    );
  };

  const patchSupplier = (id: string, patch: Partial<SupplyChainEntry>) => {
    if (!material) return;
    onChange(
      updateMaterialCompliance(
        project,
        material.id,
        (r) => ({ ...r, supplyChain: r.supplyChain.map((s) => (s.id === id ? { ...s, ...patch } : s)) }),
        now(),
      ),
    );
  };

  return (
    <Sheet
      title={activeMaterial ? `${activeMaterial.materialCode} · ${activeMaterial.materialName}` : ''}
      width="wide"
      isOpen={Boolean(material)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {(close) =>
        activeMaterial &&
        record && (
          <div className="flex flex-col gap-6">
            <StatusMessage
              message={uploadStatus}
              tone="info"
              className="rounded-card bg-surface px-4 py-2 text-label"
            />

            {/* Chemical checks */}
            <section className="flex flex-col gap-4 rounded-card bg-surface p-4">
              <h3 className="text-body font-bold">Chemical rules</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                {textile && (
                  <Select
                    label="PFAS status"
                    description={requirements.needsPfas ? MARKETS_STEP.pfasWhy : undefined}
                    value={record.pfasStatus}
                    isDisabled={isReadOnly}
                    onChange={(v) =>
                      v &&
                      commitChange(
                        updateMaterialCompliance(
                          project,
                          activeMaterial.id,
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
                <Select
                  label="Restricted substances (RSL)"
                  description={MARKETS_STEP.rslWhy}
                  value={record.rslStatus}
                  isDisabled={isReadOnly}
                  onChange={(v) =>
                    v &&
                    commitChange(
                      updateMaterialCompliance(
                        project,
                        activeMaterial.id,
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
              </div>
              <TextField
                label="Checked against (standard or RSL list)"
                placeholder="e.g. AFIRM RSL 2026"
                value={record.rslReference}
                maxLength={80}
                isReadOnly={isReadOnly}
                onChange={(rslReference) =>
                  commitChange(
                    updateMaterialCompliance(project, activeMaterial.id, (r) => ({ ...r, rslReference }), now()),
                  )
                }
              />
            </section>

            {/* Recycled & organic shares per fibre */}
            {activeMaterial.compositionFibers.length > 0 && (
              <section className="flex flex-col gap-3 rounded-card bg-surface p-4">
                <h3 className="text-body font-bold">Recycled and organic share per fibre</h3>
                <div className="flex flex-col gap-3">
                  {activeMaterial.compositionFibers.map((fiber) => {
                    const sourcing = record.fiberSourcing.find(
                      (e) => normalizeFiberKey(e.fiberName) === normalizeFiberKey(fiber.fiberName),
                    );
                    return (
                      <div key={fiber.fiberName} className="flex flex-col gap-3 rounded-card bg-raised p-4">
                        <p className="font-semibold text-body">
                          {fiber.percentage}% {fiber.fiberName}
                        </p>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <DecimalField
                            label={`Recycled share of ${fiber.fiberName} (%)`}
                            value={sourcing?.recycledPct || null}
                            max={100}
                            isReadOnly={isReadOnly}
                            onCommit={(val) =>
                              commitChange(
                                setMaterialFiberSourcing(
                                  project,
                                  activeMaterial.id,
                                  fiber.fiberName,
                                  { recycledPct: Math.min(100, Math.max(0, val ?? 0)) },
                                  now(),
                                ),
                              )
                            }
                          />
                          <Select
                            label={`Recycled source for ${fiber.fiberName}`}
                            value={sourcing?.recycledSource ?? 'unknown'}
                            isDisabled={isReadOnly}
                            onChange={(v) =>
                              v &&
                              commitChange(
                                setMaterialFiberSourcing(
                                  project,
                                  activeMaterial.id,
                                  fiber.fiberName,
                                  {
                                    recycledSource: String(v) as 'pre_consumer' | 'post_consumer' | 'mixed' | 'unknown',
                                  },
                                  now(),
                                ),
                              )
                            }
                          >
                            <SelectItem id="unknown">Not stated</SelectItem>
                            <SelectItem id="post_consumer">Post-consumer</SelectItem>
                            <SelectItem id="pre_consumer">Pre-consumer</SelectItem>
                            <SelectItem id="mixed">Both</SelectItem>
                          </Select>
                          <DecimalField
                            label={`Organic share of ${fiber.fiberName} (%)`}
                            value={sourcing?.organicPct || null}
                            max={100}
                            isReadOnly={isReadOnly}
                            onCommit={(val) =>
                              commitChange(
                                setMaterialFiberSourcing(
                                  project,
                                  activeMaterial.id,
                                  fiber.fiberName,
                                  { organicPct: Math.min(100, Math.max(0, val ?? 0)) },
                                  now(),
                                ),
                              )
                            }
                          />
                          <Select
                            label={`Certificate for ${fiber.fiberName}`}
                            value={sourcing?.certificateId ?? 'none'}
                            isDisabled={isReadOnly}
                            onChange={(v) =>
                              commitChange(
                                setMaterialFiberSourcing(
                                  project,
                                  activeMaterial.id,
                                  fiber.fiberName,
                                  { certificateId: v && v !== 'none' ? String(v) : undefined },
                                  now(),
                                ),
                              )
                            }
                          >
                            <SelectItem id="none">None</SelectItem>
                            {record.certificates.map((cert) => (
                              <SelectItem key={cert.id} id={cert.id}>
                                {`${certificateLabel(cert)} ${cert.certificateNumber}`.trim()}
                              </SelectItem>
                            ))}
                          </Select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Certificates */}
            <section className="flex flex-col gap-3 rounded-card bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-body font-bold">Certificates ({record.certificates.length})</h3>
                {!isReadOnly && (
                  <Button
                    size="small"
                    onPress={() => commitChange(addMaterialCertificate(project, activeMaterial.id, now()))}
                  >
                    Add certificate
                  </Button>
                )}
              </div>
              {record.certificates.map((cert, idx) => {
                const st = CERT_STATE_LABEL[certificateState(cert, today)];
                return (
                  <div key={cert.id} className="flex flex-col gap-3 rounded-card bg-raised p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-body">Certificate {idx + 1}</span>
                      <StatusChip tone={st.tone}>{st.text}</StatusChip>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <SelectWithCustom
                        label="Scheme"
                        options={SELECTABLE_CERTIFICATE_SCHEMES.map((opt) => ({
                          id: opt,
                          label: CERTIFICATE_SCHEME_LABELS[opt],
                        }))}
                        customOptionId="other"
                        selectedKey={cert.scheme}
                        customValue={cert.schemeName}
                        customFieldLabel="Name of certificate scheme"
                        customPlaceholder="e.g. ISO 14001 or Bluesign"
                        isDisabled={isReadOnly}
                        onSelectChange={(v) => patchCert(cert.id, { scheme: CertificateSchemeSchema.parse(v) })}
                        onCustomChange={(schemeName) => patchCert(cert.id, { schemeName })}
                      />
                      <TextField
                        label="Certificate number"
                        value={cert.certificateNumber}
                        maxLength={80}
                        isReadOnly={isReadOnly}
                        onChange={(certificateNumber) => patchCert(cert.id, { certificateNumber })}
                      />
                      <TextField
                        label="Holder"
                        value={cert.holder}
                        maxLength={140}
                        isReadOnly={isReadOnly}
                        onChange={(holder) => patchCert(cert.id, { holder })}
                      />
                      <TextField
                        label="Valid until"
                        type="date"
                        value={cert.validUntil ?? ''}
                        isReadOnly={isReadOnly}
                        onChange={(validUntil) =>
                          patchCert(cert.id, { validUntil: normalizeOptionalIsoDate(validUntil) })
                        }
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {cert.assetId ? (
                        <a
                          href={`/api/v1/assets/${encodeURIComponent(cert.assetId)}/download`}
                          className="inline-flex min-h-11 items-center gap-1.5 text-label underline"
                        >
                          <Paperclip aria-hidden className="size-4" /> View file
                        </a>
                      ) : !isReadOnly ? (
                        <FileUploadButton
                          size="small"
                          accept="application/pdf,image/png,image/jpeg"
                          onFilesSelected={async ([file]) => {
                            const assetId = await attachFile(file);
                            if (assetId) patchCert(cert.id, { assetId });
                          }}
                        >
                          <Paperclip aria-hidden className="size-4" />
                          Attach file
                        </FileUploadButton>
                      ) : (
                        <span />
                      )}
                      {!isReadOnly && (
                        <Button
                          size="small"
                          variant="quiet"
                          onPress={() =>
                            commitChange(
                              updateMaterialCompliance(
                                project,
                                activeMaterial.id,
                                (r) => ({
                                  ...r,
                                  certificates: r.certificates.filter((c) => c.id !== cert.id),
                                  fiberSourcing: r.fiberSourcing.map((fs) =>
                                    fs.certificateId === cert.id ? { ...fs, certificateId: undefined } : fs,
                                  ),
                                }),
                                now(),
                              ),
                            )
                          }
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </section>

            {/* Test reports */}
            <section className="flex flex-col gap-3 rounded-card bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-body font-bold">Lab test reports ({record.testReports.length})</h3>
                {!isReadOnly && (
                  <Button
                    size="small"
                    onPress={() => commitChange(addMaterialTestReport(project, activeMaterial.id, now()))}
                  >
                    Add test report
                  </Button>
                )}
              </div>
              {record.testReports.map((report, idx) => (
                <div key={report.id} className="flex flex-col gap-3 rounded-card bg-raised p-4">
                  <p className="font-semibold text-body">Report {idx + 1}</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <SelectWithCustom
                      label="Test type"
                      options={TestScopeSchema.options.map((opt) => ({
                        id: opt,
                        label: TEST_SCOPE_LABELS[opt],
                      }))}
                      customOptionId="other"
                      selectedKey={report.scope}
                      customValue={report.customScopeLabel ?? ''}
                      customFieldLabel="Name of lab test"
                      customPlaceholder="e.g. Martindale abrasion"
                      isDisabled={isReadOnly}
                      onSelectChange={(v) => patchReport(report.id, { scope: TestScopeSchema.parse(v) })}
                      onCustomChange={(customScopeLabel) => patchReport(report.id, { customScopeLabel })}
                    />
                    <Select
                      label="Result"
                      value={report.result}
                      isDisabled={isReadOnly}
                      onChange={(v) => v && patchReport(report.id, { result: String(v) as TestReport['result'] })}
                    >
                      <SelectItem id="see_report">See report</SelectItem>
                      <SelectItem id="pass">Pass</SelectItem>
                      <SelectItem id="fail">Fail</SelectItem>
                    </Select>
                    <TextField
                      label="Laboratory"
                      value={report.laboratory}
                      maxLength={140}
                      isReadOnly={isReadOnly}
                      onChange={(laboratory) => patchReport(report.id, { laboratory })}
                    />
                    <TextField
                      label="Report number"
                      value={report.reportNumber}
                      maxLength={80}
                      isReadOnly={isReadOnly}
                      onChange={(reportNumber) => patchReport(report.id, { reportNumber })}
                    />
                  </div>
                  {!isReadOnly && (
                    <div className="flex justify-end">
                      <Button
                        size="small"
                        variant="quiet"
                        onPress={() =>
                          commitChange(
                            updateMaterialCompliance(
                              project,
                              activeMaterial.id,
                              (r) => ({ ...r, testReports: r.testReports.filter((t) => t.id !== report.id) }),
                              now(),
                            ),
                          )
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </section>

            {/* Supply chain */}
            <section className="flex flex-col gap-3 rounded-card bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-1">
                  <h3 className="text-body font-bold">Supply chain ({record.supplyChain.length})</h3>
                  <p className="text-label text-muted">{MARKETS_STEP.supplyChainWhy}</p>
                </div>
                {!isReadOnly && (
                  <Button
                    size="small"
                    onPress={() =>
                      commitChange(
                        addMaterialSupplier(
                          project,
                          activeMaterial.id,
                          requirements.needsCottonOrigin ? 'raw_fibre_origin' : 'fabric_mill',
                          now(),
                        ),
                      )
                    }
                  >
                    Add supplier
                  </Button>
                )}
              </div>
              {record.supplyChain.map((entry) => (
                <div key={entry.id} className="flex flex-col gap-3 rounded-card bg-raised p-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Select
                      label="Stage"
                      value={entry.tier}
                      isDisabled={isReadOnly}
                      onChange={(v) => v && patchSupplier(entry.id, { tier: SupplyChainTierSchema.parse(String(v)) })}
                    >
                      {SupplyChainTierSchema.options.map((opt) => (
                        <SelectItem key={opt} id={opt}>
                          {SUPPLY_CHAIN_TIER_LABELS[opt]}
                        </SelectItem>
                      ))}
                    </Select>
                    <TextField
                      label="Supplier name"
                      value={entry.name}
                      maxLength={140}
                      isReadOnly={isReadOnly}
                      onChange={(name) => patchSupplier(entry.id, { name })}
                    />
                    <Select
                      label="Country"
                      value={entry.countryCode || 'none'}
                      isDisabled={isReadOnly}
                      onChange={(v) => patchSupplier(entry.id, { countryCode: v && v !== 'none' ? String(v) : '' })}
                    >
                      <SelectItem id="none">Not stated</SelectItem>
                      {COUNTRY_OPTIONS.map(([code, name]) => (
                        <SelectItem key={code} id={code}>
                          {`${name} (${code})`}
                        </SelectItem>
                      ))}
                    </Select>
                    <TextField
                      label="Region or province"
                      value={entry.region}
                      maxLength={100}
                      isReadOnly={isReadOnly}
                      onChange={(region) => patchSupplier(entry.id, { region })}
                    />
                  </div>
                  {!isReadOnly && (
                    <div className="flex justify-end">
                      <Button
                        size="small"
                        variant="quiet"
                        onPress={() =>
                          commitChange(
                            updateMaterialCompliance(
                              project,
                              activeMaterial.id,
                              (r) => ({ ...r, supplyChain: r.supplyChain.filter((s) => s.id !== entry.id) }),
                              now(),
                            ),
                          )
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </section>

            <div className="flex justify-end">
              <Button variant="primary" onPress={close}>
                {MARKETS_STEP.done}
              </Button>
            </div>
          </div>
        )
      }
    </Sheet>
  );
}
