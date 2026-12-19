import { FileSpreadsheet, Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import type { Key } from 'react-aria-components';
import { useMediaQuery } from '../../components/useMediaQuery';
import { PRODUCT_CATEGORY_CATALOG } from '../../domain/categories';
import { MAX_IMPORT_FILE_BYTES, type OnboardingImportInspection } from '../../domain/importSchemas';
import type { MeasurementUnit, ProductCategoryId } from '../../domain/schemas';
import { techPackApiClient } from '../../services/apiClient';
import type { CreateProjectInput } from '../../services/contracts';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { Select, SelectItem } from '../components/Select';
import { Sheet } from '../components/Sheet';
import { TextField } from '../components/TextField';
import { HOME, KIND_NAMES, NEW_PACK } from '../copy/terms';

export type OnboardingImportFilePayload = {
  fileName: string;
  mimeType: string;
  contentBase64OrUtf8: string;
  encoding: 'base64' | 'utf8';
};

export type PendingOnboardingImportFile = OnboardingImportFilePayload & {
  projectId: string;
};

export type ImportNewPackDialogProps = {
  isOpen: boolean;
  onClose(): void;
  onCreateAndImport(input: CreateProjectInput, filePayload: OnboardingImportFilePayload): Promise<void>;
  onImportBackupFile(rawJson: string): Promise<void>;
};

const ACCEPT_EXTENSIONS = '.xlsx,.xls,.csv,.tsv,.pdf,.svg,.png,.jpg,.jpeg,.webp,.runpack.json,.json';

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

function defaultStyleNameFromFilename(fileName: string): string {
  const stem = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return stem || 'Imported tech pack';
}

function defaultStyleCodeFromFilename(fileName: string): string {
  const stem = fileName
    .replace(/\.[^.]+$/, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return stem || 'IMP-01';
}

export function ImportNewPackDialog({
  isOpen,
  onClose,
  onCreateAndImport,
  onImportBackupFile,
}: ImportNewPackDialogProps) {
  const phone = useMediaQuery('(max-width: 639px)');
  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };
  const body = (close: () => void) => (
    <ImportNewPackBody
      onCancel={close}
      onCreateAndImport={async (input, payload) => {
        await onCreateAndImport(input, payload);
        close();
      }}
      onImportBackupFile={async rawJson => {
        await onImportBackupFile(rawJson);
        close();
      }}
    />
  );

  return phone ? (
    <Sheet title={HOME.importPack} width="wide" isOpen={isOpen} onOpenChange={onOpenChange}>
      {body}
    </Sheet>
  ) : (
    <Dialog title={HOME.importPack} size="wide" isOpen={isOpen} onOpenChange={onOpenChange} isDismissable>
      {body}
    </Dialog>
  );
}

function ImportNewPackBody({
  onCancel,
  onCreateAndImport,
  onImportBackupFile,
}: {
  onCancel(): void;
  onCreateAndImport(input: CreateProjectInput, filePayload: OnboardingImportFilePayload): Promise<void>;
  onImportBackupFile(rawJson: string): Promise<void>;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [filePayload, setFilePayload] = useState<OnboardingImportFilePayload | null>(null);
  const [inspection, setInspection] = useState<OnboardingImportInspection | null>(null);
  const [isInspecting, setIsInspecting] = useState(false);
  const [kind, setKind] = useState<ProductCategoryId>('tshirts_polos');
  const [customName, setCustomName] = useState('');
  const [styleName, setStyleName] = useState('');
  const [styleCode, setStyleCode] = useState('');
  const [unit, setUnit] = useState<MeasurementUnit>('cm');
  const [unitChosenByUser, setUnitChosenByUser] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setError(null);
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setError(`This file is too large. Choose a file under ${Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB.`);
      return;
    }

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.runpack.json') || lower.endsWith('.json')) {
      setIsInspecting(true);
      try {
        await onImportBackupFile(await file.text());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not restore this backup file.');
      } finally {
        setIsInspecting(false);
      }
      return;
    }

    setIsInspecting(true);
    try {
      const isTextFile = lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.svg');
      const payload: OnboardingImportFilePayload = isTextFile
        ? {
            fileName: file.name,
            mimeType: file.type || (lower.endsWith('.svg') ? 'image/svg+xml' : 'text/csv'),
            contentBase64OrUtf8: await file.text(),
            encoding: 'utf8',
          }
        : {
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            contentBase64OrUtf8: await readFileAsBase64(file),
            encoding: 'base64',
          };

      const { inspection: result } = await techPackApiClient.inspectOnboardingImport(payload);
      setFilePayload(payload);
      setInspection(result);
      setStyleName(result.suggestedStyleName || defaultStyleNameFromFilename(file.name));
      setStyleCode(result.suggestedStyleCode || defaultStyleCodeFromFilename(file.name));
      const validCategoryId =
        result.suggestedCategoryId && result.suggestedCategoryId in PRODUCT_CATEGORY_CATALOG
          ? (result.suggestedCategoryId as ProductCategoryId)
          : null;
      if (validCategoryId) {
        setKind(validCategoryId);
      }
      if (result.suggestedUnit) {
        setUnit(result.suggestedUnit);
        setUnitChosenByUser(true);
      } else if (validCategoryId) {
        setUnit(PRODUCT_CATEGORY_CATALOG[validCategoryId]?.recommendedBaseUnit ?? 'cm');
      }
    } catch (err) {
      setFilePayload(null);
      setInspection(null);
      setError(err instanceof Error ? err.message : 'Could not read that file. Try an Excel, CSV, or PDF file.');
    } finally {
      setIsInspecting(false);
    }
  };

  const canSubmit =
    Boolean(filePayload) &&
    styleName.trim() !== '' &&
    styleCode.trim() !== '' &&
    (kind !== 'custom_category' || customName.trim() !== '') &&
    !isInspecting &&
    !isCreating;

  const handleSubmit = async () => {
    if (!filePayload || !canSubmit) return;
    setError(null);
    setIsCreating(true);
    try {
      await onCreateAndImport(
        {
          styleCode: styleCode.trim(),
          styleName: styleName.trim(),
          categoryId: kind,
          customCategoryName: kind === 'custom_category' ? customName.trim() : undefined,
          seasonOrCollection: inspection?.suggestedSeason ?? '',
          customerReference: '',
          folder: 'General Development',
          baseMeasurementUnit: unit,
          editingMode: 'guided',
          productSummary: '',
        },
        filePayload,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The pack was not created. Please try again.');
      setIsCreating(false);
    }
  };

  const sheetCount = inspection?.sheetCount ?? 0;

  return (
    <div className="flex flex-col gap-6" data-testid="import-new-pack-dialog">
      <p className="m-0 text-muted">
        Pick an Excel workbook, CSV, PDF, or backup file. We create your draft pack and open the mapper right away.
      </p>

      <div className="flex flex-col gap-3 rounded-card bg-surface p-5">
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPT_EXTENSIONS}
          hidden
          onChange={event => void handleFileChange(event)}
          aria-label="Choose a tech pack file to import"
          data-testid="onboarding-import-file-input"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <FileSpreadsheet aria-hidden className="size-5 text-muted" />
            <div>
              <p className="m-0 font-semibold text-text">
                {filePayload ? filePayload.fileName : 'No file chosen yet'}
              </p>
              <p className="m-0 text-compact text-muted">
                {isInspecting
                  ? 'Reading your file…'
                  : inspection
                    ? sheetCount > 1
                      ? `${sheetCount} sheets found: ${inspection.sheets.map(s => s.sheetName).join(', ')}`
                      : sheetCount === 1
                        ? `1 table found (${inspection.sheets[0]?.sheetName ?? 'Sheet 1'})`
                        : `Ready to import (${inspection.detectedFormat.toUpperCase()})`
                    : 'Excel (.xlsx), CSV, TSV, PDF, SVG, or .runpack.json backup (up to 5 MB).'}
              </p>
            </div>
          </div>
          <Button isDisabled={isInspecting || isCreating} onPress={() => fileInputRef.current?.click()}>
            <Upload aria-hidden className="size-4" />
            {filePayload ? 'Choose another file' : 'Choose file'}
          </Button>
        </div>
      </div>

      {filePayload && (
        <div className="grid gap-5 sm:grid-cols-2">
          <Select
            label="Kind of product"
            value={kind}
            onChange={(key: Key | null) => {
              if (!key) return;
              const nextKind = key as ProductCategoryId;
              setKind(nextKind);
              if (!unitChosenByUser) {
                setUnit(PRODUCT_CATEGORY_CATALOG[nextKind]?.recommendedBaseUnit ?? 'cm');
              }
            }}
          >
            {(Object.keys(KIND_NAMES) as ProductCategoryId[]).map(id => (
              <SelectItem key={id} id={id}>
                {KIND_NAMES[id]}
              </SelectItem>
            ))}
          </Select>

          <Select
            label={NEW_PACK.unit}
            value={unit}
            onChange={(key: Key | null) => {
              if (!key) return;
              setUnitChosenByUser(true);
              setUnit(key as MeasurementUnit);
            }}
          >
            <SelectItem id="cm">Centimetres (cm)</SelectItem>
            <SelectItem id="in">Inches (in)</SelectItem>
            <SelectItem id="mm">Millimetres (mm)</SelectItem>
          </Select>

          {kind === 'custom_category' && (
            <div className="sm:col-span-2">
              <TextField label={NEW_PACK.customName} value={customName} onChange={setCustomName} />
            </div>
          )}

          <TextField label={NEW_PACK.productName} value={styleName} onChange={setStyleName} />
          <TextField label={NEW_PACK.styleCode} value={styleCode} onChange={setStyleCode} />
        </div>
      )}

      {error && (
        <p role="alert" className="m-0 rounded-card bg-wash px-5 py-4 text-text">
          <span className="font-semibold text-danger">Could not continue.</span> {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button variant="quiet" onPress={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" isDisabled={!canSubmit} onPress={() => void handleSubmit()}>
          {isCreating
            ? NEW_PACK.creating
            : sheetCount > 1
              ? 'Create pack and map sheets'
              : 'Create pack and import'}
        </Button>
      </div>
    </div>
  );
}
