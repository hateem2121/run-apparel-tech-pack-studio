import { Check, Download, FileSpreadsheet, Image as ImageIcon, Upload } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Key } from 'react-aria-components';
import {
  type BatchImportPreviewPlan,
  type ColumnMappingRule,
  type ColumnMappingTargetField,
  canApplyImportRow,
  IMPORT_FORMAT_CAPABILITY_MATRIX,
  IMPORT_PICKER_ACCEPT,
  type ImportHistoryJobRecord,
  type ImportMappingConfiguration,
  type ImportNumberStyle,
  type ImportPreviewPlan,
  type ImportRowActionDecision,
  type ImportTargetDomain,
  importRowChangesCheckedValues,
  type ParsedImportDocument,
  type SavedMappingProfile,
} from '../../../domain/importSchemas';
import type {
  MeasurementUnit,
  ProjectAssetRecord,
  ProjectRevisionSummary,
  TechPackProject,
} from '../../../domain/schemas';
import type { ValidationReadinessReport } from '../../../domain/validationEngine';
import { ApiRequestError, techPackApiClient } from '../../../services/apiClient';
import { backupRestoreService } from '../../../services/backupService';
import { downloadBase64File } from '../../../services/browserDownload';
import { Button } from '../../components/Button';
import { CheckboxRow } from '../../components/CheckboxRow';
import { ResponsiveDialog } from '../../components/ResponsiveDialog';
import { Select, SelectItem } from '../../components/Select';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import { type FlowStep, StepFlow } from '../../components/StepFlow';
import { Tab, TabList, TabPanel, Tabs } from '../../components/Tabs';
import { TextField } from '../../components/TextField';
import { IMPORT_FLOW } from '../../copy/terms';
import type { StepKey } from '../steps';
import {
  COLUMN_MATCH_LABELS,
  canMatchImportDocument,
  importValueLabel,
  isSpreadsheet,
  NUMBER_FORMAT_LABELS,
  stepForImportDomain,
  TARGET_DOMAIN_LABELS,
  TARGET_FIELD_OPTIONS_BY_DOMAIN,
  validateImportFileSize,
} from './importHelpers';

export type ImportFlowProps = {
  isOpen: boolean;
  onClose(): void;
  project: TechPackProject;
  readOnly?: boolean;
  hasUnsavedChanges?: boolean;
  initialFilePayload?: {
    fileName: string;
    mimeType: string;
    contentBase64OrUtf8: string;
    encoding: 'utf8' | 'base64';
  };
  onConsumeInitialFile?: () => void;
  onProjectUpdated(
    updatedProject: TechPackProject,
    revisions?: ProjectRevisionSummary[],
    validation?: ValidationReadinessReport,
  ): void;
  onNavigateToStep(step: StepKey, extraFields?: boolean): void;
  onGoToProjects(): void;
};

type BatchSheetState = {
  sheetId: string;
  sheetName: string;
  rowCount: number;
  columnCount: number;
  included: boolean;
  recognized: boolean;
  mapping: ImportMappingConfiguration;
};

/**
 * Bring in a file (Plan 3, Task 10): five calm steps on StepFlow inside a
 * Sheet on phones and a wide Dialog on larger screens.
 * Choose a file -> Check what we read -> Match the columns -> Check the changes -> Bring them in.
 */
export function ImportFlow(props: ImportFlowProps) {
  const { isOpen, onClose } = props;
  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };
  const body = (close: () => void) => <ImportSteps {...props} onDone={close} />;

  return (
    <ResponsiveDialog title={IMPORT_FLOW.title} size="wide" isOpen={isOpen} onOpenChange={onOpenChange} isDismissable>
      {body}
    </ResponsiveDialog>
  );
}

function ImportSteps({
  project,
  readOnly = false,
  hasUnsavedChanges = false,
  initialFilePayload,
  onConsumeInitialFile,
  onProjectUpdated,
  onNavigateToStep,
  onGoToProjects,
  onDone,
}: ImportFlowProps & { onDone(): void }) {
  const [stepKey, setStepKey] = useState<Key>('choose');
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [uploadedAsset, setUploadedAsset] = useState<ProjectAssetRecord | null>(null);
  const [parsedDoc, setParsedDoc] = useState<ParsedImportDocument | null>(null);
  const [pendingBackup, setPendingBackup] = useState<{
    fileName: string;
    styleName: string;
    styleCode: string;
    text: string;
  } | null>(null);
  const [restoredPackName, setRestoredPackName] = useState('');
  const [backupRestoreUncertain, setBackupRestoreUncertain] = useState(false);

  const [singleMappingConfig, setSingleMappingConfig] = useState<ImportMappingConfiguration | null>(null);
  const [batchSheets, setBatchSheets] = useState<BatchSheetState[]>([]);
  const [activeBatchSheetId, setActiveBatchSheetId] = useState<string | null>(null);
  const [previouslyImportedCount, setPreviouslyImportedCount] = useState(0);
  const [previouslyImportedSheetNames, setPreviouslyImportedSheetNames] = useState<string[]>([]);
  const [previewPlan, setPreviewPlan] = useState<ImportPreviewPlan | null>(null);
  const [batchPreviewPlan, setBatchPreviewPlan] = useState<BatchImportPreviewPlan | null>(null);
  const [rowOverrides, setRowOverrides] = useState<Record<string, ImportRowActionDecision>>({});
  const [batchRowOverrides, setBatchRowOverrides] = useState<Record<string, Record<string, ImportRowActionDecision>>>(
    {},
  );
  const [userConfirmedCommit, setUserConfirmedCommit] = useState(false);
  const [userConfirmedVerificationInvalidation, setUserConfirmedVerificationInvalidation] = useState(false);
  const [committedJob, setCommittedJob] = useState<ImportHistoryJobRecord | null>(null);
  const [committedExtrasOnly, setCommittedExtrasOnly] = useState(false);

  const [ocrManualText, setOcrManualText] = useState('');
  const [scanAvailable, setScanAvailable] = useState<{ image: boolean; pdf: boolean } | null>(null);
  const [scanPage, setScanPage] = useState(1);
  const [rasterPreview, setRasterPreview] = useState('');
  const [savedProfiles, setSavedProfiles] = useState<SavedMappingProfile[]>([]);
  const [newProfileName, setNewProfileName] = useState('');
  const [headerRowDraft, setHeaderRowDraft] = useState('1');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewRequest = useRef(0);
  const consumedInitialFileRef = useRef<string | null>(null);
  const committedRef = useRef(false);
  const sheetTabsLabelId = useId();
  const locked = committedJob !== null;

  const isMultiSheetWorkbook = Boolean(
    parsedDoc && isSpreadsheet(parsedDoc.detectedFormat) && parsedDoc.sheets.length > 1 && batchSheets.length > 1,
  );
  const includedBatchSheets = batchSheets.filter((s) => s.included);
  const activeBatchSheet =
    includedBatchSheets.find((s) => s.sheetId === activeBatchSheetId) ?? includedBatchSheets[0] ?? null;
  const mappingConfig = isMultiSheetWorkbook ? (activeBatchSheet?.mapping ?? null) : singleMappingConfig;

  const sourceFileName = uploadedAsset?.fileName ?? parsedDoc?.fileName ?? pendingBackup?.fileName ?? '';
  const sourceInfo = parsedDoc ? IMPORT_FORMAT_CAPABILITY_MATRIX[parsedDoc.detectedFormat] : null;
  const canMapSource = Boolean(parsedDoc && canMatchImportDocument(parsedDoc));
  const isPdfScan = parsedDoc?.mimeType === 'application/pdf';
  const canReviewScan = isPdfScan || parsedDoc?.detectedFormat === 'raster_image';
  const canReadScan = isPdfScan ? scanAvailable?.pdf : scanAvailable?.image;
  const scannedText = parsedDoc?.ocrResult;
  const currentScan =
    scannedText && (!isPdfScan || scannedText.sourcePageOrRegion === `Page ${scanPage}`) ? scannedText : undefined;

  const activeSheet =
    parsedDoc?.sheets.find((s) => s.sheetId === mappingConfig?.sheetId) ?? parsedDoc?.sheets[0] ?? null;

  const singleSheetAlreadyImported = Boolean(
    !isMultiSheetWorkbook &&
      (previouslyImportedSheetNames.length > 0
        ? activeSheet && previouslyImportedSheetNames.includes(activeSheet.sheetName)
        : previouslyImportedCount > 0),
  );

  useEffect(() => {
    if (activeSheet) setHeaderRowDraft(String(activeSheet.detectedHeaderRowIndex + 1));
  }, [activeSheet]);

  const lastCapabilityProjectIdRef = useRef<string | null>(null);
  useEffect(() => {
    lastCapabilityProjectIdRef.current = project.id;
    techPackApiClient.getImportCapabilityMatrix().then(
      (result) => setScanAvailable(result.scanRecognition),
      () => setScanAvailable({ image: false, pdf: false }),
    );
    techPackApiClient.listSavedMappingProfiles().then(
      (res) => setSavedProfiles(res.profiles),
      () => undefined,
    );
  }, [project.id]);

  useEffect(
    () => () => {
      if (rasterPreview) URL.revokeObjectURL(rasterPreview);
    },
    [rasterPreview],
  );

  const clearPreview = () => {
    previewRequest.current += 1;
    setPreviewPlan(null);
    setBatchPreviewPlan(null);
    setRowOverrides({});
    setBatchRowOverrides({});
    setUserConfirmedCommit(false);
    setUserConfirmedVerificationInvalidation(false);
  };

  const updateMapping = (config: ImportMappingConfiguration) => {
    clearPreview();
    if (isMultiSheetWorkbook) {
      setBatchSheets((prev) =>
        prev.map((sheet) => (sheet.sheetId === config.sheetId ? { ...sheet, mapping: config } : sheet)),
      );
    } else {
      setSingleMappingConfig(config);
    }
  };

  const toggleBatchSheetIncluded = (sheetId: string, included: boolean) => {
    clearPreview();
    setBatchSheets((prev) => {
      const next = prev.map((sheet) => (sheet.sheetId === sheetId ? { ...sheet, included } : sheet));
      const nextIncluded = next.filter((s) => s.included);
      if (included && !activeBatchSheetId) {
        setActiveBatchSheetId(sheetId);
      } else if (!included && activeBatchSheetId === sheetId) {
        setActiveBatchSheetId(nextIncluded[0]?.sheetId ?? null);
      }
      return next;
    });
  };

  const refreshProfiles = async (domain?: ImportTargetDomain) => {
    try {
      const res = await techPackApiClient.listSavedMappingProfiles(domain);
      setSavedProfiles(res.profiles);
    } catch {
      // Non-fatal
    }
  };

  const ingestPayload = async (params: {
    fileName: string;
    mimeType: string;
    contentBase64OrUtf8: string;
    encoding: 'utf8' | 'base64';
    localFile?: File;
  }) => {
    setLoading(true);
    setErrorMessage(null);
    setStatusMessage(`Reading ${params.fileName}…`);
    clearPreview();
    setCommittedJob(null);

    try {
      const res = await techPackApiClient.uploadAndParseImportDocument(project.id, {
        fileName: params.fileName,
        mimeType: params.mimeType,
        contentBase64OrUtf8: params.contentBase64OrUtf8,
        encoding: params.encoding,
      });
      setUploadedAsset(res.asset);
      setParsedDoc(res.parsedDoc);
      setPendingBackup(null);
      setRestoredPackName('');
      setRasterPreview(
        res.parsedDoc.detectedFormat === 'raster_image' && params.localFile
          ? URL.createObjectURL(params.localFile)
          : '',
      );
      setScanPage(
        res.parsedDoc.pdfPages.find((page) => page.requiresOcrForText || page.needsTableReview)?.pageNumber ?? 1,
      );
      setSingleMappingConfig(res.suggestedMapping);
      const nextBatchSheets: BatchSheetState[] = (res.suggestedBatchMappings ?? []).map((item) => {
        const sheetMeta = res.parsedDoc.sheets.find((s) => s.sheetId === item.sheetId);
        return {
          sheetId: item.sheetId,
          sheetName: item.sheetName,
          rowCount: item.totalRowCount,
          columnCount: sheetMeta?.headers.length ?? 0,
          included: item.included,
          recognized: item.candidateTableType !== 'generic_unclassified',
          mapping: item.mappingConfig,
        };
      });
      setBatchSheets(nextBatchSheets);
      const firstIncluded = nextBatchSheets.find((s) => s.included) ?? nextBatchSheets[0] ?? null;
      setActiveBatchSheetId(firstIncluded?.sheetId ?? null);
      setPreviouslyImportedCount(res.previouslyImportedSameFileCount);
      setPreviouslyImportedSheetNames(res.previouslyImportedSheetNames ?? []);
      setOcrManualText(res.parsedDoc.ocrResult?.recognizedText ?? '');
      setStatusMessage(
        res.parsedDoc.detectedFormat === 'cad_reference_only'
          ? `${res.asset.fileName} is attached as a reference file.`
          : nextBatchSheets.length > 1
            ? `${res.asset.fileName} has ${nextBatchSheets.length} sheets ready to review.`
            : `${res.asset.fileName} is ready. Click Next to check what we read.`,
      );
      await refreshProfiles(res.suggestedMapping.targetDomain);
      return true;
    } catch (err) {
      setParsedDoc(null);
      setSingleMappingConfig(null);
      setBatchSheets([]);
      setActiveBatchSheetId(null);
      setErrorMessage(err instanceof Error ? err.message : String(err));
      setStatusMessage(null);
      return false;
    } finally {
      setLoading(false);
    }
  };

  const ingestPayloadRef = useRef(ingestPayload);
  const onConsumeInitialFileRef = useRef(onConsumeInitialFile);
  useEffect(() => {
    ingestPayloadRef.current = ingestPayload;
    onConsumeInitialFileRef.current = onConsumeInitialFile;
  });

  useEffect(() => {
    if (!initialFilePayload) return;
    const key = `${project.id}:${initialFilePayload.fileName}:${initialFilePayload.contentBase64OrUtf8.length}`;
    if (consumedInitialFileRef.current === key) return;
    consumedInitialFileRef.current = key;
    void ingestPayloadRef.current(initialFilePayload).then((ok) => {
      if (ok) setStepKey('read');
      onConsumeInitialFileRef.current?.();
    });
  }, [initialFilePayload, project.id]);

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    if (!file) return;
    e.currentTarget.value = '';
    setErrorMessage(null);
    setStatusMessage(null);

    const sizeErr = validateImportFileSize(file.size);
    if (sizeErr) {
      setErrorMessage(sizeErr);
      return;
    }

    setLoading(true);
    setStatusMessage(`Opening ${file.name}…`);
    if (file.name.toLowerCase().endsWith('.json') || file.type === 'application/json') {
      try {
        const text = (await file.text()).replace(/^\uFEFF/, '');
        const { project: backup } = backupRestoreService.parseAndVerifyArchive(text);
        clearPreview();
        setUploadedAsset(null);
        setParsedDoc(null);
        setSingleMappingConfig(null);
        setBatchSheets([]);
        setActiveBatchSheetId(null);
        setRasterPreview('');
        setRestoredPackName('');
        setBackupRestoreUncertain(false);
        setPendingBackup({
          fileName: file.name,
          styleName: backup.style.styleName,
          styleCode: backup.style.styleCode,
          text,
        });
        setStatusMessage(`${file.name} is ready. Click Next to restore this pack.`);
      } catch {
        setStatusMessage(null);
        setErrorMessage('Could not open this pack backup. Choose a .runpack.json file saved from Your tech packs.');
      } finally {
        setLoading(false);
      }
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => {
      setLoading(false);
      setStatusMessage(null);
      setErrorMessage(IMPORT_FLOW.fileUnreadable);
    };
    reader.onload = async () => {
      const dataUrl = String(reader.result ?? '');
      const idx = dataUrl.indexOf('base64,');
      await ingestPayload({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        contentBase64OrUtf8: idx >= 0 ? dataUrl.slice(idx + 7) : '',
        encoding: 'base64',
        localFile: file,
      });
    };
    reader.readAsDataURL(file);
  };

  const restoreBackup = async () => {
    if (!pendingBackup || loading || backupRestoreUncertain) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const { project: restored } = await techPackApiClient.importBackup(pendingBackup.text);
      setRestoredPackName(restored.style.styleName);
      setPendingBackup(null);
      setStatusMessage(null);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiRequestError && err.status < 500
          ? err.message
          : 'Could not confirm the pack was restored. Check Your tech packs before trying again.',
      );
      if (!(err instanceof ApiRequestError) || err.status >= 500) setBackupRestoreUncertain(true);
    } finally {
      setLoading(false);
    }
  };

  const downloadReference = async () => {
    if (!uploadedAsset) return;
    setErrorMessage(null);
    try {
      const { asset, contentBase64 } = await techPackApiClient.downloadProjectAssetJson(uploadedAsset.id);
      downloadBase64File(contentBase64, asset.mimeType, asset.fileName);
    } catch {
      setErrorMessage('Could not download the original file. Try again.');
    }
  };

  const handleRunOcr = async (useManual: boolean) => {
    if (!parsedDoc || !canReviewScan || loading) return;
    clearPreview();
    setLoading(true);
    setErrorMessage(null);
    setStatusMessage(useManual ? 'Reading pasted text…' : 'Reading printed text…');
    try {
      const res = await techPackApiClient.executeNonAiOcrOnImportSession(project.id, parsedDoc.importSessionId, {
        pageNumber: scanPage,
        manualOverrideText: useManual ? ocrManualText : undefined,
      });
      setParsedDoc(res.parsedDoc);
      setOcrManualText(res.ocrResult.recognizedText);
      if (res.suggestedMapping) setSingleMappingConfig(res.suggestedMapping);
      else if (res.parsedDoc.sheets.length > 0) {
        const { suggestedMapping } = await techPackApiClient.suggestImportMapping(
          project.id,
          res.parsedDoc.importSessionId,
          res.parsedDoc.sheets[0].sheetId,
        );
        setSingleMappingConfig(suggestedMapping);
      }
      setStatusMessage(
        res.ocrResult.lines.length
          ? `${res.ocrResult.lines.length} lines read. Compare with the original before going on.`
          : 'No printed text came through. Type or paste the chart text below.',
      );
    } catch (err) {
      setStatusMessage(null);
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const suggestMappingFor = async (sheetId: string, domain?: ImportTargetDomain) => {
    if (!parsedDoc || loading) return;
    setLoading(true);
    setErrorMessage(null);
    clearPreview();
    try {
      const { suggestedMapping } = await techPackApiClient.suggestImportMapping(
        project.id,
        parsedDoc.importSessionId,
        sheetId,
        domain,
      );
      if (isMultiSheetWorkbook) {
        setBatchSheets((prev) =>
          prev.map((sheet) =>
            sheet.sheetId === sheetId ? { ...sheet, mapping: suggestedMapping, recognized: true } : sheet,
          ),
        );
      } else {
        setSingleMappingConfig(suggestedMapping);
      }
      await refreshProfiles(suggestedMapping.targetDomain);
    } catch {
      setErrorMessage('Could not read the column names for that sheet. Try choosing it again.');
    } finally {
      setLoading(false);
    }
  };

  const handleChangeHeaderRow = async () => {
    if (!parsedDoc || !mappingConfig || loading || readOnly) return;
    const row = Number(headerRowDraft);
    if (!Number.isInteger(row) || row < 1 || row === mappingConfig.headerRowIndex + 1) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const { parsedDoc: updatedDoc, suggestedMapping } = await techPackApiClient.changeImportHeaderRow(
        project.id,
        parsedDoc.importSessionId,
        mappingConfig.sheetId,
        row,
        mappingConfig.targetDomain,
      );
      setParsedDoc(updatedDoc);
      updateMapping(suggestedMapping);
      setStatusMessage(`Column names updated from row ${row}.`);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiRequestError ? err.message : 'Could not change the column names row. Try again.',
      );
    } finally {
      setLoading(false);
    }
  };

  const updateColumnRule = (colIndex: number, patch: Partial<ColumnMappingRule>) => {
    if (!mappingConfig) return;
    updateMapping({
      ...mappingConfig,
      columnRules: mappingConfig.columnRules.map((rule) =>
        rule.sourceColIndex === colIndex ? { ...rule, ...patch, matchedByRule: 'user_manual' as const } : rule,
      ),
    });
  };

  const handleSaveProfile = async () => {
    if (!mappingConfig || !newProfileName.trim()) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await techPackApiClient.saveMappingProfile({
        name: newProfileName.trim(),
        description: `Saved from ${parsedDoc?.fileName ?? 'Bring in a file'}`,
        targetDomain: mappingConfig.targetDomain,
        config: mappingConfig,
      });
      setSavedProfiles((prev) => [res.profile, ...prev.filter((p) => p.id !== res.profile.id)]);
      setNewProfileName('');
      setStatusMessage(`Saved column matches as "${res.profile.name}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const generatePreview = async (): Promise<boolean> => {
    if (!parsedDoc || loading) return false;
    if (isMultiSheetWorkbook) {
      if (includedBatchSheets.length === 0) return false;
      clearPreview();
      const request = previewRequest.current;
      setLoading(true);
      setErrorMessage(null);
      setStatusMessage(`Checking changes across ${includedBatchSheets.length} sheets…`);
      try {
        const res = await techPackApiClient.generateBatchImportPreviewPlan(
          project.id,
          parsedDoc.importSessionId,
          includedBatchSheets.map((s) => s.mapping),
        );
        if (request !== previewRequest.current) return false;
        setBatchPreviewPlan(res.batchPreviewPlan);
        setStatusMessage(
          `${res.batchPreviewPlan.summaryCounts.totalCandidateRows} rows across ${res.batchPreviewPlan.sheetPlans.length} sheets ready to check.`,
        );
        return true;
      } catch (err) {
        setStatusMessage(null);
        setErrorMessage(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setLoading(false);
      }
    }

    if (!mappingConfig) return false;
    clearPreview();
    const request = previewRequest.current;
    setLoading(true);
    setErrorMessage(null);
    setStatusMessage('Checking the changes…');
    try {
      const res = await techPackApiClient.generateImportPreviewPlan(
        project.id,
        parsedDoc.importSessionId,
        mappingConfig,
      );
      if (request !== previewRequest.current) return false;
      setPreviewPlan(res.previewPlan);
      setStatusMessage(`${res.previewPlan.summaryCounts.totalCandidateRows} rows ready to check.`);
      return true;
    } catch (err) {
      setStatusMessage(null);
      setErrorMessage(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setLoading(false);
    }
  };

  const reviewedRows = isMultiSheetWorkbook
    ? (batchPreviewPlan?.sheetPlans ?? []).flatMap((sheetPlan) =>
        sheetPlan.previewPlan.records.map((record) => ({
          sheetId: sheetPlan.sheetId,
          record,
          action: batchRowOverrides[sheetPlan.sheetId]?.[String(record.recordIndex)] ?? record.userSelectedAction,
        })),
      )
    : (previewPlan?.records ?? []).map((record) => ({
        sheetId: previewPlan?.records[0]?.sourceLocationLabel ?? 'sheet',
        record,
        action: rowOverrides[String(record.recordIndex)] ?? record.userSelectedAction,
      }));
  const readyRows = reviewedRows.filter(({ record, action }) => canApplyImportRow(record, action));
  const anyInvalidatesVerified = readyRows.some(({ record, action }) => importRowChangesCheckedValues(record, action));
  const hasRowsToApply = readyRows.length > 0;
  const activeBlockingErrors = isMultiSheetWorkbook
    ? (batchPreviewPlan?.blockingErrors ?? [])
    : (previewPlan?.blockingErrors ?? []);

  const commitImport = async (): Promise<boolean> => {
    if (!parsedDoc || loading || !hasRowsToApply) return false;
    if (isMultiSheetWorkbook) {
      if (!batchPreviewPlan) return false;
      setLoading(true);
      setErrorMessage(null);
      setStatusMessage('Bringing all approved sheets into your pack…');
      try {
        const res = await techPackApiClient.commitBatchImportPlan(project.id, parsedDoc.importSessionId, {
          batchPreviewPlanId: batchPreviewPlan.batchPreviewPlanId,
          expectedProjectRevision: batchPreviewPlan.basedOnProjectRevision,
          idempotencyKey: `idem_${batchPreviewPlan.batchPreviewPlanId}`,
          userConfirmedCommit,
          userConfirmedVerificationInvalidation,
          rowActionOverridesBySheet: batchRowOverrides,
        });
        setCommittedExtrasOnly(
          readyRows.every(({ action }) => action === 'create_custom_field') &&
            readyRows.some(({ record }) => canApplyImportRow(record, 'create_custom_field')),
        );
        committedRef.current = true;
        setCommittedJob(res.importJob);
        onProjectUpdated(res.project, res.revisions, res.validationReport);
        const rowWord = res.importJob.acceptedRecordsCount === 1 ? 'row' : 'rows';
        setStatusMessage(
          `Imported ${res.importJob.acceptedRecordsCount} ${rowWord}. Saved as version ${res.importJob.createdRevisionNumber}.`,
        );
        return true;
      } catch (err) {
        setStatusMessage(null);
        if (err instanceof ApiRequestError && err.code === 'CONFLICT') {
          clearPreview();
          setStepKey('match');
          setErrorMessage('The pack changed while you were checking. Click Next to check the latest changes.');
        } else {
          setErrorMessage(err instanceof Error ? err.message : String(err));
        }
        return false;
      } finally {
        setLoading(false);
      }
    }

    if (!previewPlan) return false;
    setLoading(true);
    setErrorMessage(null);
    setStatusMessage('Bringing rows into your pack…');
    try {
      const res = await techPackApiClient.commitImportPlan(project.id, parsedDoc.importSessionId, {
        previewPlanId: previewPlan.previewPlanId,
        expectedProjectRevision: previewPlan.basedOnProjectRevision,
        idempotencyKey: `idem_${previewPlan.previewPlanId}`,
        userConfirmedCommit,
        userConfirmedVerificationInvalidation,
        rowActionOverrides: rowOverrides,
      });
      setCommittedExtrasOnly(
        readyRows.every(({ action }) => action === 'create_custom_field') &&
          readyRows.some(({ record }) => canApplyImportRow(record, 'create_custom_field')),
      );
      committedRef.current = true;
      setCommittedJob(res.importJob);
      onProjectUpdated(res.project, res.revisions, res.validationReport);
      const rowWord = res.importJob.acceptedRecordsCount === 1 ? 'row' : 'rows';
      setStatusMessage(
        `Imported ${res.importJob.acceptedRecordsCount} ${rowWord}. Saved as version ${res.importJob.createdRevisionNumber}.`,
      );
      return true;
    } catch (err) {
      setStatusMessage(null);
      if (err instanceof ApiRequestError && err.code === 'CONFLICT') {
        clearPreview();
        setStepKey('match');
        setErrorMessage('The pack changed while you were checking. Click Next to check the latest changes.');
      } else {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
      return false;
    } finally {
      setLoading(false);
    }
  };

  const mappingControls =
    mappingConfig && parsedDoc ? (
      <>
        <div className="grid grid-cols-1 gap-4 rounded-card bg-surface p-5 sm:grid-cols-2">
          <Select
            label="Where should these rows go?"
            value={mappingConfig.targetDomain}
            isDisabled={loading}
            onChange={(key) => {
              if (key === null) return;
              const nextDomain = String(key) as ImportTargetDomain;
              if (activeSheet) void suggestMappingFor(activeSheet.sheetId, nextDomain);
              else updateMapping({ ...mappingConfig, targetDomain: nextDomain });
            }}
          >
            {Object.entries(TARGET_DOMAIN_LABELS)
              .filter(([val]) => (val === 'drawing_svg_or_reference') === (parsedDoc.detectedFormat === 'svg'))
              .map(([val, label]) => (
                <SelectItem key={val} id={val}>
                  {label}
                </SelectItem>
              ))}
          </Select>

          {!isMultiSheetWorkbook && parsedDoc.sheets.length > 0 && (
            <Select
              label="Which sheet or table?"
              value={mappingConfig.sheetId}
              isDisabled={loading}
              onChange={(key) => {
                if (key !== null) void suggestMappingFor(String(key));
              }}
            >
              {parsedDoc.sheets.map((s) => (
                <SelectItem key={s.sheetId} id={s.sheetId}>
                  {`${s.sheetName}${s.isHiddenSheet ? ' (hidden)' : ''}`}
                </SelectItem>
              ))}
            </Select>
          )}

          {(mappingConfig.targetDomain === 'measurements_pom' ||
            mappingConfig.targetDomain === 'materials' ||
            mappingConfig.targetDomain === 'construction') && (
            <Select
              label="Unit for numbers without one"
              value={mappingConfig.sourceMeasurementUnit ?? '__blank'}
              isDisabled={loading}
              onChange={(key) => {
                if (key === null) return;
                updateMapping({
                  ...mappingConfig,
                  sourceMeasurementUnit: key === '__blank' ? null : (String(key) as MeasurementUnit),
                });
              }}
            >
              <SelectItem id="__blank">Use the unit in the file</SelectItem>
              <SelectItem id="cm">Centimetres (cm)</SelectItem>
              <SelectItem id="mm">Millimetres (mm)</SelectItem>
              <SelectItem id="in">Inches (in)</SelectItem>
            </Select>
          )}

          {(() => {
            const numberFormatLabel = NUMBER_FORMAT_LABELS[mappingConfig.targetDomain];
            if (!numberFormatLabel) return null;
            return (
              <Select
                label={numberFormatLabel}
                value={mappingConfig.numberStyle ?? 'auto'}
                isDisabled={loading}
                onChange={(key) => {
                  if (key !== null) {
                    updateMapping({ ...mappingConfig, numberStyle: String(key) as ImportNumberStyle });
                  }
                }}
              >
                <SelectItem id="auto">Read clear numbers and flag unclear ones</SelectItem>
                <SelectItem id="decimal_point">Decimal point (12.5)</SelectItem>
                <SelectItem id="decimal_comma">Decimal comma (12,5)</SelectItem>
              </Select>
            );
          })()}
        </div>

        {mappingConfig.targetDomain === 'measurements_pom' && (
          <div className="rounded-card bg-surface p-3">
            <CheckboxRow
              label={`Convert new measurements to this pack’s unit (${project.baseMeasurementUnit})`}
              isSelected={mappingConfig.convertToProjectBaseUnit}
              isDisabled={loading}
              onChange={(convertToProjectBaseUnit) => updateMapping({ ...mappingConfig, convertToProjectBaseUnit })}
            />
          </div>
        )}

        {activeSheet && isSpreadsheet(parsedDoc.detectedFormat) && activeSheet.headers.length > 0 && (
          <details className="rounded-card bg-surface p-4">
            <summary className="min-h-11 cursor-pointer py-2 text-label font-semibold text-text">
              Column names row (currently row {activeSheet.detectedHeaderRowIndex + 1})
            </summary>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <TextField
                label="Row number with column names"
                inputMode="numeric"
                value={headerRowDraft}
                isReadOnly={loading || readOnly}
                onChange={setHeaderRowDraft}
              />
              <Button isDisabled={loading || readOnly} onPress={() => void handleChangeHeaderRow()}>
                Use this row
              </Button>
            </div>
          </details>
        )}

        {activeSheet && mappingConfig.columnRules.length > 0 && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h4 className="text-body font-bold text-text">Column matches</h4>
              {savedProfiles.length > 0 && (
                <div className="min-w-[220px]">
                  <Select
                    label="Load saved column matches"
                    value="__none"
                    onChange={(key) => {
                      const prof = savedProfiles.find((p) => p.id === key);
                      if (!prof) return;
                      const byHeader = new Map(prof.config.columnRules.map((r) => [r.sourceHeader, r]));
                      updateMapping({
                        ...mappingConfig,
                        sourceMeasurementUnit: null,
                        selectedRowIndices: undefined,
                        columnRules: mappingConfig.columnRules.map((rule) => {
                          const saved = byHeader.get(rule.sourceHeader);
                          return saved ? { ...saved, sourceColIndex: rule.sourceColIndex } : rule;
                        }),
                      });
                      setStatusMessage(`Loaded saved column matches "${prof.name}".`);
                    }}
                  >
                    <SelectItem id="__none">Choose saved matches…</SelectItem>
                    {savedProfiles.map((p) => (
                      <SelectItem key={p.id} id={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </Select>
                </div>
              )}
            </div>

            <ul className="flex flex-col gap-3">
              {mappingConfig.columnRules.map((rule) => {
                const sample = activeSheet.rows[0]?.cells.find((c) => c.colIndex === rule.sourceColIndex)?.rawValue;
                const options = TARGET_FIELD_OPTIONS_BY_DOMAIN[mappingConfig.targetDomain] ?? [];
                return (
                  <li key={rule.sourceColIndex} className="flex flex-col gap-3 rounded-card bg-surface p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-meta text-muted">
                          Column {rule.sourceColIndex + 1} · {COLUMN_MATCH_LABELS[rule.matchedByRule]}
                        </p>
                        <p className="text-body font-bold text-text [overflow-wrap:anywhere]">{rule.sourceHeader}</p>
                        {sample && <p className="text-label text-muted [overflow-wrap:anywhere]">Example: {sample}</p>}
                      </div>
                      {rule.targetField === 'needs_review_hold' && <StatusChip tone="warning">Needs review</StatusChip>}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Select
                        label={`Pack field for ${rule.sourceHeader}`}
                        value={rule.targetField}
                        isDisabled={loading}
                        onChange={(key) => {
                          if (key !== null) {
                            updateColumnRule(rule.sourceColIndex, {
                              targetField: String(key) as ColumnMappingTargetField,
                            });
                          }
                        }}
                      >
                        {options.map((opt) => (
                          <SelectItem key={opt.value} id={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </Select>

                      {rule.targetField === 'pom_size_column' && (
                        <TextField
                          label="Size in your pack"
                          placeholder="e.g. M"
                          value={rule.targetSizeCode ?? ''}
                          onChange={(val) =>
                            updateColumnRule(rule.sourceColIndex, { targetSizeCode: val.toUpperCase() })
                          }
                        />
                      )}

                      {rule.targetField === 'custom_field' && (
                        <TextField
                          label="Extra field name"
                          value={rule.customFieldLabel ?? rule.sourceHeader}
                          onChange={(val) => updateColumnRule(rule.sourceColIndex, { customFieldLabel: val })}
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>

            {!readOnly && (
              <details className="rounded-card bg-surface p-4">
                <summary className="min-h-11 cursor-pointer py-2 text-label font-semibold text-text">
                  Save these column matches for next time
                </summary>
                <div className="mt-3 flex flex-wrap items-end gap-3">
                  <TextField
                    label="Name for these column matches"
                    placeholder="e.g. Main hoodie factory sheet"
                    value={newProfileName}
                    onChange={setNewProfileName}
                  />
                  <Button isDisabled={!newProfileName.trim() || loading} onPress={() => void handleSaveProfile()}>
                    Save matches
                  </Button>
                </div>
              </details>
            )}
          </div>
        )}
      </>
    ) : null;

  const steps: FlowStep[] = [
    {
      id: 'choose',
      title: IMPORT_FLOW.stepChoose,
      isDisabled: locked,
      isComplete: Boolean(!loading && (parsedDoc || pendingBackup || restoredPackName)),
      whyNotComplete: IMPORT_FLOW.needFile,
      content: (
        <div className="flex flex-col gap-5">
          <p className="text-label text-muted">{IMPORT_FLOW.chooseHelp}</p>

          <div className="flex flex-col gap-3 rounded-card bg-surface p-5">
            <input
              ref={fileInputRef}
              type="file"
              disabled={readOnly || loading}
              onChange={handleFileInputChange}
              accept={IMPORT_PICKER_ACCEPT}
              className="hidden"
              data-testid="import-file-input"
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button isDisabled={readOnly || loading} onPress={() => fileInputRef.current?.click()}>
                <Upload className="size-4" aria-hidden />
                Choose a file
              </Button>
              {sourceFileName && <StatusChip tone="done">{sourceFileName}</StatusChip>}
            </div>
            <p className="text-label text-muted">
              Maximum file size 5 MB. Imported values stay marked until you check them.
            </p>
          </div>

          <details className="rounded-card bg-surface p-4">
            <summary className="min-h-11 cursor-pointer py-2 text-label font-semibold text-text">
              Supported file types
            </summary>
            <ul className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {Object.values(IMPORT_FORMAT_CAPABILITY_MATRIX).map((entry) => (
                <li key={entry.format} className="rounded-button bg-raised p-3 text-label">
                  <p className="font-semibold text-text">{entry.label}</p>
                  <p className="font-mono text-meta text-muted">{entry.extensions.join(', ')}</p>
                  <p className="mt-1 text-muted">{entry.truthfulLimitationNote}</p>
                </li>
              ))}
            </ul>
          </details>
        </div>
      ),
    },
    {
      id: 'read',
      title: IMPORT_FLOW.stepRead,
      isDisabled: locked,
      isComplete: isMultiSheetWorkbook
        ? Boolean(!loading && includedBatchSheets.length > 0)
        : Boolean(!loading && canMapSource && mappingConfig),
      whyNotComplete: isMultiSheetWorkbook ? 'Include at least one sheet to continue.' : IMPORT_FLOW.needReadableRows,
      content: (
        <div className="flex flex-col gap-5">
          <p className="text-label text-muted">{IMPORT_FLOW.readHelp}</p>

          {(pendingBackup || restoredPackName) && (
            <div className="flex flex-col gap-3 rounded-card bg-surface p-5">
              {pendingBackup && (
                <>
                  <p className="text-body font-bold text-text">
                    {pendingBackup.styleName} · {pendingBackup.styleCode}
                  </p>
                  <p className="text-label text-muted">
                    This is a saved pack backup ({pendingBackup.fileName}). Restore it as a new pack in Your tech packs.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {backupRestoreUncertain ? (
                      <Button
                        onPress={() => {
                          onDone();
                          onGoToProjects();
                        }}
                      >
                        Go to Your tech packs
                      </Button>
                    ) : (
                      <Button isDisabled={loading || readOnly} onPress={() => void restoreBackup()}>
                        Restore as a new pack
                      </Button>
                    )}
                  </div>
                </>
              )}
              {restoredPackName && (
                <>
                  <p className="text-body font-bold text-text">{restoredPackName} is ready in Your tech packs.</p>
                  <div>
                    <Button
                      onPress={() => {
                        onDone();
                        onGoToProjects();
                      }}
                    >
                      Go to Your tech packs
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}

          {parsedDoc?.detectedFormat === 'cad_reference_only' && (
            <div className="flex flex-col gap-3 rounded-card bg-surface p-5">
              <p className="text-body font-bold text-text">{sourceFileName}</p>
              <p className="text-label text-muted">{sourceInfo?.truthfulLimitationNote}</p>
              <div>
                <Button onPress={() => void downloadReference()}>
                  <Download className="size-4" aria-hidden />
                  Download original file
                </Button>
              </div>
            </div>
          )}

          {parsedDoc && parsedDoc.detectedFormat !== 'cad_reference_only' && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2 rounded-card bg-surface p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-body font-bold text-text [overflow-wrap:anywhere]">{sourceFileName}</p>
                  {sourceInfo && <StatusChip tone="done">{sourceInfo.label}</StatusChip>}
                </div>
                {parsedDoc.sheets.length > 0 && (
                  <p className="text-label text-muted">
                    Found {parsedDoc.sheets.length} {parsedDoc.sheets.length === 1 ? 'table' : 'tables'}
                    {activeSheet ? ` · ${activeSheet.totalRowCount} rows, ${activeSheet.headers.length} columns` : ''}.
                  </p>
                )}
                {parsedDoc.svgSummary && (
                  <p className="text-label text-muted">
                    Clean SVG flat drawing with {parsedDoc.svgSummary.editableShapesCount} shapes and{' '}
                    {parsedDoc.svgSummary.editableTextCount} text labels.
                  </p>
                )}
                {singleSheetAlreadyImported && (
                  <p className="text-label text-danger">
                    This same file was already brought in {previouslyImportedCount} time
                    {previouslyImportedCount === 1 ? '' : 's'}.
                  </p>
                )}
              </div>

              {isMultiSheetWorkbook && (
                <div className="flex flex-col gap-3 rounded-card bg-surface p-5" data-testid="multisheet-workbook-list">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-body font-bold text-text">
                      Workbook sheets ({includedBatchSheets.length} of {batchSheets.length} included)
                    </p>
                    <p className="text-compact text-muted">Unrecognised sheets are skipped by default.</p>
                  </div>
                  <ul className="flex flex-col gap-3">
                    {batchSheets.map((sheet) => {
                      const alreadyImportedThisSheet = previouslyImportedSheetNames.includes(sheet.sheetName);
                      return (
                        <li
                          key={sheet.sheetId}
                          data-testid={`workbook-sheet-row-${sheet.sheetId}`}
                          className="flex flex-col gap-3 rounded-button bg-raised p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <CheckboxRow
                              label={sheet.sheetName}
                              isSelected={sheet.included}
                              isDisabled={loading}
                              onChange={(checked) => toggleBatchSheetIncluded(sheet.sheetId, checked)}
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              <StatusChip tone={sheet.included ? 'done' : 'todo'}>
                                {sheet.recognized ? TARGET_DOMAIN_LABELS[sheet.mapping.targetDomain] : 'Unrecognised'}
                              </StatusChip>
                              <span className="font-mono text-meta text-muted">
                                {sheet.rowCount} {sheet.rowCount === 1 ? 'row' : 'rows'}
                              </span>
                            </div>
                          </div>
                          {alreadyImportedThisSheet && (
                            <p className="text-compact text-danger">
                              This sheet was already brought in from this workbook.
                            </p>
                          )}
                          {sheet.included && (
                            <Select
                              label={`Where should ${sheet.sheetName} go?`}
                              value={sheet.mapping.targetDomain}
                              isDisabled={loading}
                              onChange={(key) => {
                                if (key === null) return;
                                void suggestMappingFor(sheet.sheetId, String(key) as ImportTargetDomain);
                              }}
                            >
                              {Object.entries(TARGET_DOMAIN_LABELS)
                                .filter(([val]) => val !== 'drawing_svg_or_reference')
                                .map(([val, label]) => (
                                  <SelectItem key={val} id={val}>
                                    {label}
                                  </SelectItem>
                                ))}
                            </Select>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {parsedDoc.warnings.length > 0 && (
                <div className="flex flex-col gap-2 rounded-card bg-wash p-4">
                  <p className="text-label font-bold text-text">Notes about this file</p>
                  <ul className="list-disc space-y-1 pl-5 text-label text-text">
                    {(() => {
                      const seen = new Map<string, number>();
                      return parsedDoc.warnings.slice(0, 10).map((w) => {
                        const n = seen.get(w) ?? 0;
                        seen.set(w, n + 1);
                        return <li key={n === 0 ? w : `${w}-${n}`}>{w}</li>;
                      });
                    })()}
                  </ul>
                </div>
              )}

              {rasterPreview && (
                <img
                  src={rasterPreview}
                  alt={`Uploaded chart ${sourceFileName}`}
                  className="max-h-72 max-w-full rounded-card object-contain"
                />
              )}

              {parsedDoc.pdfPages.length > 0 && (
                <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
                  <p className="text-label font-bold text-text">PDF pages ({parsedDoc.pdfPages.length})</p>
                  <ul className="flex flex-col gap-2">
                    {parsedDoc.pdfPages.map((pg) => (
                      <li key={pg.pageNumber} className="flex flex-col gap-1.5 rounded-button bg-raised p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-label font-semibold text-text">Page {pg.pageNumber}</span>
                          <StatusChip tone={!pg.requiresOcrForText && !pg.needsTableReview ? 'done' : 'warning'}>
                            {pg.hasDigitalTextLayer
                              ? pg.requiresOcrForText
                                ? 'Some text unreadable'
                                : pg.needsTableReview
                                  ? 'Check table columns'
                                  : 'Text found'
                              : 'Scanned page'}
                          </StatusChip>
                        </div>
                        {pg.extractedText && (
                          <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap font-mono text-meta text-muted">
                            {pg.extractedText}
                          </pre>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {canReviewScan && (
                <div className="flex flex-col gap-4 rounded-card bg-surface p-5">
                  <div className="flex flex-wrap items-center gap-3">
                    {isPdfScan && parsedDoc.pdfPages.length > 1 && (
                      <Select
                        label="Page to read"
                        value={String(scanPage)}
                        isDisabled={loading}
                        onChange={(key) => {
                          if (key === null) return;
                          const page = Number(key);
                          setScanPage(page);
                          setOcrManualText(
                            scannedText?.sourcePageOrRegion === `Page ${page}` ? scannedText.recognizedText : '',
                          );
                        }}
                      >
                        {parsedDoc.pdfPages.map((pg) => (
                          <SelectItem key={pg.pageNumber} id={String(pg.pageNumber)}>
                            {`Page ${pg.pageNumber}`}
                          </SelectItem>
                        ))}
                      </Select>
                    )}
                    <Button isDisabled={loading || !canReadScan} onPress={() => void handleRunOcr(false)}>
                      <ImageIcon className="size-4" aria-hidden />
                      Read printed text
                    </Button>
                    {uploadedAsset && (
                      <Button variant="quiet" onPress={() => void downloadReference()}>
                        <Download className="size-4" aria-hidden />
                        Download original
                      </Button>
                    )}
                  </div>

                  {scanAvailable && !canReadScan && (
                    <p className="text-label text-muted">
                      Automatic scan reading is not turned on here. Paste or type the chart text below instead.
                    </p>
                  )}

                  {currentScan && currentScan.lines.length > 0 && (
                    <p className="text-label text-muted">
                      Read {currentScan.lines.length} lines. Check codes and numbers against your original.
                    </p>
                  )}

                  <TextField
                    label="Paste or fix chart text"
                    multiline
                    placeholder="POM Code | Name | S | M | L"
                    value={ocrManualText}
                    isReadOnly={loading}
                    onChange={setOcrManualText}
                  />
                  <div>
                    <Button isDisabled={loading || !ocrManualText.trim()} onPress={() => void handleRunOcr(true)}>
                      Use this text
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ),
    },
    {
      id: 'match',
      title: IMPORT_FLOW.stepMatch,
      isDisabled: locked,
      isComplete: Boolean(!loading && mappingConfig),
      whyNotComplete: 'Pick how the columns match to go on.',
      content:
        mappingConfig && parsedDoc ? (
          <div className="flex flex-col gap-5" data-testid="import-mapping-stage">
            <p className="text-label text-muted">{IMPORT_FLOW.matchHelp}</p>

            {isMultiSheetWorkbook ? (
              <Tabs selectedKey={mappingConfig.sheetId} onSelectionChange={(key) => setActiveBatchSheetId(String(key))}>
                <div className="flex flex-col gap-3 rounded-card bg-surface p-4" data-testid="multisheet-match-tabs">
                  <p id={sheetTabsLabelId} className="text-label font-bold text-text">
                    Review column matches for each included sheet ({includedBatchSheets.length})
                  </p>
                  <TabList aria-labelledby={sheetTabsLabelId}>
                    {includedBatchSheets.map((sheet) => (
                      <Tab key={sheet.sheetId} id={sheet.sheetId} className="gap-2">
                        <FileSpreadsheet className="size-4 shrink-0" aria-hidden />
                        <span>
                          {sheet.sheetName} ({TARGET_DOMAIN_LABELS[sheet.mapping.targetDomain]})
                        </span>
                      </Tab>
                    ))}
                  </TabList>
                </div>

                {includedBatchSheets.map((sheet) => (
                  <TabPanel key={sheet.sheetId} id={sheet.sheetId} className="flex flex-col gap-5">
                    {sheet.sheetId === mappingConfig.sheetId ? mappingControls : null}
                  </TabPanel>
                ))}
              </Tabs>
            ) : (
              mappingControls
            )}
          </div>
        ) : null,
    },
    {
      id: 'changes',
      title: IMPORT_FLOW.stepChanges,
      isDisabled: locked,
      isComplete: Boolean(
        !loading &&
          (isMultiSheetWorkbook ? batchPreviewPlan : previewPlan) &&
          activeBlockingErrors.length === 0 &&
          hasRowsToApply,
      ),
      whyNotComplete: activeBlockingErrors.length
        ? 'Fix the blocking problems above, or click Back to change column matches.'
        : IMPORT_FLOW.needRowsToApply,
      content: (isMultiSheetWorkbook ? batchPreviewPlan : previewPlan) ? (
        <div className="flex flex-col gap-5" data-testid="import-reconcile-stage">
          <p className="text-label text-muted">{IMPORT_FLOW.changesHelp}</p>

          <div className="flex flex-wrap gap-2">
            {isMultiSheetWorkbook && batchPreviewPlan && (
              <StatusChip tone="done">{`${batchPreviewPlan.sheetPlans.length} sheets`}</StatusChip>
            )}
            <StatusChip tone="todo">
              {`${reviewedRows.length} ${reviewedRows.length === 1 ? 'row' : 'rows'} to review`}
            </StatusChip>
            {readyRows.filter((r) => r.action === 'add_new').length > 0 && (
              <StatusChip tone="done">{`${readyRows.filter((r) => r.action === 'add_new').length} new`}</StatusChip>
            )}
            {readyRows.filter((r) => r.action === 'update_existing').length > 0 && (
              <StatusChip tone="warning">
                {`${readyRows.filter((r) => r.action === 'update_existing').length} to update`}
              </StatusChip>
            )}
            {reviewedRows.filter((r) => r.action === 'keep_existing_skip').length > 0 && (
              <StatusChip tone="todo">
                {`${reviewedRows.filter((r) => r.action === 'keep_existing_skip').length} skipped`}
              </StatusChip>
            )}
          </div>

          {activeBlockingErrors.length > 0 && (
            <div role="alert" className="flex flex-col gap-2 rounded-card bg-wash p-4 text-danger">
              <p className="text-label font-bold">Fix these before bringing rows in</p>
              <ul className="list-disc space-y-1 pl-5 text-label">
                {(() => {
                  const seen = new Map<string, number>();
                  return activeBlockingErrors.map((err) => {
                    const n = seen.get(err) ?? 0;
                    seen.set(err, n + 1);
                    return <li key={n === 0 ? err : `${err}-${n}`}>{err}</li>;
                  });
                })()}
              </ul>
            </div>
          )}

          {isMultiSheetWorkbook && batchPreviewPlan ? (
            <div className="flex flex-col gap-6">
              {batchPreviewPlan.sheetPlans.map((sheetPlan) => (
                <section
                  key={sheetPlan.sheetId}
                  data-testid={`batch-sheet-preview-${sheetPlan.sheetId}`}
                  className="flex flex-col gap-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-body font-bold text-text">
                      {sheetPlan.sheetName} · {TARGET_DOMAIN_LABELS[sheetPlan.targetDomain]}
                    </h4>
                    <StatusChip tone="todo">
                      {`${sheetPlan.previewPlan.records.length} ${
                        sheetPlan.previewPlan.records.length === 1 ? 'row' : 'rows'
                      }`}
                    </StatusChip>
                  </div>
                  <ul className="flex flex-col gap-4">
                    {sheetPlan.previewPlan.records.map((rec) => {
                      const baseDiff = rec.fieldDiffs.find((f) => f.fieldKey === 'baseSizeValue');
                      const baseSize = project.sizeSystem.sizes.find((s) => s.isBaseSize);
                      const effectiveAction =
                        batchRowOverrides[sheetPlan.sheetId]?.[String(rec.recordIndex)] ?? rec.userSelectedAction;
                      const visibleFields = rec.fieldDiffs.filter(
                        (field) =>
                          (effectiveAction !== 'create_custom_field' || field.customField) &&
                          (field.fieldKey !== `size:${baseSize?.code}` ||
                            !baseDiff ||
                            field.provenance.sourceCellOrRange !== baseDiff.provenance.sourceCellOrRange ||
                            field.incomingNormalizedValue !== baseDiff.incomingNormalizedValue),
                      );
                      return (
                        <li
                          key={`${sheetPlan.sheetId}-${rec.recordIndex}`}
                          data-testid={`reconciled-record-${sheetPlan.sheetId}-${rec.recordIndex}`}
                          className="flex flex-col gap-3 rounded-card bg-surface p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-body font-bold text-text [overflow-wrap:anywhere]">
                                <span className="font-mono">{rec.entityKeyCode}</span> {rec.entityDisplayName}
                              </p>
                              <p className="font-mono text-meta text-muted">{rec.sourceLocationLabel}</p>
                            </div>
                            <StatusChip
                              tone={
                                rec.validationErrors.length > 0 ? 'error' : rec.existingEntityId ? 'warning' : 'done'
                              }
                            >
                              {rec.validationErrors.length > 0
                                ? 'Needs fixing'
                                : rec.existingEntityId
                                  ? 'Updates existing'
                                  : 'New row'}
                            </StatusChip>
                          </div>

                          <Select
                            label={`What should happen for ${rec.entityKeyCode}?`}
                            value={effectiveAction}
                            isDisabled={loading || rec.validationErrors.length > 0}
                            onChange={(key) => {
                              if (key === null) return;
                              setUserConfirmedCommit(false);
                              setUserConfirmedVerificationInvalidation(false);
                              setBatchRowOverrides((prev) => ({
                                ...prev,
                                [sheetPlan.sheetId]: {
                                  ...(prev[sheetPlan.sheetId] ?? {}),
                                  [String(rec.recordIndex)]: String(key) as ImportRowActionDecision,
                                },
                              }));
                            }}
                          >
                            {!rec.extraFieldsOnly && !rec.existingEntityId && (
                              <SelectItem id="add_new">Add as a new row</SelectItem>
                            )}
                            {!rec.extraFieldsOnly && rec.existingEntityId && (
                              <SelectItem id="update_existing">Update this row</SelectItem>
                            )}
                            <SelectItem id="keep_existing_skip">Skip this row</SelectItem>
                            {canApplyImportRow(rec, 'create_custom_field') && (
                              <SelectItem id="create_custom_field">Only save extra fields</SelectItem>
                            )}
                            <SelectItem id="reject_invalid">Leave out</SelectItem>
                          </Select>

                          {rec.validationErrors.length > 0 && (
                            <ul className="list-disc space-y-1 pl-5 text-label text-danger">
                              {(() => {
                                const seen = new Map<string, number>();
                                return rec.validationErrors.map((msg) => {
                                  const n = seen.get(msg) ?? 0;
                                  seen.set(msg, n + 1);
                                  return <li key={n === 0 ? msg : `${msg}-${n}`}>{msg}</li>;
                                });
                              })()}
                            </ul>
                          )}

                          {visibleFields.length > 0 && (
                            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {(() => {
                                const seen = new Map<string, number>();
                                return visibleFields.map((fd) => {
                                  const base = `${fd.fieldKey}-${fd.provenance.sourceCellOrRange}`;
                                  const n = seen.get(base) ?? 0;
                                  seen.set(base, n + 1);
                                  return (
                                    <div
                                      key={n === 0 ? base : `${base}-${n}`}
                                      className="rounded-button bg-raised p-3 text-label"
                                    >
                                      <dt className="font-semibold text-text [overflow-wrap:anywhere]">
                                        {fd.fieldLabel}
                                      </dt>
                                      <dd className="text-muted [overflow-wrap:anywhere]">
                                        {String(importValueLabel(fd.fieldKey, fd.existingValue))} →{' '}
                                        <strong className="text-text">
                                          {String(importValueLabel(fd.fieldKey, fd.incomingNormalizedValue))}
                                        </strong>
                                        {fd.invalidatesPriorVerification && (
                                          <span className="block text-meta text-danger">Needs a new check</span>
                                        )}
                                      </dd>
                                    </div>
                                  );
                                });
                              })()}
                            </dl>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          ) : previewPlan ? (
            <ul className="flex flex-col gap-4">
              {previewPlan.records.map((rec) => {
                const baseDiff = rec.fieldDiffs.find((f) => f.fieldKey === 'baseSizeValue');
                const baseSize = project.sizeSystem.sizes.find((s) => s.isBaseSize);
                const effectiveAction = rowOverrides[String(rec.recordIndex)] ?? rec.userSelectedAction;
                const visibleFields = rec.fieldDiffs.filter(
                  (field) =>
                    (effectiveAction !== 'create_custom_field' || field.customField) &&
                    (field.fieldKey !== `size:${baseSize?.code}` ||
                      !baseDiff ||
                      field.provenance.sourceCellOrRange !== baseDiff.provenance.sourceCellOrRange ||
                      field.incomingNormalizedValue !== baseDiff.incomingNormalizedValue),
                );

                return (
                  <li
                    key={rec.recordIndex}
                    data-testid={`reconciled-record-${rec.recordIndex}`}
                    className="flex flex-col gap-3 rounded-card bg-surface p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-body font-bold text-text [overflow-wrap:anywhere]">
                          <span className="font-mono">{rec.entityKeyCode}</span> {rec.entityDisplayName}
                        </p>
                        <p className="font-mono text-meta text-muted">{rec.sourceLocationLabel}</p>
                      </div>
                      <StatusChip
                        tone={rec.validationErrors.length > 0 ? 'error' : rec.existingEntityId ? 'warning' : 'done'}
                      >
                        {rec.validationErrors.length > 0
                          ? 'Needs fixing'
                          : rec.existingEntityId
                            ? 'Updates existing'
                            : 'New row'}
                      </StatusChip>
                    </div>

                    <Select
                      label={`What should happen for ${rec.entityKeyCode}?`}
                      value={effectiveAction}
                      isDisabled={loading || rec.validationErrors.length > 0}
                      onChange={(key) => {
                        if (key === null) return;
                        setUserConfirmedCommit(false);
                        setUserConfirmedVerificationInvalidation(false);
                        setRowOverrides((prev) => ({
                          ...prev,
                          [String(rec.recordIndex)]: String(key) as ImportRowActionDecision,
                        }));
                      }}
                    >
                      {!rec.extraFieldsOnly && !rec.existingEntityId && (
                        <SelectItem id="add_new">Add as a new row</SelectItem>
                      )}
                      {!rec.extraFieldsOnly && rec.existingEntityId && (
                        <SelectItem id="update_existing">Update this row</SelectItem>
                      )}
                      <SelectItem id="keep_existing_skip">Skip this row</SelectItem>
                      {canApplyImportRow(rec, 'create_custom_field') && (
                        <SelectItem id="create_custom_field">Only save extra fields</SelectItem>
                      )}
                      <SelectItem id="reject_invalid">Leave out</SelectItem>
                    </Select>

                    {rec.validationErrors.length > 0 && (
                      <ul className="list-disc space-y-1 pl-5 text-label text-danger">
                        {(() => {
                          const seen = new Map<string, number>();
                          return rec.validationErrors.map((msg) => {
                            const n = seen.get(msg) ?? 0;
                            seen.set(msg, n + 1);
                            return <li key={n === 0 ? msg : `${msg}-${n}`}>{msg}</li>;
                          });
                        })()}
                      </ul>
                    )}

                    {rec.validationWarnings.length > 0 && (
                      <ul className="list-disc space-y-1 pl-5 text-label text-muted">
                        {(() => {
                          const seen = new Map<string, number>();
                          return rec.validationWarnings.map((msg) => {
                            const n = seen.get(msg) ?? 0;
                            seen.set(msg, n + 1);
                            return <li key={n === 0 ? msg : `${msg}-${n}`}>{msg}</li>;
                          });
                        })()}
                      </ul>
                    )}

                    {visibleFields.length > 0 && (
                      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {(() => {
                          const seen = new Map<string, number>();
                          return visibleFields.map((fd) => {
                            const base = `${fd.fieldKey}-${fd.provenance.sourceCellOrRange}`;
                            const n = seen.get(base) ?? 0;
                            seen.set(base, n + 1);
                            return (
                              <div
                                key={n === 0 ? base : `${base}-${n}`}
                                className="rounded-button bg-raised p-3 text-label"
                              >
                                <dt className="font-semibold text-text [overflow-wrap:anywhere]">{fd.fieldLabel}</dt>
                                <dd className="text-muted [overflow-wrap:anywhere]">
                                  {String(importValueLabel(fd.fieldKey, fd.existingValue))} →{' '}
                                  <strong className="text-text">
                                    {String(importValueLabel(fd.fieldKey, fd.incomingNormalizedValue))}
                                  </strong>
                                  {fd.invalidatesPriorVerification && (
                                    <span className="block text-meta text-danger">Needs a new check</span>
                                  )}
                                </dd>
                              </div>
                            );
                          });
                        })()}
                      </dl>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null,
    },
    {
      id: 'apply',
      title: IMPORT_FLOW.stepApply,
      nextLabel: loading ? 'Bringing them in…' : IMPORT_FLOW.stepApply,
      isDisabled: locked,
      isComplete: Boolean(
        !loading &&
          !readOnly &&
          hasRowsToApply &&
          userConfirmedCommit &&
          (!anyInvalidatesVerified || userConfirmedVerificationInvalidation),
      ),
      whyNotComplete: IMPORT_FLOW.needConfirm,
      content: (
        <div className="flex flex-col gap-5">
          <p className="text-label text-muted">{IMPORT_FLOW.applyHelp}</p>

          <div className="flex flex-col gap-2 rounded-card bg-surface p-5">
            <p className="text-body font-bold text-text">
              {readyRows.length} {readyRows.length === 1 ? 'row' : 'rows'} ready to bring into{' '}
              {isMultiSheetWorkbook && batchPreviewPlan
                ? `${batchPreviewPlan.sheetPlans.length} sheets (${batchPreviewPlan.sheetPlans.map((s) => s.sheetName).join(', ')})`
                : previewPlan
                  ? TARGET_DOMAIN_LABELS[previewPlan.targetDomain]
                  : 'your pack'}
            </p>
            <p className="text-label text-muted">
              From {sourceFileName}. Every changed number stays marked as unverified until you check it.
            </p>
          </div>

          <div className="flex flex-col gap-2 rounded-card bg-surface p-4">
            <CheckboxRow
              label="I reviewed these rows and want to add the approved changes. The studio will save a new version of the pack."
              isSelected={userConfirmedCommit}
              isDisabled={!hasRowsToApply || readOnly}
              onChange={setUserConfirmedCommit}
            />

            {anyInvalidatesVerified && (
              <CheckboxRow
                label="I agree that checked values can change in the approved rows and will need to be checked again."
                isSelected={userConfirmedVerificationInvalidation}
                isDisabled={readOnly}
                onChange={setUserConfirmedVerificationInvalidation}
              />
            )}
          </div>
        </div>
      ),
    },
    {
      id: 'receipt',
      title: IMPORT_FLOW.stepReceipt,
      hideBack: true,
      isDisabled: !locked,
      isComplete: committedJob !== null,
      content: committedJob ? (
        <div className="flex flex-col gap-5" data-testid="import-done-panel">
          <div className="flex flex-col gap-2 rounded-card bg-surface p-5">
            <div className="flex items-center gap-2">
              <StatusChip tone="done">Imported</StatusChip>
              <span className="font-mono text-meta text-muted">Version {committedJob.createdRevisionNumber}</span>
            </div>
            <p className="text-body font-bold text-text">
              Brought in {committedJob.acceptedRecordsCount} {committedJob.acceptedRecordsCount === 1 ? 'row' : 'rows'}{' '}
              from {committedJob.fileName}.
            </p>
            <p className="text-label text-muted">
              Your pack was saved as version {committedJob.createdRevisionNumber}. You can undo this import from More →
              Past imports.
            </p>
          </div>
        </div>
      ) : (
        <p className="text-label text-muted">Complete the earlier steps to see the import receipt.</p>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4" data-testid="document-import-studio">
      {hasUnsavedChanges && !readOnly && !locked && (
        <p role="status" className="rounded-card bg-wash p-3 text-label text-text">
          This import checks your file against the last saved version. Your unsaved edits stay in the editor.
        </p>
      )}

      <StatusMessage
        message={
          errorMessage
            ? errorMessage
            : statusMessage && (stepKey === 'choose' || !statusMessage.includes('Click Next'))
              ? statusMessage
              : null
        }
        tone={errorMessage ? 'error' : 'success'}
        title={errorMessage ? 'File needs attention' : undefined}
        icon={!errorMessage ? <Check className="size-4 shrink-0 text-accent" aria-hidden /> : undefined}
        className={
          errorMessage
            ? 'rounded-card bg-wash p-4 text-label text-danger'
            : 'rounded-card bg-surface p-3 text-label text-text'
        }
      />

      <StepFlow
        label={IMPORT_FLOW.title}
        steps={steps}
        selectedKey={stepKey}
        onSelectionChange={(next) => {
          const nextId = String(next);
          if (committedRef.current && nextId !== 'receipt') return;
          if (nextId === 'receipt' && !committedRef.current) return;
          setStepKey(next);
        }}
        onBeforeNext={async (fromId) => {
          if (fromId === 'match') return generatePreview();
          if (fromId === 'apply') return commitImport();
          return true;
        }}
        isAdvancing={loading}
        finishLabel={IMPORT_FLOW.done}
        onFinish={onDone}
        extraAction={
          locked && committedJob ? (
            <Button
              variant="quiet"
              onPress={() => {
                const targetStep = committedExtrasOnly ? 'drawings' : stepForImportDomain(committedJob.targetDomain);
                onDone();
                onNavigateToStep(targetStep, committedExtrasOnly);
              }}
            >
              Open updated step
            </Button>
          ) : (
            <Button variant="quiet" isDisabled={loading} onPress={onDone}>
              {IMPORT_FLOW.cancel}
            </Button>
          )
        }
      />
    </div>
  );
}
