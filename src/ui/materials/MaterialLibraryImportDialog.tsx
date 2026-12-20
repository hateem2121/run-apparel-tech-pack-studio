import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { LibraryImportDuplicateStrategy, LibraryImportResult } from '../../domain/materialLibrarySchemas';
import { techPackApiClient } from '../../services/apiClient';
import { blobToBase64 } from '../../services/browserUpload';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { StatusChip } from '../components/StatusChip';

const MAPPABLE_FIELDS: ReadonlyArray<{ key: string; label: string; required?: boolean }> = [
  { key: 'material_code', label: 'Material code', required: true },
  { key: 'material_name', label: 'Material name', required: true },
  { key: 'material_class', label: 'Class (fabric/trim)' },
  { key: 'composition', label: 'Composition' },
  { key: 'weight_gsm', label: 'Weight (GSM)' },
  { key: 'supplier_ref', label: 'Supplier / mill' },
  { key: 'supplier_material_code', label: 'Supplier code' },
  { key: 'default_unit_cost', label: 'Unit cost' },
  { key: 'currency', label: 'Currency' },
  { key: 'moq', label: 'MOQ' },
  { key: 'lead_time_days', label: 'Lead time (days)' },
];

export type MaterialLibraryImportDialogProps = {
  isOpen: boolean;
  onOpenChange(open: boolean): void;
  onImported(result: LibraryImportResult): void;
};

export function MaterialLibraryImportDialog({ isOpen, onOpenChange, onImported }: MaterialLibraryImportDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<{
    fileName: string;
    contentBase64OrUtf8: string;
    encoding: 'base64' | 'utf8';
  } | null>(null);
  const [duplicateStrategy, setDuplicateStrategy] = useState<LibraryImportDuplicateStrategy>('skip');
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<LibraryImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setSelectedFile(null);
    setPreview(null);
    setColumnMapping({});
    setError(null);
    setBusy(false);
  };

  const runDryRun = async (
    file: { fileName: string; contentBase64OrUtf8: string; encoding: 'base64' | 'utf8' },
    strategy: LibraryImportDuplicateStrategy,
    mapping?: Record<string, string>,
  ) => {
    setBusy(true);
    setError(null);
    try {
      const { result } = await techPackApiClient.importLibraryMaterials({
        fileName: file.fileName,
        contentBase64OrUtf8: file.contentBase64OrUtf8,
        encoding: file.encoding,
        dryRun: true,
        duplicateStrategy: strategy,
        columnMapping: mapping && Object.keys(mapping).length > 0 ? mapping : undefined,
      });
      setPreview(result);
      setColumnMapping(result.detectedMapping);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to validate spreadsheet.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (file: File | null | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.csv') && !lower.endsWith('.xlsx')) {
      setError('Please upload a .csv or .xlsx spreadsheet.');
      return;
    }
    setError(null);
    const isCsv = lower.endsWith('.csv');
    const contentBase64OrUtf8 = isCsv ? await file.text() : await blobToBase64(file);
    const nextFile = {
      fileName: file.name,
      contentBase64OrUtf8,
      encoding: isCsv ? ('utf8' as const) : ('base64' as const),
    };
    setSelectedFile(nextFile);
    await runDryRun(nextFile, duplicateStrategy);
  };

  const handleCommit = async () => {
    if (!selectedFile) return;
    setBusy(true);
    setError(null);
    try {
      const { result } = await techPackApiClient.importLibraryMaterials({
        fileName: selectedFile.fileName,
        contentBase64OrUtf8: selectedFile.contentBase64OrUtf8,
        encoding: selectedFile.encoding,
        dryRun: false,
        duplicateStrategy,
        columnMapping: Object.keys(columnMapping).length > 0 ? columnMapping : undefined,
      });
      onImported(result);
      reset();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  const actionableCount = (preview?.createdCount ?? 0) + (preview?.updatedCount ?? 0);

  return (
    <Dialog
      title="Import material spreadsheet"
      isOpen={isOpen}
      isDismissable={!busy}
      onOpenChange={(open) => {
        if (!open) reset();
        onOpenChange(open);
      }}
    >
      {(close) => (
        <div className="flex max-h-[78vh] flex-col gap-4 overflow-y-auto" data-testid="material-library-import-dialog">
          <p className="m-0 text-label text-muted">
            Upload a mill catalog in CSV or XLSX format. We validate every row first so you can review matches and
            errors before saving.
          </p>

          {/* Template downloads */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-surface px-4 py-3">
            <div className="flex items-center gap-2 text-label font-medium text-text">
              <FileSpreadsheet aria-hidden className="size-4 text-muted" />
              <span>Need a starting template?</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={techPackApiClient.libraryMaterialsExportUrl({ format: 'xlsx', template: true })}
                download
                data-testid="link-download-template-xlsx"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-button border border-line-control bg-raised px-3 text-meta font-semibold text-text hover:bg-wash"
              >
                <Download aria-hidden className="size-3.5" />
                XLSX template
              </a>
              <a
                href={techPackApiClient.libraryMaterialsExportUrl({ format: 'csv', template: true })}
                download
                data-testid="link-download-template-csv"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-button border border-line-control bg-raised px-3 text-meta font-semibold text-text hover:bg-wash"
              >
                <Download aria-hidden className="size-3.5" />
                CSV template
              </a>
            </div>
          </div>

          {/* Duplicate handling & file picker */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="library-import-duplicate-strategy" className="text-meta font-semibold text-text">
                Duplicate material codes
              </label>
              <select
                id="library-import-duplicate-strategy"
                data-testid="select-duplicate-strategy"
                value={duplicateStrategy}
                onChange={(e) => {
                  const nextStrategy = e.target.value as LibraryImportDuplicateStrategy;
                  setDuplicateStrategy(nextStrategy);
                  if (selectedFile) {
                    void runDryRun(selectedFile, nextStrategy, columnMapping);
                  }
                }}
                className="min-h-11 rounded-button border border-line-control bg-raised px-3 text-label text-text"
              >
                <option value="skip">Skip existing material codes</option>
                <option value="update">Update existing material codes (new version)</option>
              </select>
            </div>

            <div className="flex flex-col justify-end gap-1">
              <input
                ref={inputRef}
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                data-testid="input-library-import-file"
                onChange={(event) => {
                  void handleFileChange(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
              <Button
                variant="secondary"
                isDisabled={busy}
                data-testid="btn-choose-import-file"
                onPress={() => inputRef.current?.click()}
              >
                <Upload aria-hidden className="size-4 shrink-0" />
                <span className="truncate">
                  {selectedFile ? `Change: ${selectedFile.fileName}` : 'Choose CSV or XLSX file'}
                </span>
              </Button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-card bg-danger/10 px-3 py-2 text-compact text-danger"
            >
              <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Step 2: Dry-run Preview */}
          {preview && (
            <div className="flex flex-col gap-4 border-t border-line pt-4" data-testid="import-preview-section">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <div className="rounded-card border border-line bg-surface p-2.5 text-center">
                  <p className="m-0 font-mono text-subhead font-bold text-text">{preview.totalRows}</p>
                  <p className="m-0 text-micro text-muted">Total rows</p>
                </div>
                <div className="rounded-card border border-line bg-surface p-2.5 text-center">
                  <p className="m-0 font-mono text-subhead font-bold text-accent">{preview.createdCount}</p>
                  <p className="m-0 text-micro text-muted">To create</p>
                </div>
                <div className="rounded-card border border-line bg-surface p-2.5 text-center">
                  <p className="m-0 font-mono text-subhead font-bold text-text">{preview.updatedCount}</p>
                  <p className="m-0 text-micro text-muted">To update</p>
                </div>
                <div className="rounded-card border border-line bg-surface p-2.5 text-center">
                  <p className="m-0 font-mono text-subhead font-bold text-muted">{preview.skippedCount}</p>
                  <p className="m-0 text-micro text-muted">Skipped</p>
                </div>
                <div className="rounded-card border border-line bg-surface p-2.5 text-center">
                  <p className="m-0 font-mono text-subhead font-bold text-danger">{preview.errorCount}</p>
                  <p className="m-0 text-micro text-muted">Errors</p>
                </div>
              </div>

              {/* Column mapping override */}
              {preview.headers.length > 0 && (
                <details className="rounded-card border border-line bg-surface p-3">
                  <summary className="cursor-pointer text-meta font-semibold text-text">
                    Column mapping ({Object.keys(columnMapping).length} of {MAPPABLE_FIELDS.length} matched)
                  </summary>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {MAPPABLE_FIELDS.map((field) => (
                      <label key={field.key} className="flex flex-col gap-1 text-micro text-muted">
                        <span>
                          {field.label}
                          {field.required ? ' *' : ''}
                        </span>
                        <select
                          value={columnMapping[field.key] ?? ''}
                          onChange={(e) => {
                            const nextMap = { ...columnMapping };
                            if (e.target.value) nextMap[field.key] = e.target.value;
                            else delete nextMap[field.key];
                            setColumnMapping(nextMap);
                            if (selectedFile) {
                              void runDryRun(selectedFile, duplicateStrategy, nextMap);
                            }
                          }}
                          className="min-h-9 rounded-button border border-line-control bg-raised px-2 text-meta text-text"
                        >
                          <option value="">— Not mapped —</option>
                          {preview.headers.map((header) => (
                            <option key={header} value={header}>
                              {header}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                </details>
              )}

              {/* Preview rows table */}
              <div className="max-h-60 overflow-auto rounded-card border border-line">
                <table className="w-full border-collapse text-left text-meta">
                  <thead className="sticky top-0 bg-wash text-micro font-semibold text-muted">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Code</th>
                      <th className="px-3 py-2">Name / Issue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line bg-raised">
                    {preview.previewRows.slice(0, 100).map((row) => (
                      <tr key={`${row.rowNumber}_${row.materialCode}_${row.action}`}>
                        <td className="px-3 py-2 font-mono text-micro text-muted">{row.rowNumber}</td>
                        <td className="px-3 py-2">
                          <StatusChip
                            tone={row.action === 'error' ? 'warning' : row.action === 'skip' ? 'todo' : 'done'}
                          >
                            {row.action}
                          </StatusChip>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-micro text-text">
                          {row.materialCode || '—'}
                        </td>
                        <td className="px-3 py-2 text-meta">
                          {row.error ? (
                            <span className="text-danger">{row.error}</span>
                          ) : (
                            <span className="text-text">{row.materialName}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Footer actions */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
            <Button variant="quiet" isDisabled={busy} onPress={close}>
              Cancel
            </Button>
            {preview && (
              <Button
                variant="primary"
                isDisabled={busy || actionableCount === 0}
                data-testid="btn-commit-library-import"
                onPress={() => void handleCommit()}
              >
                <CheckCircle2 aria-hidden className="size-4" />
                {busy ? 'Importing…' : `Import ${actionableCount} valid ${actionableCount === 1 ? 'row' : 'rows'}`}
              </Button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
