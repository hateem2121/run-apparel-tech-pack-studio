import type { SQLInputValue } from 'node:sqlite';
import { collectReferencedAssetIds } from '../domain/assetReferences';
import { inferMaterialClass, syncBomEntriesFromMaterials } from '../domain/bomSyncEngine';
import {
  type CareSymbolDomain,
  type CareSymbolSource,
  CareSymbolSourceSchema,
  type WorkspaceCareSymbolPack,
  WorkspaceCareSymbolPackSchema,
} from '../domain/careSymbols';
import { buildInitialCategoryStructures } from '../domain/categories';
import { guardLabDipsOnSave } from '../domain/colourApprovalEngine';
import { stampArabicReviewOnSave } from '../domain/complianceSchemas';
import {
  BrandCostingSheetSchema,
  type CostingSheet,
  type CostingSheetLike,
  CostingSheetSchema,
  type StoredCosting,
  toBrandCostingSheet,
} from '../domain/costingSchemas';
import { guardFactoryCommentsOnSave, pomForTopic } from '../domain/factoryCommentEngine';
import {
  type FactoryComment,
  type FactoryCommentMention,
  FactoryCommentMentionSchema,
  type FactoryCommentReply,
} from '../domain/factoryCommentSchemas';
import {
  type FactoryEngineeringOverlay,
  FactoryEngineeringOverlaySchema,
  type StoredFactoryOverlayRecord,
} from '../domain/factoryOverlaySchemas';
import {
  applyBatchImportPlanToProject,
  applyImportPlanToProject,
  buildBatchImportPreviewPlan,
  buildImportPreviewPlan,
  IMPORT_BATCH_PREVIEW_ID_PREFIX,
  IMPORT_PREVIEW_ID_PREFIX,
  preparePortableArchiveClone,
  proposeColumnMappings,
  proposeWorkbookSheetMappings,
} from '../domain/importEngine';
import {
  type BatchImportCommitRequest,
  BatchImportCommitRequestSchema,
  type BatchImportPreviewPlan,
  BatchImportPreviewPlanSchema,
  type ImportCommitRequest,
  ImportCommitRequestSchema,
  type ImportHistoryJobRecord,
  ImportHistoryJobRecordSchema,
  type ImportMappingConfiguration,
  ImportMappingConfigurationSchema,
  type ImportPreviewPlan,
  ImportPreviewPlanSchema,
  type ImportTargetDomain,
  type ParsedImportDocument,
  ParsedImportDocumentSchema,
  type SavedMappingProfile,
  SavedMappingProfileSchema,
  type SuggestedWorkbookSheetMapping,
} from '../domain/importSchemas';
import {
  type CreateLibraryColorwayInput,
  CreateLibraryColorwayInputSchema,
  type CreateLibraryMaterialInput,
  CreateLibraryMaterialInputSchema,
  type CreateLibraryPomInput,
  CreateLibraryPomInputSchema,
  isLibraryAssetId,
  type LibraryAssetRecord,
  type LibraryColorwayRecord,
  LibraryColorwayRecordSchema,
  type LibraryImportDuplicateStrategy,
  type LibraryImportPreviewRow,
  type LibraryImportResult,
  LibraryImportResultSchema,
  type LibraryItemType,
  type LibraryMaterialRecord,
  LibraryMaterialRecordSchema,
  type LibraryPomRecord,
  LibraryPomRecordSchema,
  type LibraryWhereUsedEntry,
  type PropagateLibraryItemInput,
  PropagateLibraryItemInputSchema,
  type PropagateLibraryItemResult,
  type UpdateLibraryColorwayInput,
  UpdateLibraryColorwayInputSchema,
  type UpdateLibraryMaterialInput,
  UpdateLibraryMaterialInputSchema,
  type UpdateLibraryPomInput,
  UpdateLibraryPomInputSchema,
} from '../domain/materialLibrarySchemas';
import { parseMaterialSpreadsheet } from '../domain/materialLibrarySpreadsheet';
import {
  applyLibraryColorwayToLinkedItem,
  applyLibraryMaterialToLinkedItem,
  applyLibraryPomToLinkedItem,
  isProjectEligibleForPropagation,
} from '../domain/materialLibrarySync';
import { requireValidProjectDimensions } from '../domain/measurementBounds';
import { convertTraceableDimension, recalculateAllProjectPoms } from '../domain/measurementEngine';
import {
  captureConsistentExportSource,
  type ExportRevisionMetadata,
  type ExportSubmissionMetadata,
  type PdfAutomatedChangelogSnapshot,
  type PdfResolvedBinaryAssets,
  type RenderedPdfDocumentResult,
  renderTechPackPdfDocument,
} from '../domain/pdfPublishingEngine';
import {
  CURRENT_PDF_CONFIG_SCHEMA_VERSION,
  completePdfSectionConfiguration,
  createDefaultPdfConfigurationForPreset,
  PDF_PUBLISHING_ENGINE_VERSION,
  type PdfDocumentConfiguration,
  PdfDocumentConfigurationSchema,
  type PdfExportAuditRecord,
  PdfExportAuditRecordSchema,
  type PdfExportSourceType,
  type PdfPublishRequestInput,
  PdfPublishRequestSchema,
  type SavedPdfLayoutPresetRecord,
  SavedPdfLayoutPresetRecordSchema,
} from '../domain/pdfPublishingSchemas';
import { guardSampleRoundsOnSave } from '../domain/sampleEngine';
import {
  type AuditEvent,
  AuditEventSchema,
  CURRENT_SCHEMA_VERSION,
  type MeasurementUnit,
  migrateProjectSchema,
  type ProjectLifecycleState,
  type ProjectRevisionRecord,
  type ProjectRevisionSummary,
  type SubmissionSnapshotRecord,
  type SubmissionSnapshotSummary,
  type TechPackProject,
  TechPackProjectSchema,
  type TraceableNumber,
  updateTraceableNumberWithInvalidation,
} from '../domain/schemas';
import { compareSubmissionSnapshots } from '../domain/submissionComparisonEngine';
import type { SubmissionWorkflowState } from '../domain/submissionWorkflowSchemas';
import { BUILTIN_PRODUCT_TEMPLATE_CATALOG } from '../domain/templateCatalog';
import {
  applyNonDestructiveTemplateMigration,
  compareProjectWithTemplateVersion,
  composeTemplateBlueprint,
  instantiateProjectFromTemplate as instantiateProjectFromTemplateEngine,
  type TemplateMigrationDiffReport,
  validateTemplateBlueprint,
} from '../domain/templateEngine';
import {
  type ProductTemplateBlueprint,
  ProductTemplateBlueprintSchema,
  type TemplateCatalogEntry,
  type TemplateLifecycleState,
  type TemplateProductFamilyId,
  type TemplateValidationReport,
  type TemplateVersionSnapshot,
  TemplateVersionSnapshotSchema,
} from '../domain/templateSchemas';
import { stampThreeDImportsOnSave } from '../domain/threeDEngine';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES, identityAccessService } from '../services/authService';
import type {
  ActorIdentity,
  BatchUpdateProjectItemResult,
  BatchUpdateProjectsInput,
  BatchUpdateProjectsResponse,
  CreateProjectInput,
  CreateTemplateDraftInput,
  GuestShareInspectResult,
  GuestShareLinkSummary,
  IAuditLogService,
  IDocumentImportRepository,
  InstantiateProjectFromTemplateInput,
  IPdfPublishingRepository,
  IProjectRepository,
  ITemplateLibraryRepository,
  ManagedFolderSummary,
  ProjectDetailRecord,
  ProjectListEntry,
  ProjectListFilter,
  TemplateListFilter,
  UpdateProjectInput,
  UpdateTemplateDraftInput,
} from '../services/contracts';
import { LIBRARY_ASSET_SELECT_COLUMNS, type LibraryAssetRow, parseLibraryAssetRow } from './assetRecordMappers';
import { BATCH_R2_READ_CONCURRENCY, mapWithConcurrency } from './asyncConcurrency';
import { sanitizeLicensedCareSymbolPackGlyphs } from './careSymbolPackSanitizer';
import { type ID1CompatibleSqlDriver, type ID1PreparedStatement, NodeSqliteD1Driver } from './cloudStorageAbstraction';
import { decodeHistoryCursor, encodeHistoryCursor } from './historyCursor';
import { runSynchronousMigrations } from './migrations';
import {
  buildMaterializedProjectSummary,
  type MaterializedProjectSummary,
  parseMaterializedProjectSummary,
  serializeMaterializedProjectSummary,
} from './projectSummary';
import {
  AuthRateLimiter,
  generateSecureOpaqueToken,
  hashOpaqueToken,
  hashPasswordScrypt,
  verifyPasswordScrypt,
} from './securityService';

const ASSET_IN_CLAUSE_CHUNK_SIZE = 50;

export interface BatchStructuredExportEntry {
  project: TechPackProject;
  workingProject: TechPackProject;
  factoryOverlay: FactoryEngineeringOverlay | null;
  showSupplierNames: boolean;
  latestSubmission: {
    id: string;
    submitted_revision: number;
    review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
    immutable_payload_json: string;
  } | null;
}

interface PreResolvedPdfAssetRow {
  id: string;
  project_id: string;
  organization_id: string;
  file_name: string;
  mime_type: string;
  r2_object_key: string;
  is_submission_shared: number;
  deleted_at: string | null;
}

interface PreResolvedSubmissionMetaRow {
  submission_state: string;
  factory_approval_status: string;
  submission_sequence: number | null;
}

interface PreResolvedPdfPublishContext {
  rawLiveProject?: TechPackProject;
  savedPdfConfigRow?: { config_json: string } | null;
  showSupplierNamesDefault?: boolean;
  submissions?: ExportSubmissionMetadata[];
  submissionMetaById?: Map<string, PreResolvedSubmissionMetaRow>;
  latestSubmissionPayload?: { id: string; immutablePayloadJson: string } | null;
  revisions?: ExportRevisionMetadata[];
  assetsById?: Map<string, PreResolvedPdfAssetRow>;
  factoryOverlay?: FactoryEngineeringOverlay | null;
  careSymbolPack?: WorkspaceCareSymbolPack | null;
}

type SubmissionSummaryRow = {
  id: string;
  project_id: string;
  submitted_revision: number;
  submitted_by_user_id: string;
  submitted_by_name: string;
  submitted_at: string;
  customer_notes: string;
  review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
  feedback_json: string;
};

type SubmissionRow = SubmissionSummaryRow & {
  immutable_payload_json: string;
};

type ReadableSubmissionRow = {
  id?: string;
  review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
  immutable_payload_json?: string;
};

const submissionSummaryColumns = `
  id, project_id, submitted_revision, submitted_by_user_id, submitted_by_name,
  submitted_at, customer_notes, review_status, feedback_json`;

const submissionColumns = `
  id, project_id, submitted_revision, submitted_by_user_id, submitted_by_name,
  submitted_at, customer_notes, review_status, immutable_payload_json, feedback_json`;

function parseSubmissionSummaryRow(row: SubmissionSummaryRow): SubmissionSnapshotSummary {
  return {
    id: row.id,
    projectId: row.project_id,
    submittedRevision: row.submitted_revision,
    submittedByUserId: row.submitted_by_user_id,
    submittedByName: row.submitted_by_name,
    submittedAt: row.submitted_at,
    customerNotes: row.customer_notes,
    reviewStatus: row.review_status,
    feedbackEntries: JSON.parse(row.feedback_json),
  };
}

function parseSubmissionRow(row: SubmissionRow): SubmissionSnapshotRecord {
  return {
    ...parseSubmissionSummaryRow(row),
    immutablePayloadJson: row.immutable_payload_json,
  };
}

type ImportJobRow = {
  id: string;
  project_id: string;
  organization_id: string;
  actor_user_id: string;
  actor_display_name: string;
  source_asset_id: string;
  file_name: string;
  file_sha256_hex: string;
  detected_format: string;
  target_domain: string;
  parser_version: string;
  mapping_profile_id: string | null;
  status: string;
  idempotency_key: string | null;
  based_on_revision: number;
  created_revision_number: number | null;
  accepted_records_count: number;
  rejected_records_count: number;
  warnings_count: number;
  applied_changes_json: string;
  warnings_json: string;
  sheet_names_json?: string | null;
  created_at: string;
  committed_at: string | null;
};

const importJobColumns = `
  id, project_id, organization_id, actor_user_id, actor_display_name,
  source_asset_id, file_name, file_sha256_hex, detected_format,
  target_domain, parser_version, mapping_profile_id, status,
  idempotency_key, based_on_revision, created_revision_number,
  accepted_records_count, rejected_records_count, warnings_count,
  applied_changes_json, warnings_json, sheet_names_json, created_at, committed_at`;

function parseImportJob(row: ImportJobRow): ImportHistoryJobRecord {
  let parsedSheetNames: string[] = [];
  if (row.sheet_names_json) {
    try {
      const raw = JSON.parse(row.sheet_names_json);
      if (Array.isArray(raw)) {
        parsedSheetNames = raw.filter((v): v is string => typeof v === 'string');
      }
    } catch {
      parsedSheetNames = [];
    }
  }
  return ImportHistoryJobRecordSchema.parse({
    id: row.id,
    projectId: row.project_id,
    organizationId: row.organization_id,
    actorUserId: row.actor_user_id,
    actorDisplayName: row.actor_display_name,
    sourceAssetId: row.source_asset_id,
    fileName: row.file_name,
    fileSha256Hex: row.file_sha256_hex,
    detectedFormat: row.detected_format,
    targetDomain: row.target_domain,
    parserVersion: row.parser_version,
    mappingProfileId: row.mapping_profile_id,
    status: row.status,
    idempotencyKey: row.idempotency_key,
    basedOnRevision: row.based_on_revision,
    createdRevisionNumber: row.created_revision_number,
    acceptedRecordsCount: row.accepted_records_count,
    rejectedRecordsCount: row.rejected_records_count,
    warningsCount: row.warnings_count,
    appliedChangesSummary: JSON.parse(row.applied_changes_json),
    warnings: JSON.parse(row.warnings_json),
    sheetNames: parsedSheetNames,
    createdAt: row.created_at,
    committedAt: row.committed_at,
  });
}

type LibraryRecordBaseRow = {
  id: string;
  organization_id: string;
  version: number;
  is_archived: number;
  spec_json: string;
  created_by_user_id: string;
  updated_by_user_id: string;
  created_at: string;
  updated_at: string;
};

type LibraryMaterialRow = LibraryRecordBaseRow & {
  material_class: 'fabric' | 'trim';
  material_code: string;
  material_name: string;
};

type LibraryColorwayRow = LibraryRecordBaseRow & {
  code: string;
  name: string;
  pantone_or_color_ref: string;
  hex_preview: string | null;
};

type LibraryUsageSummary = {
  whereUsedCount: number;
  linkedDraftCount: number;
};

type LibraryRowParseOptions = Partial<LibraryUsageSummary> & {
  whereUsed?: LibraryWhereUsedEntry[];
};

const libraryMaterialColumns = `
  id, organization_id, material_class, material_code, material_name,
  version, is_archived, spec_json, created_by_user_id, updated_by_user_id,
  created_at, updated_at`;

const libraryColorwayColumns = `
  id, organization_id, code, name, pantone_or_color_ref, hex_preview,
  version, is_archived, spec_json, created_by_user_id, updated_by_user_id,
  created_at, updated_at`;

function summarizeLibraryWhereUsed(whereUsed: LibraryWhereUsedEntry[]): LibraryUsageSummary {
  const linked = whereUsed.filter((w) => w.syncMode === 'linked');
  const uniqueProjects = new Set(linked.map((w) => w.projectId));
  const uniqueDrafts = new Set(linked.filter((w) => w.isDraftEligible).map((w) => w.projectId));
  return {
    whereUsedCount: uniqueProjects.size,
    linkedDraftCount: uniqueDrafts.size,
  };
}

function buildLibraryRecordBase(row: LibraryRecordBaseRow, options: LibraryRowParseOptions = {}) {
  return {
    id: row.id,
    organizationId: row.organization_id,
    version: Number(row.version),
    isArchived: Boolean(row.is_archived),
    spec: JSON.parse(row.spec_json),
    createdByUserId: row.created_by_user_id,
    updatedByUserId: row.updated_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    whereUsedCount: options.whereUsedCount ?? 0,
    linkedDraftCount: options.linkedDraftCount ?? 0,
    ...(options.whereUsed !== undefined ? { whereUsed: options.whereUsed } : {}),
  };
}

function parseLibraryMaterialRow(row: LibraryMaterialRow, options: LibraryRowParseOptions = {}): LibraryMaterialRecord {
  return LibraryMaterialRecordSchema.parse({
    ...buildLibraryRecordBase(row, options),
    materialClass: row.material_class,
    materialCode: row.material_code,
    materialName: row.material_name,
  });
}

function parseLibraryColorwayRow(row: LibraryColorwayRow, options: LibraryRowParseOptions = {}): LibraryColorwayRecord {
  return LibraryColorwayRecordSchema.parse({
    ...buildLibraryRecordBase(row, options),
    code: row.code,
    name: row.name,
    pantoneOrColorRef: row.pantone_or_color_ref,
    hexPreview: row.hex_preview,
  });
}

const libraryArchiveConfig: Record<
  LibraryItemType,
  {
    updateSql: string;
    action: 'library.material_archived' | 'library.colorway_archived' | 'library.pom_archived';
    label: string;
  }
> = {
  material: {
    updateSql: `UPDATE library_materials
       SET is_archived = ?, updated_by_user_id = ?, updated_at = ?
       WHERE id = ? AND organization_id = ?`,
    action: 'library.material_archived',
    label: 'library material',
  },
  colorway: {
    updateSql: `UPDATE library_colorways
       SET is_archived = ?, updated_by_user_id = ?, updated_at = ?
       WHERE id = ? AND organization_id = ?`,
    action: 'library.colorway_archived',
    label: 'library colorway',
  },
  pom: {
    updateSql: `UPDATE library_poms
       SET is_archived = ?, updated_by_user_id = ?, updated_at = ?
       WHERE id = ? AND organization_id = ?`,
    action: 'library.pom_archived',
    label: 'library POM',
  },
};

export class OptimisticConcurrencyError extends Error {
  public readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'OptimisticConcurrencyError';
  }
}

export class NotFoundError extends Error {
  public readonly statusCode = 404;
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

/**
 * SQLite / Cloudflare D1-Compatible Repository & Audit Log Service (Prompt 03 §7, §8 & Prompt 06 §§13–15, 22 & Prompt 07 §§14–18 & Prompt 08).
 *
 * Operates through `ID1CompatibleSqlDriver` using asynchronous prepared statements (`await stmt.all()`,
 * `await stmt.first()`, `await stmt.run()`) and atomic batch transactions (`await driver.batch([...])`).
 */
function resolveDefaultPdfExportRateLimit(): number {
  const configured = Number.parseInt(process.env.PDF_EXPORT_RATE_LIMIT_MAX ?? '', 10);
  return Number.isFinite(configured) && configured > 0 ? configured : 20;
}

export class SqliteTechPackStore
  implements
    IProjectRepository,
    IAuditLogService,
    ITemplateLibraryRepository,
    IDocumentImportRepository,
    IPdfPublishingRepository
{
  public readonly driver: ID1CompatibleSqlDriver;
  public readonly dbPath: string;
  public readonly appliedMigrations: string[];
  private readonly exportWindowBuckets = new AuthRateLimiter(
    resolveDefaultPdfExportRateLimit(),
    60_000,
    10_000,
    (retryAfter, maxExportsPerMinute) =>
      `PDF export rate limit exceeded (${maxExportsPerMinute} exports/min). Please wait ${retryAfter}s before generating another PDF.`,
  );

  constructor(driverOrFilePath: string | ID1CompatibleSqlDriver = ':memory:') {
    if (typeof driverOrFilePath === 'string') {
      this.driver = new NodeSqliteD1Driver(driverOrFilePath);
    } else {
      this.driver = driverOrFilePath;
    }
    this.dbPath = this.driver.storageLocation;
    this.appliedMigrations = runSynchronousMigrations(this.driver);
    this.seedBuiltinTemplatesIfEmpty();
  }

  public getDiagnostics(): {
    driverName: string;
    storageLocation: string;
    isProductionDurable: boolean;
    persistenceTier: string;
    dataLossDisclaimer: string;
    tablesInitialized: string[];
    appliedMigrations: string[];
    projectCount: number;
  } {
    const tableRows = this.driver
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC")
      .allSync<{ name: string }>();
    const countRow = this.driver.prepare('SELECT COUNT(*) as cnt FROM projects').firstSync<{ cnt: number }>();

    return {
      driverName: this.driver.driverName,
      storageLocation: this.driver.storageLocation,
      isProductionDurable: this.driver.isProductionDurable,
      persistenceTier: this.driver.persistenceTier,
      dataLossDisclaimer: this.driver.dataLossDisclaimer,
      tablesInitialized: tableRows.map((r) => r.name),
      appliedMigrations: this.appliedMigrations,
      projectCount: countRow?.cnt ?? 0,
    };
  }

  public seedDevelopmentStarterIfEmpty(): void {
    const countRow = this.driver.prepare('SELECT COUNT(*) as cnt FROM projects').firstSync<{ cnt: number }>();
    if ((countRow?.cnt ?? 0) > 0) {
      return;
    }

    const alphaActor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const nowIso = new Date().toISOString();
    const structures = buildInitialCategoryStructures('training_apparel', alphaActor.userId, nowIso);

    const starterProject: TechPackProject = {
      id: 'prj_dev_starter_01',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      organizationId: alphaActor.organizationId,
      ownerUserId: alphaActor.userId,
      lifecycleState: 'in_progress',
      editingMode: 'guided',
      revisionNumber: 1,
      revisionLabel: 'Rev 1.0',
      revisionNotes: 'Initial structural specification setup (unverified draft dimensions).',
      style: {
        styleCode: 'RUN-DEV-101',
        styleName: 'AeroGrid Quarter-Zip Training Midlayer',
        seasonOrCollection: 'FW26 Core Endurance',
        customerReference: 'AN-2026-QZ01',
        categoryId: 'training_apparel',
        productSummary:
          'Lightweight articulated quarter-zip training midlayer with reverse-coil center front zipper and flatlock raglan sleeve seams. Values require pattern verification prior to factory release.',
        targetGenderOrFit: 'unisex',
        countryOfOriginTarget: 'Portugal',
      },
      organization: {
        folder: 'FW26 Endurance Capsule',
        collectionName: 'Core Training',
        tags: ['quarter-zip', 'midlayer', 'unverified-draft'],
        isFavorite: true,
      },
      baseMeasurementUnit: 'cm',
      sizeSystem: structures.sizeSystem,
      colorways: [
        {
          id: 'cw_starter_1',
          code: 'BLK-01',
          name: 'Carbon Ink',
          pantoneOrColorRef: {
            value: 'PANTONE 19-4006 TCX (Reference Only)',
            origin: 'user_supplied',
            verificationStatus: 'unverified',
            updatedAt: nowIso,
            updatedBy: alphaActor.userId,
          },
          hexPreview: '#1C1917',
          status: 'active',
          notes: 'Lab dip pending mill confirmation.',
        },
        {
          id: 'cw_starter_2',
          code: 'STN-02',
          name: 'Raw Limestone',
          pantoneOrColorRef: {
            value: 'PANTONE 12-0304 TCX (Reference Only)',
            origin: 'user_supplied',
            verificationStatus: 'unverified',
            updatedAt: nowIso,
            updatedBy: alphaActor.userId,
          },
          hexPreview: '#D6D3D1',
          status: 'planned',
          notes: 'Secondary colorway.',
        },
      ],
      pointsOfMeasure: structures.pointsOfMeasure,
      bomEntries: structures.bomEntries,
      constructionSpecs: structures.constructionSpecs,
      decorationSpecs: [],
      labelPackagingSpecs: [],
      drawings: structures.drawings,
      customSections: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      lastSavedByUserId: alphaActor.userId,
    };

    const insertPrjStmt = this.buildInsertProjectStatement(starterProject);
    const { stmt: insertRevStmt } = this.buildInsertRevisionStatement(starterProject, alphaActor.userId);
    insertPrjStmt.runSync();
    insertRevStmt.runSync();
    this.recordEventSync({
      actorUserId: alphaActor.userId,
      actorRole: alphaActor.role,
      organizationId: alphaActor.organizationId,
      action: 'project.created',
      targetProjectId: starterProject.id,
      summary: `Initialized development starter project ${starterProject.style.styleCode} (${starterProject.style.styleName})`,
      metadata: { source: 'development_fixture_seed' },
    });
  }

  public async hasSubmittedSnapshotAsync(projectId: string): Promise<boolean> {
    const row = await this.driver
      .prepare('SELECT 1 AS found FROM submissions WHERE project_id = ? LIMIT 1')
      .bind(projectId)
      .first<{ found: number }>();
    return Boolean(row);
  }

  private async getLatestSubmissionRowsByProjectIdsAsync(projectIds: string[]): Promise<
    Map<
      string,
      {
        id: string;
        submitted_revision: number;
        review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
        immutable_payload_json: string;
      }
    >
  > {
    const result = new Map<
      string,
      {
        id: string;
        submitted_revision: number;
        review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
        immutable_payload_json: string;
      }
    >();
    const uniqueProjectIds = Array.from(new Set(projectIds));
    if (uniqueProjectIds.length === 0) {
      return result;
    }

    const CHUNK_SIZE = 500;
    for (let i = 0; i < uniqueProjectIds.length; i += CHUNK_SIZE) {
      const chunk = uniqueProjectIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = await this.driver
        .prepare(
          `SELECT project_id, id, submitted_revision, review_status, immutable_payload_json
           FROM (
             SELECT
               project_id,
               id,
               submitted_revision,
               review_status,
               immutable_payload_json,
               ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY submitted_at DESC) AS rn
             FROM submissions
             WHERE project_id IN (${placeholders})
           )
           WHERE rn = 1`,
        )
        .bind(...chunk)
        .all<{
          project_id: string;
          id: string;
          submitted_revision: number;
          review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
          immutable_payload_json: string;
        }>();

      for (const row of rows) {
        result.set(row.project_id, {
          id: row.id,
          submitted_revision: row.submitted_revision,
          review_status: row.review_status,
          immutable_payload_json: row.immutable_payload_json,
        });
      }
    }

    return result;
  }

  private async getLatestSubmissionRowAsync(projectId: string): Promise<{
    id: string;
    submitted_revision: number;
    review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
    immutable_payload_json: string;
  } | null> {
    const row = await this.driver
      .prepare(
        `SELECT id, submitted_revision, review_status, immutable_payload_json
         FROM submissions
         WHERE project_id = ?
         ORDER BY submitted_at DESC
         LIMIT 1`,
      )
      .bind(projectId)
      .first<{
        id: string;
        submitted_revision: number;
        review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
        immutable_payload_json: string;
      }>();
    return row ?? null;
  }

  private async getLatestSubmissionSummaryRowsByProjectIdsAsync(projectIds: string[]): Promise<
    Map<
      string,
      {
        id: string;
        review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
        summary_json: string | null;
      }
    >
  > {
    const result = new Map<
      string,
      {
        id: string;
        review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
        summary_json: string | null;
      }
    >();
    const uniqueProjectIds = Array.from(new Set(projectIds));
    if (uniqueProjectIds.length === 0) {
      return result;
    }

    const CHUNK_SIZE = 500;
    for (let i = 0; i < uniqueProjectIds.length; i += CHUNK_SIZE) {
      const chunk = uniqueProjectIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = await this.driver
        .prepare(
          `SELECT project_id, id, review_status, summary_json
           FROM (
             SELECT
               project_id,
               id,
               review_status,
               summary_json,
               ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY submitted_at DESC) AS rn
             FROM submissions
             WHERE project_id IN (${placeholders})
           )
           WHERE rn = 1`,
        )
        .bind(...chunk)
        .all<{
          project_id: string;
          id: string;
          review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
          summary_json: string | null;
        }>();

      for (const row of rows) {
        result.set(row.project_id, {
          id: row.id,
          review_status: row.review_status,
          summary_json: row.summary_json,
        });
      }
    }

    return result;
  }

  private async backfillProjectSummariesAsync(projectIds: string[]): Promise<Map<string, MaterializedProjectSummary>> {
    const result = new Map<string, MaterializedProjectSummary>();
    const uniqueProjectIds = Array.from(new Set(projectIds));
    if (uniqueProjectIds.length === 0) {
      return result;
    }

    const CHUNK_SIZE = 500;
    const updateStmts: ID1PreparedStatement[] = [];
    for (let i = 0; i < uniqueProjectIds.length; i += CHUNK_SIZE) {
      const chunk = uniqueProjectIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = await this.driver
        .prepare(`SELECT id, payload_json FROM projects WHERE id IN (${placeholders})`)
        .bind(...chunk)
        .all<{ id: string; payload_json: string }>();

      for (const row of rows) {
        const workingProject = migrateProjectSchema(JSON.parse(row.payload_json));
        const summary = buildMaterializedProjectSummary(workingProject);
        result.set(row.id, summary);
        updateStmts.push(
          this.driver
            .prepare('UPDATE projects SET summary_json = ? WHERE id = ? AND summary_json IS NULL')
            .bind(JSON.stringify(summary), row.id),
        );
      }
    }

    if (updateStmts.length > 0) {
      await this.driver.batch(updateStmts);
    }

    return result;
  }

  private async backfillSubmissionSummariesAsync(
    submissionIds: string[],
  ): Promise<Map<string, MaterializedProjectSummary>> {
    const result = new Map<string, MaterializedProjectSummary>();
    const uniqueSubmissionIds = Array.from(new Set(submissionIds));
    if (uniqueSubmissionIds.length === 0) {
      return result;
    }

    const CHUNK_SIZE = 500;
    const updateStmts: ID1PreparedStatement[] = [];
    for (let i = 0; i < uniqueSubmissionIds.length; i += CHUNK_SIZE) {
      const chunk = uniqueSubmissionIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = await this.driver
        .prepare(`SELECT id, immutable_payload_json FROM submissions WHERE id IN (${placeholders})`)
        .bind(...chunk)
        .all<{ id: string; immutable_payload_json: string }>();

      for (const row of rows) {
        const submittedSnapshot = migrateProjectSchema(JSON.parse(row.immutable_payload_json));
        const summary = buildMaterializedProjectSummary(submittedSnapshot, { includeFactorySharing: false });
        result.set(row.id, summary);
        updateStmts.push(
          this.driver
            .prepare('UPDATE submissions SET summary_json = ? WHERE id = ? AND summary_json IS NULL')
            .bind(JSON.stringify(summary), row.id),
        );
      }
    }

    if (updateStmts.length > 0) {
      await this.driver.batch(updateStmts);
    }

    return result;
  }

  private buildInsertProjectStatement(project: TechPackProject): ID1PreparedStatement {
    const validated = TechPackProjectSchema.parse(project);
    const summaryJson = serializeMaterializedProjectSummary(validated);
    return this.driver
      .prepare(
        `INSERT INTO projects (
          id, organization_id, owner_user_id, style_code, style_name, category_id,
          lifecycle_state, folder, is_favorite, revision_number, updated_at, created_at, payload_json, summary_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        validated.id,
        validated.organizationId,
        validated.ownerUserId,
        validated.style.styleCode,
        validated.style.styleName,
        validated.style.categoryId,
        validated.lifecycleState,
        validated.organization.folder,
        validated.organization.isFavorite ? 1 : 0,
        validated.revisionNumber,
        validated.updatedAt,
        validated.createdAt,
        JSON.stringify(validated),
        summaryJson,
      );
  }

  private nextProjectSaveTime(previous: TechPackProject): string {
    const priorTime = Date.parse(previous.updatedAt);
    const currentTime = Date.now();
    return new Date(priorTime >= currentTime ? priorTime + 1 : currentTime).toISOString();
  }

  private buildSaveProjectStatement(
    project: TechPackProject,
    priorPayload?: string,
    importJobId?: string,
  ): ID1PreparedStatement {
    const validated = TechPackProjectSchema.parse(project);
    const summaryJson = serializeMaterializedProjectSummary(validated);
    return this.driver
      .prepare(
        `UPDATE projects SET
          style_code = ?,
          style_name = ?,
          category_id = ?,
          lifecycle_state = ?,
          folder = ?,
          is_favorite = ?,
          revision_number = ?,
          updated_at = ?,
          payload_json = ?,
          summary_json = ?
        WHERE id = ?${priorPayload === undefined ? '' : ' AND payload_json = ?'}
          ${importJobId === undefined ? '' : 'AND EXISTS (SELECT 1 FROM import_jobs WHERE id = ?)'}`,
      )
      .bind(
        validated.style.styleCode,
        validated.style.styleName,
        validated.style.categoryId,
        validated.lifecycleState,
        validated.organization.folder,
        validated.organization.isFavorite ? 1 : 0,
        validated.revisionNumber,
        validated.updatedAt,
        JSON.stringify(validated),
        summaryJson,
        validated.id,
        ...(priorPayload === undefined ? [] : [priorPayload]),
        ...(importJobId === undefined ? [] : [importJobId]),
      );
  }

  private buildInsertRevisionStatement(
    project: TechPackProject,
    actorUserId: string,
    priorPayload?: string,
    importJobId?: string,
  ): { revRecord: ProjectRevisionRecord; stmt: ID1PreparedStatement } {
    const revRecord: ProjectRevisionRecord = {
      id: `rev_${project.id}_r${project.revisionNumber}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      projectId: project.id,
      organizationId: project.organizationId,
      revisionNumber: project.revisionNumber,
      revisionLabel: project.revisionLabel,
      revisionNotes: project.revisionNotes,
      createdByUserId: actorUserId,
      createdAt: project.updatedAt,
      snapshotJson: JSON.stringify(project),
    };

    const stmt = this.driver
      .prepare(
        `INSERT INTO project_revisions (
          id, project_id, organization_id, revision_number, revision_label,
          revision_notes, created_by_user_id, created_at, snapshot_json
        ) ${
          priorPayload === undefined && importJobId === undefined
            ? 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
            : `SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE 1 = 1
              ${priorPayload === undefined ? '' : 'AND EXISTS (SELECT 1 FROM projects WHERE id = ? AND payload_json = ?)'}
              ${importJobId === undefined ? '' : 'AND EXISTS (SELECT 1 FROM import_jobs WHERE id = ?)'}`
        }`,
      )
      .bind(
        revRecord.id,
        revRecord.projectId,
        revRecord.organizationId,
        revRecord.revisionNumber,
        revRecord.revisionLabel,
        revRecord.revisionNotes,
        revRecord.createdByUserId,
        revRecord.createdAt,
        revRecord.snapshotJson,
        ...(priorPayload === undefined ? [] : [project.id, priorPayload]),
        ...(importJobId === undefined ? [] : [importJobId]),
      );

    return { revRecord, stmt };
  }

  async listProjects(actor: ActorIdentity, filter?: ProjectListFilter): Promise<TechPackProject[]> {
    if (!actor?.userId || !actor.organizationId) {
      return [];
    }
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      return [];
    }
    if (actor.role !== 'customer' && actor.role !== 'staff' && actor.role !== 'admin' && actor.role !== 'factory') {
      return [];
    }

    const draftFilterClauses: string[] = [];
    const draftFilterBindings: Array<string | number> = [];
    if (filter) {
      if (filter.lifecycleState === 'all_active') {
        draftFilterClauses.push("p.lifecycle_state != 'archived'");
      } else if (filter.lifecycleState && filter.lifecycleState !== 'all') {
        draftFilterClauses.push('p.lifecycle_state = ?');
        draftFilterBindings.push(filter.lifecycleState);
      }

      if (filter.categoryId && filter.categoryId !== 'all') {
        draftFilterClauses.push('p.category_id = ?');
        draftFilterBindings.push(filter.categoryId);
      }

      if (filter.folder && filter.folder !== 'all') {
        draftFilterClauses.push('p.folder = ?');
        draftFilterBindings.push(filter.folder);
      }

      if (filter.onlyFavorites) {
        draftFilterClauses.push('p.is_favorite = 1');
      }
    }

    let rows: Array<{ id: string; organization_id: string; payload_json: string }>;
    if (actor.role === 'customer') {
      const whereSql = ['p.organization_id = ?', ...draftFilterClauses].join(' AND ');
      rows = await this.driver
        .prepare(
          `SELECT p.id, p.organization_id, p.payload_json
           FROM projects p
           WHERE ${whereSql}
           ORDER BY p.updated_at DESC`,
        )
        .bind(actor.organizationId, ...draftFilterBindings)
        .all<{ id: string; organization_id: string; payload_json: string }>();
    } else if (actor.role === 'staff' || actor.role === 'admin') {
      const internalBranch = ['p.organization_id = ?', ...draftFilterClauses].join(' AND ');
      rows = await this.driver
        .prepare(
          `SELECT p.id, p.organization_id, p.payload_json
           FROM projects p
           WHERE (${internalBranch})
              OR (p.organization_id != ? AND EXISTS (SELECT 1 FROM submissions s WHERE s.project_id = p.id))
           ORDER BY p.updated_at DESC`,
        )
        .bind(actor.organizationId, ...draftFilterBindings, actor.organizationId)
        .all<{ id: string; organization_id: string; payload_json: string }>();
    } else {
      rows = await this.driver
        .prepare(
          `SELECT p.id, p.organization_id, p.payload_json
           FROM projects p
           WHERE EXISTS (SELECT 1 FROM submissions s WHERE s.project_id = p.id)
           ORDER BY p.updated_at DESC`,
        )
        .all<{ id: string; organization_id: string; payload_json: string }>();
    }

    const parsedCandidates: Array<{
      workingProject: TechPackProject;
      canReadDraft: boolean;
    }> = [];
    const externalProjectIds: string[] = [];

    for (const row of rows) {
      const workingProject = migrateProjectSchema(JSON.parse(row.payload_json));
      const canReadDraft = identityAccessService.canReadWorkingDraft(actor, workingProject);
      if (!canReadDraft) {
        if (!identityAccessService.canReadProject(actor, workingProject, true)) {
          continue;
        }
        externalProjectIds.push(workingProject.id);
      }
      parsedCandidates.push({ workingProject, canReadDraft });
    }

    const latestSubmissionsByProjectId =
      externalProjectIds.length > 0
        ? await this.getLatestSubmissionRowsByProjectIdsAsync(externalProjectIds)
        : new Map<
            string,
            {
              id: string;
              submitted_revision: number;
              review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
              immutable_payload_json: string;
            }
          >();

    const accessibleProjects: TechPackProject[] = [];
    for (const { workingProject, canReadDraft } of parsedCandidates) {
      let project = workingProject;
      const latestSub = !canReadDraft ? (latestSubmissionsByProjectId.get(project.id) ?? null) : null;

      if (!identityAccessService.canReadProject(actor, project, latestSub !== null)) {
        continue;
      }

      // CRITICAL SECURITY ENFORCEMENT (Prompt 03 §6 & §12):
      // If actor is RUN APPAREL Staff/Admin reading an external customer project,
      // serve ONLY the immutable submitted snapshot, NEVER the customer's unsubmitted working draft edits!
      if (!canReadDraft) {
        if (!latestSub) {
          continue;
        }
        const submittedSnapshot = migrateProjectSchema(JSON.parse(latestSub.immutable_payload_json));
        project = this.redactFactoryCommentsForActor(
          actor,
          {
            ...submittedSnapshot,
            lifecycleState: latestSub.review_status === 'pending_staff_review' ? 'submitted' : 'reviewed',
          },
          workingProject,
        );
      }

      if (filter) {
        if (filter.lifecycleState === 'all_active' && project.lifecycleState === 'archived') {
          continue;
        } else if (
          filter.lifecycleState &&
          filter.lifecycleState !== 'all' &&
          filter.lifecycleState !== 'all_active' &&
          project.lifecycleState !== filter.lifecycleState
        ) {
          continue;
        }

        if (filter.categoryId && filter.categoryId !== 'all' && project.style.categoryId !== filter.categoryId) {
          continue;
        }

        if (filter.folder && filter.folder !== 'all' && project.organization.folder !== filter.folder) {
          continue;
        }

        if (filter.season && filter.season !== 'all') {
          const wantedSeason = filter.season.trim().toLowerCase();
          if (project.style.seasonOrCollection.trim().toLowerCase() !== wantedSeason) {
            continue;
          }
        }

        if (filter.tag && filter.tag !== 'all') {
          const wantedTag = filter.tag.trim().toLowerCase();
          if (!project.organization.tags.some((t) => t.trim().toLowerCase() === wantedTag)) {
            continue;
          }
        }

        if (filter.onlyFavorites && !project.organization.isFavorite) {
          continue;
        }

        if (filter.searchQuery && filter.searchQuery.trim().length > 0) {
          const q = filter.searchQuery.trim().toLowerCase();
          const hay = [
            project.style.styleCode,
            project.style.styleName,
            project.style.seasonOrCollection,
            project.style.customerReference,
            project.organization.folder,
            ...project.organization.tags,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) {
            continue;
          }
        }
      }

      accessibleProjects.push(project);
    }

    const sortBy = filter?.sortBy ?? 'updated_desc';
    const stageRank: Record<TechPackProject['lifecycleState'], number> = {
      draft: 0,
      in_progress: 1,
      submitted: 2,
      reviewed: 3,
      archived: 4,
    };
    accessibleProjects.sort((a, b) => {
      if (sortBy === 'updated_asc') return a.updatedAt.localeCompare(b.updatedAt);
      if (sortBy === 'name_asc') return a.style.styleName.localeCompare(b.style.styleName);
      if (sortBy === 'code_asc') return a.style.styleCode.localeCompare(b.style.styleCode);
      if (sortBy === 'season_asc') {
        const sa = a.style.seasonOrCollection.trim();
        const sb = b.style.seasonOrCollection.trim();
        if (sa && !sb) return -1;
        if (!sa && sb) return 1;
        const cmp = sa.localeCompare(sb, undefined, { sensitivity: 'base' });
        if (cmp !== 0) return cmp;
        return a.style.styleName.localeCompare(b.style.styleName);
      }
      if (sortBy === 'status_asc') {
        const diff = stageRank[a.lifecycleState] - stageRank[b.lifecycleState];
        if (diff !== 0) return diff;
        return b.updatedAt.localeCompare(a.updatedAt);
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    return accessibleProjects;
  }

  async getProjectAuthMetadata(projectId: string): Promise<Pick<TechPackProject, 'id' | 'organizationId'>> {
    const row = await this.driver
      .prepare('SELECT id, organization_id FROM projects WHERE id = ?')
      .bind(projectId)
      .first<{ id: string; organization_id: string }>();

    if (!row) {
      throw new NotFoundError(`Project "${projectId}" was not found.`);
    }

    return {
      id: row.id,
      organizationId: row.organization_id,
    };
  }

  async listProjectSummaries(actor: ActorIdentity, filter?: ProjectListFilter): Promise<ProjectListEntry[]> {
    if (!actor?.userId || !actor.organizationId) {
      return [];
    }
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      return [];
    }
    if (actor.role !== 'customer' && actor.role !== 'staff' && actor.role !== 'admin' && actor.role !== 'factory') {
      return [];
    }

    const draftFilterClauses: string[] = [];
    const draftFilterBindings: Array<string | number> = [];
    if (filter) {
      if (filter.lifecycleState === 'all_active') {
        draftFilterClauses.push("p.lifecycle_state != 'archived'");
      } else if (filter.lifecycleState && filter.lifecycleState !== 'all') {
        draftFilterClauses.push('p.lifecycle_state = ?');
        draftFilterBindings.push(filter.lifecycleState);
      }

      if (filter.categoryId && filter.categoryId !== 'all') {
        draftFilterClauses.push('p.category_id = ?');
        draftFilterBindings.push(filter.categoryId);
      }

      if (filter.folder && filter.folder !== 'all') {
        draftFilterClauses.push('p.folder = ?');
        draftFilterBindings.push(filter.folder);
      }

      if (filter.onlyFavorites) {
        draftFilterClauses.push('p.is_favorite = 1');
      }
    }

    type ProjectSummaryRow = {
      id: string;
      organization_id: string;
      lifecycle_state: ProjectLifecycleState;
      summary_json: string | null;
    };

    let rows: ProjectSummaryRow[];
    if (actor.role === 'customer') {
      const whereSql = ['p.organization_id = ?', ...draftFilterClauses].join(' AND ');
      rows = await this.driver
        .prepare(
          `SELECT p.id, p.organization_id, p.lifecycle_state, p.summary_json
           FROM projects p
           WHERE ${whereSql}
           ORDER BY p.updated_at DESC`,
        )
        .bind(actor.organizationId, ...draftFilterBindings)
        .all<ProjectSummaryRow>();
    } else if (actor.role === 'staff' || actor.role === 'admin') {
      const internalBranch = ['p.organization_id = ?', ...draftFilterClauses].join(' AND ');
      rows = await this.driver
        .prepare(
          `SELECT p.id, p.organization_id, p.lifecycle_state,
                  CASE WHEN p.organization_id = ? THEN p.summary_json ELSE NULL END AS summary_json
           FROM projects p
           WHERE (${internalBranch})
              OR (p.organization_id != ? AND EXISTS (SELECT 1 FROM submissions s WHERE s.project_id = p.id))
           ORDER BY p.updated_at DESC`,
        )
        .bind(actor.organizationId, actor.organizationId, ...draftFilterBindings, actor.organizationId)
        .all<ProjectSummaryRow>();
    } else {
      rows = await this.driver
        .prepare(
          `SELECT p.id, p.organization_id, p.lifecycle_state, p.summary_json
           FROM projects p
           WHERE EXISTS (SELECT 1 FROM submissions s WHERE s.project_id = p.id)
           ORDER BY p.updated_at DESC`,
        )
        .all<ProjectSummaryRow>();
    }

    const parsedProjectSummaries = new Map<string, MaterializedProjectSummary>();
    const missingProjectSummaryIds: string[] = [];

    for (const row of rows) {
      const canReadDraft = actor.role !== 'factory' && row.organization_id === actor.organizationId;
      if (canReadDraft || actor.role === 'factory') {
        const parsed = parseMaterializedProjectSummary(row.summary_json);
        if (parsed) {
          parsedProjectSummaries.set(row.id, parsed);
        } else {
          missingProjectSummaryIds.push(row.id);
        }
      }
    }

    if (missingProjectSummaryIds.length > 0) {
      const backfilled = await this.backfillProjectSummariesAsync(missingProjectSummaryIds);
      for (const [projectId, summary] of backfilled.entries()) {
        parsedProjectSummaries.set(projectId, summary);
      }
    }

    const candidates: Array<{
      row: ProjectSummaryRow;
      canReadDraft: boolean;
      workingSummary: MaterializedProjectSummary | null;
    }> = [];
    const externalProjectIds: string[] = [];

    for (const row of rows) {
      const canReadDraft = actor.role !== 'factory' && row.organization_id === actor.organizationId;
      const workingSummary = parsedProjectSummaries.get(row.id) ?? null;

      if (!canReadDraft) {
        if (actor.role === 'customer') {
          continue;
        }
        if (actor.role === 'factory') {
          const sharedIds = workingSummary?.sharedWithFactoryOrganizationIds ?? [];
          if (!sharedIds.includes(actor.organizationId)) {
            continue;
          }
        }
        externalProjectIds.push(row.id);
      } else if (!workingSummary) {
        continue;
      }

      candidates.push({ row, canReadDraft, workingSummary });
    }

    const latestSubRowsByProjectId =
      externalProjectIds.length > 0
        ? await this.getLatestSubmissionSummaryRowsByProjectIdsAsync(externalProjectIds)
        : new Map<
            string,
            {
              id: string;
              review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
              summary_json: string | null;
            }
          >();

    const parsedSubmissionSummaries = new Map<string, MaterializedProjectSummary>();
    const missingSubmissionIds: string[] = [];
    for (const subRow of latestSubRowsByProjectId.values()) {
      const parsed = parseMaterializedProjectSummary(subRow.summary_json);
      if (parsed) {
        parsedSubmissionSummaries.set(subRow.id, parsed);
      } else {
        missingSubmissionIds.push(subRow.id);
      }
    }

    if (missingSubmissionIds.length > 0) {
      const backfilled = await this.backfillSubmissionSummariesAsync(missingSubmissionIds);
      for (const [subId, summary] of backfilled.entries()) {
        parsedSubmissionSummaries.set(subId, summary);
      }
    }

    const entries: ProjectListEntry[] = [];
    for (const { row, canReadDraft, workingSummary } of candidates) {
      let summary: MaterializedProjectSummary | null;
      let lifecycleState: ProjectLifecycleState;

      if (canReadDraft) {
        summary = workingSummary;
        lifecycleState = row.lifecycle_state;
      } else {
        const latestSub = latestSubRowsByProjectId.get(row.id);
        if (!latestSub) {
          continue;
        }
        summary = parsedSubmissionSummaries.get(latestSub.id) ?? null;
        lifecycleState = latestSub.review_status === 'pending_staff_review' ? 'submitted' : 'reviewed';
      }

      if (!summary) {
        continue;
      }

      if (filter) {
        if (filter.lifecycleState === 'all_active' && lifecycleState === 'archived') {
          continue;
        } else if (
          filter.lifecycleState &&
          filter.lifecycleState !== 'all' &&
          filter.lifecycleState !== 'all_active' &&
          lifecycleState !== filter.lifecycleState
        ) {
          continue;
        }

        if (filter.categoryId && filter.categoryId !== 'all' && summary.style.categoryId !== filter.categoryId) {
          continue;
        }

        if (filter.folder && filter.folder !== 'all' && summary.organization.folder !== filter.folder) {
          continue;
        }

        if (filter.season && filter.season !== 'all') {
          const wantedSeason = filter.season.trim().toLowerCase();
          if (summary.style.seasonOrCollection.trim().toLowerCase() !== wantedSeason) {
            continue;
          }
        }

        if (filter.tag && filter.tag !== 'all') {
          const wantedTag = filter.tag.trim().toLowerCase();
          if (!summary.organization.tags.some((t) => t.trim().toLowerCase() === wantedTag)) {
            continue;
          }
        }

        if (filter.onlyFavorites && !summary.organization.isFavorite) {
          continue;
        }

        if (filter.searchQuery && filter.searchQuery.trim().length > 0) {
          const q = filter.searchQuery.trim().toLowerCase();
          const hay = [
            summary.style.styleCode,
            summary.style.styleName,
            summary.style.seasonOrCollection,
            summary.style.customerReference,
            summary.organization.folder,
            ...summary.organization.tags,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) {
            continue;
          }
        }
      }

      const { styleCode, styleName, categoryId, customCategoryName, seasonOrCollection, productSummary } =
        summary.style;
      const { folder, tags, isFavorite } = summary.organization;
      const { errors, verifiedMeasurements, totalMeasurements } = summary.counts;
      entries.push({
        id: row.id,
        organizationId: row.organization_id,
        lifecycleState,
        revisionLabel: summary.revisionLabel,
        updatedAt: summary.updatedAt,
        style: { styleCode, styleName, categoryId, customCategoryName, seasonOrCollection, productSummary },
        organization: { folder, tags, isFavorite },
        counts: { errors, verifiedMeasurements, totalMeasurements },
      });
    }

    const sortBy = filter?.sortBy ?? 'updated_desc';
    const stageRank: Record<ProjectLifecycleState, number> = {
      draft: 0,
      in_progress: 1,
      submitted: 2,
      reviewed: 3,
      archived: 4,
    };
    entries.sort((a, b) => {
      if (sortBy === 'updated_asc') return a.updatedAt.localeCompare(b.updatedAt);
      if (sortBy === 'name_asc') return a.style.styleName.localeCompare(b.style.styleName);
      if (sortBy === 'code_asc') return a.style.styleCode.localeCompare(b.style.styleCode);
      if (sortBy === 'season_asc') {
        const sa = a.style.seasonOrCollection.trim();
        const sb = b.style.seasonOrCollection.trim();
        if (sa && !sb) return -1;
        if (!sa && sb) return 1;
        const cmp = sa.localeCompare(sb, undefined, { sensitivity: 'base' });
        if (cmp !== 0) return cmp;
        return a.style.styleName.localeCompare(b.style.styleName);
      }
      if (sortBy === 'status_asc') {
        const diff = stageRank[a.lifecycleState] - stageRank[b.lifecycleState];
        if (diff !== 0) return diff;
        return b.updatedAt.localeCompare(a.updatedAt);
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    return entries;
  }

  private async loadStoredProject(projectId: string): Promise<{ project: TechPackProject; rawPayload: string }> {
    const row = await this.driver
      .prepare('SELECT payload_json FROM projects WHERE id = ?')
      .bind(projectId)
      .first<{ payload_json: string }>();

    if (!row) {
      throw new NotFoundError(`Project "${projectId}" was not found.`);
    }

    return {
      project: migrateProjectSchema(JSON.parse(row.payload_json)),
      rawPayload: row.payload_json,
    };
  }

  private async requireMutableProject(
    actor: ActorIdentity,
    projectId: string,
    denialMessage: string,
    auditActionLabel?: string,
  ): Promise<{ project: TechPackProject; rawPayload: string }> {
    const loaded = await this.loadStoredProject(projectId);
    if (!identityAccessService.canMutateProject(actor, loaded.project)) {
      if (auditActionLabel) {
        await this.recordEvent({
          actorUserId: actor.userId,
          actorRole: actor.role,
          organizationId: actor.organizationId,
          action: 'auth.unauthorized_rejected',
          targetProjectId: projectId,
          summary: `Rejected unauthorized ${auditActionLabel} attempt by ${actor.userId} on project ${projectId}`,
          metadata: {},
        });
      }
      throw new AuthorizationError(denialMessage);
    }
    return loaded;
  }

  private redactFactoryCommentsForActor(
    actor: ActorIdentity,
    snapshot: TechPackProject,
    workingProject: TechPackProject,
  ): TechPackProject {
    if (actor.role !== 'factory') {
      return snapshot;
    }
    return {
      ...snapshot,
      factoryComments: (workingProject.factoryComments ?? []).filter(
        (comment) => comment.factoryOrganizationId === actor.organizationId,
      ),
      sharedWithFactoryOrganizationIds: undefined,
    };
  }

  private async authorizeAndResolveReadableProject(
    actor: ActorIdentity,
    workingProject: TechPackProject,
    latestSub: ReadableSubmissionRow | null,
    canReadDraft?: boolean,
  ): Promise<TechPackProject> {
    const projectId = workingProject.id;
    const hasSubmission = latestSub !== null;

    if (!identityAccessService.canReadProject(actor, workingProject, hasSubmission)) {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        targetProjectId: projectId,
        summary: `Rejected unauthorized read attempt by ${actor.userId} (${actor.role}) on project ${projectId}`,
        metadata: { projectOrganizationId: workingProject.organizationId },
      });
      throw new AuthorizationError(
        `Access denied: role "${actor.role}" in organization "${actor.organizationId}" cannot access private project "${projectId}".`,
      );
    }

    // If actor is NOT a member of the owning organization (e.g. RUN APPAREL Staff reviewing a submission),
    // return the immutable submitted snapshot rather than the customer's unsubmitted working draft!
    const effectiveCanReadDraft = canReadDraft ?? identityAccessService.canReadWorkingDraft(actor, workingProject);
    if (!effectiveCanReadDraft) {
      if (!latestSub) {
        throw new AuthorizationError('Access denied: no submitted snapshot is available for staff inspection.');
      }
      let immutablePayloadJson = latestSub.immutable_payload_json;
      if (typeof immutablePayloadJson !== 'string' && latestSub.id) {
        const latestPayloadRow = await this.driver
          .prepare('SELECT immutable_payload_json FROM submissions WHERE id = ?')
          .bind(latestSub.id)
          .first<{ immutable_payload_json: string }>();
        immutablePayloadJson = latestPayloadRow?.immutable_payload_json;
      }
      if (typeof immutablePayloadJson !== 'string') {
        throw new AuthorizationError('Access denied: no submitted snapshot is available for staff inspection.');
      }
      const submittedSnapshot = migrateProjectSchema(JSON.parse(immutablePayloadJson));
      const snapshot: TechPackProject = {
        ...submittedSnapshot,
        lifecycleState: latestSub.review_status === 'pending_staff_review' ? 'submitted' : 'reviewed',
      };
      // A factory sees its own comments only, and not who else the pack is shared with.
      if (actor.role === 'factory') {
        return this.redactFactoryCommentsForActor(actor, snapshot, workingProject);
      }
      // Staff and admin inspecting a customer's submitted snapshot still see live factory sharing & comments.
      return {
        ...snapshot,
        sharedWithFactoryOrganizationIds: workingProject.sharedWithFactoryOrganizationIds,
        factoryComments: workingProject.factoryComments,
      };
    }

    return workingProject;
  }

  async getProjectById(actor: ActorIdentity, projectId: string): Promise<TechPackProject> {
    const { project: workingProject } = await this.loadStoredProject(projectId);
    const latestSub = await this.getLatestSubmissionRowAsync(projectId);
    return this.authorizeAndResolveReadableProject(actor, workingProject, latestSub);
  }

  async getProjectDetail(actor: ActorIdentity, projectId: string): Promise<ProjectDetailRecord> {
    const { project: workingProject } = await this.loadStoredProject(projectId);

    if (actor.role === 'factory') {
      const latestSub = await this.getLatestSubmissionRowAsync(projectId);
      const project = await this.authorizeAndResolveReadableProject(actor, workingProject, latestSub, false);
      return { project, revisions: [], submissions: [] };
    }

    const canReadDraft = identityAccessService.canReadWorkingDraft(actor, workingProject);
    const submissionRows = await this.driver
      .prepare(
        `SELECT ${submissionSummaryColumns}
         FROM submissions
         WHERE project_id = ?
         ORDER BY submitted_at DESC`,
      )
      .bind(projectId)
      .all<SubmissionSummaryRow>();

    const latestSub = submissionRows[0] ?? null;
    const project = await this.authorizeAndResolveReadableProject(actor, workingProject, latestSub, canReadDraft);

    const submissions = submissionRows.map(parseSubmissionSummaryRow);
    const revisions = await this.listRevisionSummariesForAuthorizedProject(actor, project);
    return { project, revisions, submissions };
  }

  /**
   * Supplier, factory and certificate-holder names print by default on customer packs (their own
   * names) and are withheld by default on RUN APPAREL's own packs (Hateem, 29 Nov 2026).
   */
  async supplierNamesShownByDefault(organizationId: string): Promise<boolean> {
    const org = await this.driver
      .prepare('SELECT organization_type FROM organizations WHERE id = ?')
      .bind(organizationId)
      .first<{ organization_type: string }>();
    if (!org) return false;
    return org.organization_type !== 'internal';
  }

  /**
   * Staff, admin, or brand owners/editors choose which factory workspaces may read the submitted pack.
   * Brand customers can only update sharing on their own brand projects and only for factory workspaces
   * linked to their brand in `brand_factory_links`.
   */
  async setFactorySharing(actor: ActorIdentity, projectId: string, organizationIds: string[]): Promise<string[]> {
    if (actor.accountStatus === 'suspended') {
      throw new AuthorizationError('Suspended accounts cannot update factory sharing.');
    }
    if (actor.role === 'factory') {
      throw new AuthorizationError('Factory accounts cannot change factory sharing.');
    }
    if (actor.role === 'customer' && actor.brandRole === 'viewer') {
      throw new AuthorizationError('Brand viewers have read-only access and cannot change factory sharing.');
    }
    if (actor.role !== 'staff' && actor.role !== 'admin' && actor.role !== 'customer') {
      throw new AuthorizationError('You do not have permission to share packs with factories.');
    }
    await this.getProjectById(actor, projectId);
    const { project: working, rawPayload } = await this.loadStoredProject(projectId);
    if (actor.role === 'customer' && working.organizationId !== actor.organizationId) {
      throw new AuthorizationError('You can only update factory sharing on projects owned by your brand.');
    }

    const unique = [...new Set(organizationIds.map((id) => id.trim()).filter(Boolean))];
    for (const id of unique) {
      const org = await this.driver
        .prepare('SELECT organization_type, status FROM organizations WHERE id = ?')
        .bind(id)
        .first<{ organization_type: string; status: string }>();
      if (actor.role === 'customer') {
        const link = await this.driver
          .prepare(
            `SELECT status FROM brand_factory_links
             WHERE brand_organization_id = ?
               AND factory_organization_id = ?
               AND status IN ('active', 'invited')`,
          )
          .bind(actor.organizationId, id)
          .first<{ status: string }>();
        if (org?.organization_type !== 'factory' || org.status !== 'active' || !link) {
          await this.recordEvent({
            actorUserId: actor.userId,
            actorRole: actor.role,
            organizationId: actor.organizationId,
            action: 'auth.unauthorized_rejected',
            targetProjectId: projectId,
            summary: `Rejected brand attempt to share ${working.style.styleCode} with unlinked factory ${id}`,
            metadata: { requestedFactoryOrganizationId: id },
          });
          throw new AuthorizationError('You can only share packs with factory workspaces linked to your brand.');
        }
      } else if (org?.organization_type !== 'factory' || org.status !== 'active') {
        throw new NotFoundError(`"${id}" is not an active factory workspace.`);
      }
    }

    const next = TechPackProjectSchema.parse({ ...working, sharedWithFactoryOrganizationIds: unique });
    const nextSummaryJson = serializeMaterializedProjectSummary(next);
    const result = await this.driver
      .prepare('UPDATE projects SET payload_json = ?, summary_json = ? WHERE id = ? AND payload_json = ?')
      .bind(JSON.stringify(next), nextSummaryJson, projectId, rawPayload)
      .run();
    if (Number(result.changes) !== 1)
      throw new OptimisticConcurrencyError('The pack changed while sharing was saved. Try again.');
    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'factory.sharing_updated',
      targetProjectId: projectId,
      summary: `Shared ${working.style.styleCode} with ${unique.length} factory workspace${unique.length === 1 ? '' : 's'}`,
      metadata: { sharedWithFactoryOrganizationIds: unique },
    });
    return unique;
  }

  private mapGuestLinkRow(row: {
    id: string;
    project_id: string;
    label: string;
    passcode_hash: string | null;
    allow_comments: number;
    created_by_name: string;
    expires_at: string;
    revoked_at: string | null;
    last_accessed_at: string | null;
    created_at: string;
  }): GuestShareLinkSummary {
    const isRevoked = Boolean(row.revoked_at);
    const isExpired = Date.parse(row.expires_at) <= Date.now();
    return {
      id: row.id,
      projectId: row.project_id,
      label: row.label,
      hasPasscode: Boolean(row.passcode_hash),
      allowComments: Number(row.allow_comments) === 1,
      createdByName: row.created_by_name,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
      isExpired,
      isRevoked,
      isActive: !isRevoked && !isExpired,
      lastAccessedAt: row.last_accessed_at,
      createdAt: row.created_at,
    };
  }

  private async assertCanManageGuestLinks(
    actor: ActorIdentity,
    projectId: string,
    write: boolean,
  ): Promise<TechPackProject> {
    if (actor.accountStatus === 'suspended' || actor.role === 'factory') {
      throw new AuthorizationError('You do not have permission to access guest share links.');
    }
    if (write && actor.role === 'customer' && actor.brandRole === 'viewer') {
      throw new AuthorizationError('Brand viewers have read-only access and cannot manage guest share links.');
    }
    await this.getProjectById(actor, projectId);
    const { project: working } = await this.loadStoredProject(projectId);
    if (actor.role === 'customer' && working.organizationId !== actor.organizationId) {
      throw new AuthorizationError('You can only manage guest share links for projects owned by your brand.');
    }
    return working;
  }

  async listProjectGuestLinks(actor: ActorIdentity, projectId: string): Promise<GuestShareLinkSummary[]> {
    await this.assertCanManageGuestLinks(actor, projectId, false);
    const rows = await this.driver
      .prepare(
        `SELECT id, project_id, label, passcode_hash, allow_comments, created_by_name,
                expires_at, revoked_at, last_accessed_at, created_at
         FROM project_guest_links
         WHERE project_id = ?
         ORDER BY created_at DESC`,
      )
      .bind(projectId)
      .all<{
        id: string;
        project_id: string;
        label: string;
        passcode_hash: string | null;
        allow_comments: number;
        created_by_name: string;
        expires_at: string;
        revoked_at: string | null;
        last_accessed_at: string | null;
        created_at: string;
      }>();
    return rows.map((row) => this.mapGuestLinkRow(row));
  }

  async createProjectGuestLink(
    actor: ActorIdentity,
    projectId: string,
    input: {
      label: string;
      expiresInDays?: number;
      passcode?: string;
      allowComments?: boolean;
      baseUrl?: string;
    },
  ): Promise<{ link: GuestShareLinkSummary; rawToken: string; shareUrl: string }> {
    const working = await this.assertCanManageGuestLinks(actor, projectId, true);
    const label = (input.label ?? '').trim().slice(0, 120);
    if (label.length < 2) {
      throw new Error('Enter a short label for this guest link (at least 2 characters).');
    }
    if (input.expiresInDays !== undefined && !Number.isFinite(input.expiresInDays)) {
      throw new Error('Expiry must be a valid number of days between 1 and 90.');
    }
    const expiresInDays = Math.max(1, Math.min(90, Math.round(input.expiresInDays ?? 14)));
    const rawPasscode = (input.passcode ?? '').trim();
    if (rawPasscode.length > 0 && (rawPasscode.length < 4 || rawPasscode.length > 64)) {
      throw new Error('Passcode must be between 4 and 64 characters when enabled.');
    }
    let passcodeHash: string | null = null;
    let passcodeSalt: string | null = null;
    if (rawPasscode.length > 0) {
      const hashed = await hashPasswordScrypt(rawPasscode);
      passcodeHash = hashed.passwordHashHex;
      passcodeSalt = hashed.saltHex;
    }

    const allowComments = input.allowComments !== false;
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAtIso = new Date(now.getTime() + expiresInDays * 24 * 3600 * 1000).toISOString();
    const id = `gsl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const rawToken = `gst_${generateSecureOpaqueToken(32)}`;
    const tokenHash = hashOpaqueToken(rawToken);

    await this.driver
      .prepare(
        `INSERT INTO project_guest_links (
           id, project_id, organization_id, token_hash, label, passcode_hash, passcode_salt,
           allow_comments, created_by_user_id, created_by_name, expires_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        projectId,
        working.organizationId,
        tokenHash,
        label,
        passcodeHash,
        passcodeSalt,
        allowComments ? 1 : 0,
        actor.userId,
        actor.displayName.slice(0, 120),
        expiresAtIso,
        nowIso,
      )
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'guest_link.created',
      targetProjectId: projectId,
      summary: `Created guest share link "${label}" for ${working.style.styleCode} (expires ${expiresAtIso.slice(0, 10)})`,
      metadata: {
        linkId: id,
        label,
        hasPasscode: Boolean(passcodeHash),
        allowComments,
        expiresAt: expiresAtIso,
      },
    });

    let normalizedBase = (input.baseUrl ?? '').trim();
    while (normalizedBase.endsWith('/')) {
      normalizedBase = normalizedBase.slice(0, -1);
    }
    const shareUrl = normalizedBase
      ? `${normalizedBase}/?view=guest-share&token=${encodeURIComponent(rawToken)}`
      : `/?view=guest-share&token=${encodeURIComponent(rawToken)}`;

    return {
      link: this.mapGuestLinkRow({
        id,
        project_id: projectId,
        label,
        passcode_hash: passcodeHash,
        allow_comments: allowComments ? 1 : 0,
        created_by_name: actor.displayName.slice(0, 120),
        expires_at: expiresAtIso,
        revoked_at: null,
        last_accessed_at: null,
        created_at: nowIso,
      }),
      rawToken,
      shareUrl,
    };
  }

  async revokeProjectGuestLink(
    actor: ActorIdentity,
    projectId: string,
    linkId: string,
  ): Promise<GuestShareLinkSummary> {
    const working = await this.assertCanManageGuestLinks(actor, projectId, true);
    const existing = await this.driver
      .prepare(
        `SELECT id, project_id, label, passcode_hash, allow_comments, created_by_name,
                expires_at, revoked_at, last_accessed_at, created_at
         FROM project_guest_links
         WHERE id = ? AND project_id = ?`,
      )
      .bind(linkId, projectId)
      .first<{
        id: string;
        project_id: string;
        label: string;
        passcode_hash: string | null;
        allow_comments: number;
        created_by_name: string;
        expires_at: string;
        revoked_at: string | null;
        last_accessed_at: string | null;
        created_at: string;
      }>();
    if (!existing) {
      throw new NotFoundError('Guest share link not found.');
    }
    const nowIso = new Date().toISOString();
    const revokedAt = existing.revoked_at ?? nowIso;
    if (!existing.revoked_at) {
      await this.driver
        .prepare(
          'UPDATE project_guest_links SET revoked_at = ?, revoked_by_user_id = ? WHERE id = ? AND project_id = ?',
        )
        .bind(revokedAt, actor.userId, linkId, projectId)
        .run();
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'guest_link.revoked',
        targetProjectId: projectId,
        summary: `Revoked guest share link "${existing.label}" for ${working.style.styleCode}`,
        metadata: { linkId, label: existing.label },
      });
    }
    return this.mapGuestLinkRow({ ...existing, revoked_at: revokedAt });
  }

  private async resolveActiveGuestLink(
    rawToken: string,
    passcode?: string,
    requirePasscodeMatch = true,
  ): Promise<{
    row: {
      id: string;
      project_id: string;
      organization_id: string;
      label: string;
      passcode_hash: string | null;
      passcode_salt: string | null;
      allow_comments: number;
      expires_at: string;
      revoked_at: string | null;
    };
    passcodeNeeded: boolean;
  }> {
    const trimmed = rawToken.trim();
    if (trimmed.length < 10) {
      throw new NotFoundError('Guest share link is invalid.');
    }
    const tokenHash = hashOpaqueToken(trimmed);
    const row = await this.driver
      .prepare(
        `SELECT id, project_id, organization_id, label, passcode_hash, passcode_salt,
                allow_comments, expires_at, revoked_at
         FROM project_guest_links
         WHERE token_hash = ?`,
      )
      .bind(tokenHash)
      .first<{
        id: string;
        project_id: string;
        organization_id: string;
        label: string;
        passcode_hash: string | null;
        passcode_salt: string | null;
        allow_comments: number;
        expires_at: string;
        revoked_at: string | null;
      }>();
    if (!row) {
      throw new NotFoundError('Guest share link is invalid or does not exist.');
    }
    if (row.revoked_at) {
      throw new AuthorizationError('This guest share link has been revoked.', 'GUEST_LINK_REVOKED');
    }
    if (Date.parse(row.expires_at) <= Date.now()) {
      throw new AuthorizationError('This guest share link has expired.', 'GUEST_LINK_EXPIRED');
    }
    if (row.passcode_hash && row.passcode_salt) {
      const provided = (passcode ?? '').trim();
      if (!provided) {
        if (requirePasscodeMatch) {
          throw new AuthorizationError('Enter the link passcode to continue.', 'PASSCODE_REQUIRED');
        }
        return { row, passcodeNeeded: true };
      }
      const valid = await verifyPasswordScrypt(provided, row.passcode_hash, row.passcode_salt);
      if (!valid) {
        throw new AuthorizationError('Incorrect passcode.', 'INVALID_PASSCODE');
      }
    }
    return { row, passcodeNeeded: false };
  }

  async inspectGuestShareLink(rawToken: string, passcode?: string): Promise<GuestShareInspectResult> {
    const { row, passcodeNeeded } = await this.resolveActiveGuestLink(rawToken, passcode, false);
    const linkInfo = {
      id: row.id,
      label: row.label,
      hasPasscode: Boolean(row.passcode_hash),
      allowComments: Number(row.allow_comments) === 1,
      expiresAt: row.expires_at,
    };
    if (passcodeNeeded) {
      return {
        requiresPasscode: true,
        hasSubmittedSnapshot: false,
        link: linkInfo,
        project: null,
        comments: [],
      };
    }

    const nowIso = new Date().toISOString();
    await this.driver
      .prepare('UPDATE project_guest_links SET last_accessed_at = ? WHERE id = ?')
      .bind(nowIso, row.id)
      .run();

    const latestSub = await this.getLatestSubmissionRowAsync(row.project_id);
    if (!latestSub) {
      return {
        requiresPasscode: false,
        hasSubmittedSnapshot: false,
        link: linkInfo,
        project: null,
        comments: [],
      };
    }

    const { project: working } = await this.loadStoredProject(row.project_id);
    const submittedSnapshot = migrateProjectSchema(JSON.parse(latestSub.immutable_payload_json));
    const linkComments = (working.factoryComments ?? []).filter(
      (comment) => comment.source === 'guest_link' && comment.guestLinkId === row.id,
    );
    const sanitizedSnapshot: TechPackProject = {
      ...submittedSnapshot,
      lifecycleState: latestSub.review_status === 'pending_staff_review' ? 'submitted' : 'reviewed',
      sharedWithFactoryOrganizationIds: undefined,
      factoryComments: linkComments,
    };

    return {
      requiresPasscode: false,
      hasSubmittedSnapshot: true,
      link: linkInfo,
      project: sanitizedSnapshot,
      comments: linkComments.map((comment) => ({
        id: comment.id,
        author: comment.author,
        factory: comment.factory,
        about: comment.about,
        text: comment.text,
        revisionLabel: comment.revisionLabel,
        receivedAt: comment.receivedAt,
        status: comment.status,
        response: comment.response,
        replies: comment.replies?.map((reply) => ({
          id: reply.id,
          authorName: reply.authorName,
          authorRole: reply.authorRole,
          organizationName: reply.organizationName,
          text: reply.text,
          createdAt: reply.createdAt,
        })),
      })),
    };
  }

  async addGuestLinkComment(
    rawToken: string,
    input: {
      passcode?: string;
      authorName: string;
      companyName?: string;
      about?: string;
      text: string;
    },
  ): Promise<FactoryComment> {
    const { row } = await this.resolveActiveGuestLink(rawToken, input.passcode, true);
    if (Number(row.allow_comments) !== 1) {
      throw new AuthorizationError('Comments are disabled for this guest share link.');
    }
    const latestSub = await this.getLatestSubmissionRowAsync(row.project_id);
    if (!latestSub) {
      throw new AuthorizationError('Comments can only be posted once a submitted snapshot is available.');
    }
    const submittedSnapshot = migrateProjectSchema(JSON.parse(latestSub.immutable_payload_json));
    const authorName = (input.authorName ?? '').trim().slice(0, 120);
    if (authorName.length < 1) {
      throw new Error('Enter your name before posting a comment.');
    }
    const text = (input.text ?? '').trim().slice(0, 2000);
    if (!text) {
      throw new Error('Write a comment first.');
    }
    const about = ((input.about ?? '').trim() || 'General').slice(0, 160);
    const factory = ((input.companyName ?? '').trim() || row.label).slice(0, 140);

    for (let attempt = 0; attempt < 2; attempt++) {
      const { project: working, rawPayload } = await this.loadStoredProject(row.project_id);
      const pomId = pomForTopic(working, about);
      const comment: FactoryComment = {
        id: `fcm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        source: 'guest_link',
        author: authorName,
        factory,
        guestLinkId: row.id,
        about,
        ...(pomId ? { pomId } : {}),
        text,
        revisionLabel: submittedSnapshot.revisionLabel,
        receivedAt: new Date().toISOString(),
        receivedByUserId: `guest:${row.id}`,
        status: 'open',
        response: '',
        replies: [],
      };
      const next = TechPackProjectSchema.parse({
        ...working,
        factoryComments: [...(working.factoryComments ?? []), comment],
      });
      const result = await this.driver
        .prepare('UPDATE projects SET payload_json = ? WHERE id = ? AND payload_json = ?')
        .bind(JSON.stringify(next), row.project_id, rawPayload)
        .run();
      if (Number(result.changes) === 1) {
        return comment;
      }
    }
    throw new OptimisticConcurrencyError('The pack changed while saving your comment. Try again.');
  }

  private validateFactoryCommentStatus(actor: ActorIdentity, status: FactoryComment['status']): void {
    if (status !== 'open' && status !== 'answered' && status !== 'resolved') {
      throw new Error('Invalid comment status.');
    }
    if (actor.role === 'factory' && status === 'answered') {
      throw new AuthorizationError('Factory accounts cannot mark a comment as answered.');
    }
  }

  private findFactoryCommentForActor(
    actor: ActorIdentity,
    comments: FactoryComment[],
    commentId: string,
    crossTenantErrorMessage: string,
  ): FactoryComment {
    const target = comments.find((c) => c.id === commentId);
    if (!target) {
      throw new NotFoundError(`Factory comment "${commentId}" was not found.`);
    }
    if (actor.role === 'factory' && target.factoryOrganizationId !== actor.organizationId) {
      throw new AuthorizationError(crossTenantErrorMessage);
    }
    return target;
  }

  private async updateProjectPayloadWithRetry<T>(
    actor: ActorIdentity,
    projectId: string,
    concurrencyErrorMessage: string,
    buildUpdate: (working: TechPackProject) => {
      nextProject: TechPackProject;
      result: T;
      auditSummary: string;
      auditMetadata: Record<string, unknown>;
    },
  ): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const { project: working, rawPayload } = await this.loadStoredProject(projectId);
      const { nextProject, result: returnValue, auditSummary, auditMetadata } = buildUpdate(working);
      const next = TechPackProjectSchema.parse(nextProject);
      const updateResult = await this.driver
        .prepare('UPDATE projects SET payload_json = ? WHERE id = ? AND payload_json = ?')
        .bind(JSON.stringify(next), projectId, rawPayload)
        .run();
      if (Number(updateResult.changes) === 1) {
        await this.recordEvent({
          actorUserId: actor.userId,
          actorRole: actor.role,
          organizationId: actor.organizationId,
          action: 'project.updated',
          targetProjectId: projectId,
          summary: auditSummary,
          metadata: auditMetadata,
        });
        return returnValue;
      }
    }
    throw new OptimisticConcurrencyError(concurrencyErrorMessage);
  }

  /** A factory account (or staff) adds a comment to a pack it can read. The server writes every stamp. */
  async addFactoryAccountComment(
    actor: ActorIdentity,
    projectId: string,
    input: { about: string; text: string; mentions?: FactoryCommentMention[] },
  ): Promise<FactoryComment> {
    if (actor.role !== 'factory' && actor.role !== 'staff' && actor.role !== 'admin') {
      throw new AuthorizationError('Only factory accounts and RUN APPAREL staff can add factory comments.');
    }
    const visible = await this.getProjectById(actor, projectId);
    const text = input.text.trim().slice(0, 2000);
    if (!text) throw new Error('Write a comment first.');
    const about = (input.about.trim() || 'General').slice(0, 160);
    const mentions = FactoryCommentMentionSchema.array()
      .max(20)
      .parse(input.mentions ?? []);

    return this.updateProjectPayloadWithRetry(
      actor,
      projectId,
      'The pack changed while the comment was saved. Try again.',
      (working) => {
        const pomId = pomForTopic(working, about);
        const comment: FactoryComment = {
          id: `fcm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          source: 'factory_account',
          author: actor.displayName.slice(0, 120),
          factory: actor.organizationName.slice(0, 140),
          ...(actor.role === 'factory' ? { factoryOrganizationId: actor.organizationId } : {}),
          about,
          ...(pomId ? { pomId } : {}),
          text,
          ...(mentions.length > 0 ? { mentions } : {}),
          revisionLabel: visible.revisionLabel,
          receivedAt: new Date().toISOString(),
          receivedByUserId: actor.userId,
          status: 'open',
          response: '',
          replies: [],
        };
        return {
          nextProject: {
            ...working,
            factoryComments: [...(working.factoryComments ?? []), comment],
          },
          result: comment,
          auditSummary: `Factory comment from ${comment.factory || comment.author} on ${about}`,
          auditMetadata: { commentId: comment.id },
        };
      },
    );
  }

  /** Appends a server-stamped threaded reply to an existing factory comment with role & org isolation. */
  async addFactoryCommentReply(
    actor: ActorIdentity,
    projectId: string,
    commentId: string,
    input: { text: string; mentions?: FactoryCommentMention[]; status?: FactoryComment['status'] },
  ): Promise<FactoryComment> {
    if (actor.role === 'customer' && actor.brandRole === 'viewer') {
      throw new AuthorizationError('Viewer accounts cannot reply to factory comments.');
    }
    await this.getProjectById(actor, projectId);
    const text = input.text.trim().slice(0, 2000);
    if (!text) throw new Error('Write a reply first.');
    const mentions = FactoryCommentMentionSchema.array()
      .max(20)
      .parse(input.mentions ?? []);
    const requestedStatus = input.status;
    if (requestedStatus !== undefined) {
      this.validateFactoryCommentStatus(actor, requestedStatus);
    }

    return this.updateProjectPayloadWithRetry(
      actor,
      projectId,
      'The pack changed while the reply was saved. Try again.',
      (working) => {
        const existingComments = working.factoryComments ?? [];
        const target = this.findFactoryCommentForActor(
          actor,
          existingComments,
          commentId,
          'Factory accounts can only reply to comments from their own workspace.',
        );

        const reply: FactoryCommentReply = {
          id: `fcr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          authorUserId: actor.userId,
          authorName: actor.displayName.slice(0, 120),
          authorRole: actor.role,
          organizationName: actor.organizationName.slice(0, 140),
          text,
          mentions,
          createdAt: new Date().toISOString(),
        };

        const nextStatus: FactoryComment['status'] =
          requestedStatus ??
          ((actor.role === 'staff' || actor.role === 'admin' || actor.role === 'customer') && target.status === 'open'
            ? 'answered'
            : target.status);

        const updatedComment: FactoryComment = {
          ...target,
          status: nextStatus,
          replies: [...(target.replies ?? []), reply],
        };

        const nextComments = existingComments.map((c) => (c.id === commentId ? updatedComment : c));
        return {
          nextProject: { ...working, factoryComments: nextComments },
          result: updatedComment,
          auditSummary: `Reply posted by ${actor.displayName} on ${target.about}`,
          auditMetadata: { commentId, replyId: reply.id, status: nextStatus },
        };
      },
    );
  }

  /** Updates a factory comment thread status with role rules and optimistic concurrency. */
  async updateFactoryCommentStatus(
    actor: ActorIdentity,
    projectId: string,
    commentId: string,
    status: FactoryComment['status'],
  ): Promise<FactoryComment> {
    if (actor.role === 'customer' && actor.brandRole === 'viewer') {
      throw new AuthorizationError('Viewer accounts cannot update factory comment status.');
    }
    await this.getProjectById(actor, projectId);
    this.validateFactoryCommentStatus(actor, status);

    return this.updateProjectPayloadWithRetry(
      actor,
      projectId,
      'The pack changed while updating comment status. Try again.',
      (working) => {
        const existingComments = working.factoryComments ?? [];
        const target = this.findFactoryCommentForActor(
          actor,
          existingComments,
          commentId,
          'Factory accounts can only update comments from their own workspace.',
        );

        const updatedComment: FactoryComment = {
          ...target,
          status,
        };
        const nextComments = existingComments.map((c) => (c.id === commentId ? updatedComment : c));
        return {
          nextProject: { ...working, factoryComments: nextComments },
          result: updatedComment,
          auditSummary: `Comment status changed to ${status} by ${actor.displayName}`,
          auditMetadata: { commentId, status },
        };
      },
    );
  }

  /** Lists active workspace members who can be @mentioned on a project without leaking cross-tenant accounts. */
  async listMentionableMembersForProject(
    actor: ActorIdentity,
    projectId: string,
  ): Promise<
    Array<{
      userId: string;
      displayName: string;
      role: 'customer' | 'staff' | 'admin' | 'factory';
      organizationName: string;
    }>
  > {
    await this.getProjectById(actor, projectId);
    const row = await this.driver
      .prepare('SELECT payload_json FROM projects WHERE id = ?')
      .bind(projectId)
      .first<{ payload_json: string }>();
    if (!row) throw new NotFoundError(`Project "${projectId}" was not found.`);
    const working = migrateProjectSchema(JSON.parse(row.payload_json));

    const allowedOrgIds = new Set<string>(['org_run_apparel_internal']);
    if (working.organizationId) {
      allowedOrgIds.add(working.organizationId);
    }
    if (actor.role === 'factory') {
      allowedOrgIds.add(actor.organizationId);
    } else if (actor.role === 'customer' || actor.role === 'staff' || actor.role === 'admin') {
      allowedOrgIds.add(actor.organizationId);
      for (const factoryOrgId of working.sharedWithFactoryOrganizationIds ?? []) {
        allowedOrgIds.add(factoryOrgId);
      }
    }

    const orgList = [...allowedOrgIds];
    const placeholders = orgList.map(() => '?').join(', ');
    const rows = await this.driver
      .prepare(
        `SELECT id, display_name, role, organization_name
         FROM users
         WHERE status = 'active' AND organization_id IN (${placeholders})
         ORDER BY display_name, id`,
      )
      .bind(...orgList)
      .all<{
        id: string;
        display_name: string;
        role: 'customer' | 'staff' | 'admin' | 'factory';
        organization_name: string;
      }>();

    const byId = new Map<
      string,
      {
        userId: string;
        displayName: string;
        role: 'customer' | 'staff' | 'admin' | 'factory';
        organizationName: string;
      }
    >();
    for (const user of rows) {
      byId.set(user.id, {
        userId: user.id,
        displayName: user.display_name,
        role: user.role,
        organizationName: user.organization_name,
      });
    }
    return [...byId.values()];
  }

  /** Factory accounts read and comment; they never create or import packs. */
  private assertNotFactory(actor: ActorIdentity, action: string): void {
    if (actor.role === 'factory') throw new AuthorizationError(`Factory accounts cannot ${action}.`);
    if (actor.role === 'customer' && actor.brandRole === 'viewer') {
      throw new AuthorizationError(`Viewer accounts cannot ${action}.`);
    }
    if (actor.role === 'customer' && actor.billingReadOnly) {
      throw new AuthorizationError(
        `Your trial has ended or your subscription is inactive. Upgrade your plan in Account to ${action}.`,
      );
    }
  }

  /** Brand library writes require an active non-factory, non-viewer actor. */
  private assertCanWriteBrandLibrary(actor: ActorIdentity, action: string): void {
    this.assertNotFactory(actor, action);
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError(`Suspended or inactive accounts cannot ${action}.`);
    }
  }

  async createProject(actor: ActorIdentity, input: CreateProjectInput): Promise<TechPackProject> {
    this.assertNotFactory(actor, 'create packs');
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError('Suspended or inactive accounts cannot create projects.');
    }
    const nowIso = new Date().toISOString();
    const projectId = `prj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const structures = buildInitialCategoryStructures(
      input.categoryId,
      actor.userId,
      nowIso,
      input.baseMeasurementUnit,
    );

    const newProject: TechPackProject = TechPackProjectSchema.parse({
      id: projectId,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      organizationId: actor.organizationId,
      ownerUserId: actor.userId,
      lifecycleState: 'draft',
      editingMode: input.editingMode ?? 'guided',
      revisionNumber: 1,
      revisionLabel: 'Rev 1.0',
      revisionNotes: 'Initial project created.',
      style: {
        styleCode: input.styleCode.trim(),
        styleName: input.styleName.trim(),
        seasonOrCollection: input.seasonOrCollection?.trim() ?? '',
        customerReference: input.customerReference?.trim() ?? '',
        categoryId: input.categoryId,
        customCategoryName: input.customCategoryName?.trim(),
        productSummary: input.productSummary?.trim() ?? '',
        targetGenderOrFit: 'unisex',
        countryOfOriginTarget: '',
      },
      organization: {
        folder: input.folder?.trim() || 'General Development',
        collectionName: input.seasonOrCollection?.trim() ?? '',
        tags: [],
        isFavorite: false,
      },
      baseMeasurementUnit: input.baseMeasurementUnit ?? structures.pointsOfMeasure[0]?.unit ?? 'cm',
      sizeSystem: structures.sizeSystem,
      colorways: [],
      materials: structures.materials,
      pointsOfMeasure: structures.pointsOfMeasure,
      bomEntries: structures.bomEntries,
      constructionSpecs: structures.constructionSpecs,
      decorationSpecs: [],
      labelPackagingSpecs: [],
      drawings: structures.drawings,
      customSections: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      lastSavedByUserId: actor.userId,
    });

    const insertPrjStmt = this.buildInsertProjectStatement(newProject);
    const { stmt: insertRevStmt } = this.buildInsertRevisionStatement(newProject, actor.userId);
    await this.driver.batch([insertPrjStmt, insertRevStmt]);
    await this.syncProjectLibraryLinks(newProject);

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'project.created',
      targetProjectId: newProject.id,
      summary: `Created project ${newProject.style.styleCode} — ${newProject.style.styleName}`,
      metadata: { categoryId: newProject.style.categoryId },
    });

    return newProject;
  }

  async updateProject(actor: ActorIdentity, input: UpdateProjectInput): Promise<TechPackProject> {
    const { project: existing, rawPayload } = await this.requireMutableProject(
      actor,
      input.project.id,
      'You do not have permission to modify this project.',
      'update',
    );

    if (
      (input.expectedRevision !== undefined && input.expectedRevision !== existing.revisionNumber) ||
      (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== existing.updatedAt)
    ) {
      throw new OptimisticConcurrencyError('This pack was saved elsewhere. Review the latest changes before saving.');
    }

    const nowIso = this.nextProjectSaveTime(existing);
    const nextRevisionNumber = input.saveRevisionSnapshot ? existing.revisionNumber + 1 : existing.revisionNumber;

    let nextLifecycle = input.project.lifecycleState;
    if (existing.lifecycleState === 'submitted' || existing.lifecycleState === 'reviewed') {
      if (input.project.lifecycleState === existing.lifecycleState) {
        nextLifecycle = 'in_progress';
      }
    }

    // Server-side enforcement of measurement verification permissions, basis requirements, and edit invalidation (Prompt 03 §11)
    const existingPomMap = new Map(existing.pointsOfMeasure.map((p) => [p.id, p]));
    const previousBaseCode = existing.sizeSystem.sizes.find((size) => size.isBaseSize)?.code;
    const nextBaseCode = input.project.sizeSystem.sizes.find((size) => size.isBaseSize)?.code;
    const newlyVerifiedPoms: Array<{
      pomCode: string;
      status: string;
      method: string;
      basis: string;
    }> = [];
    const invalidatedPoms: Array<{
      pomCode: string;
      previousStatus: string;
      oldValue: number | null;
      newValue: number | null;
    }> = [];

    const sanitizedPoms = (input.project.pointsOfMeasure ?? []).map((pom) => {
      const existingPom = existingPomMap.get(pom.id);
      const storedSize = (code: string | undefined) => {
        if (!existingPom || code === undefined) return undefined;
        return code === previousBaseCode ? existingPom.baseSizeValue : existingPom.gradedValues[code];
      };
      const convertFromStored = (measurement: TraceableNumber | undefined) =>
        existingPom && measurement
          ? convertTraceableDimension(measurement, existingPom.unit, pom.unit, actor.userId, nextRevisionNumber, nowIso)
          : undefined;
      const unitChanged = Boolean(existingPom && existingPom.unit !== pom.unit);
      const previousBaseForSize = storedSize(nextBaseCode);
      const comparableBase = convertFromStored(previousBaseForSize);
      let nextBase = pom.baseSizeValue;
      const freshCheckOnCurrentValue =
        nextBase.verifiedAt &&
        nextBase.verifiedAt !== previousBaseForSize?.verifiedAt &&
        nextBase.verifiedBy === actor.userId &&
        nextBase.verificationMeta?.verifiedValueSnapshot === nextBase.value;

      // Compare the same physical size in the new unit. The saved record supplies the proof.
      if (
        comparableBase &&
        nextBase.value === comparableBase.value &&
        (unitChanged || nextBaseCode !== previousBaseCode) &&
        !freshCheckOnCurrentValue
      ) {
        nextBase = comparableBase;
      } else if (comparableBase && nextBase.value !== comparableBase.value) {
        if (comparableBase.verificationStatus !== 'unverified') {
          invalidatedPoms.push({
            pomCode: pom.pomCode,
            previousStatus: comparableBase.verificationStatus,
            oldValue: comparableBase.value,
            newValue: pom.baseSizeValue.value,
          });
        }
        nextBase = updateTraceableNumberWithInvalidation(comparableBase, pom.baseSizeValue.value, actor.userId, nowIso);
        if (
          pom.baseSizeValue.origin === 'calculated' &&
          pom.baseSizeValue.calculationMeta?.method !== 'unit_conversion'
        ) {
          nextBase = { ...nextBase, origin: 'calculated', calculationMeta: pom.baseSizeValue.calculationMeta };
        }
      } else if (nextBase.verificationStatus !== 'unverified') {
        // 2. If verification status is newly applied or changed, enforce permissions and basis
        const isVerificationChanged =
          !previousBaseForSize ||
          nextBase.verificationStatus !== previousBaseForSize.verificationStatus ||
          nextBase.verifiedAt !== previousBaseForSize.verifiedAt;

        if (isVerificationChanged) {
          if (nextBase.value === null) {
            throw new AuthorizationError(`Cannot verify missing (null) measurement on ${pom.pomCode}.`);
          }
          const basis = nextBase.verificationMeta?.verificationBasis?.trim() ?? '';
          const method = nextBase.verificationMeta?.verificationMethod;
          if (!method || basis.length < 3) {
            throw new AuthorizationError(
              `A declared verification basis (minimum 3 characters) and method are required to record verification on ${pom.pomCode}.`,
            );
          }

          if (actor.role === 'customer') {
            if (
              nextBase.verificationStatus !== 'customer_checked' ||
              nextBase.origin === 'verified' ||
              nextBase.verificationMeta?.isFactoryApproved === true ||
              method === 'staff_technical_review' ||
              method === 'factory_pp_sample'
            ) {
              throw new AuthorizationError(
                `Role "customer" cannot convert measurement ${pom.pomCode} into manufacturer/staff-verified status ("${nextBase.verificationStatus}"). Customers may only record "customer_checked" provenance with an appropriate verification basis.`,
              );
            }
          }

          newlyVerifiedPoms.push({
            pomCode: pom.pomCode,
            status: nextBase.verificationStatus,
            method,
            basis,
          });
        }
      }

      // 3. Also invalidate any graded cell whose value changed compared to stored record
      const nextGraded = { ...(pom.gradedValues ?? {}) };
      if (existingPom) {
        for (const [sizeCode, cell] of Object.entries(nextGraded)) {
          if (sizeCode === nextBaseCode) {
            nextGraded[sizeCode] = nextBase;
            continue;
          }
          const prevCell = convertFromStored(storedSize(sizeCode));
          if (prevCell && prevCell.value === cell.value && (unitChanged || sizeCode === previousBaseCode)) {
            nextGraded[sizeCode] = prevCell;
          } else if (prevCell && prevCell.value !== cell.value && prevCell.verificationStatus !== 'unverified') {
            nextGraded[sizeCode] = updateTraceableNumberWithInvalidation(prevCell, cell.value, actor.userId, nowIso);
            if (cell.origin === 'calculated' && cell.calculationMeta?.method !== 'unit_conversion') {
              nextGraded[sizeCode] = {
                ...nextGraded[sizeCode],
                origin: 'calculated',
                calculationMeta: cell.calculationMeta,
              };
            }
          }
        }
      }

      return {
        ...pom,
        baseSizeValue: nextBase,
        gradedValues: nextGraded,
      };
    });

    const updatedProject: TechPackProject = TechPackProjectSchema.parse({
      ...input.project,
      pointsOfMeasure: sanitizedPoms,
      sampleRounds: guardSampleRoundsOnSave(existing.sampleRounds, input.project.sampleRounds, actor, nowIso),
      colorways: guardLabDipsOnSave(existing.colorways, input.project.colorways ?? [], actor, nowIso),
      factoryComments: guardFactoryCommentsOnSave(
        existing.factoryComments,
        input.project.factoryComments,
        actor,
        nowIso,
      ),
      materials: stampThreeDImportsOnSave(existing.materials, input.project.materials ?? [], actor.userId, nowIso),
      compliance: stampArabicReviewOnSave(existing.compliance, input.project.compliance, actor.userId, nowIso),
      // Factory sharing is set by staff through its own endpoint, never by a pack save.
      sharedWithFactoryOrganizationIds: existing.sharedWithFactoryOrganizationIds,
      organizationId: existing.organizationId,
      ownerUserId: existing.ownerUserId,
      lifecycleState: nextLifecycle,
      revisionNumber: nextRevisionNumber,
      revisionLabel: input.saveRevisionSnapshot ? `Rev ${nextRevisionNumber}.0` : input.project.revisionLabel,
      revisionNotes: input.revisionNotes?.trim() || input.project.revisionNotes,
      createdAt: existing.createdAt,
      updatedAt: nowIso,
      lastSavedByUserId: actor.userId,
    });

    requireValidProjectDimensions(updatedProject);

    const savePrjStmt = this.buildSaveProjectStatement(updatedProject, rawPayload);
    const ensureSaved = (changes: number | bigint) => {
      if (Number(changes) !== 1) {
        throw new OptimisticConcurrencyError('This pack was saved elsewhere. Review the latest changes before saving.');
      }
    };

    if (input.saveRevisionSnapshot) {
      const { stmt: insertRevStmt } = this.buildInsertRevisionStatement(updatedProject, actor.userId, rawPayload);
      const [, update] = await this.driver.batch([insertRevStmt, savePrjStmt]);
      ensureSaved(update.changes);
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'project.revision_saved',
        targetProjectId: updatedProject.id,
        summary: `Saved ${updatedProject.revisionLabel} for ${updatedProject.style.styleCode}`,
        metadata: { revisionNumber: updatedProject.revisionNumber, notes: updatedProject.revisionNotes },
      });
    } else {
      ensureSaved((await savePrjStmt.run()).changes);
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'project.updated',
        targetProjectId: updatedProject.id,
        summary: `Updated specification for ${updatedProject.style.styleCode} (${updatedProject.style.styleName})`,
        metadata: { revisionNumber: updatedProject.revisionNumber },
      });
    }

    if (newlyVerifiedPoms.length > 0) {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'measurement.verified',
        targetProjectId: updatedProject.id,
        summary: `Recorded ${newlyVerifiedPoms[0].status} provenance (${newlyVerifiedPoms[0].method}) on ${newlyVerifiedPoms.length} POM(s): ${newlyVerifiedPoms.map((p) => p.pomCode).join(', ')}`,
        metadata: { verifiedPoms: newlyVerifiedPoms, revisionNumber: updatedProject.revisionNumber },
      });
    }

    if (invalidatedPoms.length > 0) {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'measurement.verification_invalidated',
        targetProjectId: updatedProject.id,
        summary: `Invalidated prior verification on ${invalidatedPoms.length} edited POM(s): ${invalidatedPoms.map((p) => p.pomCode).join(', ')}`,
        metadata: { invalidatedPoms, revisionNumber: updatedProject.revisionNumber },
      });
    }

    await this.syncProjectLibraryLinks(updatedProject);

    return updatedProject;
  }

  async setProjectFavorite(actor: ActorIdentity, projectId: string, isFavorite: boolean): Promise<void> {
    const { project, rawPayload } = await this.requireMutableProject(
      actor,
      projectId,
      'You do not have permission to change this favorite.',
    );
    if (project.organization.isFavorite === isFavorite) return;

    const updated = {
      ...project,
      organization: { ...project.organization, isFavorite },
      updatedAt: this.nextProjectSaveTime(project),
      lastSavedByUserId: actor.userId,
    };
    const result = await this.buildSaveProjectStatement(updated, rawPayload).run();
    if (Number(result.changes) !== 1) {
      throw new OptimisticConcurrencyError('This pack changed. Refresh the project list and try again.');
    }
    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'project.updated',
      targetProjectId: projectId,
      summary: isFavorite ? 'Added project to favorites' : 'Removed project from favorites',
      metadata: { isFavorite },
    });
  }

  async renameProject(
    actor: ActorIdentity,
    projectId: string,
    newStyleCode: string,
    newStyleName: string,
  ): Promise<TechPackProject> {
    const { project: existing, rawPayload } = await this.requireMutableProject(
      actor,
      projectId,
      'You do not have permission to rename this project.',
      'rename',
    );

    const trimmedCode = newStyleCode.trim();
    const trimmedName = newStyleName.trim();
    if (!trimmedCode || !trimmedName) {
      throw new Error('Both Style Code and Style Name are required to rename a project.');
    }

    const nowIso = this.nextProjectSaveTime(existing);
    const renamed: TechPackProject = TechPackProjectSchema.parse({
      ...existing,
      style: {
        ...existing.style,
        styleCode: trimmedCode,
        styleName: trimmedName,
      },
      updatedAt: nowIso,
      lastSavedByUserId: actor.userId,
    });

    const result = await this.buildSaveProjectStatement(renamed, rawPayload).run();
    if (Number(result.changes) !== 1) {
      throw new OptimisticConcurrencyError('This pack changed. Open the latest version and try again.');
    }
    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'project.renamed',
      targetProjectId: renamed.id,
      summary: `Renamed project to ${trimmedCode} — ${trimmedName}`,
      metadata: {
        previousStyleCode: existing.style.styleCode,
        previousStyleName: existing.style.styleName,
      },
    });

    return renamed;
  }

  async duplicateProject(actor: ActorIdentity, projectId: string, overrideName?: string): Promise<TechPackProject> {
    const source = await this.getProjectById(actor, projectId);
    if (!identityAccessService.canMutateProject(actor, source)) {
      throw new AuthorizationError('You do not have permission to duplicate this project.');
    }

    const nowIso = new Date().toISOString();
    const duplicatedId = `prj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const duplicated: TechPackProject = TechPackProjectSchema.parse({
      ...source,
      id: duplicatedId,
      organizationId: actor.organizationId,
      ownerUserId: actor.userId,
      lifecycleState: 'draft',
      previousLifecycleState: undefined,
      revisionNumber: 1,
      revisionLabel: 'Rev 1.0',
      revisionNotes: `Duplicated from ${source.style.styleCode} (${source.id} Rev ${source.revisionNumber}).`,
      // Sample and lab-dip history belongs to the original style, not to the copy.
      sampleRounds: undefined,
      colorways: source.colorways.map(({ labDips: _labDips, ...colorway }) => colorway),
      factoryComments: undefined,
      sharedWithFactoryOrganizationIds: undefined,
      style: {
        ...source.style,
        styleCode: `${source.style.styleCode}-COPY`,
        styleName: overrideName?.trim() || `${source.style.styleName} (Copy)`,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
      lastSavedByUserId: actor.userId,
    });

    const insertPrjStmt = this.buildInsertProjectStatement(duplicated);
    const { stmt: insertRevStmt } = this.buildInsertRevisionStatement(duplicated, actor.userId);
    await this.driver.batch([insertPrjStmt, insertRevStmt]);
    await this.syncProjectLibraryLinks(duplicated);

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'project.duplicated',
      targetProjectId: duplicated.id,
      summary: `Duplicated project ${source.style.styleCode} into ${duplicated.style.styleCode}`,
      metadata: { sourceProjectId: source.id },
    });

    return duplicated;
  }

  async archiveProject(actor: ActorIdentity, projectId: string): Promise<TechPackProject> {
    const { project: existing, rawPayload } = await this.requireMutableProject(
      actor,
      projectId,
      'You do not have permission to archive this project.',
    );
    if (existing.lifecycleState === 'archived') {
      return existing;
    }

    const nowIso = this.nextProjectSaveTime(existing);
    const archived: TechPackProject = TechPackProjectSchema.parse({
      ...existing,
      previousLifecycleState: existing.lifecycleState,
      lifecycleState: 'archived',
      updatedAt: nowIso,
      lastSavedByUserId: actor.userId,
    });

    const result = await this.buildSaveProjectStatement(archived, rawPayload).run();
    if (Number(result.changes) !== 1) {
      throw new OptimisticConcurrencyError('This pack changed. Open the latest version and try again.');
    }
    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'project.archived',
      targetProjectId: archived.id,
      summary: `Archived project ${archived.style.styleCode} (${archived.style.styleName})`,
      metadata: { previousState: existing.lifecycleState },
    });

    return archived;
  }

  /** Permanently deletes an unsubmitted draft pack owned by the actor's organisation. */
  async deleteDraftProject(actor: ActorIdentity, projectId: string): Promise<{ deletedProjectId: string }> {
    const { project: existing } = await this.requireMutableProject(
      actor,
      projectId,
      'You do not have permission to delete this project.',
    );
    const subCount = await this.driver
      .prepare('SELECT COUNT(*) AS cnt FROM submissions WHERE project_id = ?')
      .bind(projectId)
      .first<{ cnt: number }>();
    if (Number(subCount?.cnt ?? 0) > 0) {
      throw new OptimisticConcurrencyError(
        'Submitted tech packs cannot be permanently deleted. Archive this pack instead.',
      );
    }
    await this.driver.batch([
      this.driver.prepare('DELETE FROM project_revisions WHERE project_id = ?').bind(projectId),
      this.driver.prepare('DELETE FROM project_assets WHERE project_id = ?').bind(projectId),
      this.driver.prepare('DELETE FROM project_costings WHERE project_id = ?').bind(projectId),
      this.driver.prepare('DELETE FROM project_factory_overlays WHERE project_id = ?').bind(projectId),
      this.driver.prepare('DELETE FROM project_library_links WHERE project_id = ?').bind(projectId),
      this.driver.prepare('DELETE FROM projects WHERE id = ?').bind(projectId),
    ]);
    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: existing.organizationId,
      targetProjectId: projectId,
      action: 'project.deleted_draft',
      summary: `Permanently deleted unsubmitted draft ${existing.style.styleCode} (${existing.style.styleName}).`,
      metadata: { styleCode: existing.style.styleCode },
    });
    return { deletedProjectId: projectId };
  }

  async restoreProject(actor: ActorIdentity, projectId: string): Promise<TechPackProject> {
    const { project: existing, rawPayload } = await this.requireMutableProject(
      actor,
      projectId,
      'You do not have permission to restore this project.',
    );
    if (existing.lifecycleState !== 'archived') {
      return existing;
    }

    const nowIso = this.nextProjectSaveTime(existing);
    const restoredState =
      existing.previousLifecycleState && existing.previousLifecycleState !== 'archived'
        ? existing.previousLifecycleState
        : 'draft';

    const restored: TechPackProject = TechPackProjectSchema.parse({
      ...existing,
      lifecycleState: restoredState,
      previousLifecycleState: undefined,
      updatedAt: nowIso,
      lastSavedByUserId: actor.userId,
    });

    const result = await this.buildSaveProjectStatement(restored, rawPayload).run();
    if (Number(result.changes) !== 1) {
      throw new OptimisticConcurrencyError('This pack changed. Open the latest version and try again.');
    }
    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'project.restored',
      targetProjectId: restored.id,
      summary: `Restored project ${restored.style.styleCode} to ${restoredState} state`,
      metadata: {},
    });

    return restored;
  }

  async listFolders(actor: ActorIdentity): Promise<ManagedFolderSummary[]> {
    const DEFAULT_FOLDER = 'General Development';
    if (!actor?.userId || !actor.organizationId || (actor.accountStatus && actor.accountStatus !== 'active')) {
      return [];
    }
    if (actor.role === 'factory') {
      return [{ name: DEFAULT_FOLDER, projectCount: 0, isDefault: true }];
    }

    const managedRows = await this.driver
      .prepare('SELECT name FROM project_folders WHERE organization_id = ? ORDER BY name ASC')
      .bind(actor.organizationId)
      .all<{ name: string }>();

    const projectCountRows = await this.driver
      .prepare('SELECT folder, COUNT(*) AS cnt FROM projects WHERE organization_id = ? GROUP BY folder')
      .bind(actor.organizationId)
      .all<{ folder: string; cnt: number }>();

    const countsByName = new Map<string, number>();
    for (const row of projectCountRows) {
      const folderName = row.folder?.trim() || DEFAULT_FOLDER;
      countsByName.set(folderName, (countsByName.get(folderName) ?? 0) + Number(row.cnt ?? 0));
    }

    const names = new Set<string>([DEFAULT_FOLDER]);
    for (const row of managedRows) {
      if (row.name?.trim()) names.add(row.name.trim());
    }
    for (const name of countsByName.keys()) {
      names.add(name);
    }

    const sortedNames = Array.from(names).sort((a, b) => {
      if (a === DEFAULT_FOLDER) return -1;
      if (b === DEFAULT_FOLDER) return 1;
      return a.localeCompare(b, undefined, { sensitivity: 'base' });
    });

    return sortedNames.map((name) => ({
      name,
      projectCount: countsByName.get(name) ?? 0,
      isDefault: name === DEFAULT_FOLDER,
    }));
  }

  async createFolder(actor: ActorIdentity, rawName: string): Promise<ManagedFolderSummary> {
    if (!actor?.userId || !actor.organizationId || (actor.accountStatus && actor.accountStatus !== 'active')) {
      throw new AuthorizationError('You must be signed in to manage folders.');
    }
    if (actor.role === 'factory' || actor.brandRole === 'viewer') {
      throw new AuthorizationError('You do not have permission to create folders.');
    }
    const name = String(rawName ?? '').trim();
    if (!name || name.length > 64) {
      throw new Error('Folder name must be between 1 and 64 characters.');
    }

    const existing = await this.listFolders(actor);
    if (existing.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`A folder named "${name}" already exists.`);
    }

    const nowIso = new Date().toISOString();
    const id = `fld_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await this.driver
      .prepare(
        `INSERT INTO project_folders (id, organization_id, name, created_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, actor.organizationId, name, actor.userId, nowIso, nowIso)
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'project.updated',
      summary: `Created folder "${name}"`,
      metadata: { folderName: name },
    });

    return { name, projectCount: 0, isDefault: false };
  }

  async renameFolder(
    actor: ActorIdentity,
    rawFromName: string,
    rawToName: string,
  ): Promise<{ fromName: string; toName: string; updatedCount: number }> {
    const DEFAULT_FOLDER = 'General Development';
    if (!actor?.userId || !actor.organizationId || (actor.accountStatus && actor.accountStatus !== 'active')) {
      throw new AuthorizationError('You must be signed in to rename folders.');
    }
    if (actor.role === 'factory' || actor.brandRole === 'viewer') {
      throw new AuthorizationError('You do not have permission to rename folders.');
    }
    const fromName = String(rawFromName ?? '').trim();
    const toName = String(rawToName ?? '').trim();
    if (!fromName || !toName || toName.length > 64) {
      throw new Error('Enter a folder name between 1 and 64 characters.');
    }
    if (fromName === DEFAULT_FOLDER) {
      throw new Error(`"${DEFAULT_FOLDER}" is the default folder and cannot be renamed.`);
    }
    if (fromName === toName) {
      return { fromName, toName, updatedCount: 0 };
    }

    const existing = await this.listFolders(actor);
    if (!existing.some((f) => f.name === fromName)) {
      throw new Error(`Folder "${fromName}" was not found.`);
    }
    if (existing.some((f) => f.name !== fromName && f.name.toLowerCase() === toName.toLowerCase())) {
      throw new Error(`A folder named "${toName}" already exists.`);
    }

    const projectRows = await this.driver
      .prepare('SELECT id, payload_json FROM projects WHERE organization_id = ? AND folder = ?')
      .bind(actor.organizationId, fromName)
      .all<{ id: string; payload_json: string }>();

    const nowIso = new Date().toISOString();
    const statements: ID1PreparedStatement[] = [];

    const existingManaged = await this.driver
      .prepare('SELECT id FROM project_folders WHERE organization_id = ? AND name = ?')
      .bind(actor.organizationId, fromName)
      .first<{ id: string }>();

    if (existingManaged) {
      statements.push(
        this.driver
          .prepare('UPDATE project_folders SET name = ?, updated_at = ? WHERE id = ? AND organization_id = ?')
          .bind(toName, nowIso, existingManaged.id, actor.organizationId),
      );
    } else {
      const id = `fld_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      statements.push(
        this.driver
          .prepare(
            `INSERT OR IGNORE INTO project_folders (id, organization_id, name, created_by_user_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .bind(id, actor.organizationId, toName, actor.userId, nowIso, nowIso),
      );
    }

    let updatedCount = 0;
    for (const row of projectRows) {
      const parsed = migrateProjectSchema(JSON.parse(row.payload_json));
      const updated = TechPackProjectSchema.parse({
        ...parsed,
        organization: {
          ...parsed.organization,
          folder: toName,
        },
        updatedAt: this.nextProjectSaveTime(parsed),
        lastSavedByUserId: actor.userId,
      });
      statements.push(this.buildSaveProjectStatement(updated, row.payload_json));
      updatedCount += 1;
    }

    if (statements.length > 0) {
      await this.driver.batch(statements);
    }

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'project.updated',
      summary: `Renamed folder "${fromName}" to "${toName}" across ${updatedCount} ${updatedCount === 1 ? 'style' : 'styles'}`,
      metadata: { fromName, toName, updatedCount },
    });

    return { fromName, toName, updatedCount };
  }

  async batchUpdateProjects(
    actor: ActorIdentity,
    input: BatchUpdateProjectsInput,
    latestSubmissions?: Map<string, { state: SubmissionWorkflowState; submittedAt: string }>,
  ): Promise<BatchUpdateProjectsResponse> {
    const MAX_BATCH_STYLES = 25;
    if (!actor?.userId || !actor.organizationId || (actor.accountStatus && actor.accountStatus !== 'active')) {
      throw new AuthorizationError('You must be signed in to update styles.');
    }

    const rawIds = Array.isArray(input?.projectIds) ? input.projectIds : [];
    const uniqueIds = Array.from(
      new Set(
        rawIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map((id) => id.trim()),
      ),
    );
    if (uniqueIds.length === 0) {
      throw new Error('Select at least one style to update.');
    }
    if (uniqueIds.length > MAX_BATCH_STYLES) {
      throw new Error(`Select up to ${MAX_BATCH_STYLES} styles per bulk update.`);
    }

    const nextFolder = typeof input.folder === 'string' ? input.folder.trim() : undefined;
    if (input.folder !== undefined && (!nextFolder || nextFolder.length > 64)) {
      throw new Error('Folder name must be between 1 and 64 characters.');
    }

    const nextStage = input.lifecycleState;
    if (nextStage !== undefined && nextStage !== 'draft' && nextStage !== 'in_progress') {
      throw new Error('Bulk stage updates can only move styles between Draft and In progress.');
    }

    const nextSeason = typeof input.seasonOrCollection === 'string' ? input.seasonOrCollection.trim() : undefined;
    if (nextSeason !== undefined && nextSeason.length > 64) {
      throw new Error('Season or collection must be 64 characters or fewer.');
    }

    const addTags = Array.isArray(input.addTags)
      ? Array.from(
          new Set(
            input.addTags
              .filter((t): t is string => typeof t === 'string')
              .map((t) => t.trim())
              .filter((t) => t.length > 0 && t.length <= 32),
          ),
        )
      : [];
    const removeTags = Array.isArray(input.removeTags)
      ? new Set(
          input.removeTags
            .filter((t): t is string => typeof t === 'string')
            .map((t) => t.trim().toLowerCase())
            .filter((t) => t.length > 0),
        )
      : new Set<string>();

    const archiveAction = input.archiveAction;
    if (archiveAction !== undefined && archiveAction !== 'archive' && archiveAction !== 'restore') {
      throw new Error('Invalid archive action.');
    }

    const hasMutation =
      nextFolder !== undefined ||
      nextStage !== undefined ||
      nextSeason !== undefined ||
      addTags.length > 0 ||
      removeTags.size > 0 ||
      archiveAction !== undefined;
    if (!hasMutation) {
      throw new Error('Choose at least one change to apply.');
    }

    const SUBMISSION_GOVERNED_STATES = new Set<SubmissionWorkflowState>([
      'submitted_awaiting_review',
      'in_technical_review',
      'revision_requested',
      'staff_accepted',
    ]);

    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = await this.driver
      .prepare(`SELECT id, payload_json FROM projects WHERE id IN (${placeholders})`)
      .bind(...uniqueIds)
      .all<{ id: string; payload_json: string }>();
    const rowById = new Map(rows.map((r) => [r.id, r]));

    // Also look up latest submissions directly if caller did not supply them
    let submissionStateByProjectId = latestSubmissions;
    if (!submissionStateByProjectId && nextStage !== undefined) {
      const subRows = await this.driver
        .prepare(
          `SELECT project_id, review_status FROM submissions
           WHERE project_id IN (${placeholders})
           ORDER BY submitted_at DESC`,
        )
        .bind(...uniqueIds)
        .all<{ project_id: string; review_status: string }>();
      submissionStateByProjectId = new Map();
      for (const sr of subRows) {
        if (!submissionStateByProjectId.has(sr.project_id)) {
          const mapped: SubmissionWorkflowState =
            sr.review_status === 'accepted'
              ? 'staff_accepted'
              : sr.review_status === 'revision_requested'
                ? 'revision_requested'
                : 'submitted_awaiting_review';
          submissionStateByProjectId.set(sr.project_id, { state: mapped, submittedAt: '' });
        }
      }
    }

    const statements: ID1PreparedStatement[] = [];
    const results: BatchUpdateProjectItemResult[] = [];
    const updatedSummaries: Array<{
      projectId: string;
      styleCode: string;
      action: 'project.updated' | 'project.archived' | 'project.restored';
    }> = [];

    if (nextFolder && nextFolder !== 'General Development') {
      const nowIso = new Date().toISOString();
      const fldId = `fld_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      statements.push(
        this.driver
          .prepare(
            `INSERT OR IGNORE INTO project_folders (id, organization_id, name, created_by_user_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .bind(fldId, actor.organizationId, nextFolder, actor.userId, nowIso, nowIso),
      );
    }

    for (const projectId of uniqueIds) {
      const row = rowById.get(projectId);
      if (!row) {
        results.push({ projectId, ok: false, error: 'Style not found.' });
        continue;
      }

      const existing = migrateProjectSchema(JSON.parse(row.payload_json));
      if (!identityAccessService.canMutateProject(actor, existing)) {
        results.push({
          projectId,
          ok: false,
          error: 'You do not have permission to edit this style.',
        });
        continue;
      }

      if (nextStage !== undefined) {
        const latestSub = submissionStateByProjectId?.get(projectId);
        const isSubmissionGoverned =
          existing.lifecycleState === 'submitted' ||
          existing.lifecycleState === 'reviewed' ||
          existing.lifecycleState === 'archived' ||
          (latestSub !== undefined && SUBMISSION_GOVERNED_STATES.has(latestSub.state));
        if (isSubmissionGoverned) {
          results.push({
            projectId,
            ok: false,
            error: 'Cannot change stage while this style is sent for review, reviewed, or archived.',
          });
          continue;
        }
      }

      let lifecycleState = existing.lifecycleState;
      let previousLifecycleState = existing.previousLifecycleState;
      let auditAction: 'project.updated' | 'project.archived' | 'project.restored' = 'project.updated';

      if (archiveAction === 'archive') {
        if (existing.lifecycleState !== 'archived') {
          previousLifecycleState = existing.lifecycleState;
          lifecycleState = 'archived';
          auditAction = 'project.archived';
        }
      } else if (archiveAction === 'restore') {
        if (existing.lifecycleState === 'archived') {
          lifecycleState =
            existing.previousLifecycleState && existing.previousLifecycleState !== 'archived'
              ? existing.previousLifecycleState
              : 'draft';
          previousLifecycleState = undefined;
          auditAction = 'project.restored';
        }
      } else if (nextStage !== undefined) {
        lifecycleState = nextStage;
      }

      // Compute updated tags (case-insensitive deduplication, max 15)
      let tags = [...existing.organization.tags];
      if (removeTags.size > 0) {
        tags = tags.filter((t) => !removeTags.has(t.trim().toLowerCase()));
      }
      if (addTags.length > 0) {
        const lowerSet = new Set(tags.map((t) => t.trim().toLowerCase()));
        for (const tag of addTags) {
          if (!lowerSet.has(tag.toLowerCase()) && tags.length < 15) {
            tags.push(tag);
            lowerSet.add(tag.toLowerCase());
          }
        }
      }

      const updated = TechPackProjectSchema.parse({
        ...existing,
        lifecycleState,
        previousLifecycleState,
        style: {
          ...existing.style,
          seasonOrCollection: nextSeason !== undefined ? nextSeason : existing.style.seasonOrCollection,
        },
        organization: {
          ...existing.organization,
          folder: nextFolder !== undefined ? nextFolder : existing.organization.folder,
          tags,
        },
        updatedAt: this.nextProjectSaveTime(existing),
        lastSavedByUserId: actor.userId,
      });

      statements.push(this.buildSaveProjectStatement(updated, row.payload_json));
      updatedSummaries.push({ projectId: updated.id, styleCode: updated.style.styleCode, action: auditAction });
      results.push({
        projectId: updated.id,
        ok: true,
        project: {
          id: updated.id,
          lifecycleState: updated.lifecycleState,
          folder: updated.organization.folder,
          seasonOrCollection: updated.style.seasonOrCollection,
          tags: updated.organization.tags,
        },
      });
    }

    if (statements.length > 0 && updatedSummaries.length > 0) {
      await this.driver.batch(statements);
      for (const item of updatedSummaries) {
        await this.recordEvent({
          actorUserId: actor.userId,
          actorRole: actor.role,
          organizationId: actor.organizationId,
          action: item.action,
          targetProjectId: item.projectId,
          summary: `Bulk updated style ${item.styleCode}`,
          metadata: {
            folder: nextFolder,
            lifecycleState: nextStage,
            seasonOrCollection: nextSeason,
            addTags,
            removeTags: Array.from(removeTags),
            archiveAction,
          },
        });
      }
    }

    const updatedCount = results.filter((r) => r.ok).length;
    const failedCount = results.length - updatedCount;
    return { updatedCount, failedCount, results };
  }

  async listRevisions(actor: ActorIdentity, projectId: string): Promise<ProjectRevisionRecord[]> {
    const project = await this.getProjectById(actor, projectId);
    // Revision snapshots carry every factory's comments and the sharing list; factories read the submitted copy only.
    if (actor.role === 'factory') return [];
    const isWorkingDraftOwner = identityAccessService.canReadWorkingDraft(actor, project);

    const rows = await this.driver
      .prepare(
        isWorkingDraftOwner
          ? `SELECT id, project_id, organization_id, revision_number, revision_label,
                    revision_notes, created_by_user_id, created_at, snapshot_json
             FROM project_revisions
             WHERE project_id = ?
             ORDER BY revision_number DESC, created_at DESC`
          : `SELECT id, project_id, organization_id, revision_number, revision_label,
                    revision_notes, created_by_user_id, created_at, snapshot_json
             FROM project_revisions
             WHERE project_id = ?
               AND revision_number IN (SELECT submitted_revision FROM submissions WHERE project_id = ?)
             ORDER BY revision_number DESC, created_at DESC`,
      )
      .bind(...(isWorkingDraftOwner ? [projectId] : [projectId, projectId]))
      .all<{
        id: string;
        project_id: string;
        organization_id: string;
        revision_number: number;
        revision_label: string;
        revision_notes: string;
        created_by_user_id: string;
        created_at: string;
        snapshot_json: string;
      }>();

    return rows.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      organizationId: r.organization_id,
      revisionNumber: r.revision_number,
      revisionLabel: r.revision_label,
      revisionNotes: r.revision_notes,
      createdByUserId: r.created_by_user_id,
      createdAt: r.created_at,
      snapshotJson: r.snapshot_json,
    }));
  }

  async listRevisionSummariesForAuthorizedProject(
    actor: ActorIdentity,
    project: TechPackProject,
  ): Promise<ProjectRevisionSummary[]> {
    // Revision snapshots carry every factory's comments and the sharing list; factories read the submitted copy only.
    if (actor.role === 'factory') return [];
    const isWorkingDraftOwner = identityAccessService.canReadWorkingDraft(actor, project);

    const rows = await this.driver
      .prepare(
        isWorkingDraftOwner
          ? `SELECT id, project_id, organization_id, revision_number, revision_label,
                    revision_notes, created_by_user_id, created_at
             FROM project_revisions
             WHERE project_id = ?
             ORDER BY revision_number DESC, created_at DESC`
          : `SELECT id, project_id, organization_id, revision_number, revision_label,
                    revision_notes, created_by_user_id, created_at
             FROM project_revisions
             WHERE project_id = ?
               AND revision_number IN (SELECT submitted_revision FROM submissions WHERE project_id = ?)
             ORDER BY revision_number DESC, created_at DESC`,
      )
      .bind(...(isWorkingDraftOwner ? [project.id] : [project.id, project.id]))
      .all<{
        id: string;
        project_id: string;
        organization_id: string;
        revision_number: number;
        revision_label: string;
        revision_notes: string;
        created_by_user_id: string;
        created_at: string;
      }>();

    return rows.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      organizationId: r.organization_id,
      revisionNumber: r.revision_number,
      revisionLabel: r.revision_label,
      revisionNotes: r.revision_notes,
      createdByUserId: r.created_by_user_id,
      createdAt: r.created_at,
    }));
  }

  async listRevisionSummaries(actor: ActorIdentity, projectId: string): Promise<ProjectRevisionSummary[]> {
    const project = await this.getProjectById(actor, projectId);
    return this.listRevisionSummariesForAuthorizedProject(actor, project);
  }

  async listRevisionMetadata(actor: ActorIdentity, projectId: string): Promise<ExportRevisionMetadata[]> {
    return this.listRevisionSummaries(actor, projectId);
  }

  async getRevisionById(actor: ActorIdentity, projectId: string, revisionId: string): Promise<ProjectRevisionRecord> {
    const project = await this.getProjectById(actor, projectId);
    if (actor.role === 'factory') {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        targetProjectId: projectId,
        summary: `Rejected unauthorized revision snapshot read attempt by factory user ${actor.userId} on ${revisionId}`,
        metadata: { revisionId },
      });
      throw new AuthorizationError('Access denied: factory accounts cannot view project revision snapshots.');
    }

    const row = await this.driver
      .prepare(
        `SELECT id, project_id, organization_id, revision_number, revision_label,
                revision_notes, created_by_user_id, created_at, snapshot_json
         FROM project_revisions
         WHERE id = ? AND project_id = ?`,
      )
      .bind(revisionId, projectId)
      .first<{
        id: string;
        project_id: string;
        organization_id: string;
        revision_number: number;
        revision_label: string;
        revision_notes: string;
        created_by_user_id: string;
        created_at: string;
        snapshot_json: string;
      }>();

    if (!row) {
      throw new NotFoundError(`Revision "${revisionId}" not found for project "${projectId}".`);
    }

    const isWorkingDraftOwner = identityAccessService.canReadWorkingDraft(actor, project);
    if (!isWorkingDraftOwner) {
      const submittedRow = await this.driver
        .prepare(
          `SELECT 1 AS matched
           FROM submissions
           WHERE project_id = ? AND submitted_revision = ?
           LIMIT 1`,
        )
        .bind(projectId, row.revision_number)
        .first<{ matched: number }>();

      if (!submittedRow) {
        await this.recordEvent({
          actorUserId: actor.userId,
          actorRole: actor.role,
          organizationId: actor.organizationId,
          action: 'auth.unauthorized_rejected',
          targetProjectId: projectId,
          summary: `Rejected unauthorized unsubmitted revision read attempt by ${actor.userId} on ${revisionId}`,
          metadata: { revisionId, revisionNumber: row.revision_number },
        });
        throw new AuthorizationError('Access denied: you cannot view unsubmitted draft revisions for this project.');
      }
    }

    return {
      id: row.id,
      projectId: row.project_id,
      organizationId: row.organization_id,
      revisionNumber: row.revision_number,
      revisionLabel: row.revision_label,
      revisionNotes: row.revision_notes,
      createdByUserId: row.created_by_user_id,
      createdAt: row.created_at,
      snapshotJson: row.snapshot_json,
    };
  }

  async restoreRevision(actor: ActorIdentity, projectId: string, revisionId: string): Promise<TechPackProject> {
    const current = await this.getProjectById(actor, projectId);
    if (!identityAccessService.canMutateProject(actor, current)) {
      throw new AuthorizationError('You do not have permission to restore a revision for this project.');
    }

    const row = await this.driver
      .prepare('SELECT snapshot_json, revision_number FROM project_revisions WHERE id = ? AND project_id = ?')
      .bind(revisionId, projectId)
      .first<{ snapshot_json: string; revision_number: number }>();

    if (!row) {
      throw new NotFoundError(`Revision "${revisionId}" not found for project "${projectId}".`);
    }

    const snapshotProject = migrateProjectSchema(JSON.parse(row.snapshot_json));
    const nextRevNumber = current.revisionNumber + 1;
    const nowIso = new Date().toISOString();

    const restoredProject: TechPackProject = TechPackProjectSchema.parse({
      ...snapshotProject,
      id: current.id,
      organizationId: current.organizationId,
      ownerUserId: current.ownerUserId,
      revisionNumber: nextRevNumber,
      revisionLabel: `Rev ${nextRevNumber}.0`,
      revisionNotes: `Restored from historical Revision ${row.revision_number}`,
      // Restoring an older spec never rolls back the sample or lab-dip history recorded since.
      sampleRounds: current.sampleRounds,
      factoryComments: current.factoryComments,
      sharedWithFactoryOrganizationIds: current.sharedWithFactoryOrganizationIds,
      materials: stampThreeDImportsOnSave(current.materials, snapshotProject.materials ?? [], actor.userId, nowIso),
      compliance: stampArabicReviewOnSave(current.compliance, snapshotProject.compliance, actor.userId, nowIso),
      colorways: guardLabDipsOnSave(
        current.colorways,
        snapshotProject.colorways.map((colorway) => {
          const now = current.colorways.find((entry) => entry.id === colorway.id);
          return now?.labDips ? { ...colorway, labDips: now.labDips } : colorway;
        }),
        actor,
        nowIso,
      ),
      updatedAt: nowIso,
      lastSavedByUserId: actor.userId,
    });

    const savePrjStmt = this.buildSaveProjectStatement(restoredProject);
    const { stmt: insertRevStmt } = this.buildInsertRevisionStatement(restoredProject, actor.userId);
    await this.driver.batch([savePrjStmt, insertRevStmt]);

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'project.revision_restored',
      targetProjectId: projectId,
      summary: `Restored Revision ${row.revision_number} as new Revision ${nextRevNumber}`,
      metadata: { sourceRevisionId: revisionId, sourceRevisionNumber: row.revision_number },
    });

    return restoredProject;
  }

  async listSubmissionsForProject(actor: ActorIdentity, projectId: string): Promise<SubmissionSnapshotRecord[]> {
    await this.getProjectById(actor, projectId);
    // Submission records carry staff review notes; factory accounts do not receive them.
    if (actor.role === 'factory') return [];
    const rows = await this.driver
      .prepare(
        `SELECT ${submissionColumns}
         FROM submissions
         WHERE project_id = ?
         ORDER BY submitted_at DESC`,
      )
      .bind(projectId)
      .all<SubmissionRow>();

    return rows.map(parseSubmissionRow);
  }

  async listSubmissionSummariesForProject(
    actor: ActorIdentity,
    projectId: string,
  ): Promise<SubmissionSnapshotSummary[]> {
    await this.getProjectById(actor, projectId);
    // Submission records carry staff review notes; factory accounts do not receive them.
    if (actor.role === 'factory') return [];
    const rows = await this.driver
      .prepare(
        `SELECT ${submissionSummaryColumns}
         FROM submissions
         WHERE project_id = ?
         ORDER BY submitted_at DESC`,
      )
      .bind(projectId)
      .all<SubmissionSummaryRow>();

    return rows.map(parseSubmissionSummaryRow);
  }

  /**
   * Retrieves a single immutable submission snapshot by ID for either the owning customer organization or RUN APPAREL Staff.
   */
  async getSubmissionById(actor: ActorIdentity, submissionId: string): Promise<SubmissionSnapshotRecord> {
    const subRow = await this.driver
      .prepare(
        `SELECT organization_id, ${submissionColumns}
         FROM submissions WHERE id = ?`,
      )
      .bind(submissionId)
      .first<SubmissionRow & { organization_id: string }>();

    if (!subRow) {
      throw new NotFoundError(`Submission "${submissionId}" not found.`);
    }

    const isOwnerOrg = subRow.organization_id === actor.organizationId;
    const isStaffReviewer = identityAccessService.canReviewSubmission(actor);

    if (!isOwnerOrg && !isStaffReviewer) {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        targetProjectId: subRow.project_id,
        summary: `Rejected unauthorized submission snapshot read attempt by ${actor.userId} on ${submissionId}`,
        metadata: { submissionId },
      });
      throw new AuthorizationError('Access denied: you cannot view this submission snapshot.');
    }

    return parseSubmissionRow(subRow);
  }

  async importPortableProject(actor: ActorIdentity, archivedProject: TechPackProject): Promise<TechPackProject> {
    this.assertNotFactory(actor, 'import packs');
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError('Suspended or inactive accounts cannot import project archives.');
    }
    const nowIso = new Date().toISOString();
    const importedId = `prj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const imported: TechPackProject = TechPackProjectSchema.parse({
      ...archivedProject,
      id: importedId,
      organizationId: actor.organizationId,
      ownerUserId: actor.userId,
      lifecycleState: 'draft',
      previousLifecycleState: undefined,
      revisionNumber: 1,
      revisionLabel: 'Rev 1.0',
      revisionNotes: `Restored from portable backup archive (${archivedProject.style.styleCode} Rev ${archivedProject.revisionNumber}).`,
      // Decisions in a backup file are re-recorded as the importing person's, with a note.
      sampleRounds: guardSampleRoundsOnSave(undefined, archivedProject.sampleRounds, actor, nowIso, {
        historyNote: 'Imported from a backup file',
      }),
      colorways: guardLabDipsOnSave([], archivedProject.colorways, actor, nowIso, {
        historyNote: 'Imported from a backup file',
      }),
      factoryComments: guardFactoryCommentsOnSave(undefined, archivedProject.factoryComments, actor, nowIso),
      materials: stampThreeDImportsOnSave(undefined, archivedProject.materials ?? [], actor.userId, nowIso),
      compliance: stampArabicReviewOnSave(undefined, archivedProject.compliance, actor.userId, nowIso),
      sharedWithFactoryOrganizationIds: undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastSavedByUserId: actor.userId,
    });

    const insertPrjStmt = this.buildInsertProjectStatement(imported);
    const { stmt: insertRevStmt } = this.buildInsertRevisionStatement(imported, actor.userId);
    await this.driver.batch([insertPrjStmt, insertRevStmt]);

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'project.backup_imported',
      targetProjectId: imported.id,
      summary: `Imported portable archive as project ${imported.style.styleCode} (${imported.id})`,
      metadata: { originalProjectId: archivedProject.id },
    });

    return imported;
  }

  public recordEventSync(event: Omit<AuditEvent, 'id' | 'timestamp'>): AuditEvent {
    const fullEvent: AuditEvent = AuditEventSchema.parse({
      ...event,
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
    });

    this.driver
      .prepare(
        `INSERT INTO audit_events (
          id, timestamp, actor_user_id, actor_role, organization_id,
          action, target_project_id, summary, metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        fullEvent.id,
        fullEvent.timestamp,
        fullEvent.actorUserId,
        fullEvent.actorRole,
        fullEvent.organizationId,
        fullEvent.action,
        fullEvent.targetProjectId ?? null,
        fullEvent.summary,
        JSON.stringify(fullEvent.metadata ?? {}),
      )
      .runSync();

    return fullEvent;
  }

  async recordEvent(event: Omit<AuditEvent, 'id' | 'timestamp'>): Promise<AuditEvent> {
    const fullEvent: AuditEvent = AuditEventSchema.parse({
      ...event,
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
    });

    await this.driver
      .prepare(
        `INSERT INTO audit_events (
          id, timestamp, actor_user_id, actor_role, organization_id,
          action, target_project_id, summary, metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        fullEvent.id,
        fullEvent.timestamp,
        fullEvent.actorUserId,
        fullEvent.actorRole,
        fullEvent.organizationId,
        fullEvent.action,
        fullEvent.targetProjectId ?? null,
        fullEvent.summary,
        JSON.stringify(fullEvent.metadata ?? {}),
      )
      .run();

    return fullEvent;
  }

  async listEvents(actor: ActorIdentity, projectId?: string, limit = 50): Promise<AuditEvent[]> {
    return (await this.listEventPage(actor, { projectId, limit })).events;
  }

  async listEventPage(
    actor: ActorIdentity,
    {
      projectId,
      limit = 50,
      search,
      before,
    }: { projectId?: string; limit?: number; search?: string; before?: string } = {},
  ): Promise<{ events: AuditEvent[]; nextBefore: string | null }> {
    const scope: string[] = [];
    const parameters: Array<string | number> = [];
    if (actor.role !== 'admin') {
      scope.push('organization_id = ?');
      parameters.push(actor.organizationId);
    }
    if (projectId) {
      scope.push('target_project_id = ?');
      parameters.push(projectId);
    }
    const query = search?.trim().toLowerCase();
    if (query) {
      scope.push(`instr(lower(summary || ' ' || replace(replace(action, '_', ' '), '.', ' ') || ' ' ||
        actor_user_id || ' ' || actor_role || ' ' || organization_id || ' ' ||
        coalesce(target_project_id, '') || ' ' || timestamp), ?) > 0`);
      parameters.push(query);
    }
    const cursor = decodeHistoryCursor(before);
    if (cursor) {
      scope.push('(timestamp, id) < (?, ?)');
      parameters.push(...cursor);
    }

    const rows = await this.driver
      .prepare(`SELECT id, timestamp, actor_user_id, actor_role, organization_id, action,
                      target_project_id, summary, metadata_json
                FROM audit_events
                ${scope.length ? `WHERE ${scope.join(' AND ')}` : ''}
                ORDER BY timestamp DESC, id DESC LIMIT ?`)
      .bind(...parameters, limit + 1)
      .all<{
        id: string;
        timestamp: string;
        actor_user_id: string;
        actor_role: 'customer' | 'staff' | 'admin';
        organization_id: string;
        action: AuditEvent['action'];
        target_project_id: string | null;
        summary: string;
        metadata_json: string;
      }>();

    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      events: page.map((row) => ({
        id: row.id,
        timestamp: row.timestamp,
        actorUserId: row.actor_user_id,
        actorRole: row.actor_role,
        organizationId: row.organization_id,
        action: row.action,
        targetProjectId: row.target_project_id ?? undefined,
        summary: row.summary,
        metadata: JSON.parse(row.metadata_json),
      })),
      nextBefore: last && rows.length > limit ? encodeHistoryCursor(last.timestamp, last.id) : null,
    };
  }

  // ============================================================================
  // MILESTONE 6: PRODUCT TEMPLATE LIBRARY, VERSIONING & GOVERNANCE (§§13–15, 22)
  // ============================================================================

  public seedBuiltinTemplatesIfEmpty(): void {
    const countRow = this.driver.prepare('SELECT COUNT(*) as cnt FROM product_templates').firstSync<{ cnt: number }>();
    if ((countRow?.cnt ?? 0) >= BUILTIN_PRODUCT_TEMPLATE_CATALOG.length) {
      return;
    }

    const insertTplStmt = this.driver.prepare(
      `INSERT OR IGNORE INTO product_templates (
        id, slug, name, family_id, canonical_category_id, product_type, product_subtype,
        lifecycle_state, version_number, version_label, is_builtin,
        created_by_user_id, updated_by_user_id, published_by_user_id, published_at,
        created_at, updated_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const insertVerStmt = this.driver.prepare(
      `INSERT OR IGNORE INTO template_versions (
        id, template_id, version_number, version_label, lifecycle_state, change_summary,
        created_by_user_id, published_by_user_id, created_at, published_at, snapshot_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const rawTpl of BUILTIN_PRODUCT_TEMPLATE_CATALOG) {
      const tpl = ProductTemplateBlueprintSchema.parse(rawTpl);
      insertTplStmt
        .bind(
          tpl.id,
          tpl.slug,
          tpl.name,
          tpl.familyId,
          tpl.canonicalCategoryId,
          tpl.productType,
          tpl.productSubtype,
          tpl.lifecycleState,
          tpl.versionNumber,
          tpl.versionLabel,
          tpl.isBuiltin ? 1 : 0,
          tpl.createdByUserId,
          tpl.updatedByUserId,
          tpl.publishedByUserId ?? null,
          tpl.publishedAt ?? null,
          tpl.createdAt,
          tpl.updatedAt,
          JSON.stringify(tpl),
        )
        .runSync();

      const verId = `tver_${tpl.id}_v${tpl.versionNumber}`;
      insertVerStmt
        .bind(
          verId,
          tpl.id,
          tpl.versionNumber,
          tpl.versionLabel,
          tpl.lifecycleState,
          tpl.changeSummary || 'Initial built-in template release.',
          tpl.createdByUserId,
          tpl.publishedByUserId ?? null,
          tpl.createdAt,
          tpl.publishedAt ?? null,
          JSON.stringify(tpl),
        )
        .runSync();
    }
  }

  public getTemplateCatalogSummarySync(): {
    totalTemplates: number;
    publishedTemplates: number;
    draftOrPendingTemplates: number;
    byFamily: Record<string, number>;
  } {
    const rows = this.driver
      .prepare(
        'SELECT family_id, lifecycle_state, COUNT(*) as cnt FROM product_templates GROUP BY family_id, lifecycle_state',
      )
      .allSync<{ family_id: string; lifecycle_state: string; cnt: number }>();

    let totalTemplates = 0;
    let publishedTemplates = 0;
    let draftOrPendingTemplates = 0;
    const byFamily: Record<string, number> = {};

    for (const r of rows) {
      totalTemplates += r.cnt;
      if (r.lifecycle_state === 'published') {
        publishedTemplates += r.cnt;
        byFamily[r.family_id] = (byFamily[r.family_id] ?? 0) + r.cnt;
      } else {
        draftOrPendingTemplates += r.cnt;
      }
    }

    return {
      totalTemplates,
      publishedTemplates,
      draftOrPendingTemplates,
      byFamily,
    };
  }

  private buildTemplateListWhereClause(
    actor: ActorIdentity,
    filter?: TemplateListFilter,
  ): { whereClause: string; params: SQLInputValue[] } {
    const isStaffOrAdmin = actor.role === 'staff' || actor.role === 'admin';
    const conditions: string[] = [];
    const params: SQLInputValue[] = [];

    if (filter?.familyId && filter.familyId !== 'all') {
      conditions.push('family_id = ?');
      params.push(filter.familyId);
    }
    if (filter?.categoryId && filter.categoryId !== 'all') {
      conditions.push('canonical_category_id = ?');
      params.push(filter.categoryId);
    }

    // Security Enforcement (Prompt 06 §22): Customers can ONLY see published templates
    if (!isStaffOrAdmin) {
      conditions.push('lifecycle_state = ?');
      params.push('published');
    } else if (filter?.lifecycleState && filter.lifecycleState !== 'all') {
      conditions.push('lifecycle_state = ?');
      params.push(filter.lifecycleState);
    }

    return {
      whereClause: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
      params,
    };
  }

  private applyTemplateTextFilters<
    T extends Pick<TemplateCatalogEntry, 'name' | 'slug' | 'productType' | 'productSubtype' | 'description' | 'tags'>,
  >(items: T[], filter?: TemplateListFilter): T[] {
    let filtered = items;
    if (filter?.productType?.trim()) {
      const pt = filter.productType.trim().toLowerCase();
      filtered = filtered.filter(
        (t) => t.productType.toLowerCase().includes(pt) || t.productSubtype.toLowerCase().includes(pt),
      );
    }
    if (filter?.tag?.trim()) {
      const tg = filter.tag.trim().toLowerCase();
      filtered = filtered.filter((t) => t.tags.some((tag) => tag.toLowerCase() === tg));
    }
    if (filter?.search?.trim()) {
      const q = filter.search.trim().toLowerCase();
      filtered = filtered.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.slug.toLowerCase().includes(q) ||
          t.productType.toLowerCase().includes(q) ||
          t.productSubtype.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.tags.some((tag) => tag.toLowerCase().includes(q)),
      );
    }
    return filtered;
  }

  async listTemplateSummaries(actor: ActorIdentity, filter?: TemplateListFilter): Promise<TemplateCatalogEntry[]> {
    const { whereClause, params } = this.buildTemplateListWhereClause(actor, filter);
    const sql = `SELECT
        id,
        name,
        slug,
        family_id,
        product_type,
        product_subtype,
        version_label,
        lifecycle_state,
        json_extract(payload_json, '$.description') AS description,
        json_extract(payload_json, '$.tags') AS tags_json,
        json_extract(payload_json, '$.sizeScaleType') AS size_scale_type,
        json_extract(payload_json, '$.defaultBaseSizeCode') AS default_base_size_code,
        COALESCE(json_array_length(payload_json, '$.pomDefinitionIds'), 0) AS measurement_count,
        COALESCE(json_array_length(payload_json, '$.bomSlots'), 0) AS material_count,
        COALESCE(json_array_length(payload_json, '$.defaultComponentBlockIds'), 0) AS default_component_count
      FROM product_templates
      ${whereClause}
      ORDER BY family_id ASC, id ASC`;

    const stmt = this.driver.prepare(sql);
    const rows = await (params.length > 0 ? stmt.bind(...params) : stmt).all<{
      id: string;
      name: string;
      slug: string;
      family_id: string;
      product_type: string;
      product_subtype: string;
      version_label: string;
      lifecycle_state: string;
      description: string | null;
      tags_json: string | null;
      size_scale_type: string | null;
      default_base_size_code: string | null;
      measurement_count: number | null;
      material_count: number | null;
      default_component_count: number | null;
    }>();

    const summaries: TemplateCatalogEntry[] = rows.map((row) => {
      let tags: string[] = [];
      if (row.tags_json) {
        try {
          const parsed: unknown = JSON.parse(row.tags_json);
          if (Array.isArray(parsed)) {
            tags = parsed.filter((item): item is string => typeof item === 'string');
          }
        } catch {
          tags = [];
        }
      }

      return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        familyId: row.family_id as TemplateProductFamilyId,
        productType: row.product_type,
        productSubtype: row.product_subtype,
        description: row.description ?? '',
        tags,
        versionLabel: row.version_label,
        lifecycleState: row.lifecycle_state as TemplateLifecycleState,
        sizeScaleType: (row.size_scale_type ?? 'alphabetic') as TemplateCatalogEntry['sizeScaleType'],
        defaultBaseSizeCode: row.default_base_size_code ?? 'M',
        measurementCount: Number(row.measurement_count ?? 0),
        materialCount: Number(row.material_count ?? 0),
        defaultComponentCount: Number(row.default_component_count ?? 0),
      };
    });

    return this.applyTemplateTextFilters(summaries, filter);
  }

  async listTemplates(actor: ActorIdentity, filter?: TemplateListFilter): Promise<ProductTemplateBlueprint[]> {
    const { whereClause, params } = this.buildTemplateListWhereClause(actor, filter);
    const sql = `SELECT payload_json, lifecycle_state FROM product_templates ${whereClause} ORDER BY family_id ASC, id ASC`;
    const stmt = this.driver.prepare(sql);
    const rows = await (params.length > 0 ? stmt.bind(...params) : stmt).all<{
      payload_json: string;
      lifecycle_state: string;
    }>();

    const templates = rows.map((r) => ProductTemplateBlueprintSchema.parse(JSON.parse(r.payload_json)));
    return this.applyTemplateTextFilters(templates, filter);
  }

  async getTemplateById(
    actor: ActorIdentity,
    templateId: string,
  ): Promise<{
    template: ProductTemplateBlueprint;
    versions: TemplateVersionSnapshot[];
    validation: TemplateValidationReport;
  }> {
    const row = await this.driver
      .prepare('SELECT payload_json, lifecycle_state FROM product_templates WHERE id = ? OR slug = ?')
      .bind(templateId, templateId)
      .first<{ payload_json: string; lifecycle_state: string }>();

    if (!row) {
      throw new NotFoundError(`Template "${templateId}" not found.`);
    }

    const template = ProductTemplateBlueprintSchema.parse(JSON.parse(row.payload_json));
    const isStaffOrAdmin = actor.role === 'staff' || actor.role === 'admin';

    if (!isStaffOrAdmin && template.lifecycleState !== 'published') {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected customer attempt to access non-published template "${template.id}" (state: ${template.lifecycleState})`,
        metadata: { templateId: template.id, lifecycleState: template.lifecycleState },
      });
      throw new AuthorizationError(
        'Customers can only access published product templates. Private staff drafts and unpublished templates are restricted.',
      );
    }

    const verRows = await this.driver
      .prepare(
        `SELECT id, template_id, version_number, version_label, lifecycle_state,
                change_summary, created_by_user_id, published_by_user_id, created_at, published_at, snapshot_json
         FROM template_versions
         WHERE template_id = ?
         ORDER BY version_number DESC`,
      )
      .bind(template.id)
      .all<{
        id: string;
        template_id: string;
        version_number: number;
        version_label: string;
        lifecycle_state: string;
        change_summary: string;
        created_by_user_id: string;
        published_by_user_id: string | null;
        created_at: string;
        published_at: string | null;
        snapshot_json: string;
      }>();

    const versions: TemplateVersionSnapshot[] = verRows
      .filter((v) => isStaffOrAdmin || v.lifecycle_state === 'published')
      .map((v) =>
        TemplateVersionSnapshotSchema.parse({
          id: v.id,
          templateId: v.template_id,
          versionNumber: v.version_number,
          versionLabel: v.version_label,
          lifecycleState: v.lifecycle_state,
          changeSummary: v.change_summary,
          createdByUserId: v.created_by_user_id,
          publishedByUserId: v.published_by_user_id ?? undefined,
          createdAt: v.created_at,
          publishedAt: v.published_at ?? undefined,
          snapshotPayload: JSON.parse(v.snapshot_json),
        }),
      );

    const validation = validateTemplateBlueprint(template);
    return { template, versions, validation };
  }

  private async upsertTemplateRow(template: ProductTemplateBlueprint): Promise<void> {
    const validated = ProductTemplateBlueprintSchema.parse(template);
    await this.driver
      .prepare(
        `INSERT INTO product_templates (
          id, slug, name, family_id, canonical_category_id, product_type, product_subtype,
          lifecycle_state, version_number, version_label, is_builtin,
          created_by_user_id, updated_by_user_id, published_by_user_id, published_at,
          created_at, updated_at, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          slug = excluded.slug,
          name = excluded.name,
          family_id = excluded.family_id,
          canonical_category_id = excluded.canonical_category_id,
          product_type = excluded.product_type,
          product_subtype = excluded.product_subtype,
          lifecycle_state = excluded.lifecycle_state,
          version_number = excluded.version_number,
          version_label = excluded.version_label,
          updated_by_user_id = excluded.updated_by_user_id,
          published_by_user_id = excluded.published_by_user_id,
          published_at = excluded.published_at,
          updated_at = excluded.updated_at,
          payload_json = excluded.payload_json`,
      )
      .bind(
        validated.id,
        validated.slug,
        validated.name,
        validated.familyId,
        validated.canonicalCategoryId,
        validated.productType,
        validated.productSubtype,
        validated.lifecycleState,
        validated.versionNumber,
        validated.versionLabel,
        validated.isBuiltin ? 1 : 0,
        validated.createdByUserId,
        validated.updatedByUserId,
        validated.publishedByUserId ?? null,
        validated.publishedAt ?? null,
        validated.createdAt,
        validated.updatedAt,
        JSON.stringify(validated),
      )
      .run();
  }

  async createTemplateDraft(actor: ActorIdentity, input: CreateTemplateDraftInput): Promise<ProductTemplateBlueprint> {
    if (actor.role !== 'staff' && actor.role !== 'admin') {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected unauthorized template draft creation attempt by customer ${actor.userId}`,
        metadata: { name: input.name },
      });
      throw new AuthorizationError('Only RUN APPAREL Staff or Administrators can create master template drafts.');
    }

    const nowIso = new Date().toISOString();
    const baseTemplate = input.sourceTemplateId
      ? (await this.getTemplateById(actor, input.sourceTemplateId)).template
      : BUILTIN_PRODUCT_TEMPLATE_CATALOG.find((t) => t.familyId === input.familyId) ||
        BUILTIN_PRODUCT_TEMPLATE_CATALOG[0];

    const newId = `tpl_custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const slugBase =
      (input.slug || input.name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'custom-template';
    const slug = `${slugBase}-${Date.now().toString(36).slice(-4)}`;

    const draft: ProductTemplateBlueprint = ProductTemplateBlueprintSchema.parse({
      ...JSON.parse(JSON.stringify(baseTemplate)),
      id: newId,
      slug,
      name: input.name.trim(),
      familyId: input.familyId,
      canonicalCategoryId: input.canonicalCategoryId,
      productType: input.productType.trim(),
      productSubtype: input.productSubtype.trim(),
      description: input.description.trim(),
      intendedUse: input.intendedUse?.trim() || baseTemplate.intendedUse,
      tags: input.tags && input.tags.length > 0 ? input.tags : baseTemplate.tags,
      defaultComponentBlockIds: input.activeComponentBlockIds ?? baseTemplate.defaultComponentBlockIds,
      versionNumber: 1,
      versionLabel: '1.0.0-draft',
      lifecycleState: 'draft',
      isBuiltin: false,
      createdByUserId: actor.userId,
      updatedByUserId: actor.userId,
      publishedByUserId: undefined,
      publishedAt: undefined,
      changeSummary: input.sourceTemplateId
        ? `Cloned draft from template ${input.sourceTemplateId}`
        : 'Created new staff master template draft.',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await this.upsertTemplateRow(draft);

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'template.created',
      summary: `Created master template draft "${draft.name}" (${draft.id})`,
      metadata: { templateId: draft.id, sourceTemplateId: input.sourceTemplateId ?? null },
    });

    return draft;
  }

  async updateTemplateDraft(
    actor: ActorIdentity,
    templateId: string,
    input: UpdateTemplateDraftInput,
  ): Promise<ProductTemplateBlueprint> {
    if (actor.role !== 'staff' && actor.role !== 'admin') {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected unauthorized template update attempt by customer ${actor.userId} on ${templateId}`,
        metadata: { templateId },
      });
      throw new AuthorizationError('Only RUN APPAREL Staff or Administrators can edit master template blueprints.');
    }

    const { template: current } = await this.getTemplateById(actor, templateId);

    // Prompt 06 §14 & §23.4: Published template versions are immutable!
    // Attempting to overwrite a published template in place without branching a new draft version is rejected.
    if (current.lifecycleState === 'published' && !input.branchNewDraftVersion) {
      throw new OptimisticConcurrencyError(
        `Template "${current.id}" v${current.versionLabel} is currently published and immutable. Pass branchNewDraftVersion=true to branch a new draft version (v${current.versionNumber + 1}.0.0-draft) before editing.`,
      );
    }

    const nowIso = new Date().toISOString();
    const isBranchingNewVersion = current.lifecycleState === 'published' && Boolean(input.branchNewDraftVersion);
    const nextVersionNumber = isBranchingNewVersion ? current.versionNumber + 1 : current.versionNumber;
    const nextVersionLabel = isBranchingNewVersion
      ? `${nextVersionNumber}.0.0-draft`
      : current.versionLabel.endsWith('-draft')
        ? current.versionLabel
        : `${nextVersionNumber}.0.0-draft`;

    const nextDefaultComponents = input.defaultComponentBlockIds ?? current.defaultComponentBlockIds;
    const nextCompatibleComponents =
      input.compatibleComponentBlockIds ??
      Array.from(new Set([...current.compatibleComponentBlockIds, ...nextDefaultComponents]));

    // Verify component composition does not have blocking conflicts
    const candidate: ProductTemplateBlueprint = ProductTemplateBlueprintSchema.parse({
      ...current,
      name: input.name !== undefined ? input.name.trim() : current.name,
      description: input.description !== undefined ? input.description.trim() : current.description,
      intendedUse: input.intendedUse !== undefined ? input.intendedUse.trim() : current.intendedUse,
      productType: input.productType !== undefined ? input.productType.trim() : current.productType,
      productSubtype: input.productSubtype !== undefined ? input.productSubtype.trim() : current.productSubtype,
      tags: input.tags ?? current.tags,
      defaultComponentBlockIds: nextDefaultComponents,
      compatibleComponentBlockIds: nextCompatibleComponents,
      pomDefinitionIds: input.pomDefinitionIds ?? current.pomDefinitionIds,
      sectionApplicability: input.sectionApplicability ?? current.sectionApplicability,
      versionNumber: nextVersionNumber,
      versionLabel: nextVersionLabel,
      lifecycleState: 'draft',
      updatedByUserId: actor.userId,
      changeSummary:
        input.changeSummary?.trim() ||
        (isBranchingNewVersion
          ? `Branched new draft v${nextVersionNumber}.0.0-draft from v${current.versionLabel}`
          : current.changeSummary),
      updatedAt: nowIso,
    });

    const composedCheck = composeTemplateBlueprint(candidate, candidate.defaultComponentBlockIds);
    if (composedCheck.conflictReport.hasBlockingConflicts) {
      const msg = composedCheck.conflictReport.issues
        .filter((i) => i.severity === 'error')
        .map((i) => i.message)
        .join(' ');
      throw new Error(`Invalid component composition on template "${candidate.id}": ${msg}`);
    }

    await this.upsertTemplateRow(candidate);

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'template.updated',
      summary: `Updated template draft "${candidate.name}" (${candidate.id} v${candidate.versionLabel})`,
      metadata: {
        templateId: candidate.id,
        versionNumber: candidate.versionNumber,
        branchedNewVersion: isBranchingNewVersion,
      },
    });

    return candidate;
  }

  async submitTemplateForReview(
    actor: ActorIdentity,
    templateId: string,
    reviewNotes?: string,
  ): Promise<ProductTemplateBlueprint> {
    if (actor.role !== 'staff' && actor.role !== 'admin') {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected unauthorized template review submission by ${actor.userId} on ${templateId}`,
        metadata: { templateId },
      });
      throw new AuthorizationError(
        'Only RUN APPAREL Staff or Administrators can submit templates for publication review.',
      );
    }

    const { template: current } = await this.getTemplateById(actor, templateId);
    const validation = validateTemplateBlueprint(current);
    if (!validation.isValidForPublish) {
      throw new Error(
        `Template "${current.id}" has validation errors and cannot be submitted for publication: ${validation.errors.join('; ')}`,
      );
    }

    const nowIso = new Date().toISOString();
    const updated: ProductTemplateBlueprint = ProductTemplateBlueprintSchema.parse({
      ...current,
      lifecycleState: 'pending_review',
      updatedByUserId: actor.userId,
      changeSummary: reviewNotes?.trim() || current.changeSummary,
      updatedAt: nowIso,
    });

    await this.upsertTemplateRow(updated);

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'template.submitted_for_review',
      summary: `Submitted template "${updated.name}" (${updated.id} v${updated.versionLabel}) for administrator publication review`,
      metadata: { templateId: updated.id, versionNumber: updated.versionNumber },
    });

    return updated;
  }

  async publishTemplate(
    actor: ActorIdentity,
    templateId: string,
    changeSummary?: string,
  ): Promise<{ template: ProductTemplateBlueprint; versionSnapshot: TemplateVersionSnapshot }> {
    // Prompt 06 §15.3 & §22: Strictly Administrator-only publication control!
    if (actor.role !== 'admin') {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected non-admin attempt by ${actor.userId} (${actor.role}) to publish master template "${templateId}"`,
        metadata: { templateId, actorRole: actor.role },
      });
      throw new AuthorizationError('Only Administrators can publish master templates to the customer catalog.');
    }

    const { template: current, versions } = await this.getTemplateById(actor, templateId);
    const validation = validateTemplateBlueprint(current);
    if (!validation.isValidForPublish) {
      throw new Error(`Cannot publish template "${current.id}": ${validation.errors.join('; ')}`);
    }

    const nowIso = new Date().toISOString();
    const highestPublishedVer = versions.reduce((max, v) => Math.max(max, v.versionNumber), 0);
    const nextVersionNumber =
      current.lifecycleState === 'published'
        ? current.versionNumber + 1
        : Math.max(current.versionNumber, highestPublishedVer + 1);
    const cleanVersionLabel = `${nextVersionNumber}.0.0`;

    const publishedTemplate: ProductTemplateBlueprint = ProductTemplateBlueprintSchema.parse({
      ...current,
      versionNumber: nextVersionNumber,
      versionLabel: cleanVersionLabel,
      lifecycleState: 'published',
      updatedByUserId: actor.userId,
      publishedByUserId: actor.userId,
      publishedAt: nowIso,
      changeSummary: changeSummary?.trim() || current.changeSummary || `Published version ${cleanVersionLabel}`,
      updatedAt: nowIso,
      qualityPillars: {
        ...current.qualityPillars,
        schemaValidity: validation.pillars.schemaValidity,
        structuralCompleteness: validation.pillars.structuralCompleteness,
        implementationCorrectness: validation.pillars.implementationCorrectness,
      },
    });

    await this.upsertTemplateRow(publishedTemplate);

    const verSnapshot: TemplateVersionSnapshot = TemplateVersionSnapshotSchema.parse({
      id: `tver_${publishedTemplate.id}_v${publishedTemplate.versionNumber}_${Date.now()}`,
      templateId: publishedTemplate.id,
      versionNumber: publishedTemplate.versionNumber,
      versionLabel: publishedTemplate.versionLabel,
      lifecycleState: 'published',
      changeSummary: publishedTemplate.changeSummary,
      createdByUserId: publishedTemplate.createdByUserId,
      publishedByUserId: actor.userId,
      createdAt: nowIso,
      publishedAt: nowIso,
      snapshotPayload: publishedTemplate,
    });

    await this.driver
      .prepare(
        `INSERT INTO template_versions (
          id, template_id, version_number, version_label, lifecycle_state, change_summary,
          created_by_user_id, published_by_user_id, created_at, published_at, snapshot_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        verSnapshot.id,
        verSnapshot.templateId,
        verSnapshot.versionNumber,
        verSnapshot.versionLabel,
        verSnapshot.lifecycleState,
        verSnapshot.changeSummary,
        verSnapshot.createdByUserId,
        verSnapshot.publishedByUserId ?? null,
        verSnapshot.createdAt,
        verSnapshot.publishedAt ?? null,
        JSON.stringify(verSnapshot.snapshotPayload),
      )
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'template.published',
      summary: `Published master template "${publishedTemplate.name}" (${publishedTemplate.id} v${publishedTemplate.versionLabel})`,
      metadata: {
        templateId: publishedTemplate.id,
        versionNumber: publishedTemplate.versionNumber,
        versionLabel: publishedTemplate.versionLabel,
      },
    });

    return { template: publishedTemplate, versionSnapshot: verSnapshot };
  }

  async unpublishTemplate(
    actor: ActorIdentity,
    templateId: string,
    reason?: string,
  ): Promise<ProductTemplateBlueprint> {
    if (actor.role !== 'admin') {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected non-admin attempt by ${actor.userId} to unpublish template "${templateId}"`,
        metadata: { templateId },
      });
      throw new AuthorizationError('Only Administrators can unpublish templates.');
    }

    const { template: current } = await this.getTemplateById(actor, templateId);
    const nowIso = new Date().toISOString();
    const updated: ProductTemplateBlueprint = ProductTemplateBlueprintSchema.parse({
      ...current,
      lifecycleState: 'unpublished',
      updatedByUserId: actor.userId,
      changeSummary: reason?.trim() || current.changeSummary,
      updatedAt: nowIso,
    });

    await this.upsertTemplateRow(updated);
    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'template.unpublished',
      summary: `Unpublished template "${updated.name}" (${updated.id})`,
      metadata: { templateId: updated.id, reason: reason ?? '' },
    });
    return updated;
  }

  async archiveTemplate(actor: ActorIdentity, templateId: string, reason?: string): Promise<ProductTemplateBlueprint> {
    if (actor.role !== 'admin') {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected non-admin attempt by ${actor.userId} to archive template "${templateId}"`,
        metadata: { templateId },
      });
      throw new AuthorizationError('Only Administrators can archive templates.');
    }

    const { template: current } = await this.getTemplateById(actor, templateId);
    const nowIso = new Date().toISOString();
    const updated: ProductTemplateBlueprint = ProductTemplateBlueprintSchema.parse({
      ...current,
      lifecycleState: 'archived',
      updatedByUserId: actor.userId,
      changeSummary: reason?.trim() || current.changeSummary,
      updatedAt: nowIso,
    });

    await this.upsertTemplateRow(updated);
    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'template.archived',
      summary: `Archived template "${updated.name}" (${updated.id})`,
      metadata: { templateId: updated.id, reason: reason ?? '' },
    });
    return updated;
  }

  async deprecateTemplate(
    actor: ActorIdentity,
    templateId: string,
    reason?: string,
  ): Promise<ProductTemplateBlueprint> {
    if (actor.role !== 'admin') {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected non-admin attempt by ${actor.userId} to deprecate template "${templateId}"`,
        metadata: { templateId },
      });
      throw new AuthorizationError('Only Administrators can deprecate templates.');
    }

    const { template: current } = await this.getTemplateById(actor, templateId);
    const nowIso = new Date().toISOString();
    const updated: ProductTemplateBlueprint = ProductTemplateBlueprintSchema.parse({
      ...current,
      lifecycleState: 'deprecated',
      updatedByUserId: actor.userId,
      changeSummary: reason?.trim() || current.changeSummary,
      updatedAt: nowIso,
    });

    await this.upsertTemplateRow(updated);
    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'template.deprecated',
      summary: `Deprecated template "${updated.name}" (${updated.id})`,
      metadata: { templateId: updated.id, reason: reason ?? '' },
    });
    return updated;
  }

  async instantiateProjectFromTemplate(
    actor: ActorIdentity,
    input: InstantiateProjectFromTemplateInput,
  ): Promise<TechPackProject> {
    this.assertNotFactory(actor, 'create packs from templates');
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError('Suspended or inactive accounts cannot instantiate projects.');
    }

    const { template } = await this.getTemplateById(actor, input.templateId);
    const nowIso = new Date().toISOString();
    const projectId = `prj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const project = instantiateProjectFromTemplateEngine({
      template,
      projectId,
      organizationId: actor.organizationId,
      ownerUserId: actor.userId,
      styleCode: input.styleCode,
      styleName: input.styleName,
      seasonOrCollection: input.seasonOrCollection,
      customerReference: input.customerReference,
      folder: input.folder,
      editingMode: input.editingMode,
      baseMeasurementUnit: input.baseMeasurementUnit,
      activeComponentBlockIds: input.activeComponentBlockIds,
      excludedSectionIds: input.excludedSectionIds,
      nowIso,
    });

    const insertPrjStmt = this.buildInsertProjectStatement(project);
    const { stmt: insertRevStmt } = this.buildInsertRevisionStatement(project, actor.userId);
    await this.driver.batch([insertPrjStmt, insertRevStmt]);

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'template.instantiated',
      targetProjectId: project.id,
      summary: `Instantiated project ${project.style.styleCode} (${project.style.styleName}) from template "${template.name}" v${template.versionLabel}`,
      metadata: {
        templateId: template.id,
        templateVersionNumber: template.versionNumber,
        templateVersionLabel: template.versionLabel,
        activeComponentBlockIds: project.activeComponentBlockIds ?? [],
      },
    });

    return project;
  }

  async previewProjectTemplateMigration(
    actor: ActorIdentity,
    projectId: string,
    targetTemplateId?: string,
  ): Promise<TemplateMigrationDiffReport> {
    const project = await this.getProjectById(actor, projectId);
    const tplId = targetTemplateId || project.sourceTemplate?.templateId;
    if (!tplId) {
      throw new Error('Project was not created from a product template and no targetTemplateId was specified.');
    }
    const { template } = await this.getTemplateById(actor, tplId);
    return compareProjectWithTemplateVersion(project, template);
  }

  async migrateProjectToTemplateVersion(
    actor: ActorIdentity,
    projectId: string,
    targetTemplateId: string,
    userConfirmedMigration: boolean,
  ): Promise<{ project: TechPackProject; diff: TemplateMigrationDiffReport }> {
    if (!userConfirmedMigration) {
      throw new Error(
        'Explicit user confirmation (userConfirmedMigration=true) is required to apply a template version migration.',
      );
    }

    const existing = await this.getProjectById(actor, projectId);
    if (!identityAccessService.canMutateProject(actor, existing)) {
      throw new AuthorizationError('You do not have permission to migrate this project.');
    }

    const { template } = await this.getTemplateById(actor, targetTemplateId);
    const nowIso = new Date().toISOString();
    const { updatedProject: migratedDraft, diffReport } = applyNonDestructiveTemplateMigration({
      project: existing,
      targetTemplate: template,
      actorUserId: actor.userId,
      nowIso,
    });

    const nextRevNumber = existing.revisionNumber + 1;
    const savedProject: TechPackProject = TechPackProjectSchema.parse({
      ...migratedDraft,
      revisionNumber: nextRevNumber,
      revisionLabel: `Rev ${nextRevNumber}.0`,
      revisionNotes: `Non-destructively migrated template structure to "${template.name}" v${template.versionLabel} (all user values preserved).`,
      updatedAt: nowIso,
      lastSavedByUserId: actor.userId,
    });

    const savePrjStmt = this.buildSaveProjectStatement(savedProject);
    const { stmt: insertRevStmt } = this.buildInsertRevisionStatement(savedProject, actor.userId);
    await this.driver.batch([savePrjStmt, insertRevStmt]);

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'template.migrated_to_project',
      targetProjectId: savedProject.id,
      summary: `Non-destructively migrated project ${savedProject.style.styleCode} to template "${template.name}" v${template.versionLabel}`,
      metadata: {
        templateId: template.id,
        fromVersion: diffReport.fromVersionNumber,
        toVersion: diffReport.toVersionNumber,
        addedPomCount: diffReport.addedPomDefinitions.length,
        addedBomSlotCount: diffReport.addedBomSlots.length,
        addedConstructionBlockCount: diffReport.addedConstructionBlocks.length,
      },
    });

    return { project: savedProject, diff: diffReport };
  }

  // ==========================================================================
  // MILESTONE 7: DOCUMENT IMPORT, MAPPING PROFILES & TRANSACTIONAL COMMITS
  // ==========================================================================

  private async listPreviouslyImportedSheetsForFile(
    projectId: string,
    fileSha256Hex: string,
  ): Promise<{ totalCommittedCount: number; sheetNames: string[] }> {
    const rows = await this.driver
      .prepare(
        `SELECT sheet_names_json
         FROM import_jobs
         WHERE project_id = ? AND file_sha256_hex = ? AND status = 'committed'`,
      )
      .bind(projectId, fileSha256Hex)
      .all<{ sheet_names_json?: string | null }>();
    const sheetSet = new Set<string>();
    for (const row of rows) {
      if (!row.sheet_names_json) continue;
      try {
        const parsed = JSON.parse(row.sheet_names_json);
        if (Array.isArray(parsed)) {
          for (const name of parsed) {
            if (typeof name === 'string' && name.trim()) {
              sheetSet.add(name);
            }
          }
        }
      } catch {
        // Ignore malformed legacy rows
      }
    }
    return {
      totalCommittedCount: rows.length,
      sheetNames: Array.from(sheetSet),
    };
  }

  async saveImportSession(
    actor: ActorIdentity,
    projectId: string,
    parsedDoc: ParsedImportDocument,
    options?: { defaultMeasurementUnit?: MeasurementUnit | null },
  ): Promise<{
    parsedDoc: ParsedImportDocument;
    suggestedMapping: ImportMappingConfiguration;
    suggestedBatchMappings: SuggestedWorkbookSheetMapping[];
    previouslyImportedSameFileCount: number;
    previouslyImportedSheetNames: string[];
  }> {
    const project = await this.getProjectById(actor, projectId);
    if (!identityAccessService.canMutateProject(actor, project)) {
      throw new AuthorizationError('You do not have permission to import documents into this project.');
    }

    const validatedDoc = ParsedImportDocumentSchema.parse(parsedDoc);
    const nowIso = new Date().toISOString();

    const previousFileImports = await this.listPreviouslyImportedSheetsForFile(projectId, validatedDoc.sha256Hex);
    const previouslyImportedSameFileCount = previousFileImports.totalCommittedCount;
    const previouslyImportedSheetNames = previousFileImports.sheetNames;

    await this.driver
      .prepare(
        `INSERT OR REPLACE INTO import_sessions (
          id, project_id, organization_id, actor_user_id, source_asset_id,
          file_name, file_sha256_hex, detected_format, parsed_doc_json,
          latest_preview_plan_json, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'parsed', ?, ?)`,
      )
      .bind(
        validatedDoc.importSessionId,
        project.id,
        project.organizationId,
        actor.userId,
        validatedDoc.sourceAssetId,
        validatedDoc.fileName,
        validatedDoc.sha256Hex,
        validatedDoc.detectedFormat,
        JSON.stringify(validatedDoc),
        nowIso,
        nowIso,
      )
      .run();

    const firstSheet =
      validatedDoc.sheets.find(
        (sheet) =>
          !sheet.isHiddenSheet && sheet.totalRowCount > 0 && sheet.candidateTableType !== 'generic_unclassified',
      ) ??
      validatedDoc.sheets.find((sheet) => !sheet.isHiddenSheet && sheet.totalRowCount > 0) ??
      validatedDoc.sheets.find((sheet) => !sheet.isHiddenSheet) ??
      validatedDoc.sheets[0];
    const defaultMeasurementUnit = options?.defaultMeasurementUnit ?? null;
    const suggestedMapping: ImportMappingConfiguration = firstSheet
      ? proposeColumnMappings({ sheet: firstSheet, project, defaultMeasurementUnit })
      : {
          targetDomain: validatedDoc.detectedFormat === 'svg' ? 'drawing_svg_or_reference' : 'measurements_pom',
          sheetId: 'sheet_0',
          headerRowIndex: 0,
          sourceMeasurementUnit: validatedDoc.detectedFormat === 'svg' ? null : defaultMeasurementUnit,
          convertToProjectBaseUnit: true,
          defaultDimensionType: 'finished_garment',
          preserveImportedGradedValuesAsManual: true,
          columnRules: [],
        };
    const suggestedBatchMappings = proposeWorkbookSheetMappings({
      parsedDoc: validatedDoc,
      project,
      defaultMeasurementUnit,
    });

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'import.file_parsed',
      targetProjectId: project.id,
      summary: `Parsed import document "${validatedDoc.fileName}" (${validatedDoc.detectedFormat}) for project ${project.style.styleCode}`,
      metadata: {
        importSessionId: validatedDoc.importSessionId,
        sourceAssetId: validatedDoc.sourceAssetId,
        detectedFormat: validatedDoc.detectedFormat,
        sha256Hex: validatedDoc.sha256Hex,
        sheetCount: validatedDoc.sheets.length,
        pdfPageCount: validatedDoc.pdfPages.length,
      },
    });

    return {
      parsedDoc: validatedDoc,
      suggestedMapping,
      suggestedBatchMappings,
      previouslyImportedSameFileCount,
      previouslyImportedSheetNames,
    };
  }

  async getImportSession(
    actor: ActorIdentity,
    projectId: string,
    importSessionId: string,
  ): Promise<{
    parsedDoc: ParsedImportDocument;
    latestPreviewPlan: ImportPreviewPlan | null;
    latestBatchPreviewPlan: BatchImportPreviewPlan | null;
    status: string;
    parsedDocumentJson: string;
    previewPlanJson: string | null;
  }> {
    const project = await this.getProjectById(actor, projectId);
    if (!identityAccessService.canReadWorkingDraft(actor, project)) {
      throw new AuthorizationError('You do not have permission to view import sessions for this project.');
    }

    const row = await this.driver
      .prepare(
        `SELECT parsed_doc_json, latest_preview_plan_json, status
         FROM import_sessions
         WHERE id = ? AND project_id = ?`,
      )
      .bind(importSessionId, projectId)
      .first<{
        parsed_doc_json: string;
        latest_preview_plan_json: string | null;
        status: string;
      }>();

    if (!row) {
      throw new NotFoundError(`Import session "${importSessionId}" not found for project "${projectId}".`);
    }

    let latestPreviewPlan: ImportPreviewPlan | null = null;
    let latestBatchPreviewPlan: BatchImportPreviewPlan | null = null;
    if (row.latest_preview_plan_json) {
      const parsedPlan = JSON.parse(row.latest_preview_plan_json) as { batchPreviewPlanId?: string };
      if (
        typeof parsedPlan?.batchPreviewPlanId === 'string' &&
        parsedPlan.batchPreviewPlanId.startsWith(IMPORT_BATCH_PREVIEW_ID_PREFIX)
      ) {
        latestBatchPreviewPlan = BatchImportPreviewPlanSchema.parse(parsedPlan);
      } else {
        latestPreviewPlan = ImportPreviewPlanSchema.parse(parsedPlan);
      }
    }

    return {
      parsedDoc: ParsedImportDocumentSchema.parse(JSON.parse(row.parsed_doc_json)),
      latestPreviewPlan,
      latestBatchPreviewPlan,
      status: row.status,
      parsedDocumentJson: row.parsed_doc_json,
      previewPlanJson: row.latest_preview_plan_json,
    };
  }

  async updateImportSessionParsedDoc(
    actor: ActorIdentity,
    projectId: string,
    importSessionId: string,
    updatedParsedDoc: ParsedImportDocument,
    expectedParsedDocumentJson: string,
  ): Promise<ParsedImportDocument> {
    const project = await this.getProjectById(actor, projectId);
    if (!identityAccessService.canMutateProject(actor, project)) {
      throw new AuthorizationError('You do not have permission to update this import session.');
    }

    const validated = ParsedImportDocumentSchema.parse(updatedParsedDoc);
    const nowIso = new Date().toISOString();

    const stored = await this.driver
      .prepare(
        `UPDATE import_sessions
         SET parsed_doc_json = ?, latest_preview_plan_json = NULL, status = 'parsed', updated_at = ?
         WHERE id = ? AND project_id = ? AND parsed_doc_json = ?`,
      )
      .bind(JSON.stringify(validated), nowIso, importSessionId, projectId, expectedParsedDocumentJson)
      .run();
    if (Number(stored.changes) !== 1) {
      throw new OptimisticConcurrencyError('The source file changed while you were reading it. Try again.');
    }

    return validated;
  }

  private async persistGeneratedImportPreview<TPlan>(params: {
    actor: ActorIdentity;
    projectId: string;
    importSessionId: string;
    buildPreview: (context: {
      project: TechPackProject;
      parsedDoc: ParsedImportDocument;
      previousFileImports: { totalCommittedCount: number; sheetNames: string[] };
    }) => {
      previewPlan: TPlan;
      auditSummary: string;
      auditMetadata: Record<string, unknown>;
    };
  }): Promise<TPlan> {
    const { actor, projectId, importSessionId, buildPreview } = params;
    const project = await this.getProjectById(actor, projectId);
    if (!identityAccessService.canMutateProject(actor, project)) {
      throw new AuthorizationError('You do not have permission to preview imports on this project.');
    }

    const session = await this.getImportSession(actor, projectId, importSessionId);
    const previousFileImports = await this.listPreviouslyImportedSheetsForFile(projectId, session.parsedDoc.sha256Hex);
    const { previewPlan, auditSummary, auditMetadata } = buildPreview({
      project,
      parsedDoc: session.parsedDoc,
      previousFileImports,
    });

    const nowIso = new Date().toISOString();
    const storedPreview = await this.driver
      .prepare(
        `UPDATE import_sessions
         SET latest_preview_plan_json = ?, status = 'preview_ready', updated_at = ?
         WHERE id = ? AND project_id = ? AND parsed_doc_json = ?`,
      )
      .bind(JSON.stringify(previewPlan), nowIso, importSessionId, projectId, session.parsedDocumentJson)
      .run();
    if (Number(storedPreview.changes) !== 1) {
      throw new OptimisticConcurrencyError('The source document changed. Review a new import preview.');
    }

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'import.preview_generated',
      targetProjectId: project.id,
      summary: auditSummary,
      metadata: auditMetadata,
    });

    return previewPlan;
  }

  private async commitImportPlanWithTransaction<TPlan>(params: {
    actor: ActorIdentity;
    projectId: string;
    importSessionId: string;
    idempotencyKey: string;
    expectedProjectRevision: number;
    requestedPreviewPlanId: string;
    previewPlanIdPrefix: string;
    missingPreviewErrorMessage: string;
    emptyRowsErrorMessage: string;
    selectPreviewPlan: (session: Awaited<ReturnType<SqliteTechPackStore['getImportSession']>>) => {
      plan: TPlan;
      previewPlanId: string;
      basedOnProjectUpdatedAt: string | undefined;
      warnings: ImportHistoryJobRecord['warnings'];
    } | null;
    applyPlan: (context: { existingProject: TechPackProject; parsedDoc: ParsedImportDocument; previewPlan: TPlan }) => {
      updatedProject: TechPackProject;
      acceptedRecordsCount: number;
      rejectedRecordsCount: number;
      appliedChangesSummary: string[];
      revisionNotes: string;
      targetDomain: ImportTargetDomain;
      sheetNames: string[];
    };
    buildAuditPayload: (context: {
      importJob: ImportHistoryJobRecord;
      nextRevNumber: number;
      baseMetadata: Record<string, unknown>;
    }) => {
      summary: string;
      metadata: Record<string, unknown>;
    };
  }): Promise<{
    project: TechPackProject;
    importJob: ImportHistoryJobRecord;
    wasIdempotentReplay: boolean;
  }> {
    const {
      actor,
      projectId,
      importSessionId,
      idempotencyKey,
      expectedProjectRevision,
      requestedPreviewPlanId,
      previewPlanIdPrefix,
      missingPreviewErrorMessage,
      emptyRowsErrorMessage,
      selectPreviewPlan,
      applyPlan,
      buildAuditPayload,
    } = params;

    const existingProject = await this.getProjectById(actor, projectId);

    if (!identityAccessService.canMutateProject(actor, existingProject)) {
      throw new AuthorizationError('You do not have permission to commit imports to this project.');
    }

    // 1. Check idempotency key first so duplicate clicks/retries return the exact committed result without re-applying
    const existingJobRow = await this.driver
      .prepare(
        `SELECT ${importJobColumns}
         FROM import_jobs
         WHERE project_id = ? AND idempotency_key = ?`,
      )
      .bind(projectId, idempotencyKey)
      .first<ImportJobRow>();

    if (existingJobRow) {
      return {
        project: existingProject,
        importJob: parseImportJob(existingJobRow),
        wasIdempotentReplay: true,
      };
    }

    // 2. Enforce Optimistic Concurrency Check (Prompt 07 §16)
    if (expectedProjectRevision !== existingProject.revisionNumber) {
      throw new OptimisticConcurrencyError(
        `Project was modified by another operation since the import preview was generated (expected Revision ${expectedProjectRevision}, current is Revision ${existingProject.revisionNumber}). Regenerate the import preview before committing.`,
      );
    }

    const session = await this.getImportSession(actor, projectId, importSessionId);
    const selectedPlan = selectPreviewPlan(session);
    if (!selectedPlan || !session.previewPlanJson) {
      throw new OptimisticConcurrencyError(missingPreviewErrorMessage);
    }
    if (selectedPlan.previewPlanId !== requestedPreviewPlanId) {
      throw new OptimisticConcurrencyError(
        'A newer preview replaced this import preview. Review the new one before applying any rows.',
      );
    }
    if (!requestedPreviewPlanId.startsWith(previewPlanIdPrefix)) {
      throw new OptimisticConcurrencyError(
        'This preview uses older import rules. Review a new preview before applying rows.',
      );
    }

    const sourceVersion = selectedPlan.basedOnProjectUpdatedAt;
    if (!sourceVersion || sourceVersion !== existingProject.updatedAt) {
      throw new OptimisticConcurrencyError(
        'This pack changed since the import preview. Review a new preview before applying it.',
      );
    }
    const stored = await this.driver
      .prepare('SELECT payload_json FROM projects WHERE id = ? AND updated_at = ?')
      .bind(projectId, sourceVersion)
      .first<{ payload_json: string }>();
    if (!stored) throw new OptimisticConcurrencyError('This pack changed. Review a new import preview.');

    const applied = applyPlan({
      existingProject,
      parsedDoc: session.parsedDoc,
      previewPlan: selectedPlan.plan,
    });
    if (applied.acceptedRecordsCount === 0) {
      throw new Error(emptyRowsErrorMessage);
    }

    const nowIso = this.nextProjectSaveTime(existingProject);
    const nextRevNumber = existingProject.revisionNumber + 1;

    // If project was in 'submitted' state, editing/importing transitions the working draft to 'in_progress'
    // while keeping the historical submission snapshot in `submissions` 100% immutable!
    const nextLifecycleState =
      existingProject.lifecycleState === 'submitted' ? 'in_progress' : existingProject.lifecycleState;

    const updatedProject: TechPackProject = TechPackProjectSchema.parse({
      ...applied.updatedProject,
      lifecycleState: nextLifecycleState,
      revisionNumber: nextRevNumber,
      revisionLabel: `Rev ${nextRevNumber}.0`,
      revisionNotes: applied.revisionNotes,
      updatedAt: nowIso,
      lastSavedByUserId: actor.userId,
    });

    requireValidProjectDimensions(updatedProject);

    const jobId = `imp_job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const importJob = ImportHistoryJobRecordSchema.parse({
      id: jobId,
      projectId: existingProject.id,
      organizationId: existingProject.organizationId,
      actorUserId: actor.userId,
      actorDisplayName: actor.displayName,
      sourceAssetId: session.parsedDoc.sourceAssetId,
      fileName: session.parsedDoc.fileName,
      fileSha256Hex: session.parsedDoc.sha256Hex,
      detectedFormat: session.parsedDoc.detectedFormat,
      targetDomain: applied.targetDomain,
      parserVersion: session.parsedDoc.parserVersion,
      mappingProfileId: null,
      status: 'committed',
      idempotencyKey,
      basedOnRevision: existingProject.revisionNumber,
      createdRevisionNumber: nextRevNumber,
      acceptedRecordsCount: applied.acceptedRecordsCount,
      rejectedRecordsCount: applied.rejectedRecordsCount,
      warningsCount: selectedPlan.warnings.length,
      appliedChangesSummary: applied.appliedChangesSummary,
      warnings: selectedPlan.warnings,
      sheetNames: applied.sheetNames,
      createdAt: nowIso,
      committedAt: nowIso,
    });

    const savePrjStmt = this.buildSaveProjectStatement(updatedProject, stored.payload_json, importJob.id);
    const { stmt: insertRevStmt } = this.buildInsertRevisionStatement(
      updatedProject,
      actor.userId,
      stored.payload_json,
      importJob.id,
    );
    const insertJobStmt = this.driver
      .prepare(
        `INSERT INTO import_jobs (
          id, project_id, organization_id, actor_user_id, actor_display_name,
          source_asset_id, file_name, file_sha256_hex, detected_format,
          target_domain, parser_version, mapping_profile_id, status,
          idempotency_key, based_on_revision, created_revision_number,
          accepted_records_count, rejected_records_count, warnings_count,
          applied_changes_json, warnings_json, sheet_names_json, created_at, committed_at
        ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE EXISTS (SELECT 1 FROM projects WHERE id = ? AND payload_json = ?)
            AND EXISTS (SELECT 1 FROM import_sessions WHERE id = ? AND latest_preview_plan_json = ?)`,
      )
      .bind(
        importJob.id,
        importJob.projectId,
        importJob.organizationId,
        importJob.actorUserId,
        importJob.actorDisplayName,
        importJob.sourceAssetId,
        importJob.fileName,
        importJob.fileSha256Hex,
        importJob.detectedFormat,
        importJob.targetDomain,
        importJob.parserVersion,
        importJob.mappingProfileId,
        importJob.status,
        importJob.idempotencyKey,
        importJob.basedOnRevision,
        importJob.createdRevisionNumber,
        importJob.acceptedRecordsCount,
        importJob.rejectedRecordsCount,
        importJob.warningsCount,
        JSON.stringify(importJob.appliedChangesSummary),
        JSON.stringify(importJob.warnings),
        JSON.stringify(importJob.sheetNames),
        importJob.createdAt,
        importJob.committedAt,
        projectId,
        stored.payload_json,
        importSessionId,
        session.previewPlanJson,
      );

    const updateSessionStmt = this.driver
      .prepare(
        `UPDATE import_sessions
         SET status = 'committed', updated_at = ?
         WHERE id = ? AND project_id = ?
           AND EXISTS (SELECT 1 FROM import_jobs WHERE id = ?)`,
      )
      .bind(nowIso, importSessionId, projectId, importJob.id);

    // Insert the job only while both the pack and approved preview still match.
    const [, , , saved] = await this.driver.batch([insertJobStmt, insertRevStmt, updateSessionStmt, savePrjStmt]);
    if (Number(saved.changes) !== 1) {
      throw new OptimisticConcurrencyError('This pack changed. Review a new import preview.');
    }

    const baseMetadata: Record<string, unknown> = {
      importJobId: importJob.id,
      importSessionId,
      sourceAssetId: importJob.sourceAssetId,
      fileSha256Hex: importJob.fileSha256Hex,
      targetDomain: importJob.targetDomain,
      basedOnRevision: importJob.basedOnRevision,
      createdRevisionNumber: importJob.createdRevisionNumber,
      acceptedRecordsCount: importJob.acceptedRecordsCount,
      rejectedRecordsCount: importJob.rejectedRecordsCount,
    };
    const audit = buildAuditPayload({ importJob, nextRevNumber, baseMetadata });

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'import.committed',
      targetProjectId: updatedProject.id,
      summary: audit.summary,
      metadata: audit.metadata,
    });

    return {
      project: updatedProject,
      importJob,
      wasIdempotentReplay: false,
    };
  }

  async generateAndSaveImportPreview(
    actor: ActorIdentity,
    projectId: string,
    importSessionId: string,
    mappingConfig: ImportMappingConfiguration,
  ): Promise<ImportPreviewPlan> {
    const validatedConfig = ImportMappingConfigurationSchema.parse(mappingConfig);
    return this.persistGeneratedImportPreview({
      actor,
      projectId,
      importSessionId,
      buildPreview: ({ project, parsedDoc, previousFileImports }) => {
        const targetSheet = parsedDoc.sheets.find((s) => s.sheetId === validatedConfig.sheetId);
        const sameSheetImportedBefore =
          targetSheet && previousFileImports.sheetNames.length > 0
            ? previousFileImports.sheetNames.includes(targetSheet.sheetName)
              ? 1
              : 0
            : previousFileImports.totalCommittedCount;

        const previewPlan = buildImportPreviewPlan({
          actor,
          project,
          parsedDoc,
          mappingConfig: validatedConfig,
          previouslyImportedSameFileCount: sameSheetImportedBefore,
        });

        return {
          previewPlan,
          auditSummary: `Generated dry-run import preview (${previewPlan.summaryCounts.totalCandidateRows} candidate rows) for "${parsedDoc.fileName}"`,
          auditMetadata: {
            importSessionId,
            previewPlanId: previewPlan.previewPlanId,
            targetDomain: previewPlan.targetDomain,
            summaryCounts: previewPlan.summaryCounts,
          },
        };
      },
    });
  }

  async commitImportPlanTransactionally(
    actor: ActorIdentity,
    projectId: string,
    importSessionId: string,
    commitRequest: ImportCommitRequest,
  ): Promise<{
    project: TechPackProject;
    importJob: ImportHistoryJobRecord;
    wasIdempotentReplay: boolean;
  }> {
    const validatedReq = ImportCommitRequestSchema.parse(commitRequest);
    return this.commitImportPlanWithTransaction({
      actor,
      projectId,
      importSessionId,
      idempotencyKey: validatedReq.idempotencyKey,
      expectedProjectRevision: validatedReq.expectedProjectRevision,
      requestedPreviewPlanId: validatedReq.previewPlanId,
      previewPlanIdPrefix: IMPORT_PREVIEW_ID_PREFIX,
      missingPreviewErrorMessage: 'This import needs a new preview before applying any rows.',
      emptyRowsErrorMessage: 'No rows were ready to apply. Check the file or change the column matches.',
      selectPreviewPlan: (session) =>
        session.latestPreviewPlan
          ? {
              plan: session.latestPreviewPlan,
              previewPlanId: session.latestPreviewPlan.previewPlanId,
              basedOnProjectUpdatedAt: session.latestPreviewPlan.basedOnProjectUpdatedAt,
              warnings: session.latestPreviewPlan.warnings,
            }
          : null,
      applyPlan: ({ existingProject, parsedDoc, previewPlan }) => {
        const applied = applyImportPlanToProject({
          actor,
          project: existingProject,
          parsedDoc,
          previewPlan,
          commitRequest: validatedReq,
        });
        const recordSheetName = previewPlan.records
          .flatMap((r) => r.fieldDiffs)
          .find((d) => d.provenance?.sourceWorksheet)?.provenance?.sourceWorksheet;
        const importedSheetNames = recordSheetName
          ? [recordSheetName]
          : parsedDoc.sheets[0]?.sheetName
            ? [parsedDoc.sheets[0].sheetName]
            : [];

        return {
          ...applied,
          revisionNotes: `Imported ${applied.acceptedRecordsCount} specification record(s) from "${parsedDoc.fileName}" (${previewPlan.targetDomain}).`,
          targetDomain: previewPlan.targetDomain,
          sheetNames: importedSheetNames,
        };
      },
      buildAuditPayload: ({ importJob, nextRevNumber, baseMetadata }) => ({
        summary: `Committed import "${importJob.fileName}" (${importJob.acceptedRecordsCount} accepted, ${importJob.rejectedRecordsCount} rejected) creating Revision ${nextRevNumber}`,
        metadata: baseMetadata,
      }),
    });
  }

  async generateAndSaveBatchImportPreview(
    actor: ActorIdentity,
    projectId: string,
    importSessionId: string,
    sheetMappings: ImportMappingConfiguration[],
  ): Promise<BatchImportPreviewPlan> {
    const validatedMappings = sheetMappings.map((m) => ImportMappingConfigurationSchema.parse(m));
    return this.persistGeneratedImportPreview({
      actor,
      projectId,
      importSessionId,
      buildPreview: ({ project, parsedDoc, previousFileImports }) => {
        const batchPreviewPlan = buildBatchImportPreviewPlan({
          actor,
          project,
          parsedDoc,
          sheetMappings: validatedMappings,
          previouslyImportedSheetNames: previousFileImports.sheetNames,
        });

        return {
          previewPlan: batchPreviewPlan,
          auditSummary: `Generated multi-sheet import preview (${batchPreviewPlan.sheetPlans.length} sheets, ${batchPreviewPlan.summaryCounts.totalCandidateRows} candidate rows) for "${parsedDoc.fileName}"`,
          auditMetadata: {
            importSessionId,
            batchPreviewPlanId: batchPreviewPlan.batchPreviewPlanId,
            sheetCount: batchPreviewPlan.sheetPlans.length,
            summaryCounts: batchPreviewPlan.summaryCounts,
          },
        };
      },
    });
  }

  async commitBatchImportPlanTransactionally(
    actor: ActorIdentity,
    projectId: string,
    importSessionId: string,
    commitRequest: BatchImportCommitRequest,
  ): Promise<{
    project: TechPackProject;
    importJob: ImportHistoryJobRecord;
    wasIdempotentReplay: boolean;
  }> {
    const validatedReq = BatchImportCommitRequestSchema.parse(commitRequest);
    return this.commitImportPlanWithTransaction({
      actor,
      projectId,
      importSessionId,
      idempotencyKey: validatedReq.idempotencyKey,
      expectedProjectRevision: validatedReq.expectedProjectRevision,
      requestedPreviewPlanId: validatedReq.batchPreviewPlanId,
      previewPlanIdPrefix: IMPORT_BATCH_PREVIEW_ID_PREFIX,
      missingPreviewErrorMessage: 'This workbook import needs a new preview before applying any rows.',
      emptyRowsErrorMessage: 'No rows were ready to apply. Check the selected sheets or change the column matches.',
      selectPreviewPlan: (session) =>
        session.latestBatchPreviewPlan
          ? {
              plan: session.latestBatchPreviewPlan,
              previewPlanId: session.latestBatchPreviewPlan.batchPreviewPlanId,
              basedOnProjectUpdatedAt: session.latestBatchPreviewPlan.basedOnProjectUpdatedAt,
              warnings: session.latestBatchPreviewPlan.warnings,
            }
          : null,
      applyPlan: ({ existingProject, parsedDoc, previewPlan }) => {
        const applied = applyBatchImportPlanToProject({
          actor,
          project: existingProject,
          parsedDoc,
          batchPreviewPlan: previewPlan,
          commitRequest: validatedReq,
        });
        const sheetListLabel = applied.committedSheetNames.join(', ');
        const primaryDomain = previewPlan.sheetPlans[0]?.targetDomain ?? 'measurements_pom';

        return {
          ...applied,
          revisionNotes: `Imported ${applied.acceptedRecordsCount} specification record(s) from "${parsedDoc.fileName}" (${applied.committedSheetNames.length} sheet(s): ${sheetListLabel}).`,
          targetDomain: primaryDomain,
          sheetNames: applied.committedSheetNames,
        };
      },
      buildAuditPayload: ({ importJob, nextRevNumber, baseMetadata }) => ({
        summary: `Committed multi-sheet import "${importJob.fileName}" (${importJob.sheetNames.length} sheet(s), ${importJob.acceptedRecordsCount} accepted) creating Revision ${nextRevNumber}`,
        metadata: {
          ...baseMetadata,
          sheetNames: importJob.sheetNames,
        },
      }),
    });
  }

  async listImportHistoryForProject(actor: ActorIdentity, projectId: string): Promise<ImportHistoryJobRecord[]> {
    const project = await this.getProjectById(actor, projectId);
    if (!identityAccessService.canReadWorkingDraft(actor, project)) {
      throw new AuthorizationError('You do not have permission to view import history for this project.');
    }

    const rows = await this.driver
      .prepare(
        `SELECT ${importJobColumns}
         FROM import_jobs
         WHERE project_id = ?
         ORDER BY created_at DESC`,
      )
      .bind(projectId)
      .all<ImportJobRow>();

    return rows.map(parseImportJob);
  }

  async listSavedMappingProfiles(
    actor: ActorIdentity,
    targetDomain?: ImportTargetDomain,
  ): Promise<SavedMappingProfile[]> {
    const rows = await this.driver
      .prepare(
        targetDomain
          ? `SELECT id, organization_id, created_by_user_id, name, description,
                    target_domain, version, config_json, created_at, updated_at
             FROM import_mapping_profiles
             WHERE organization_id = ? AND target_domain = ?
             ORDER BY updated_at DESC`
          : `SELECT id, organization_id, created_by_user_id, name, description,
                    target_domain, version, config_json, created_at, updated_at
             FROM import_mapping_profiles
             WHERE organization_id = ?
             ORDER BY updated_at DESC`,
      )
      .bind(...(targetDomain ? [actor.organizationId, targetDomain] : [actor.organizationId]))
      .all<{
        id: string;
        organization_id: string;
        created_by_user_id: string;
        name: string;
        description: string;
        target_domain: string;
        version: number;
        config_json: string;
        created_at: string;
        updated_at: string;
      }>();

    return rows.map((r) =>
      SavedMappingProfileSchema.parse({
        id: r.id,
        organizationId: r.organization_id,
        createdByUserId: r.created_by_user_id,
        name: r.name,
        description: r.description,
        targetDomain: r.target_domain,
        version: r.version,
        config: JSON.parse(r.config_json),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }),
    );
  }

  async saveMappingProfile(
    actor: ActorIdentity,
    input: {
      id?: string;
      name: string;
      description?: string;
      targetDomain: ImportTargetDomain;
      config: ImportMappingConfiguration;
    },
  ): Promise<SavedMappingProfile> {
    this.assertNotFactory(actor, 'save import mapping profiles');
    const nowIso = new Date().toISOString();
    const validatedConfig = ImportMappingConfigurationSchema.parse(input.config);
    let version = 1;
    let createdAt = nowIso;
    const profileId = input.id?.trim() || `mprof_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    if (input.id) {
      const existing = await this.driver
        .prepare('SELECT organization_id, version, created_at FROM import_mapping_profiles WHERE id = ?')
        .bind(input.id)
        .first<{ organization_id: string; version: number; created_at: string }>();

      if (existing) {
        if (existing.organization_id !== actor.organizationId) {
          throw new AuthorizationError('Cannot modify a mapping profile belonging to another organization.');
        }
        version = existing.version + 1;
        createdAt = existing.created_at;
      }
    }

    const profile = SavedMappingProfileSchema.parse({
      id: profileId,
      organizationId: actor.organizationId,
      createdByUserId: actor.userId,
      name: input.name.trim(),
      description: (input.description ?? '').trim(),
      targetDomain: input.targetDomain,
      version,
      config: validatedConfig,
      createdAt,
      updatedAt: nowIso,
    });

    await this.driver
      .prepare(
        `INSERT OR REPLACE INTO import_mapping_profiles (
          id, organization_id, created_by_user_id, name, description,
          target_domain, version, config_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        profile.id,
        profile.organizationId,
        profile.createdByUserId,
        profile.name,
        profile.description,
        profile.targetDomain,
        profile.version,
        JSON.stringify(profile.config),
        profile.createdAt,
        profile.updatedAt,
      )
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'import.mapping_profile_saved',
      summary: `Saved reusable import mapping profile "${profile.name}" (v${profile.version}) for ${profile.targetDomain}`,
      metadata: {
        profileId: profile.id,
        targetDomain: profile.targetDomain,
        version: profile.version,
      },
    });

    return profile;
  }

  async deleteMappingProfile(actor: ActorIdentity, profileId: string): Promise<void> {
    this.assertNotFactory(actor, 'delete import mapping profiles');
    const existing = await this.driver
      .prepare('SELECT id, organization_id, name FROM import_mapping_profiles WHERE id = ?')
      .bind(profileId)
      .first<{ id: string; organization_id: string; name: string }>();

    if (!existing) {
      throw new NotFoundError(`Mapping profile "${profileId}" not found.`);
    }
    if (existing.organization_id !== actor.organizationId) {
      throw new AuthorizationError('You do not have permission to delete this mapping profile.');
    }

    await this.driver
      .prepare('DELETE FROM import_mapping_profiles WHERE id = ? AND organization_id = ?')
      .bind(profileId, actor.organizationId)
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'import.mapping_profile_deleted',
      summary: `Deleted import mapping profile "${existing.name}" (${profileId})`,
      metadata: { profileId },
    });
  }

  async importPortableArchiveAsNewProject(
    actor: ActorIdentity,
    input: {
      rawArchiveJson: string;
      customStyleCode?: string;
      customStyleName?: string;
    },
  ): Promise<{
    project: TechPackProject;
    remappedEntitiesSummary: {
      originalProjectId: string;
      newProjectId: string;
      remappedPomsCount: number;
      remappedMaterialsCount: number;
      remappedBomCount: number;
      remappedDrawingsCount: number;
      externalBinaryAssetsDisclosedCount: number;
    };
  }> {
    this.assertNotFactory(actor, 'import packs');
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError('Suspended or inactive accounts cannot import project archives.');
    }

    const { clonedProject, remappedEntitiesSummary } = preparePortableArchiveClone({
      actor,
      rawArchiveJson: input.rawArchiveJson,
      customStyleCode: input.customStyleCode,
      customStyleName: input.customStyleName,
    });

    // A clone is a new style: its sample history stays with the original.
    delete clonedProject.sampleRounds;
    delete clonedProject.factoryComments;
    delete clonedProject.sharedWithFactoryOrganizationIds;
    clonedProject.colorways = clonedProject.colorways.map(({ labDips: _labDips, ...colorway }) => colorway);
    // A 3D fabric link in the file is re-stamped as linked by the person importing it.
    clonedProject.materials = stampThreeDImportsOnSave(
      undefined,
      clonedProject.materials ?? [],
      actor.userId,
      new Date().toISOString(),
    );
    clonedProject.compliance = stampArabicReviewOnSave(
      undefined,
      clonedProject.compliance,
      actor.userId,
      new Date().toISOString(),
    );
    const insertPrjStmt = this.buildInsertProjectStatement(clonedProject);
    const { stmt: insertRevStmt } = this.buildInsertRevisionStatement(clonedProject, actor.userId);
    await this.driver.batch([insertPrjStmt, insertRevStmt]);

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'project.archive_imported',
      targetProjectId: clonedProject.id,
      summary: `Imported portable project archive as new project ${clonedProject.style.styleCode} (${clonedProject.style.styleName})`,
      metadata: remappedEntitiesSummary,
    });

    return {
      project: clonedProject,
      remappedEntitiesSummary,
    };
  }

  // ============================================================================
  // MILESTONE 8: FACTORY-GRADE PDF TECH-PACK PUBLISHING & AUDIT REPOSITORY
  // ============================================================================

  private checkExportRateLimit(
    actorUserId: string,
    maxExportsPerMinute = resolveDefaultPdfExportRateLimit(),
    nowMs = Date.now(),
  ): void {
    this.exportWindowBuckets.checkAndRecordAttempt(actorUserId, nowMs, maxExportsPerMinute);
  }

  public resetPdfExportRateLimit(actorUserId?: string): void {
    if (actorUserId) {
      this.exportWindowBuckets.resetBucket(actorUserId);
    } else {
      this.exportWindowBuckets.clear();
    }
  }

  private isStaffCostingRole(actor: ActorIdentity): boolean {
    return actor.role === 'staff' || actor.role === 'admin';
  }

  /** Staff and admin have full costing access; customers have brand target-costing access on owned org projects only. */
  private async requireCostingAccess(actor: ActorIdentity, projectId: string): Promise<TechPackProject> {
    if (!this.isStaffCostingRole(actor) && actor.role !== 'customer') {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        targetProjectId: projectId,
        summary: `Rejected costing access by ${actor.userId} (${actor.role}) on project ${projectId}`,
        metadata: {},
      });
      throw new AuthorizationError('Costing access is not authorised for this role.');
    }
    return this.getProjectById(actor, projectId);
  }

  async getProjectCosting(actor: ActorIdentity, projectId: string): Promise<StoredCosting<CostingSheetLike>> {
    await this.requireCostingAccess(actor, projectId);
    const isStaff = this.isStaffCostingRole(actor);
    const row = await this.driver
      .prepare(
        'SELECT costing_json, state_version, updated_at, updated_by_user_id FROM project_costings WHERE project_id = ?',
      )
      .bind(projectId)
      .first<{ costing_json: string; state_version: number; updated_at: string; updated_by_user_id: string }>();
    const fullSheet = row ? CostingSheetSchema.parse(JSON.parse(row.costing_json)) : CostingSheetSchema.parse({});
    return {
      projectId,
      sheet: isStaff ? fullSheet : toBrandCostingSheet(fullSheet),
      audience: isStaff ? 'staff' : 'brand',
      stateVersion: row ? Number(row.state_version) : 0,
      updatedAt: row ? row.updated_at : null,
      updatedByUserId: row ? row.updated_by_user_id : null,
    };
  }

  async saveProjectCosting<TSheet extends CostingSheetLike = CostingSheet>(
    actor: ActorIdentity,
    projectId: string,
    sheet: TSheet,
    expectedStateVersion: number,
  ): Promise<StoredCosting<TSheet>> {
    const project = await this.requireCostingAccess(actor, projectId);
    const isStaff = this.isStaffCostingRole(actor);
    if (!isStaff && !identityAccessService.canMutateProject(actor, project)) {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        targetProjectId: projectId,
        summary: `Rejected costing write by ${actor.userId} (${actor.role}) on project ${projectId}`,
        metadata: { brandRole: actor.brandRole ?? null },
      });
      throw new AuthorizationError('You are not authorized to save costing for this project.');
    }
    let validated: CostingSheet;
    if (isStaff) {
      validated = CostingSheetSchema.parse(sheet);
    } else {
      const brandValidated = BrandCostingSheetSchema.parse(sheet);
      const existingRow = await this.driver
        .prepare('SELECT costing_json FROM project_costings WHERE project_id = ?')
        .bind(projectId)
        .first<{ costing_json: string }>();
      const existingFull = existingRow
        ? CostingSheetSchema.parse(JSON.parse(existingRow.costing_json))
        : CostingSheetSchema.parse({});
      validated = CostingSheetSchema.parse({
        ...existingFull,
        ...brandValidated,
        labourCmt: existingFull.labourCmt,
        overheadPct: existingFull.overheadPct,
        marginPct: existingFull.marginPct,
        notes: existingFull.notes,
      });
    }
    const nowIso = new Date().toISOString();
    const json = JSON.stringify(validated);
    const result =
      expectedStateVersion === 0
        ? await this.driver
            .prepare(
              `INSERT INTO project_costings (project_id, organization_id, costing_json, state_version, updated_by_user_id, updated_at)
             SELECT ?, ?, ?, 1, ?, ? WHERE NOT EXISTS (SELECT 1 FROM project_costings WHERE project_id = ?)`,
            )
            .bind(projectId, project.organizationId, json, actor.userId, nowIso, projectId)
            .run()
        : await this.driver
            .prepare(
              `UPDATE project_costings SET costing_json = ?, state_version = state_version + 1, updated_by_user_id = ?, updated_at = ?
             WHERE project_id = ? AND state_version = ?`,
            )
            .bind(json, actor.userId, nowIso, projectId, expectedStateVersion)
            .run();
    if (Number(result.changes) !== 1) {
      throw new OptimisticConcurrencyError('This costing was saved elsewhere. Reload it before saving again.');
    }
    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'costing.saved',
      targetProjectId: projectId,
      summary: isStaff
        ? `Saved the costing for ${project.style.styleCode}`
        : `Saved brand target costing for ${project.style.styleCode}`,
      metadata: { stateVersion: expectedStateVersion + 1, scope: isStaff ? 'full' : 'brand_target' },
    });
    return (await this.getProjectCosting(actor, projectId)) as StoredCosting<TSheet>;
  }

  /** Staff Factory-Engineering Overlay is editable by RUN APPAREL staff and admin only. */
  private async requireFactoryOverlayAccess(actor: ActorIdentity, projectId: string): Promise<TechPackProject> {
    if (actor.role !== 'staff' && actor.role !== 'admin') {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        targetProjectId: projectId,
        summary: `Rejected factory overlay access by ${actor.userId} (${actor.role}) on project ${projectId}`,
        metadata: {},
      });
      throw new AuthorizationError('RUN factory engineering specs are available to RUN APPAREL staff and admin only.');
    }
    return this.getProjectById(actor, projectId);
  }

  async getProjectFactoryOverlay(actor: ActorIdentity, projectId: string): Promise<StoredFactoryOverlayRecord> {
    const project = await this.requireFactoryOverlayAccess(actor, projectId);
    const row = await this.driver
      .prepare(
        'SELECT overlay_json, state_version, updated_at, updated_by_user_id FROM project_factory_overlays WHERE project_id = ?',
      )
      .bind(projectId)
      .first<{
        overlay_json: string;
        state_version: number;
        updated_at: string;
        updated_by_user_id: string;
      }>();
    if (!row) {
      return {
        projectId,
        organizationId: project.organizationId,
        overlay: FactoryEngineeringOverlaySchema.parse({}),
        stateVersion: 0,
        updatedAt: null,
        updatedByUserId: null,
      };
    }
    return {
      projectId,
      organizationId: project.organizationId,
      overlay: FactoryEngineeringOverlaySchema.parse(JSON.parse(row.overlay_json)),
      stateVersion: Number(row.state_version),
      updatedAt: row.updated_at,
      updatedByUserId: row.updated_by_user_id,
    };
  }

  /** Internal helper used when building factory PDFs or Excel exports (returns null if none saved). */
  async readStoredFactoryOverlayIfPresent(projectId: string): Promise<FactoryEngineeringOverlay | null> {
    const row = await this.driver
      .prepare('SELECT overlay_json FROM project_factory_overlays WHERE project_id = ?')
      .bind(projectId)
      .first<{ overlay_json: string }>();
    if (!row) return null;
    return FactoryEngineeringOverlaySchema.parse(JSON.parse(row.overlay_json));
  }

  async saveProjectFactoryOverlay(
    actor: ActorIdentity,
    projectId: string,
    overlay: FactoryEngineeringOverlay,
    expectedStateVersion: number,
  ): Promise<StoredFactoryOverlayRecord> {
    const project = await this.requireFactoryOverlayAccess(actor, projectId);
    const validated = FactoryEngineeringOverlaySchema.parse(overlay);
    const nowIso = new Date().toISOString();
    const json = JSON.stringify(validated);
    const result =
      expectedStateVersion === 0
        ? await this.driver
            .prepare(
              `INSERT INTO project_factory_overlays (project_id, organization_id, overlay_json, state_version, updated_by_user_id, updated_at)
               SELECT ?, ?, ?, 1, ?, ? WHERE NOT EXISTS (SELECT 1 FROM project_factory_overlays WHERE project_id = ?)`,
            )
            .bind(projectId, project.organizationId, json, actor.userId, nowIso, projectId)
            .run()
        : await this.driver
            .prepare(
              `UPDATE project_factory_overlays SET overlay_json = ?, state_version = state_version + 1, updated_by_user_id = ?, updated_at = ?
               WHERE project_id = ? AND state_version = ?`,
            )
            .bind(json, actor.userId, nowIso, projectId, expectedStateVersion)
            .run();
    if (Number(result.changes) !== 1) {
      throw new OptimisticConcurrencyError(
        'Factory engineering specs were updated elsewhere. Reload before saving again.',
      );
    }
    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'factory_overlay.saved',
      targetProjectId: projectId,
      summary: `Saved RUN factory engineering specs for ${project.style.styleCode}`,
      metadata: { stateVersion: expectedStateVersion + 1 },
    });
    return this.getProjectFactoryOverlay(actor, projectId);
  }

  async getProjectPdfConfiguration(actor: ActorIdentity, projectId: string): Promise<PdfDocumentConfiguration> {
    // Verify read authorization on the project (or submitted snapshot)
    await this.getProjectById(actor, projectId);

    const row = await this.driver
      .prepare('SELECT config_json FROM project_pdf_configs WHERE project_id = ?')
      .bind(projectId)
      .first<{ config_json: string }>();

    if (!row) {
      return createDefaultPdfConfigurationForPreset('compact_sample_room');
    }

    try {
      return PdfDocumentConfigurationSchema.parse(JSON.parse(row.config_json));
    } catch {
      return createDefaultPdfConfigurationForPreset('compact_sample_room');
    }
  }

  async saveProjectPdfConfiguration(
    actor: ActorIdentity,
    projectId: string,
    configuration: PdfDocumentConfiguration,
  ): Promise<PdfDocumentConfiguration> {
    const project = await this.getProjectById(actor, projectId);

    // Customers can save configs on their own projects; Staff/Admin can save configs on internal projects or authorized workspace reviews
    // Deny by default: owners and RUN APPAREL staff only (factory accounts never write).
    if (!identityAccessService.canMutateProject(actor, project) && actor.role !== 'staff' && actor.role !== 'admin') {
      throw new AuthorizationError('You are not authorized to save PDF configurations for this project.');
    }

    const validatedConfig = PdfDocumentConfigurationSchema.parse(configuration);

    // If a customerLogoAssetId is referenced, verify asset belongs to the project's organization
    if (validatedConfig.customerLogoAssetId) {
      const assetRow = await this.driver
        .prepare('SELECT id, organization_id, deleted_at FROM project_assets WHERE id = ?')
        .bind(validatedConfig.customerLogoAssetId)
        .first<{ id: string; organization_id: string; deleted_at: string | null }>();
      if (!assetRow || assetRow.deleted_at) {
        throw new NotFoundError(
          `Referenced branding logo asset "${validatedConfig.customerLogoAssetId}" was not found.`,
        );
      }
      if (assetRow.organization_id !== project.organizationId) {
        throw new AuthorizationError(
          'Cross-tenant branding asset reference rejected: logo asset belongs to another organization.',
        );
      }
    }

    const nowIso = new Date().toISOString();
    await this.driver
      .prepare(
        `INSERT OR REPLACE INTO project_pdf_configs (
          project_id, organization_id, updated_by_user_id, schema_version, config_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        projectId,
        project.organizationId,
        actor.userId,
        CURRENT_PDF_CONFIG_SCHEMA_VERSION,
        JSON.stringify(validatedConfig),
        nowIso,
      )
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'pdf.config_saved',
      targetProjectId: projectId,
      summary: `Saved PDF document layout configuration (preset: ${validatedConfig.presetId}, ${validatedConfig.paperSize} ${validatedConfig.orientationMode}) for project ${project.style.styleCode}`,
      metadata: {
        presetId: validatedConfig.presetId,
        paperSize: validatedConfig.paperSize,
        orientationMode: validatedConfig.orientationMode,
      },
    });

    return validatedConfig;
  }

  async listPdfLayoutPresets(actor: ActorIdentity): Promise<SavedPdfLayoutPresetRecord[]> {
    const rows = await this.driver
      .prepare(
        `SELECT * FROM pdf_layout_presets
         WHERE organization_id = ? OR scope = 'system_shared'
         ORDER BY updated_at DESC`,
      )
      .bind(actor.organizationId)
      .all<{
        id: string;
        organization_id: string;
        created_by_user_id: string;
        name: string;
        description: string;
        scope: 'workspace' | 'system_shared';
        version: number;
        config_json: string;
        created_at: string;
        updated_at: string;
      }>();

    const out: SavedPdfLayoutPresetRecord[] = [];
    for (const r of rows) {
      try {
        out.push(
          SavedPdfLayoutPresetRecordSchema.parse({
            id: r.id,
            organizationId: r.organization_id,
            createdByUserId: r.created_by_user_id,
            name: r.name,
            description: r.description,
            scope: r.scope,
            version: r.version,
            configuration: JSON.parse(r.config_json),
            createdAt: r.created_at,
            updatedAt: r.updated_at,
          }),
        );
      } catch {
        // Skip malformed preset
      }
    }
    return out;
  }

  async savePdfLayoutPreset(
    actor: ActorIdentity,
    input: {
      id?: string;
      name: string;
      description?: string;
      scope?: 'workspace' | 'system_shared';
      configuration: PdfDocumentConfiguration;
    },
  ): Promise<SavedPdfLayoutPresetRecord> {
    this.assertNotFactory(actor, 'save PDF presets');
    const requestedScope = input.scope ?? 'workspace';
    if (requestedScope === 'system_shared' && actor.role !== 'staff' && actor.role !== 'admin') {
      throw new AuthorizationError(
        'Only RUN APPAREL Staff or Administrators may create or update system_shared master layout presets.',
      );
    }

    const validatedConfig = PdfDocumentConfigurationSchema.parse(input.configuration);
    const nowIso = new Date().toISOString();
    let presetId = input.id?.trim() || `pdfpre_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let version = 1;
    let createdAt = nowIso;

    if (input.id) {
      const existing = await this.driver.prepare('SELECT * FROM pdf_layout_presets WHERE id = ?').bind(input.id).first<{
        id: string;
        organization_id: string;
        scope: 'workspace' | 'system_shared';
        version: number;
        created_at: string;
      }>();
      if (existing) {
        if (existing.organization_id !== actor.organizationId && actor.role !== 'admin') {
          throw new AuthorizationError('Cannot modify a layout preset belonging to another workspace.');
        }
        version = existing.version + 1;
        createdAt = existing.created_at;
        presetId = existing.id;
      }
    }

    const record = SavedPdfLayoutPresetRecordSchema.parse({
      id: presetId,
      organizationId: actor.organizationId,
      createdByUserId: actor.userId,
      name: input.name.trim(),
      description: (input.description ?? '').trim(),
      scope: requestedScope,
      version,
      configuration: validatedConfig,
      createdAt,
      updatedAt: nowIso,
    });

    await this.driver
      .prepare(
        `INSERT OR REPLACE INTO pdf_layout_presets (
          id, organization_id, created_by_user_id, name, description,
          scope, version, config_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        record.id,
        record.organizationId,
        record.createdByUserId,
        record.name,
        record.description,
        record.scope,
        record.version,
        JSON.stringify(record.configuration),
        record.createdAt,
        record.updatedAt,
      )
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'pdf.preset_saved',
      summary: `Saved reusable PDF layout preset "${record.name}" (v${record.version}, scope: ${record.scope})`,
      metadata: { presetId: record.id, version: record.version, scope: record.scope },
    });

    return record;
  }

  async deletePdfLayoutPreset(actor: ActorIdentity, presetId: string): Promise<void> {
    this.assertNotFactory(actor, 'delete PDF presets');
    const existing = await this.driver
      .prepare('SELECT id, organization_id, name, scope FROM pdf_layout_presets WHERE id = ?')
      .bind(presetId)
      .first<{ id: string; organization_id: string; name: string; scope: string }>();

    if (!existing) {
      throw new NotFoundError(`PDF layout preset "${presetId}" not found.`);
    }
    if (existing.organization_id !== actor.organizationId && actor.role !== 'admin') {
      throw new AuthorizationError('You do not have permission to delete this PDF layout preset.');
    }

    await this.driver.prepare('DELETE FROM pdf_layout_presets WHERE id = ?').bind(presetId).run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'pdf.preset_deleted',
      summary: `Deleted PDF layout preset "${existing.name}" (${presetId})`,
      metadata: { presetId },
    });
  }

  /**
   * Shared source-scoped authorization and snapshot resolver for structured exports
   * (.xlsx, BOM .csv, POM .csv, and artwork .zip). Mirrors PDF publishing's tenant,
   * snapshot-isolation, and revision/submission lookup rules while preserving backward
   * compatibility when `sourceType` is omitted.
   */
  private async resolveAuthorizedExportSnapshot(
    actor: ActorIdentity,
    projectId: string,
    source?: {
      sourceType?: PdfExportSourceType;
      sourceReferenceId?: string;
    },
  ): Promise<{
    project: TechPackProject;
    effectiveSourceType: PdfExportSourceType;
    resolvedSubmissionId: string | null;
    submissionSequence: number | null;
    canReadLiveWorkingDraft: boolean;
    hasSubmittedSnapshot: boolean;
  }> {
    const projectRow = await this.driver
      .prepare(`SELECT payload_json FROM projects WHERE id = ?`)
      .bind(projectId)
      .first<{ payload_json: string }>();

    if (!projectRow?.payload_json) {
      throw new NotFoundError(`Project "${projectId}" was not found.`);
    }

    const rawLiveProject = migrateProjectSchema(JSON.parse(projectRow.payload_json));
    const subRows = await this.driver
      .prepare(
        `SELECT id, submitted_revision, review_status
         FROM submissions
         WHERE project_id = ?
         ORDER BY submitted_at DESC`,
      )
      .bind(projectId)
      .all<{
        id: string;
        submitted_revision: number;
        review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
      }>();

    const hasSubmittedSnapshot = subRows.length > 0;
    if (!identityAccessService.canReadProject(actor, rawLiveProject, hasSubmittedSnapshot)) {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        targetProjectId: projectId,
        summary: `Rejected unauthorized structured export attempt on project ${projectId} by ${actor.userId} (${actor.role})`,
        metadata: { requestedSourceType: source?.sourceType ?? 'default' },
      });
      throw new AuthorizationError('Access denied: you are not authorized to export files for this project.');
    }

    const canReadLiveWorkingDraft = identityAccessService.canReadWorkingDraft(actor, rawLiveProject);
    const requestedSourceType = source?.sourceType;
    const requestedSourceReferenceId = source?.sourceReferenceId?.trim() || undefined;

    let effectiveSourceType: PdfExportSourceType;
    let effectiveSourceReferenceId: string | undefined;

    if (!canReadLiveWorkingDraft) {
      if (!hasSubmittedSnapshot) {
        throw new AuthorizationError('RUN APPAREL Staff cannot export unsubmitted private customer drafts.');
      }
      if (requestedSourceType === 'revision_snapshot') {
        throw new AuthorizationError(
          'RUN APPAREL Staff may only export authorized submitted customer snapshots, not private working revision snapshots.',
        );
      }
      if (requestedSourceType === 'live_draft') {
        throw new AuthorizationError(
          'RUN APPAREL Staff may only export authorized submitted customer snapshots, not private working drafts.',
        );
      }
      effectiveSourceType = 'submitted_snapshot';
      effectiveSourceReferenceId = requestedSourceReferenceId ?? subRows[0].id;
    } else {
      effectiveSourceType = requestedSourceType ?? 'live_draft';
      effectiveSourceReferenceId = effectiveSourceType === 'live_draft' ? undefined : requestedSourceReferenceId;
    }

    if (effectiveSourceType === 'submitted_snapshot') {
      const targetSub = effectiveSourceReferenceId
        ? subRows.find((s) => s.id === effectiveSourceReferenceId)
        : subRows[0];
      if (!targetSub) {
        throw new NotFoundError(
          `Requested submitted project snapshot "${effectiveSourceReferenceId ?? 'latest'}" was not found.`,
        );
      }

      const [subPayloadRow, metaRow] = await Promise.all([
        this.driver
          .prepare(`SELECT immutable_payload_json FROM submissions WHERE id = ? AND project_id = ?`)
          .bind(targetSub.id, projectId)
          .first<{ immutable_payload_json: string }>(),
        this.driver
          .prepare(`SELECT submission_sequence FROM submission_records_meta WHERE submission_id = ?`)
          .bind(targetSub.id)
          .first<{ submission_sequence: number | null }>(),
      ]);

      if (!subPayloadRow?.immutable_payload_json) {
        throw new NotFoundError(`Requested submitted project snapshot "${targetSub.id}" was not found.`);
      }

      const parsedSubmissionProject = migrateProjectSchema(JSON.parse(subPayloadRow.immutable_payload_json));
      const targetProject =
        actor.role === 'factory'
          ? {
              ...parsedSubmissionProject,
              factoryComments: (rawLiveProject.factoryComments ?? []).filter(
                (comment) => comment.factoryOrganizationId === actor.organizationId,
              ),
              sharedWithFactoryOrganizationIds: undefined,
            }
          : parsedSubmissionProject;

      return {
        project: targetProject,
        effectiveSourceType,
        resolvedSubmissionId: targetSub.id,
        submissionSequence: metaRow?.submission_sequence ?? null,
        canReadLiveWorkingDraft,
        hasSubmittedSnapshot,
      };
    }

    if (effectiveSourceType === 'revision_snapshot') {
      const revRow = effectiveSourceReferenceId
        ? await this.driver
            .prepare(`SELECT id, snapshot_json FROM project_revisions WHERE id = ? AND project_id = ?`)
            .bind(effectiveSourceReferenceId, projectId)
            .first<{ id: string; snapshot_json: string }>()
        : await this.driver
            .prepare(
              `SELECT id, snapshot_json FROM project_revisions
               WHERE project_id = ?
               ORDER BY revision_number DESC
               LIMIT 1`,
            )
            .bind(projectId)
            .first<{ id: string; snapshot_json: string }>();

      if (!revRow?.snapshot_json) {
        throw new NotFoundError(
          `Requested project revision snapshot "${effectiveSourceReferenceId ?? 'latest'}" was not found.`,
        );
      }

      return {
        project: migrateProjectSchema(JSON.parse(revRow.snapshot_json)),
        effectiveSourceType,
        resolvedSubmissionId: null,
        submissionSequence: null,
        canReadLiveWorkingDraft,
        hasSubmittedSnapshot,
      };
    }

    return {
      project: rawLiveProject,
      effectiveSourceType: 'live_draft',
      resolvedSubmissionId: null,
      submissionSequence: null,
      canReadLiveWorkingDraft,
      hasSubmittedSnapshot,
    };
  }

  /**
   * Resolves an authorized project snapshot + optional RUN Staff Factory-Engineering Overlay
   * for structured exports (.xlsx, BOM .csv, POM .csv), enforcing zero-trust tenancy, export
   * rate limiting, and snapshot-only isolation for external RUN staff.
   */
  async resolveAuthorizedStructuredExport(
    actor: ActorIdentity,
    projectId: string,
    options: {
      skipRateLimit?: boolean;
      sourceType?: PdfExportSourceType;
      sourceReferenceId?: string;
    } = {},
  ): Promise<{
    project: TechPackProject;
    factoryOverlay: FactoryEngineeringOverlay | null;
    showSupplierNames: boolean;
    effectiveSourceType: PdfExportSourceType;
    submissionSequence: number | null;
  }> {
    if (!actor?.userId) {
      throw new AuthorizationError('Authentication required to export tech pack files.');
    }
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError('Suspended or inactive accounts cannot export tech pack files.');
    }

    if (!options.skipRateLimit) {
      this.checkExportRateLimit(actor.userId);
    }

    const { project, effectiveSourceType, submissionSequence } = await this.resolveAuthorizedExportSnapshot(
      actor,
      projectId,
      {
        sourceType: options.sourceType,
        sourceReferenceId: options.sourceReferenceId,
      },
    );
    const showSupplierNames = await this.supplierNamesShownByDefault(project.organizationId);
    const factoryOverlay =
      actor.role === 'staff' || actor.role === 'admin' || actor.role === 'factory'
        ? await this.readStoredFactoryOverlayIfPresent(projectId)
        : null;

    return {
      project,
      factoryOverlay,
      showSupplierNames,
      effectiveSourceType,
      submissionSequence,
    };
  }

  /**
   * Resolves up to `MAX_BATCH_EXPORT_STYLES` (25) authorized project snapshots, organization
   * supplier-name defaults, and role-gated factory overlays in one constant-count batched SQL
   * pass using parameterized `IN (?, ...)` clauses.
   *
   * Enforces active-actor checks, single export rate-limit check before batch reads, exact
   * `canReadProject` / `canReadWorkingDraft` rules, snapshot-only substitution, factory comment
   * filtering, and `auth.unauthorized_rejected` audit recording in input `projectIds` order.
   */
  async resolveAuthorizedStructuredExportBatch(
    actor: ActorIdentity,
    projectIds: readonly string[],
  ): Promise<BatchStructuredExportEntry[]> {
    if (!actor?.userId) {
      throw new AuthorizationError('Authentication required to export tech pack files.');
    }
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError('Suspended or inactive accounts cannot export tech pack files.');
    }

    // Enforce export rate limit once per batch request before batch data reads
    this.checkExportRateLimit(actor.userId);

    if (projectIds.length === 0) {
      return [];
    }

    // 1. Load all requested projects in one batched IN (...) query
    const uniqueProjectIds = Array.from(new Set(projectIds));
    const workingProjectsById = new Map<string, TechPackProject>();
    for (let i = 0; i < uniqueProjectIds.length; i += ASSET_IN_CLAUSE_CHUNK_SIZE) {
      const chunk = uniqueProjectIds.slice(i, i + ASSET_IN_CLAUSE_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = await this.driver
        .prepare(`SELECT id, payload_json FROM projects WHERE id IN (${placeholders})`)
        .bind(...chunk)
        .all<{ id: string; payload_json: string }>();
      for (const row of rows) {
        workingProjectsById.set(row.id, migrateProjectSchema(JSON.parse(row.payload_json)));
      }
    }

    // 2. Load latest submission snapshots in one batched IN (...) query only for external projects
    const externalProjectIds: string[] = [];
    for (const id of uniqueProjectIds) {
      const workingProject = workingProjectsById.get(id);
      if (workingProject && !identityAccessService.canReadWorkingDraft(actor, workingProject)) {
        externalProjectIds.push(id);
      }
    }
    const latestSubmissionsByProjectId =
      externalProjectIds.length > 0
        ? await this.getLatestSubmissionRowsByProjectIdsAsync(externalProjectIds)
        : new Map<
            string,
            {
              id: string;
              submitted_revision: number;
              review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
              immutable_payload_json: string;
            }
          >();

    // 3. Enforce per-project existence, authorization, and snapshot substitution in exact input order
    const resolvedItems: Array<{
      project: TechPackProject;
      workingProject: TechPackProject;
      latestSubmission: {
        id: string;
        submitted_revision: number;
        review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
        immutable_payload_json: string;
      } | null;
    }> = [];

    for (const projectId of projectIds) {
      const workingProject = workingProjectsById.get(projectId);
      if (!workingProject) {
        throw new NotFoundError(`Project "${projectId}" was not found.`);
      }

      const canReadDraft = identityAccessService.canReadWorkingDraft(actor, workingProject);
      const latestSub = !canReadDraft ? (latestSubmissionsByProjectId.get(projectId) ?? null) : null;
      const resolvedProject = await this.authorizeAndResolveReadableProject(
        actor,
        workingProject,
        latestSub,
        canReadDraft,
      );

      resolvedItems.push({
        project: resolvedProject,
        workingProject,
        latestSubmission: latestSub,
      });
    }

    // 4. Batch-load distinct organization defaults for supplierNamesShownByDefault
    const distinctOrgIds = Array.from(new Set(resolvedItems.map((item) => item.project.organizationId)));
    const showSupplierByOrgId = new Map<string, boolean>();
    if (distinctOrgIds.length > 0) {
      const orgPlaceholders = distinctOrgIds.map(() => '?').join(', ');
      const orgRows = await this.driver
        .prepare(`SELECT id, organization_type FROM organizations WHERE id IN (${orgPlaceholders})`)
        .bind(...distinctOrgIds)
        .all<{ id: string; organization_type: string }>();
      for (const orgRow of orgRows) {
        showSupplierByOrgId.set(orgRow.id, orgRow.organization_type !== 'internal');
      }
    }

    // 5. Batch-load factory overlays for staff, admin, and factory roles
    const overlaysByProjectId = new Map<string, FactoryEngineeringOverlay>();
    if (actor.role === 'staff' || actor.role === 'admin' || actor.role === 'factory') {
      for (let i = 0; i < uniqueProjectIds.length; i += ASSET_IN_CLAUSE_CHUNK_SIZE) {
        const chunk = uniqueProjectIds.slice(i, i + ASSET_IN_CLAUSE_CHUNK_SIZE);
        const placeholders = chunk.map(() => '?').join(', ');
        const overlayRows = await this.driver
          .prepare(
            `SELECT project_id, overlay_json FROM project_factory_overlays WHERE project_id IN (${placeholders})`,
          )
          .bind(...chunk)
          .all<{ project_id: string; overlay_json: string }>();
        for (const row of overlayRows) {
          overlaysByProjectId.set(row.project_id, FactoryEngineeringOverlaySchema.parse(JSON.parse(row.overlay_json)));
        }
      }
    }

    return resolvedItems.map((item) => ({
      project: item.project,
      workingProject: item.workingProject,
      factoryOverlay: overlaysByProjectId.get(item.project.id) ?? null,
      showSupplierNames: showSupplierByOrgId.get(item.project.organizationId) ?? false,
      latestSubmission: item.latestSubmission,
    }));
  }

  /**
   * Pre-fetches `project_pdf_configs`, `submissions` metadata, `submission_records_meta`,
   * `project_revisions`, and referenced `project_assets` rows across a batch of authorized
   * entries in constant-count batched SQL queries for `buildBatchExportZip`.
   */
  async prefetchBatchPdfExportData(
    actor: ActorIdentity,
    entries: readonly BatchStructuredExportEntry[],
  ): Promise<{
    savedConfigByProjectId: Map<string, PdfDocumentConfiguration>;
    preResolvedByProjectId: Map<string, PreResolvedPdfPublishContext>;
    assetsById: Map<string, PreResolvedPdfAssetRow>;
  }> {
    const savedConfigByProjectId = new Map<string, PdfDocumentConfiguration>();
    const preResolvedByProjectId = new Map<string, PreResolvedPdfPublishContext>();
    const assetsById = new Map<string, PreResolvedPdfAssetRow>();

    if (entries.length === 0) {
      return { savedConfigByProjectId, preResolvedByProjectId, assetsById };
    }

    const projectIds = Array.from(new Set(entries.map((e) => e.project.id)));
    const placeholders = projectIds.map(() => '?').join(', ');

    // 1. Batch-load project_pdf_configs
    const rawConfigRowByProjectId = new Map<string, { config_json: string }>();
    const configRows = await this.driver
      .prepare(`SELECT project_id, config_json FROM project_pdf_configs WHERE project_id IN (${placeholders})`)
      .bind(...projectIds)
      .all<{ project_id: string; config_json: string }>();
    for (const row of configRows) {
      rawConfigRowByProjectId.set(row.project_id, { config_json: row.config_json });
      try {
        savedConfigByProjectId.set(row.project_id, PdfDocumentConfigurationSchema.parse(JSON.parse(row.config_json)));
      } catch {
        savedConfigByProjectId.set(row.project_id, createDefaultPdfConfigurationForPreset('compact_sample_room'));
      }
    }
    for (const projectId of projectIds) {
      if (!savedConfigByProjectId.has(projectId)) {
        savedConfigByProjectId.set(projectId, createDefaultPdfConfigurationForPreset('compact_sample_room'));
      }
    }

    // 2. Batch-load submissions metadata (without immutable_payload_json)
    const submissionsByProjectId = new Map<string, ExportSubmissionMetadata[]>();
    for (const projectId of projectIds) {
      submissionsByProjectId.set(projectId, []);
    }
    const subRows = await this.driver
      .prepare(
        `SELECT id, project_id, submitted_revision, submitted_by_user_id, submitted_by_name,
                submitted_at, customer_notes, review_status, feedback_json
         FROM submissions
         WHERE project_id IN (${placeholders})
         ORDER BY submitted_at DESC`,
      )
      .bind(...projectIds)
      .all<{
        id: string;
        project_id: string;
        submitted_revision: number;
        submitted_by_user_id: string;
        submitted_by_name: string;
        submitted_at: string;
        customer_notes: string;
        review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
        feedback_json: string;
      }>();
    for (const s of subRows) {
      const bucket = submissionsByProjectId.get(s.project_id);
      if (!bucket) continue;
      bucket.push({
        id: s.id,
        projectId: s.project_id,
        submittedRevision: s.submitted_revision,
        submittedByUserId: s.submitted_by_user_id,
        submittedByName: s.submitted_by_name,
        submittedAt: s.submitted_at,
        customerNotes: s.customer_notes,
        reviewStatus: s.review_status,
        feedbackEntries: JSON.parse(s.feedback_json || '[]'),
      });
    }

    // 3. Batch-load submission_records_meta only for entries exporting a submitted snapshot
    const targetSubmissionIds: string[] = [];
    for (const entry of entries) {
      const canReadLive = identityAccessService.canReadWorkingDraft(actor, entry.workingProject);
      if (!canReadLive) {
        const subs = submissionsByProjectId.get(entry.project.id) ?? [];
        const targetSubId = subs[0]?.id ?? entry.latestSubmission?.id;
        if (targetSubId) {
          targetSubmissionIds.push(targetSubId);
        }
      }
    }
    const submissionMetaById = new Map<string, PreResolvedSubmissionMetaRow>();
    const uniqueSubIds = Array.from(new Set(targetSubmissionIds));
    if (uniqueSubIds.length > 0) {
      const subPlaceholders = uniqueSubIds.map(() => '?').join(', ');
      const metaRows = await this.driver
        .prepare(
          `SELECT submission_id, submission_state, factory_approval_status, submission_sequence
           FROM submission_records_meta
           WHERE submission_id IN (${subPlaceholders})`,
        )
        .bind(...uniqueSubIds)
        .all<{
          submission_id: string;
          submission_state: string;
          factory_approval_status: string;
          submission_sequence: number | null;
        }>();
      for (const m of metaRows) {
        submissionMetaById.set(m.submission_id, {
          submission_state: m.submission_state,
          factory_approval_status: m.factory_approval_status,
          submission_sequence: m.submission_sequence ?? null,
        });
      }
    }

    // 4. Batch-load project_revisions metadata (skipped for factory role, which always omits revisions)
    const revisionsByProjectId = new Map<string, ExportRevisionMetadata[]>();
    for (const projectId of projectIds) {
      revisionsByProjectId.set(projectId, []);
    }
    if (actor.role !== 'factory') {
      const revRows = await this.driver
        .prepare(
          `SELECT id, project_id, organization_id, revision_number, revision_label,
                  revision_notes, created_by_user_id, created_at
           FROM project_revisions
           WHERE project_id IN (${placeholders})
           ORDER BY revision_number DESC`,
        )
        .bind(...projectIds)
        .all<{
          id: string;
          project_id: string;
          organization_id: string;
          revision_number: number;
          revision_label: string;
          revision_notes: string;
          created_by_user_id: string;
          created_at: string;
        }>();
      for (const r of revRows) {
        const bucket = revisionsByProjectId.get(r.project_id);
        if (!bucket) continue;
        bucket.push({
          id: r.id,
          projectId: r.project_id,
          organizationId: r.organization_id,
          revisionNumber: r.revision_number,
          revisionLabel: r.revision_label,
          revisionNotes: r.revision_notes,
          createdByUserId: r.created_by_user_id,
          createdAt: r.created_at,
        });
      }
    }

    // 5. Batch-load all referenced project_assets (embedded assets + customerLogoAssetId), chunked at 50
    const allReferencedAssetIds = new Set<string>();
    for (const entry of entries) {
      for (const assetId of collectReferencedAssetIds(entry.project)) {
        allReferencedAssetIds.add(assetId);
      }
      const savedConfig = savedConfigByProjectId.get(entry.project.id);
      if (savedConfig?.customerLogoAssetId) {
        allReferencedAssetIds.add(savedConfig.customerLogoAssetId);
      }
    }

    const assetIdList = Array.from(allReferencedAssetIds);
    for (let i = 0; i < assetIdList.length; i += ASSET_IN_CLAUSE_CHUNK_SIZE) {
      const chunk = assetIdList.slice(i, i + ASSET_IN_CLAUSE_CHUNK_SIZE);
      const assetPlaceholders = chunk.map(() => '?').join(', ');
      const assetRows = await this.driver
        .prepare(
          `SELECT id, project_id, organization_id, file_name, mime_type, r2_object_key, is_submission_shared, deleted_at
           FROM project_assets
           WHERE id IN (${assetPlaceholders})`,
        )
        .bind(...chunk)
        .all<PreResolvedPdfAssetRow>();
      for (const row of assetRows) {
        assetsById.set(row.id, row);
      }
    }

    // 6. Batch-load workspace_care_symbol_packs once per unique organization
    const orgIds = Array.from(
      new Set(entries.map((e) => e.workingProject.organizationId).filter((id): id is string => Boolean(id))),
    );
    const careSymbolPackByOrgId = new Map<string, WorkspaceCareSymbolPack | null>();
    if (orgIds.length > 0) {
      const orgPlaceholders = orgIds.map(() => '?').join(', ');
      const careRows = await this.driver
        .prepare(
          `SELECT organization_id, pack_name, license_holder, license_reference, license_confirmed,
                  active_source, glyphs_json, uploaded_by_user_id, updated_at
           FROM workspace_care_symbol_packs WHERE organization_id IN (${orgPlaceholders})`,
        )
        .bind(...orgIds)
        .all<{
          organization_id: string;
          pack_name: string;
          license_holder: string;
          license_reference: string;
          license_confirmed: number;
          active_source: string;
          glyphs_json: string;
          uploaded_by_user_id: string;
          updated_at: string;
        }>();
      for (const row of careRows) {
        try {
          careSymbolPackByOrgId.set(
            row.organization_id,
            WorkspaceCareSymbolPackSchema.parse({
              organizationId: row.organization_id,
              packName: row.pack_name,
              licenseHolder: row.license_holder,
              licenseReference: row.license_reference,
              licenseConfirmed: row.license_confirmed === 1,
              activeSource: row.active_source,
              glyphs: JSON.parse(row.glyphs_json || '{}'),
              uploadedByUserId: row.uploaded_by_user_id,
              updatedAt: row.updated_at,
            }),
          );
        } catch {
          careSymbolPackByOrgId.set(row.organization_id, null);
        }
      }
    }

    for (const entry of entries) {
      preResolvedByProjectId.set(entry.project.id, {
        rawLiveProject: entry.workingProject,
        savedPdfConfigRow: rawConfigRowByProjectId.get(entry.project.id) ?? null,
        showSupplierNamesDefault: entry.showSupplierNames,
        submissions: submissionsByProjectId.get(entry.project.id) ?? [],
        submissionMetaById,
        latestSubmissionPayload: entry.latestSubmission
          ? {
              id: entry.latestSubmission.id,
              immutablePayloadJson: entry.latestSubmission.immutable_payload_json,
            }
          : null,
        revisions: revisionsByProjectId.get(entry.project.id) ?? [],
        assetsById,
        factoryOverlay: entry.factoryOverlay,
        careSymbolPack: careSymbolPackByOrgId.get(entry.workingProject.organizationId) ?? null,
      });
    }

    return {
      savedConfigByProjectId,
      preResolvedByProjectId,
      assetsById,
    };
  }

  /**
   * Resolves the authorized project and exact asset download scope for `/export/assets.zip`.
   * Enforces active actor, export rate limiting, `canDownloadProjectAsset` RBAC (blocking
   * factory accounts), and strict snapshot isolation so post-submission working-draft uploads
   * never leak to external RUN staff/admins.
   */
  async resolveAuthorizedAssetsZipScope(
    actor: ActorIdentity,
    projectId: string,
    source?: {
      sourceType?: PdfExportSourceType;
      sourceReferenceId?: string;
    },
  ): Promise<{
    project: TechPackProject;
    effectiveSourceType: PdfExportSourceType;
    submissionSequence: number | null;
    canReadLiveWorkingDraft: boolean;
    hasSubmittedSnapshot: boolean;
    frozenAssets: Array<{
      id: string;
      sourceAssetId: string;
      fileName: string;
      sanitizedName: string;
      mimeType: string;
      sizeBytes: number;
      sha256Hex: string;
      r2ObjectKey: string;
      assetCategory: import('../domain/schemas').ProjectAssetCategory;
    }>;
  }> {
    if (!actor?.userId) {
      throw new AuthorizationError('Authentication required to export project asset archives.');
    }
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError('Suspended or inactive accounts cannot export project asset archives.');
    }
    if (actor.role === 'factory') {
      throw new AuthorizationError('Factory accounts are not authorized to download project asset archives.');
    }

    this.checkExportRateLimit(actor.userId);

    const {
      project,
      effectiveSourceType,
      resolvedSubmissionId,
      submissionSequence,
      canReadLiveWorkingDraft,
      hasSubmittedSnapshot,
    } = await this.resolveAuthorizedExportSnapshot(actor, projectId, source);

    if (effectiveSourceType !== 'submitted_snapshot') {
      return {
        project,
        effectiveSourceType,
        submissionSequence: null,
        canReadLiveWorkingDraft,
        hasSubmittedSnapshot,
        frozenAssets: [],
      };
    }

    if (!resolvedSubmissionId) {
      throw new AuthorizationError('No submitted snapshot is available for external asset download.');
    }

    const frozenRows = await this.driver
      .prepare(
        `SELECT id, source_asset_id, file_name, sanitized_name, mime_type, size_bytes,
                sha256_hex, immutable_r2_key, asset_category
         FROM submission_frozen_assets
         WHERE submission_id = ? AND project_id = ? AND sharing_scope = 'submission_shared'
         ORDER BY preserved_at ASC, file_name ASC`,
      )
      .bind(resolvedSubmissionId, projectId)
      .all<{
        id: string;
        source_asset_id: string;
        file_name: string;
        sanitized_name: string;
        mime_type: string;
        size_bytes: number;
        sha256_hex: string;
        immutable_r2_key: string;
        asset_category: import('../domain/schemas').ProjectAssetCategory;
      }>();

    return {
      project,
      effectiveSourceType,
      submissionSequence,
      canReadLiveWorkingDraft,
      hasSubmittedSnapshot,
      frozenAssets: frozenRows.map((r) => ({
        id: r.id,
        sourceAssetId: r.source_asset_id,
        fileName: r.file_name,
        sanitizedName: r.sanitized_name,
        mimeType: r.mime_type,
        sizeBytes: r.size_bytes,
        sha256Hex: r.sha256_hex,
        r2ObjectKey: r.immutable_r2_key,
        assetCategory: r.asset_category,
      })),
    };
  }

  async publishProjectTechPackPdf(
    actor: ActorIdentity,
    projectId: string,
    rawRequest: PdfPublishRequestInput,
    loadAuthorizedAssetBytes?: (r2ObjectKey: string) => Promise<Uint8Array | null>,
    options: { skipRateLimit?: boolean; preResolved?: PreResolvedPdfPublishContext } = {},
  ): Promise<{
    rendered: RenderedPdfDocumentResult;
    auditRecord: PdfExportAuditRecord;
  }> {
    if (!actor?.userId) {
      throw new AuthorizationError('Authentication required to export PDF documents.');
    }
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError('Suspended or inactive accounts cannot export PDF documents.');
    }

    // 1. Rate limit protection against repeated export resource exhaustion (Prompt 08 §25 & §29)
    if (!options.skipRateLimit) {
      this.checkExportRateLimit(actor.userId);
    }

    // 2. Validate request contract
    const parsedReq = PdfPublishRequestSchema.parse(rawRequest);
    const config = parsedReq.configuration;
    const preResolved = options.preResolved;

    // 3. Load raw project row and submission history to enforce strict tenant & snapshot boundaries
    let rawLiveProject: TechPackProject;
    if (preResolved?.rawLiveProject) {
      rawLiveProject = preResolved.rawLiveProject;
    } else {
      const rawRow = await this.driver
        .prepare('SELECT id, organization_id, payload_json FROM projects WHERE id = ?')
        .bind(projectId)
        .first<{ id: string; organization_id: string; payload_json: string }>();

      if (!rawRow) {
        throw new NotFoundError(`Project "${projectId}" not found.`);
      }

      rawLiveProject = migrateProjectSchema(JSON.parse(rawRow.payload_json));
    }

    if (actor.role === 'factory') {
      const savedConfigRow =
        preResolved && 'savedPdfConfigRow' in preResolved
          ? preResolved.savedPdfConfigRow
          : await this.driver
              .prepare('SELECT config_json FROM project_pdf_configs WHERE project_id = ?')
              .bind(projectId)
              .first<{ config_json: string }>();
      let persistedShowSupplierNames: boolean | undefined;
      if (savedConfigRow) {
        try {
          persistedShowSupplierNames = PdfDocumentConfigurationSchema.parse(
            JSON.parse(savedConfigRow.config_json),
          ).showSupplierNames;
        } catch {
          persistedShowSupplierNames = undefined;
        }
      }
      config.showSupplierNames =
        persistedShowSupplierNames ??
        preResolved?.showSupplierNamesDefault ??
        (await this.supplierNamesShownByDefault(rawLiveProject.organizationId));
      config.sections = completePdfSectionConfiguration(config).sections.map((section) =>
        section.sectionId === 'revisions' ? { ...section, included: false, forceIncludeIfEmpty: false } : section,
      );
    } else {
      config.showSupplierNames ??=
        preResolved?.showSupplierNamesDefault ??
        (await this.supplierNamesShownByDefault(rawLiveProject.organizationId));
    }

    let submissions: ExportSubmissionMetadata[];
    if (preResolved?.submissions !== undefined) {
      submissions = preResolved.submissions;
    } else {
      const allSubRows = await this.driver
        .prepare(
          `SELECT id, project_id, submitted_revision, submitted_by_user_id, submitted_by_name,
                  submitted_at, customer_notes, review_status, feedback_json
           FROM submissions WHERE project_id = ? ORDER BY submitted_at DESC`,
        )
        .bind(projectId)
        .all<{
          id: string;
          project_id: string;
          submitted_revision: number;
          submitted_by_user_id: string;
          submitted_by_name: string;
          submitted_at: string;
          customer_notes: string;
          review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
          feedback_json: string;
        }>();

      submissions = allSubRows.map((s) => ({
        id: s.id,
        projectId: s.project_id,
        submittedRevision: s.submitted_revision,
        submittedByUserId: s.submitted_by_user_id,
        submittedByName: s.submitted_by_name,
        submittedAt: s.submitted_at,
        customerNotes: s.customer_notes,
        reviewStatus: s.review_status,
        feedbackEntries: JSON.parse(s.feedback_json || '[]'),
      }));
    }

    const hasSubmittedSnapshot = submissions.length > 0;
    if (!identityAccessService.canReadProject(actor, rawLiveProject, hasSubmittedSnapshot)) {
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        targetProjectId: projectId,
        summary: `Rejected unauthorized PDF export attempt on project ${projectId} by ${actor.userId} (${actor.role})`,
        metadata: { requestedSourceType: parsedReq.sourceType },
      });
      throw new AuthorizationError('Access denied: you are not authorized to export a PDF for this project.');
    }

    // 4. Enforce Snapshot-Only Staff Access Boundary on external customer projects (Prompt 08 §§18–19)
    const canReadLiveWorkingDraft = identityAccessService.canReadWorkingDraft(actor, rawLiveProject);
    let effectiveSourceType = parsedReq.sourceType;
    let effectiveSourceReferenceId = parsedReq.sourceReferenceId;

    if (!canReadLiveWorkingDraft) {
      if (!hasSubmittedSnapshot) {
        throw new AuthorizationError('RUN APPAREL Staff cannot export unsubmitted private customer drafts.');
      }
      if (parsedReq.sourceType === 'revision_snapshot') {
        throw new AuthorizationError(
          'RUN APPAREL Staff may only export authorized submitted customer snapshots, not private working revision snapshots.',
        );
      }
      effectiveSourceType = 'submitted_snapshot';
      if (!effectiveSourceReferenceId) {
        effectiveSourceReferenceId = submissions[0].id;
      }
    }

    // 5. Verify any referenced branding logo asset belongs to the project's organization & respects staff snapshot visibility (Prompt 08 §15 & §18)
    let resolvedAssets: PdfResolvedBinaryAssets | undefined;
    if (config.customerLogoAssetId) {
      const assetRow =
        preResolved?.assetsById !== undefined
          ? preResolved.assetsById.get(config.customerLogoAssetId)
          : await this.driver
              .prepare(
                `SELECT id, organization_id, file_name, mime_type, r2_object_key, is_submission_shared, deleted_at
                 FROM project_assets WHERE id = ?`,
              )
              .bind(config.customerLogoAssetId)
              .first<{
                id: string;
                organization_id: string;
                file_name: string;
                mime_type: string;
                r2_object_key: string;
                is_submission_shared: number;
                deleted_at: string | null;
              }>();
      if (!assetRow || assetRow.deleted_at) {
        throw new NotFoundError(`Referenced branding logo asset "${config.customerLogoAssetId}" was not found.`);
      }
      if (assetRow.organization_id !== rawLiveProject.organizationId) {
        await this.recordEvent({
          actorUserId: actor.userId,
          actorRole: actor.role,
          organizationId: actor.organizationId,
          action: 'asset.access_rejected',
          targetProjectId: projectId,
          summary: `Rejected cross-tenant branding asset "${config.customerLogoAssetId}" during PDF export`,
          metadata: { assetId: config.customerLogoAssetId },
        });
        throw new AuthorizationError(
          'Cross-tenant asset access rejected: cannot embed another customer organization logo in PDF.',
        );
      }
      if (!canReadLiveWorkingDraft && assetRow.is_submission_shared !== 1) {
        await this.recordEvent({
          actorUserId: actor.userId,
          actorRole: actor.role,
          organizationId: actor.organizationId,
          action: 'asset.access_rejected',
          targetProjectId: projectId,
          summary: `Rejected private unshared branding asset "${config.customerLogoAssetId}" for external staff PDF export`,
          metadata: { assetId: config.customerLogoAssetId },
        });
        throw new AuthorizationError(
          'Access denied: referenced branding asset is private and not shared with submitted snapshots.',
        );
      }
      if (loadAuthorizedAssetBytes) {
        const bytes = await loadAuthorizedAssetBytes(assetRow.r2_object_key);
        if (bytes && bytes.byteLength > 0) {
          resolvedAssets = {
            customerLogo: {
              assetId: assetRow.id,
              fileName: assetRow.file_name,
              mimeType: assetRow.mime_type,
              bytes,
            },
          };
        }
      }
    }

    // 6. Load revision metadata records (filtered to submitted revision if staff viewing external customer project)
    let allRevisions: ExportRevisionMetadata[];
    if (preResolved?.revisions !== undefined) {
      allRevisions = preResolved.revisions;
    } else {
      const revRows = await this.driver
        .prepare(
          `SELECT id, project_id, organization_id, revision_number, revision_label,
                  revision_notes, created_by_user_id, created_at
           FROM project_revisions WHERE project_id = ? ORDER BY revision_number DESC`,
        )
        .bind(projectId)
        .all<{
          id: string;
          project_id: string;
          organization_id: string;
          revision_number: number;
          revision_label: string;
          revision_notes: string;
          created_by_user_id: string;
          created_at: string;
        }>();

      allRevisions = revRows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        organizationId: r.organization_id,
        revisionNumber: r.revision_number,
        revisionLabel: r.revision_label,
        revisionNotes: r.revision_notes,
        createdByUserId: r.created_by_user_id,
        createdAt: r.created_at,
      }));
    }

    const submittedRevisionSet = new Set(submissions.map((s) => s.submittedRevision));
    const visibleRevisions =
      actor.role === 'factory'
        ? []
        : canReadLiveWorkingDraft
          ? allRevisions
          : allRevisions.filter((r) => submittedRevisionSet.has(r.revisionNumber));

    const exportId = `pdfexp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const nowIso = new Date().toISOString();

    try {
      // 7. Capture consistent immutable export snapshot (synced with Milestone 9 submission state & factory approval boundary)
      let explicitSubmissionState:
        | 'submitted_awaiting_review'
        | 'in_technical_review'
        | 'revision_requested'
        | 'staff_accepted'
        | 'withdrawn'
        | 'superseded'
        | 'archived'
        | undefined;
      let explicitFactoryApprovalStatus: 'not_approved' | 'factory_approved' | undefined;
      let resolvedSubmissionSequence: number | null = null;

      let targetProject: TechPackProject;
      let useProvidedProject = false;

      if (effectiveSourceType === 'submitted_snapshot') {
        const targetSub = effectiveSourceReferenceId
          ? submissions.find((s) => s.id === effectiveSourceReferenceId)
          : submissions[0];
        if (!targetSub) {
          throw new NotFoundError(
            `Requested submitted project snapshot "${effectiveSourceReferenceId ?? 'latest'}" was not found.`,
          );
        }

        const metaRow =
          preResolved?.submissionMetaById !== undefined
            ? preResolved.submissionMetaById.get(targetSub.id)
            : await this.driver
                .prepare(
                  `SELECT submission_state, factory_approval_status, submission_sequence
                   FROM submission_records_meta WHERE submission_id = ?`,
                )
                .bind(targetSub.id)
                .first<{
                  submission_state: string;
                  factory_approval_status: string;
                  submission_sequence: number | null;
                }>();
        if (metaRow) {
          explicitSubmissionState = metaRow.submission_state as typeof explicitSubmissionState;
          explicitFactoryApprovalStatus =
            metaRow.factory_approval_status === 'factory_approved' ? 'factory_approved' : 'not_approved';
          resolvedSubmissionSequence = metaRow.submission_sequence ?? null;
        }

        if (!explicitSubmissionState && actor.role === 'factory') {
          explicitSubmissionState =
            targetSub.reviewStatus === 'accepted'
              ? 'staff_accepted'
              : targetSub.reviewStatus === 'revision_requested'
                ? 'revision_requested'
                : 'submitted_awaiting_review';
        }

        const subPayloadJson =
          preResolved?.latestSubmissionPayload && preResolved.latestSubmissionPayload.id === targetSub.id
            ? preResolved.latestSubmissionPayload.immutablePayloadJson
            : (
                await this.driver
                  .prepare(`SELECT immutable_payload_json FROM submissions WHERE id = ? AND project_id = ?`)
                  .bind(targetSub.id, projectId)
                  .first<{ immutable_payload_json: string }>()
              )?.immutable_payload_json;
        if (!subPayloadJson) {
          throw new NotFoundError(`Requested submitted project snapshot "${targetSub.id}" was not found.`);
        }
        const parsedSubmissionProject = migrateProjectSchema(JSON.parse(subPayloadJson));
        targetProject = this.redactFactoryCommentsForActor(actor, parsedSubmissionProject, rawLiveProject);
        useProvidedProject = true;
      } else if (effectiveSourceType === 'revision_snapshot') {
        const targetRev = effectiveSourceReferenceId
          ? visibleRevisions.find((r) => r.id === effectiveSourceReferenceId)
          : visibleRevisions[0];
        if (!targetRev) {
          throw new NotFoundError(
            `Requested project revision snapshot "${effectiveSourceReferenceId ?? 'latest'}" was not found.`,
          );
        }

        const revPayloadRow = await this.driver
          .prepare(`SELECT snapshot_json FROM project_revisions WHERE id = ? AND project_id = ?`)
          .bind(targetRev.id, projectId)
          .first<{ snapshot_json: string }>();
        if (!revPayloadRow?.snapshot_json) {
          throw new NotFoundError(`Requested project revision snapshot "${targetRev.id}" was not found.`);
        }
        targetProject = migrateProjectSchema(JSON.parse(revPayloadRow.snapshot_json));
        useProvidedProject = true;
      } else {
        targetProject = rawLiveProject;
      }

      let automatedChangelog: PdfAutomatedChangelogSnapshot | undefined;
      if (config.includeAutomatedChangelog && config.changelogBaselineRef && actor.role !== 'factory') {
        const baselineRef = config.changelogBaselineRef.trim();
        let baselineProject: TechPackProject | null = null;
        let baselineLabel = '';
        let baselineSequence = 0;
        let baselineRevisionNumber = 0;

        if (baselineRef.startsWith('revision:')) {
          if (!canReadLiveWorkingDraft) {
            throw new AuthorizationError(
              'Access denied: external staff cannot use private revision snapshots as a PDF changelog baseline.',
            );
          }
          const revId = baselineRef.slice('revision:'.length).trim();
          const baseRevMeta = visibleRevisions.find((r) => r.id === revId);
          if (baseRevMeta) {
            const baseRevRow = await this.driver
              .prepare('SELECT snapshot_json FROM project_revisions WHERE id = ? AND project_id = ?')
              .bind(revId, projectId)
              .first<{ snapshot_json: string }>();
            if (baseRevRow?.snapshot_json) {
              baselineProject = migrateProjectSchema(JSON.parse(baseRevRow.snapshot_json));
              baselineLabel = `${baseRevMeta.revisionLabel} (Rev #${baseRevMeta.revisionNumber})`;
              baselineRevisionNumber = baseRevMeta.revisionNumber;
            }
          }
        } else if (baselineRef.startsWith('submission:')) {
          const subId = baselineRef.slice('submission:'.length).trim();
          const baseSubMeta = submissions.find((s) => s.id === subId);
          if (baseSubMeta) {
            const baseSubRow = await this.driver
              .prepare('SELECT immutable_payload_json FROM submissions WHERE id = ? AND project_id = ?')
              .bind(subId, projectId)
              .first<{ immutable_payload_json: string }>();
            const baseSeqRow = await this.driver
              .prepare('SELECT submission_sequence FROM submission_records_meta WHERE submission_id = ?')
              .bind(subId)
              .first<{ submission_sequence: number | null }>();
            if (baseSubRow?.immutable_payload_json) {
              baselineProject = migrateProjectSchema(JSON.parse(baseSubRow.immutable_payload_json));
              baselineSequence = baseSeqRow?.submission_sequence ?? 0;
              baselineRevisionNumber = baseSubMeta.submittedRevision;
              baselineLabel =
                baselineSequence > 0
                  ? `Submission #${baselineSequence} (Rev #${baseSubMeta.submittedRevision})`
                  : `Submitted Rev #${baseSubMeta.submittedRevision}`;
            }
          }
        }

        if (baselineProject) {
          const targetLabel =
            effectiveSourceType === 'submitted_snapshot'
              ? resolvedSubmissionSequence
                ? `Submission #${resolvedSubmissionSequence} (Rev #${targetProject.revisionNumber})`
                : `Submitted Rev #${targetProject.revisionNumber}`
              : effectiveSourceType === 'revision_snapshot'
                ? `${targetProject.revisionLabel} (Rev #${targetProject.revisionNumber})`
                : `Working draft (Rev #${targetProject.revisionNumber})`;

          const changelogReport = compareSubmissionSnapshots({
            baseSubmission: {
              id: baselineRef,
              submissionSequence: baselineSequence,
              submittedRevision: baselineRevisionNumber || baselineProject.revisionNumber,
              project: baselineProject,
              frozenAssets: [],
            },
            targetSubmission: {
              id: effectiveSourceReferenceId ?? 'draft',
              submissionSequence: resolvedSubmissionSequence ?? 0,
              submittedRevision: targetProject.revisionNumber,
              project: targetProject,
              frozenAssets: [],
            },
          });

          automatedChangelog = {
            baselineRef,
            baselineLabel,
            targetLabel,
            report: changelogReport,
          };
        }
      }

      const capturedSnapshot = captureConsistentExportSource({
        project: targetProject,
        revisions: visibleRevisions,
        submissions: actor.role === 'factory' ? [] : submissions,
        sourceType: effectiveSourceType,
        sourceReferenceId: effectiveSourceReferenceId,
        submissionSequence: resolvedSubmissionSequence,
        explicitSubmissionState,
        explicitFactoryApprovalStatus,
        useProvidedProject,
        useProvidedProjectSnapshot: actor.role === 'factory',
        omitRevisionHistory: actor.role === 'factory',
        automatedChangelog,
      });

      // Resolve all authorized section media assets (style photos, swatches, artwork, drawings, samples)
      // plus active RUN Staff Factory-Engineering Overlay and Factory-Floor QR verification URL.
      const embeddedAssets: Record<string, { assetId: string; fileName: string; mimeType: string; bytes: Uint8Array }> =
        {};
      if (loadAuthorizedAssetBytes) {
        const referencedIds = Array.from(new Set(collectReferencedAssetIds(capturedSnapshot.project)));
        if (referencedIds.length > 0) {
          const candidateRows: PreResolvedPdfAssetRow[] = [];
          if (preResolved?.assetsById !== undefined) {
            for (const assetId of referencedIds) {
              const row = preResolved.assetsById.get(assetId);
              if (row && row.project_id === projectId) {
                candidateRows.push(row);
              }
            }
          } else {
            for (let i = 0; i < referencedIds.length; i += ASSET_IN_CLAUSE_CHUNK_SIZE) {
              const chunk = referencedIds.slice(i, i + ASSET_IN_CLAUSE_CHUNK_SIZE);
              const placeholders = chunk.map(() => '?').join(', ');
              const rows = await this.driver
                .prepare(
                  `SELECT id, project_id, organization_id, file_name, mime_type, r2_object_key, is_submission_shared, deleted_at
                   FROM project_assets WHERE project_id = ? AND id IN (${placeholders})`,
                )
                .bind(projectId, ...chunk)
                .all<PreResolvedPdfAssetRow>();
              candidateRows.push(...rows);
            }
          }

          const authorizedRows = candidateRows.filter((row) => {
            if (row.deleted_at) return false;
            if (row.organization_id !== rawLiveProject.organizationId) return false;
            if (!canReadLiveWorkingDraft && row.is_submission_shared !== 1) return false;
            return true;
          });

          const loadedAssets = await mapWithConcurrency(authorizedRows, BATCH_R2_READ_CONCURRENCY, async (row) => {
            try {
              const bytes = await loadAuthorizedAssetBytes(row.r2_object_key);
              if (bytes && bytes.byteLength > 0) {
                return {
                  assetId: row.id,
                  fileName: row.file_name,
                  mimeType: row.mime_type,
                  bytes,
                };
              }
            } catch {
              // Skip unreadable asset gracefully so PDF generation still succeeds
            }
            return null;
          });

          for (const loaded of loadedAssets) {
            if (loaded) {
              embeddedAssets[loaded.assetId] = loaded;
            }
          }
        }
      }

      const factoryOverlay =
        preResolved && 'factoryOverlay' in preResolved
          ? (preResolved.factoryOverlay ?? null)
          : actor.role === 'staff' || actor.role === 'admin' || actor.role === 'factory'
            ? await this.readStoredFactoryOverlayIfPresent(projectId)
            : null;

      const publicBaseUrl = (process.env.STUDIO_PUBLIC_URL || 'https://studio.wear-run.com').replace(/\/+$/, '');
      const verificationQrUrl = `${publicBaseUrl}/?project=${encodeURIComponent(projectId)}&rev=${capturedSnapshot.project.revisionNumber}`;
      const careSymbolPack =
        preResolved && 'careSymbolPack' in preResolved
          ? (preResolved.careSymbolPack ?? null)
          : await this.readWorkspaceCareSymbolPackByOrg(rawLiveProject.organizationId);

      const mergedResolvedAssets = {
        ...(resolvedAssets ?? {}),
        embeddedAssets,
        factoryOverlay,
        verificationQrUrl,
        careSymbolPack,
      };

      // 8. Render native PDF document
      const rendered = await renderTechPackPdfDocument(
        capturedSnapshot,
        config,
        `${actor.displayName} (${actor.role})`,
        mergedResolvedAssets,
      );

      // 9. Persist export audit record ONLY after PDF generation succeeds (Prompt 08 §24)
      const auditRecord = PdfExportAuditRecordSchema.parse({
        id: exportId,
        projectId,
        organizationId: rawLiveProject.organizationId,
        projectRevision: capturedSnapshot.project.revisionNumber,
        sourceType: capturedSnapshot.sourceType,
        sourceReferenceId: capturedSnapshot.sourceReferenceId,
        actorUserId: actor.userId,
        actorDisplayName: actor.displayName,
        actorRole: actor.role,
        exportedAt: nowIso,
        configSchemaVersion: CURRENT_PDF_CONFIG_SCHEMA_VERSION,
        publishingEngineVersion: PDF_PUBLISHING_ENGINE_VERSION,
        presetId: config.presetId,
        documentStatusLabel: capturedSnapshot.documentStatusLabel,
        resultStatus: 'succeeded',
        fileSha256Hex: rendered.fileSha256Hex,
        fileSizeBytes: rendered.fileSizeBytes,
        pageCount: rendered.pageCount,
        warningsCount: rendered.layoutModel.warnings.length,
        failureReason: null,
        configurationSnapshot: config,
      });

      if (parsedReq.recordAuditEvent !== false) {
        await this.driver
          .prepare(
            `INSERT INTO pdf_export_audits (
              id, project_id, organization_id, project_revision, source_type, source_reference_id,
              actor_user_id, actor_display_name, actor_role, exported_at, config_schema_version,
              publishing_engine_version, preset_id, document_status_label, result_status,
              file_sha256_hex, file_size_bytes, page_count, warnings_count, failure_reason, config_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            auditRecord.id,
            auditRecord.projectId,
            auditRecord.organizationId,
            auditRecord.projectRevision,
            auditRecord.sourceType,
            auditRecord.sourceReferenceId,
            auditRecord.actorUserId,
            auditRecord.actorDisplayName,
            auditRecord.actorRole,
            auditRecord.exportedAt,
            auditRecord.configSchemaVersion,
            auditRecord.publishingEngineVersion,
            auditRecord.presetId,
            auditRecord.documentStatusLabel,
            auditRecord.resultStatus,
            auditRecord.fileSha256Hex,
            auditRecord.fileSizeBytes,
            auditRecord.pageCount,
            auditRecord.warningsCount,
            auditRecord.failureReason,
            JSON.stringify(auditRecord.configurationSnapshot),
          )
          .run();

        await this.recordEvent({
          actorUserId: actor.userId,
          actorRole: actor.role,
          organizationId: rawLiveProject.organizationId,
          action: 'pdf.exported',
          targetProjectId: projectId,
          summary: `Published factory PDF tech pack for ${capturedSnapshot.project.style.styleCode} (${capturedSnapshot.project.revisionLabel}, ${rendered.pageCount} pages, status: ${capturedSnapshot.documentStatusLabel})`,
          metadata: {
            exportId: auditRecord.id,
            projectRevision: auditRecord.projectRevision,
            sourceType: auditRecord.sourceType,
            presetId: auditRecord.presetId,
            pageCount: auditRecord.pageCount,
            fileSizeBytes: auditRecord.fileSizeBytes,
            fileSha256Hex: auditRecord.fileSha256Hex,
            documentStatusLabel: auditRecord.documentStatusLabel,
          },
        });
      }

      return { rendered, auditRecord };
    } catch (err) {
      const failureReason = err instanceof Error ? err.message : 'PDF generation failed';
      await this.driver
        .prepare(
          `INSERT INTO pdf_export_audits (
            id, project_id, organization_id, project_revision, source_type, source_reference_id,
            actor_user_id, actor_display_name, actor_role, exported_at, config_schema_version,
            publishing_engine_version, preset_id, document_status_label, result_status,
            file_sha256_hex, file_size_bytes, page_count, warnings_count, failure_reason, config_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'failed', NULL, NULL, NULL, 0, ?, ?)`,
        )
        .bind(
          exportId,
          projectId,
          rawLiveProject.organizationId,
          rawLiveProject.revisionNumber,
          effectiveSourceType,
          effectiveSourceReferenceId ?? null,
          actor.userId,
          actor.displayName,
          actor.role,
          nowIso,
          CURRENT_PDF_CONFIG_SCHEMA_VERSION,
          PDF_PUBLISHING_ENGINE_VERSION,
          config.presetId,
          'Draft',
          failureReason,
          JSON.stringify(config),
        )
        .run();

      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: rawLiveProject.organizationId,
        action: 'pdf.export_failed',
        targetProjectId: projectId,
        summary: `Failed PDF tech pack export for ${rawLiveProject.style.styleCode}: ${failureReason}`,
        metadata: { exportId, failureReason },
      });

      throw err;
    }
  }

  async listPdfExportHistoryForProject(actor: ActorIdentity, projectId: string): Promise<PdfExportAuditRecord[]> {
    // Verify actor can read project (or submitted snapshot)
    const project = await this.getProjectById(actor, projectId);
    if (actor.role === 'factory') {
      return [];
    }
    const isWorkingDraftOwner = identityAccessService.canReadWorkingDraft(actor, project);

    const rows = await this.driver
      .prepare(
        isWorkingDraftOwner
          ? `SELECT * FROM pdf_export_audits
             WHERE project_id = ?
             ORDER BY exported_at DESC
             LIMIT 50`
          : `SELECT * FROM pdf_export_audits
             WHERE project_id = ?
               AND source_type = 'submitted_snapshot'
               AND project_revision IN (SELECT submitted_revision FROM submissions WHERE project_id = ?)
               AND (source_reference_id IS NULL OR source_reference_id IN (SELECT id FROM submissions WHERE project_id = ?))
             ORDER BY exported_at DESC
             LIMIT 50`,
      )
      .bind(...(isWorkingDraftOwner ? [projectId] : [projectId, projectId, projectId]))
      .all<{
        id: string;
        project_id: string;
        organization_id: string;
        project_revision: number;
        source_type: 'live_draft' | 'revision_snapshot' | 'submitted_snapshot';
        source_reference_id: string | null;
        actor_user_id: string;
        actor_display_name: string;
        actor_role: 'customer' | 'staff' | 'admin' | 'factory';
        exported_at: string;
        config_schema_version: string;
        publishing_engine_version: string;
        preset_id: string;
        document_status_label: string;
        result_status: 'succeeded' | 'failed';
        file_sha256_hex: string | null;
        file_size_bytes: number | null;
        page_count: number | null;
        warnings_count: number;
        failure_reason: string | null;
        config_json: string;
      }>();

    const out: PdfExportAuditRecord[] = [];
    for (const r of rows) {
      try {
        out.push(
          PdfExportAuditRecordSchema.parse({
            id: r.id,
            projectId: r.project_id,
            organizationId: r.organization_id,
            projectRevision: r.project_revision,
            sourceType: r.source_type,
            sourceReferenceId: r.source_reference_id,
            actorUserId: r.actor_user_id,
            actorDisplayName: r.actor_display_name,
            actorRole: r.actor_role,
            exportedAt: r.exported_at,
            configSchemaVersion: r.config_schema_version,
            publishingEngineVersion: r.publishing_engine_version,
            presetId: r.preset_id,
            documentStatusLabel: r.document_status_label,
            resultStatus: r.result_status,
            fileSha256Hex: r.file_sha256_hex,
            fileSizeBytes: r.file_size_bytes,
            pageCount: r.page_count,
            warningsCount: r.warnings_count,
            failureReason: r.failure_reason,
            configurationSnapshot: JSON.parse(r.config_json),
          }),
        );
      } catch {
        // Ignore malformed legacy row
      }
    }
    return out;
  }

  // ==========================================================================
  // BRAND-SCOPED SHARED MATERIAL & COLORWAY LIBRARY (Migration 0013)
  // ==========================================================================

  private async syncProjectLibraryLinks(project: TechPackProject): Promise<void> {
    const nowIso = new Date().toISOString();
    const statements = [this.driver.prepare('DELETE FROM project_library_links WHERE project_id = ?').bind(project.id)];

    for (const mat of project.materials ?? []) {
      if (!mat.libraryItemId) continue;
      const syncMode = mat.syncMode ?? 'linked';
      const linkedVersion = mat.libraryVersion ?? 1;
      const linkId = `plink_mat_${project.id}_${mat.id}`;
      statements.push(
        this.driver
          .prepare(
            `INSERT INTO project_library_links (
              id, organization_id, project_id, item_type, library_item_id,
              project_item_id, project_item_code, linked_version, sync_mode, updated_at
            ) VALUES (?, ?, ?, 'material', ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            linkId,
            project.organizationId,
            project.id,
            mat.libraryItemId,
            mat.id,
            mat.materialCode ?? '',
            linkedVersion,
            syncMode,
            nowIso,
          ),
      );
    }

    for (const cw of project.colorways ?? []) {
      if (!cw.libraryItemId) continue;
      const syncMode = cw.syncMode ?? 'linked';
      const linkedVersion = cw.libraryVersion ?? 1;
      const linkId = `plink_cw_${project.id}_${cw.id}`;
      statements.push(
        this.driver
          .prepare(
            `INSERT INTO project_library_links (
              id, organization_id, project_id, item_type, library_item_id,
              project_item_id, project_item_code, linked_version, sync_mode, updated_at
            ) VALUES (?, ?, ?, 'colorway', ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            linkId,
            project.organizationId,
            project.id,
            cw.libraryItemId,
            cw.id,
            cw.code ?? '',
            linkedVersion,
            syncMode,
            nowIso,
          ),
      );
    }

    for (const pom of project.pointsOfMeasure ?? []) {
      if (!pom.libraryItemId) continue;
      const syncMode = pom.syncMode ?? 'linked';
      const linkedVersion = pom.libraryVersion ?? 1;
      const linkId = `plink_pom_${project.id}_${pom.id}`;
      statements.push(
        this.driver
          .prepare(
            `INSERT INTO project_library_links (
              id, organization_id, project_id, item_type, library_item_id,
              project_item_id, project_item_code, linked_version, sync_mode, updated_at
            ) VALUES (?, ?, ?, 'pom', ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            linkId,
            project.organizationId,
            project.id,
            pom.libraryItemId,
            pom.id,
            pom.pomCode ?? '',
            linkedVersion,
            syncMode,
            nowIso,
          ),
      );
    }

    await this.driver.batch(statements);
  }

  private async computeLibraryUsageCounts(
    organizationId: string,
    itemType: LibraryItemType,
  ): Promise<Map<string, { whereUsedCount: number; linkedDraftCount: number }>> {
    const rows = await this.driver
      .prepare(
        `SELECT l.library_item_id, l.project_id, p.lifecycle_state
         FROM project_library_links l
         INNER JOIN projects p ON p.id = l.project_id
         WHERE l.organization_id = ?
           AND p.organization_id = ?
           AND l.item_type = ?
           AND l.sync_mode = 'linked'`,
      )
      .bind(organizationId, organizationId, itemType)
      .all<{
        library_item_id: string;
        project_id: string;
        lifecycle_state: string;
      }>();

    const perItem = new Map<string, { allProjects: Set<string>; draftProjects: Set<string> }>();
    for (const r of rows) {
      let bucket = perItem.get(r.library_item_id);
      if (!bucket) {
        bucket = { allProjects: new Set(), draftProjects: new Set() };
        perItem.set(r.library_item_id, bucket);
      }
      bucket.allProjects.add(r.project_id);
      if (r.lifecycle_state === 'draft' || r.lifecycle_state === 'in_progress') {
        bucket.draftProjects.add(r.project_id);
      }
    }

    const result = new Map<string, { whereUsedCount: number; linkedDraftCount: number }>();
    for (const [id, bucket] of perItem.entries()) {
      result.set(id, {
        whereUsedCount: bucket.allProjects.size,
        linkedDraftCount: bucket.draftProjects.size,
      });
    }
    return result;
  }

  async getLibraryItemWhereUsed(
    actor: ActorIdentity,
    libraryItemId: string,
    itemType?: LibraryItemType,
  ): Promise<LibraryWhereUsedEntry[]> {
    const typeClause = itemType ? 'AND l.item_type = ?' : '';
    const params = itemType
      ? [actor.organizationId, actor.organizationId, libraryItemId, itemType]
      : [actor.organizationId, actor.organizationId, libraryItemId];

    const rows = await this.driver
      .prepare(
        `SELECT
           l.project_id,
           l.item_type,
           l.project_item_id,
           l.project_item_code,
           l.linked_version,
           l.sync_mode,
           l.updated_at,
           p.style_code,
           p.style_name,
           p.lifecycle_state,
           (SELECT COUNT(*) FROM submissions s WHERE s.project_id = p.id) AS submission_count
         FROM project_library_links l
         INNER JOIN projects p ON p.id = l.project_id
         WHERE l.organization_id = ?
           AND p.organization_id = ?
           AND l.library_item_id = ?
           ${typeClause}
         ORDER BY p.updated_at DESC`,
      )
      .bind(...params)
      .all<{
        project_id: string;
        item_type: LibraryItemType;
        project_item_id: string;
        project_item_code: string;
        linked_version: number;
        sync_mode: 'linked' | 'detached';
        updated_at: string;
        style_code: string;
        style_name: string;
        lifecycle_state: TechPackProject['lifecycleState'];
        submission_count: number;
      }>();

    const entries: LibraryWhereUsedEntry[] = [];
    for (const r of rows) {
      const isDraftEligible =
        r.sync_mode === 'linked' && (r.lifecycle_state === 'draft' || r.lifecycle_state === 'in_progress');

      entries.push({
        projectId: r.project_id,
        styleCode: r.style_code,
        styleName: r.style_name,
        lifecycleState: r.lifecycle_state,
        isDraftEligible,
        hasSubmittedSnapshot: Number(r.submission_count ?? 0) > 0,
        projectItemId: r.project_item_id,
        projectItemCode: r.project_item_code ?? '',
        linkedVersion: Number(r.linked_version),
        syncMode: r.sync_mode,
        updatedAt: r.updated_at,
      });
    }
    return entries;
  }

  async listLibraryMaterials(
    actor: ActorIdentity,
    filter?: { materialClass?: 'fabric' | 'trim'; search?: string; includeArchived?: boolean },
  ): Promise<LibraryMaterialRecord[]> {
    const clauses = ['organization_id = ?'];
    const params: Array<string | number> = [actor.organizationId];

    if (!filter?.includeArchived) {
      clauses.push('is_archived = 0');
    }
    if (filter?.materialClass) {
      clauses.push('material_class = ?');
      params.push(filter.materialClass);
    }

    const rows = await this.driver
      .prepare(
        `SELECT ${libraryMaterialColumns}
         FROM library_materials
         WHERE ${clauses.join(' AND ')}
         ORDER BY updated_at DESC`,
      )
      .bind(...params)
      .all<LibraryMaterialRow>();

    const counts = await this.computeLibraryUsageCounts(actor.organizationId, 'material');
    const q = filter?.search?.trim().toLowerCase() ?? '';
    const out: LibraryMaterialRecord[] = [];

    for (const r of rows) {
      const record = parseLibraryMaterialRow(r, counts.get(r.id));

      if (q) {
        const haystack = [
          record.materialCode,
          record.materialName,
          record.spec.supplierRef,
          record.spec.supplierMaterialCode,
          record.spec.compositionSummary.value ?? '',
          record.spec.finishTreatment,
          record.spec.notes,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      out.push(record);
    }

    return out;
  }

  private async getLibraryMaterialRow(actor: ActorIdentity, id: string) {
    const row = await this.driver
      .prepare(
        `SELECT ${libraryMaterialColumns}
         FROM library_materials
         WHERE id = ? AND organization_id = ?`,
      )
      .bind(id, actor.organizationId)
      .first<LibraryMaterialRow>();

    if (!row) {
      throw new NotFoundError(`Library material "${id}" was not found.`);
    }

    return row;
  }

  async getLibraryMaterialById(actor: ActorIdentity, id: string): Promise<LibraryMaterialRecord> {
    const row = await this.getLibraryMaterialRow(actor, id);
    const whereUsed = await this.getLibraryItemWhereUsed(actor, id, 'material');
    const usage = summarizeLibraryWhereUsed(whereUsed);

    return parseLibraryMaterialRow(row, { ...usage, whereUsed });
  }

  private async validateOrgLibraryAssetIds(
    organizationId: string,
    rawAssetIds: readonly string[] | undefined,
  ): Promise<string[]> {
    const unique = Array.from(new Set((rawAssetIds ?? []).map((id) => id.trim()).filter(Boolean)));
    if (unique.length === 0) return [];

    for (const assetId of unique) {
      if (!isLibraryAssetId(assetId)) {
        throw new AuthorizationError(`Asset "${assetId}" is not an organization-scoped library swatch.`);
      }
    }

    const placeholders = unique.map(() => '?').join(', ');
    const rows = await this.driver
      .prepare(
        `SELECT id FROM library_assets
         WHERE organization_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`,
      )
      .bind(organizationId, ...unique)
      .all<{ id: string }>();

    const allowed = new Set(rows.map((r) => r.id));
    for (const assetId of unique) {
      if (!allowed.has(assetId)) {
        throw new AuthorizationError(
          `Library swatch asset "${assetId}" does not exist or does not belong to your organization.`,
        );
      }
    }
    return unique;
  }

  async createLibraryMaterial(actor: ActorIdentity, input: CreateLibraryMaterialInput): Promise<LibraryMaterialRecord> {
    if (!identityAccessService.canManageLibrary(actor)) {
      throw new AuthorizationError('You do not have permission to create library materials.');
    }
    const parsed = CreateLibraryMaterialInputSchema.parse(input);
    const materialClass = inferMaterialClass(parsed.spec);
    const validatedAssets = await this.validateOrgLibraryAssetIds(actor.organizationId, parsed.spec.supportingAssetIds);
    const normalizedSpec = {
      ...parsed.spec,
      materialClass,
      supportingAssetIds: validatedAssets,
    };
    const nowIso = new Date().toISOString();
    const id = `libmat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    await this.driver
      .prepare(
        `INSERT INTO library_materials (
          id, organization_id, material_class, material_code, material_name,
          version, is_archived, spec_json, created_by_user_id, updated_by_user_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        actor.organizationId,
        materialClass,
        normalizedSpec.materialCode.trim(),
        normalizedSpec.materialName.trim(),
        JSON.stringify(normalizedSpec),
        actor.userId,
        actor.userId,
        nowIso,
        nowIso,
      )
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'library.material_created',
      summary: `Saved ${materialClass} ${normalizedSpec.materialCode} (${normalizedSpec.materialName}) to brand library`,
      metadata: { libraryItemId: id, materialClass, materialCode: normalizedSpec.materialCode, version: 1 },
    });

    return this.getLibraryMaterialById(actor, id);
  }

  async updateLibraryMaterial(
    actor: ActorIdentity,
    id: string,
    input: UpdateLibraryMaterialInput,
  ): Promise<LibraryMaterialRecord> {
    if (!identityAccessService.canManageLibrary(actor)) {
      throw new AuthorizationError('You do not have permission to update library materials.');
    }
    const existing = await this.getLibraryMaterialRow(actor, id);
    const parsed = UpdateLibraryMaterialInputSchema.parse(input);
    const materialClass = inferMaterialClass(parsed.spec);
    const validatedAssets = await this.validateOrgLibraryAssetIds(actor.organizationId, parsed.spec.supportingAssetIds);
    const normalizedSpec = {
      ...parsed.spec,
      materialClass,
      supportingAssetIds: validatedAssets,
    };
    const nextVersion = Number(existing.version) + 1;
    const nowIso = new Date().toISOString();

    await this.driver
      .prepare(
        `UPDATE library_materials
         SET material_class = ?,
             material_code = ?,
             material_name = ?,
             version = ?,
             spec_json = ?,
             updated_by_user_id = ?,
             updated_at = ?
         WHERE id = ? AND organization_id = ?`,
      )
      .bind(
        materialClass,
        normalizedSpec.materialCode.trim(),
        normalizedSpec.materialName.trim(),
        nextVersion,
        JSON.stringify(normalizedSpec),
        actor.userId,
        nowIso,
        id,
        actor.organizationId,
      )
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'library.material_updated',
      summary: `Updated library ${materialClass} ${normalizedSpec.materialCode} to v${nextVersion}`,
      metadata: { libraryItemId: id, materialClass, version: nextVersion },
    });

    return this.getLibraryMaterialById(actor, id);
  }

  private async archiveLibraryRecord<TRow, TRecord>(
    actor: ActorIdentity,
    id: string,
    archived: boolean,
    itemType: LibraryItemType,
    loadRow: () => Promise<TRow>,
    loadRecord: () => Promise<TRecord>,
    getCode: (row: TRow) => string,
  ): Promise<TRecord> {
    const existing = await loadRow();
    const nowIso = new Date().toISOString();
    const config = libraryArchiveConfig[itemType];

    await this.driver
      .prepare(config.updateSql)
      .bind(archived ? 1 : 0, actor.userId, nowIso, id, actor.organizationId)
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: config.action,
      summary: `${archived ? 'Archived' : 'Restored'} ${config.label} ${getCode(existing)}`,
      metadata: { libraryItemId: id, archived },
    });

    return loadRecord();
  }

  async archiveLibraryMaterial(actor: ActorIdentity, id: string, archived = true): Promise<LibraryMaterialRecord> {
    this.assertNotFactory(actor, archived ? 'archive brand library materials' : 'restore brand library materials');
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError(
        `Suspended or inactive accounts cannot ${archived ? 'archive' : 'restore'} brand library materials.`,
      );
    }
    return this.archiveLibraryRecord(
      actor,
      id,
      archived,
      'material',
      () => this.getLibraryMaterialRow(actor, id),
      () => this.getLibraryMaterialById(actor, id),
      (row) => row.material_code,
    );
  }

  async listLibraryColorways(
    actor: ActorIdentity,
    filter?: { search?: string; includeArchived?: boolean },
  ): Promise<LibraryColorwayRecord[]> {
    const clauses = ['organization_id = ?'];
    const params: Array<string | number> = [actor.organizationId];

    if (!filter?.includeArchived) {
      clauses.push('is_archived = 0');
    }

    const rows = await this.driver
      .prepare(
        `SELECT ${libraryColorwayColumns}
         FROM library_colorways
         WHERE ${clauses.join(' AND ')}
         ORDER BY updated_at DESC`,
      )
      .bind(...params)
      .all<LibraryColorwayRow>();

    const counts = await this.computeLibraryUsageCounts(actor.organizationId, 'colorway');
    const q = filter?.search?.trim().toLowerCase() ?? '';
    const out: LibraryColorwayRecord[] = [];

    for (const r of rows) {
      const record = parseLibraryColorwayRow(r, counts.get(r.id));

      if (q) {
        const haystack = [record.code, record.name, record.pantoneOrColorRef, record.spec.notes]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      out.push(record);
    }

    return out;
  }

  private async getLibraryColorwayRow(actor: ActorIdentity, id: string) {
    const row = await this.driver
      .prepare(
        `SELECT ${libraryColorwayColumns}
         FROM library_colorways
         WHERE id = ? AND organization_id = ?`,
      )
      .bind(id, actor.organizationId)
      .first<LibraryColorwayRow>();

    if (!row) {
      throw new NotFoundError(`Library colorway "${id}" was not found.`);
    }

    return row;
  }

  async getLibraryColorwayById(actor: ActorIdentity, id: string): Promise<LibraryColorwayRecord> {
    const row = await this.getLibraryColorwayRow(actor, id);
    const whereUsed = await this.getLibraryItemWhereUsed(actor, id, 'colorway');
    const usage = summarizeLibraryWhereUsed(whereUsed);

    return parseLibraryColorwayRow(row, { ...usage, whereUsed });
  }

  async importLibraryMaterials(
    actor: ActorIdentity,
    input: {
      fileName: string;
      buffer: Buffer;
      dryRun: boolean;
      duplicateStrategy: LibraryImportDuplicateStrategy;
      columnMapping?: Record<string, string>;
    },
  ): Promise<LibraryImportResult> {
    if (!identityAccessService.canManageLibrary(actor)) {
      throw new AuthorizationError('You do not have permission to import library materials.');
    }

    const nowIso = new Date().toISOString();
    const parsed = await parseMaterialSpreadsheet({
      fileName: input.fileName,
      buffer: input.buffer,
      actorId: actor.userId,
      columnMapping: input.columnMapping,
      nowIso,
    });

    const existingRows = await this.driver
      .prepare(
        `SELECT id, material_code, version, spec_json
         FROM library_materials
         WHERE organization_id = ?`,
      )
      .bind(actor.organizationId)
      .all<{ id: string; material_code: string; version: number; spec_json: string }>();

    const existingByCode = new Map<string, { id: string; version: number; spec_json: string }>();
    for (const row of existingRows) {
      existingByCode.set(row.material_code.trim().toUpperCase(), row);
    }

    const previewRows: LibraryImportPreviewRow[] = [];
    const statements: ReturnType<typeof this.driver.prepare>[] = [];
    const createdIds: string[] = [];
    const updatedIds: string[] = [];
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    for (const err of parsed.errors) {
      previewRows.push({
        rowNumber: err.rowNumber,
        action: 'error',
        materialClass: 'fabric',
        materialCode: err.materialCode ?? '',
        materialName: '',
        error: err.message,
      });
    }

    for (const row of parsed.validRows) {
      const codeKey = row.spec.materialCode.trim().toUpperCase();
      const existing = existingByCode.get(codeKey);
      const materialClass = inferMaterialClass(row.spec);

      if (existing) {
        if (input.duplicateStrategy === 'skip') {
          skippedCount += 1;
          previewRows.push({
            rowNumber: row.rowNumber,
            action: 'skip',
            materialClass,
            materialCode: row.spec.materialCode,
            materialName: row.spec.materialName,
            supplierRef: row.spec.supplierRef || undefined,
          });
          continue;
        }

        updatedCount += 1;
        updatedIds.push(existing.id);
        previewRows.push({
          rowNumber: row.rowNumber,
          action: 'update',
          materialClass,
          materialCode: row.spec.materialCode,
          materialName: row.spec.materialName,
          supplierRef: row.spec.supplierRef || undefined,
        });

        if (!input.dryRun) {
          let preservedAssetIds: string[] = [];
          try {
            const prevSpec = JSON.parse(existing.spec_json) as { supportingAssetIds?: string[] };
            preservedAssetIds = (prevSpec.supportingAssetIds ?? []).filter(isLibraryAssetId);
          } catch {
            preservedAssetIds = [];
          }
          const nextSpec = {
            ...row.spec,
            materialClass,
            supportingAssetIds: preservedAssetIds,
          };
          const nextVersion = Number(existing.version) + 1;
          statements.push(
            this.driver
              .prepare(
                `UPDATE library_materials
                 SET material_class = ?,
                     material_code = ?,
                     material_name = ?,
                     version = ?,
                     is_archived = 0,
                     spec_json = ?,
                     updated_by_user_id = ?,
                     updated_at = ?
                 WHERE id = ? AND organization_id = ?`,
              )
              .bind(
                materialClass,
                nextSpec.materialCode.trim(),
                nextSpec.materialName.trim(),
                nextVersion,
                JSON.stringify(nextSpec),
                actor.userId,
                nowIso,
                existing.id,
                actor.organizationId,
              ),
          );
        }
      } else {
        createdCount += 1;
        const newId = `libmat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        createdIds.push(newId);
        previewRows.push({
          rowNumber: row.rowNumber,
          action: 'create',
          materialClass,
          materialCode: row.spec.materialCode,
          materialName: row.spec.materialName,
          supplierRef: row.spec.supplierRef || undefined,
        });

        if (!input.dryRun) {
          const nextSpec = {
            ...row.spec,
            materialClass,
            supportingAssetIds: [],
          };
          statements.push(
            this.driver
              .prepare(
                `INSERT INTO library_materials (
                  id, organization_id, material_class, material_code, material_name,
                  version, is_archived, spec_json, created_by_user_id, updated_by_user_id,
                  created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)`,
              )
              .bind(
                newId,
                actor.organizationId,
                materialClass,
                nextSpec.materialCode.trim(),
                nextSpec.materialName.trim(),
                JSON.stringify(nextSpec),
                actor.userId,
                actor.userId,
                nowIso,
                nowIso,
              ),
          );
        }
      }
    }

    previewRows.sort((a, b) => a.rowNumber - b.rowNumber);

    if (!input.dryRun && statements.length > 0) {
      await this.driver.batch(statements);
      await this.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'library.materials_imported',
        summary: `Imported ${createdCount} created, ${updatedCount} updated, ${skippedCount} skipped library materials from "${input.fileName}"`,
        metadata: {
          fileName: input.fileName,
          duplicateStrategy: input.duplicateStrategy,
          createdCount,
          updatedCount,
          skippedCount,
          errorCount: parsed.errors.length,
        },
      });
    }

    return LibraryImportResultSchema.parse({
      dryRun: input.dryRun,
      headers: parsed.headers,
      detectedMapping: parsed.detectedMapping,
      totalRows: parsed.totalRows,
      validRows: parsed.validRows.length,
      createdCount,
      updatedCount,
      skippedCount,
      errorCount: parsed.errors.length,
      errors: parsed.errors,
      previewRows,
      createdIds: input.dryRun ? [] : createdIds,
      updatedIds: input.dryRun ? [] : updatedIds,
    });
  }

  async createLibraryColorway(actor: ActorIdentity, input: CreateLibraryColorwayInput): Promise<LibraryColorwayRecord> {
    if (!identityAccessService.canManageLibrary(actor)) {
      throw new AuthorizationError('You do not have permission to create library colorways.');
    }
    const parsed = CreateLibraryColorwayInputSchema.parse(input);
    const validatedAssets = await this.validateOrgLibraryAssetIds(actor.organizationId, parsed.spec.supportingAssetIds);
    const normalizedSpec = {
      ...parsed.spec,
      materialColorMappings: undefined,
      trimColorMappings: undefined,
      labDips: undefined,
      supportingAssetIds: validatedAssets.length > 0 ? validatedAssets : undefined,
    };
    const nowIso = new Date().toISOString();
    const id = `libcw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    await this.driver
      .prepare(
        `INSERT INTO library_colorways (
          id, organization_id, code, name, pantone_or_color_ref, hex_preview,
          version, is_archived, spec_json, created_by_user_id, updated_by_user_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        actor.organizationId,
        normalizedSpec.code.trim(),
        normalizedSpec.name.trim(),
        normalizedSpec.pantoneOrColorRef.value ?? '',
        normalizedSpec.hexPreview ?? null,
        JSON.stringify(normalizedSpec),
        actor.userId,
        actor.userId,
        nowIso,
        nowIso,
      )
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'library.colorway_created',
      summary: `Saved colorway ${normalizedSpec.code} (${normalizedSpec.name}) to brand library`,
      metadata: { libraryItemId: id, code: normalizedSpec.code, version: 1 },
    });

    return this.getLibraryColorwayById(actor, id);
  }

  async updateLibraryColorway(
    actor: ActorIdentity,
    id: string,
    input: UpdateLibraryColorwayInput,
  ): Promise<LibraryColorwayRecord> {
    if (!identityAccessService.canManageLibrary(actor)) {
      throw new AuthorizationError('You do not have permission to update library colorways.');
    }
    const existing = await this.getLibraryColorwayRow(actor, id);
    const parsed = UpdateLibraryColorwayInputSchema.parse(input);
    const validatedAssets = await this.validateOrgLibraryAssetIds(actor.organizationId, parsed.spec.supportingAssetIds);
    const normalizedSpec = {
      ...parsed.spec,
      materialColorMappings: undefined,
      trimColorMappings: undefined,
      labDips: undefined,
      supportingAssetIds: validatedAssets.length > 0 ? validatedAssets : undefined,
    };
    const nextVersion = Number(existing.version) + 1;
    const nowIso = new Date().toISOString();

    await this.driver
      .prepare(
        `UPDATE library_colorways
         SET code = ?,
             name = ?,
             pantone_or_color_ref = ?,
             hex_preview = ?,
             version = ?,
             spec_json = ?,
             updated_by_user_id = ?,
             updated_at = ?
         WHERE id = ? AND organization_id = ?`,
      )
      .bind(
        normalizedSpec.code.trim(),
        normalizedSpec.name.trim(),
        normalizedSpec.pantoneOrColorRef.value ?? '',
        normalizedSpec.hexPreview ?? null,
        nextVersion,
        JSON.stringify(normalizedSpec),
        actor.userId,
        nowIso,
        id,
        actor.organizationId,
      )
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'library.colorway_updated',
      summary: `Updated library colorway ${normalizedSpec.code} to v${nextVersion}`,
      metadata: { libraryItemId: id, version: nextVersion },
    });

    return this.getLibraryColorwayById(actor, id);
  }

  async archiveLibraryColorway(actor: ActorIdentity, id: string, archived = true): Promise<LibraryColorwayRecord> {
    this.assertNotFactory(actor, archived ? 'archive brand library colorways' : 'restore brand library colorways');
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError(
        `Suspended or inactive accounts cannot ${archived ? 'archive' : 'restore'} brand library colorways.`,
      );
    }
    return this.archiveLibraryRecord(
      actor,
      id,
      archived,
      'colorway',
      () => this.getLibraryColorwayRow(actor, id),
      () => this.getLibraryColorwayById(actor, id),
      (row) => row.code,
    );
  }

  private parseJoinedLibraryAsset(row: {
    asset_id: string | null;
    asset_organization_id: string | null;
    asset_uploaded_by_user_id: string | null;
    asset_uploaded_by_name: string | null;
    asset_file_name: string | null;
    asset_sanitized_name: string | null;
    asset_mime_type: string | null;
    asset_size_bytes: number | null;
    asset_sha256_hex: string | null;
    asset_r2_object_key: string | null;
    asset_asset_kind: 'htm_sketch' | null;
    asset_sanitized_svg_applied: number | null;
    asset_created_at: string | null;
  }): LibraryAssetRecord | null {
    if (
      row.asset_id === null ||
      row.asset_organization_id === null ||
      row.asset_uploaded_by_user_id === null ||
      row.asset_uploaded_by_name === null ||
      row.asset_file_name === null ||
      row.asset_sanitized_name === null ||
      row.asset_mime_type === null ||
      row.asset_size_bytes === null ||
      row.asset_sha256_hex === null ||
      row.asset_r2_object_key === null ||
      row.asset_asset_kind === null ||
      row.asset_sanitized_svg_applied === null ||
      row.asset_created_at === null
    ) {
      return null;
    }

    return parseLibraryAssetRow({
      id: row.asset_id,
      organization_id: row.asset_organization_id,
      uploaded_by_user_id: row.asset_uploaded_by_user_id,
      uploaded_by_name: row.asset_uploaded_by_name,
      file_name: row.asset_file_name,
      sanitized_name: row.asset_sanitized_name,
      mime_type: row.asset_mime_type,
      size_bytes: row.asset_size_bytes,
      sha256_hex: row.asset_sha256_hex,
      r2_object_key: row.asset_r2_object_key,
      asset_kind: row.asset_asset_kind,
      sanitized_svg_applied: row.asset_sanitized_svg_applied,
      created_at: row.asset_created_at,
    });
  }

  private async getLibraryAssetMetadata(
    organizationId: string,
    assetId: string | null | undefined,
  ): Promise<LibraryAssetRecord | null> {
    if (!assetId) return null;
    const row = await this.driver
      .prepare(
        `SELECT ${LIBRARY_ASSET_SELECT_COLUMNS}
         FROM library_assets
         WHERE id = ? AND organization_id = ? AND deleted_at IS NULL`,
      )
      .bind(assetId, organizationId)
      .first<LibraryAssetRow>();

    if (!row) return null;

    return parseLibraryAssetRow(row);
  }

  private async assertLibraryAssetBelongsToOrg(organizationId: string, assetId: string | undefined): Promise<void> {
    if (!assetId) return;
    const asset = await this.getLibraryAssetMetadata(organizationId, assetId);
    if (!asset) {
      throw new NotFoundError(`Library HTM asset "${assetId}" was not found in your organization.`);
    }
  }

  async listLibraryPoms(
    actor: ActorIdentity,
    filter?: { search?: string; includeArchived?: boolean },
  ): Promise<LibraryPomRecord[]> {
    const clauses = ['p.organization_id = ?'];
    const params: Array<string | number> = [actor.organizationId];

    if (!filter?.includeArchived) {
      clauses.push('p.is_archived = 0');
    }

    const rows = await this.driver
      .prepare(
        `SELECT p.id, p.organization_id, p.pom_code, p.name, p.dimension_type, p.unit, p.htm_library_asset_id,
                p.version, p.is_archived, p.spec_json, p.created_by_user_id, p.updated_by_user_id,
                p.created_at, p.updated_at,
                a.id AS asset_id, a.organization_id AS asset_organization_id,
                a.uploaded_by_user_id AS asset_uploaded_by_user_id, a.uploaded_by_name AS asset_uploaded_by_name,
                a.file_name AS asset_file_name, a.sanitized_name AS asset_sanitized_name,
                a.mime_type AS asset_mime_type, a.size_bytes AS asset_size_bytes,
                a.sha256_hex AS asset_sha256_hex, a.r2_object_key AS asset_r2_object_key,
                a.asset_kind AS asset_asset_kind, a.sanitized_svg_applied AS asset_sanitized_svg_applied,
                a.created_at AS asset_created_at
         FROM library_poms p
         LEFT JOIN library_assets a
           ON a.id = p.htm_library_asset_id
          AND a.organization_id = p.organization_id
          AND a.deleted_at IS NULL
         WHERE ${clauses.join(' AND ')}
         ORDER BY p.updated_at DESC`,
      )
      .bind(...params)
      .all<{
        id: string;
        organization_id: string;
        pom_code: string;
        name: string;
        dimension_type: string;
        unit: string;
        htm_library_asset_id: string | null;
        version: number;
        is_archived: number;
        spec_json: string;
        created_by_user_id: string;
        updated_by_user_id: string;
        created_at: string;
        updated_at: string;
        asset_id: string | null;
        asset_organization_id: string | null;
        asset_uploaded_by_user_id: string | null;
        asset_uploaded_by_name: string | null;
        asset_file_name: string | null;
        asset_sanitized_name: string | null;
        asset_mime_type: string | null;
        asset_size_bytes: number | null;
        asset_sha256_hex: string | null;
        asset_r2_object_key: string | null;
        asset_asset_kind: 'htm_sketch' | null;
        asset_sanitized_svg_applied: number | null;
        asset_created_at: string | null;
      }>();

    const counts = await this.computeLibraryUsageCounts(actor.organizationId, 'pom');
    const q = filter?.search?.trim().toLowerCase() ?? '';
    const out: LibraryPomRecord[] = [];

    for (const r of rows) {
      const spec = JSON.parse(r.spec_json);

      if (q) {
        const rawSpec = spec && typeof spec === 'object' ? (spec as Record<string, unknown>) : {};
        const haystack = [
          r.pom_code,
          r.name,
          typeof rawSpec.measurementMethod === 'string' ? rawSpec.measurementMethod : '',
          typeof rawSpec.definition === 'string' ? rawSpec.definition : '',
          typeof rawSpec.measurementLocation === 'string' ? rawSpec.measurementLocation : '',
          typeof rawSpec.notes === 'string' ? rawSpec.notes : '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) continue;
      }

      const usage = counts.get(r.id) ?? { whereUsedCount: 0, linkedDraftCount: 0 };
      const htmAsset = this.parseJoinedLibraryAsset(r);
      const record = LibraryPomRecordSchema.parse({
        id: r.id,
        organizationId: r.organization_id,
        pomCode: r.pom_code,
        name: r.name,
        dimensionType: r.dimension_type,
        unit: r.unit,
        htmLibraryAssetId: r.htm_library_asset_id,
        htmAsset,
        version: Number(r.version),
        isArchived: Boolean(r.is_archived),
        spec,
        createdByUserId: r.created_by_user_id,
        updatedByUserId: r.updated_by_user_id,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        whereUsedCount: usage.whereUsedCount,
        linkedDraftCount: usage.linkedDraftCount,
      });
      out.push(record);
    }

    return out;
  }

  private async getLibraryPomRow(actor: ActorIdentity, id: string) {
    const row = await this.driver
      .prepare(
        `SELECT id, organization_id, pom_code, name, dimension_type, unit, htm_library_asset_id,
                version, is_archived, spec_json, created_by_user_id, updated_by_user_id,
                created_at, updated_at
         FROM library_poms
         WHERE id = ? AND organization_id = ?`,
      )
      .bind(id, actor.organizationId)
      .first<{
        id: string;
        organization_id: string;
        pom_code: string;
        name: string;
        dimension_type: string;
        unit: string;
        htm_library_asset_id: string | null;
        version: number;
        is_archived: number;
        spec_json: string;
        created_by_user_id: string;
        updated_by_user_id: string;
        created_at: string;
        updated_at: string;
      }>();

    if (!row) {
      throw new NotFoundError(`Library POM "${id}" was not found.`);
    }

    return row;
  }

  async getLibraryPomById(actor: ActorIdentity, id: string): Promise<LibraryPomRecord> {
    const row = await this.getLibraryPomRow(actor, id);

    const whereUsed = await this.getLibraryItemWhereUsed(actor, id, 'pom');
    const usage = summarizeLibraryWhereUsed(whereUsed);
    const htmAsset = await this.getLibraryAssetMetadata(actor.organizationId, row.htm_library_asset_id);

    return LibraryPomRecordSchema.parse({
      id: row.id,
      organizationId: row.organization_id,
      pomCode: row.pom_code,
      name: row.name,
      dimensionType: row.dimension_type,
      unit: row.unit,
      htmLibraryAssetId: row.htm_library_asset_id,
      htmAsset,
      version: Number(row.version),
      isArchived: Boolean(row.is_archived),
      spec: JSON.parse(row.spec_json),
      createdByUserId: row.created_by_user_id,
      updatedByUserId: row.updated_by_user_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      whereUsedCount: usage.whereUsedCount,
      linkedDraftCount: usage.linkedDraftCount,
      whereUsed,
    });
  }

  async createLibraryPom(actor: ActorIdentity, input: CreateLibraryPomInput): Promise<LibraryPomRecord> {
    this.assertCanWriteBrandLibrary(actor, 'create POM library records');
    const parsed = CreateLibraryPomInputSchema.parse(input);
    const htmLibraryAssetId = parsed.spec.htmLibraryAssetId?.trim() || undefined;
    await this.assertLibraryAssetBelongsToOrg(actor.organizationId, htmLibraryAssetId);

    const normalizedSpec = {
      ...parsed.spec,
      pomCode: parsed.spec.pomCode.trim(),
      name: parsed.spec.name.trim(),
      htmLibraryAssetId,
    };
    const nowIso = new Date().toISOString();
    const id = `libpom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    await this.driver
      .prepare(
        `INSERT INTO library_poms (
          id, organization_id, pom_code, name, dimension_type, unit, htm_library_asset_id,
          version, is_archived, spec_json, created_by_user_id, updated_by_user_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        actor.organizationId,
        normalizedSpec.pomCode,
        normalizedSpec.name,
        normalizedSpec.dimensionType,
        normalizedSpec.unit,
        htmLibraryAssetId ?? null,
        JSON.stringify(normalizedSpec),
        actor.userId,
        actor.userId,
        nowIso,
        nowIso,
      )
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'library.pom_created',
      summary: `Saved POM ${normalizedSpec.pomCode} (${normalizedSpec.name}) to brand library`,
      metadata: {
        libraryItemId: id,
        pomCode: normalizedSpec.pomCode,
        htmLibraryAssetId: htmLibraryAssetId ?? null,
        version: 1,
      },
    });

    return this.getLibraryPomById(actor, id);
  }

  async updateLibraryPom(actor: ActorIdentity, id: string, input: UpdateLibraryPomInput): Promise<LibraryPomRecord> {
    this.assertCanWriteBrandLibrary(actor, 'update POM library records');
    const existing = await this.getLibraryPomRow(actor, id);
    const parsed = UpdateLibraryPomInputSchema.parse(input);
    const htmLibraryAssetId = parsed.spec.htmLibraryAssetId?.trim() || undefined;
    await this.assertLibraryAssetBelongsToOrg(actor.organizationId, htmLibraryAssetId);

    const normalizedSpec = {
      ...parsed.spec,
      pomCode: parsed.spec.pomCode.trim(),
      name: parsed.spec.name.trim(),
      htmLibraryAssetId,
    };
    const nextVersion = Number(existing.version) + 1;
    const nowIso = new Date().toISOString();

    await this.driver
      .prepare(
        `UPDATE library_poms
         SET pom_code = ?,
             name = ?,
             dimension_type = ?,
             unit = ?,
             htm_library_asset_id = ?,
             version = ?,
             spec_json = ?,
             updated_by_user_id = ?,
             updated_at = ?
         WHERE id = ? AND organization_id = ?`,
      )
      .bind(
        normalizedSpec.pomCode,
        normalizedSpec.name,
        normalizedSpec.dimensionType,
        normalizedSpec.unit,
        htmLibraryAssetId ?? null,
        nextVersion,
        JSON.stringify(normalizedSpec),
        actor.userId,
        nowIso,
        id,
        actor.organizationId,
      )
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'library.pom_updated',
      summary: `Updated library POM ${normalizedSpec.pomCode} to v${nextVersion}`,
      metadata: {
        libraryItemId: id,
        pomCode: normalizedSpec.pomCode,
        htmLibraryAssetId: htmLibraryAssetId ?? null,
        version: nextVersion,
      },
    });

    return this.getLibraryPomById(actor, id);
  }

  async archiveLibraryPom(actor: ActorIdentity, id: string, archived = true): Promise<LibraryPomRecord> {
    this.assertCanWriteBrandLibrary(actor, 'archive POM library records');
    return this.archiveLibraryRecord(
      actor,
      id,
      archived,
      'pom',
      () => this.getLibraryPomRow(actor, id),
      () => this.getLibraryPomById(actor, id),
      (row) => row.pom_code,
    );
  }

  /**
   * Propagates a brand library material, colorway, or POM to all linked draft (`draft` / `in_progress`)
   * tech packs in `actor.organizationId`. Respects optimistic concurrency via `updateProject`,
   * refreshes synced BOM entries for materials, recalculates non-overridden graded sizes for POMs,
   * skips detached copies and submitted/reviewed/archived projects, and NEVER modifies
   * `submissions.immutable_payload_json` or `project_revisions.snapshot_json`.
   */
  async propagateLibraryItem(
    actor: ActorIdentity,
    libraryItemId: string,
    options?: PropagateLibraryItemInput,
  ): Promise<PropagateLibraryItemResult> {
    this.assertCanWriteBrandLibrary(actor, 'propagate brand library items');
    const parsedOptions = PropagateLibraryItemInputSchema.parse(options ?? {});

    let itemType: LibraryItemType | null = parsedOptions.itemType ?? null;
    let materialRecord: LibraryMaterialRecord | null = null;
    let colorwayRecord: LibraryColorwayRecord | null = null;
    let pomRecord: LibraryPomRecord | null = null;

    if (!itemType || itemType === 'material') {
      try {
        const row = await this.getLibraryMaterialRow(actor, libraryItemId);
        materialRecord = parseLibraryMaterialRow(row);
        itemType = 'material';
      } catch (err) {
        if (!(err instanceof NotFoundError) || itemType === 'material') throw err;
      }
    }

    if (!materialRecord && (!itemType || itemType === 'colorway')) {
      try {
        const row = await this.getLibraryColorwayRow(actor, libraryItemId);
        colorwayRecord = parseLibraryColorwayRow(row);
        itemType = 'colorway';
      } catch (err) {
        if (!(err instanceof NotFoundError) || itemType === 'colorway') throw err;
      }
    }

    if (!materialRecord && !colorwayRecord && (!itemType || itemType === 'pom')) {
      const row = await this.getLibraryPomRow(actor, libraryItemId);
      const htmAsset = await this.getLibraryAssetMetadata(actor.organizationId, row.htm_library_asset_id);
      pomRecord = LibraryPomRecordSchema.parse({
        id: row.id,
        organizationId: row.organization_id,
        pomCode: row.pom_code,
        name: row.name,
        dimensionType: row.dimension_type,
        unit: row.unit,
        htmLibraryAssetId: row.htm_library_asset_id,
        htmAsset,
        version: Number(row.version),
        isArchived: Boolean(row.is_archived),
        spec: JSON.parse(row.spec_json),
        createdByUserId: row.created_by_user_id,
        updatedByUserId: row.updated_by_user_id,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        whereUsedCount: 0,
        linkedDraftCount: 0,
      });
      itemType = 'pom';
    }

    const libraryVersion = materialRecord?.version ?? colorwayRecord?.version ?? pomRecord?.version;
    if (!itemType || libraryVersion === undefined) {
      throw new NotFoundError(`Library item "${libraryItemId}" was not found.`);
    }

    const linkRows = await this.driver
      .prepare(
        `SELECT
           l.project_id,
           l.sync_mode,
           p.organization_id,
           p.style_code,
           p.lifecycle_state
         FROM project_library_links l
         INNER JOIN projects p ON p.id = l.project_id
         WHERE l.organization_id = ?
           AND p.organization_id = ?
           AND l.item_type = ?
           AND l.library_item_id = ?
         ORDER BY p.updated_at DESC`,
      )
      .bind(actor.organizationId, actor.organizationId, itemType, libraryItemId)
      .all<{
        project_id: string;
        sync_mode: 'linked' | 'detached';
        organization_id: string;
        style_code: string;
        lifecycle_state: TechPackProject['lifecycleState'];
      }>();

    const targetProjectFilter = parsedOptions.projectIds ? new Set(parsedOptions.projectIds) : null;

    // Deduplicate by projectId while preserving order and tracking whether any linked entry exists
    const projectMetaById = new Map<
      string,
      {
        projectId: string;
        organizationId: string;
        styleCode: string;
        lifecycleState: TechPackProject['lifecycleState'];
        hasLinkedItem: boolean;
      }
    >();
    for (const link of linkRows) {
      if (targetProjectFilter && !targetProjectFilter.has(link.project_id)) continue;
      const existingMeta = projectMetaById.get(link.project_id);
      if (!existingMeta) {
        projectMetaById.set(link.project_id, {
          projectId: link.project_id,
          organizationId: link.organization_id,
          styleCode: link.style_code,
          lifecycleState: link.lifecycle_state,
          hasLinkedItem: link.sync_mode === 'linked',
        });
      } else if (link.sync_mode === 'linked') {
        existingMeta.hasLinkedItem = true;
      }
    }

    const updatedProjectIds: string[] = [];
    const skippedProjects: PropagateLibraryItemResult['skippedProjects'] = [];

    for (const meta of projectMetaById.values()) {
      const { projectId } = meta;

      if (
        meta.organizationId !== actor.organizationId ||
        !identityAccessService.canMutateProject(actor, { organizationId: meta.organizationId })
      ) {
        skippedProjects.push({
          projectId,
          styleCode: meta.styleCode,
          reason: 'unauthorized',
        });
        continue;
      }

      if (!isProjectEligibleForPropagation({ lifecycleState: meta.lifecycleState })) {
        skippedProjects.push({
          projectId,
          styleCode: meta.styleCode,
          reason: 'not_draft',
        });
        continue;
      }

      if (!meta.hasLinkedItem) {
        skippedProjects.push({
          projectId,
          styleCode: meta.styleCode,
          reason: 'detached',
        });
        continue;
      }

      const row = await this.driver
        .prepare('SELECT payload_json FROM projects WHERE id = ? AND organization_id = ?')
        .bind(projectId, actor.organizationId)
        .first<{ payload_json: string }>();

      if (!row) {
        skippedProjects.push({ projectId, styleCode: '', reason: 'not_found' });
        continue;
      }

      const existing = migrateProjectSchema(JSON.parse(row.payload_json));
      if (
        existing.organizationId !== actor.organizationId ||
        !identityAccessService.canMutateProject(actor, existing)
      ) {
        skippedProjects.push({
          projectId,
          styleCode: existing.style.styleCode,
          reason: 'unauthorized',
        });
        continue;
      }

      if (!isProjectEligibleForPropagation(existing)) {
        skippedProjects.push({
          projectId,
          styleCode: existing.style.styleCode,
          reason: 'not_draft',
        });
        continue;
      }

      const nowIso = new Date().toISOString();
      let nextProject: TechPackProject | null = null;

      if (itemType === 'material' && materialRecord) {
        const targetMaterial = materialRecord;
        let matchedLinked = 0;
        const nextMaterials = (existing.materials ?? []).map((mat) => {
          if (mat.libraryItemId === libraryItemId && mat.syncMode !== 'detached') {
            matchedLinked += 1;
            return applyLibraryMaterialToLinkedItem(mat, targetMaterial);
          }
          return mat;
        });

        if (matchedLinked === 0) {
          skippedProjects.push({
            projectId,
            styleCode: existing.style.styleCode,
            reason: 'detached',
          });
          continue;
        }

        nextProject = syncBomEntriesFromMaterials(
          {
            ...existing,
            materials: nextMaterials,
            updatedAt: nowIso,
          },
          actor.userId,
          nowIso,
        );
      } else if (itemType === 'colorway' && colorwayRecord) {
        const targetColorway = colorwayRecord;
        let matchedLinked = 0;
        const nextColorways = (existing.colorways ?? []).map((cw) => {
          if (cw.libraryItemId === libraryItemId && cw.syncMode !== 'detached') {
            matchedLinked += 1;
            return applyLibraryColorwayToLinkedItem(cw, targetColorway);
          }
          return cw;
        });

        if (matchedLinked === 0) {
          skippedProjects.push({
            projectId,
            styleCode: existing.style.styleCode,
            reason: 'detached',
          });
          continue;
        }

        nextProject = {
          ...existing,
          colorways: nextColorways,
          updatedAt: nowIso,
        };
      } else if (itemType === 'pom' && pomRecord) {
        const targetPom = pomRecord;
        let matchedLinked = 0;
        const updatedPoms = (existing.pointsOfMeasure ?? []).map((pom) => {
          if (pom.libraryItemId === libraryItemId && pom.syncMode !== 'detached') {
            matchedLinked += 1;
            return applyLibraryPomToLinkedItem(pom, targetPom);
          }
          return pom;
        });

        if (matchedLinked === 0) {
          skippedProjects.push({
            projectId,
            styleCode: existing.style.styleCode,
            reason: 'detached',
          });
          continue;
        }

        // Recalculate non-overridden graded sizes when grading defaults change,
        // strictly preserving project-local baseSizeValue and manualSizeOverrides.
        const { poms: recalculatedPoms } = recalculateAllProjectPoms(
          updatedPoms,
          existing.sizeSystem.sizes,
          actor.userId,
          existing.revisionNumber,
          nowIso,
          false,
        );

        nextProject = {
          ...existing,
          pointsOfMeasure: recalculatedPoms,
          updatedAt: nowIso,
        };
      }

      if (!nextProject) continue;

      try {
        await this.updateProject(actor, {
          project: nextProject,
          expectedRevision: existing.revisionNumber,
          expectedUpdatedAt: existing.updatedAt,
          saveRevisionSnapshot: false,
        });
        updatedProjectIds.push(projectId);
      } catch (err) {
        if (err instanceof OptimisticConcurrencyError) {
          skippedProjects.push({
            projectId,
            styleCode: existing.style.styleCode,
            reason: 'concurrency_conflict',
          });
        } else {
          throw err;
        }
      }
    }

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'library.item_propagated',
      summary: `Propagated library ${itemType} ${libraryItemId} (v${libraryVersion}) to ${updatedProjectIds.length} draft style(s)`,
      metadata: {
        libraryItemId,
        itemType,
        libraryVersion,
        updatedProjectIds,
        skippedProjects,
      },
    });

    return {
      libraryItemId,
      itemType,
      libraryVersion,
      updatedProjectIds,
      skippedProjects,
    };
  }

  // ==========================================================================
  // WORKSPACE LICENSED ISO 3758 CARE SYMBOL PACK SLOT
  // ==========================================================================

  private assertCanManageCareSymbolPack(actor: ActorIdentity): void {
    if (!actor?.userId) {
      throw new AuthorizationError('Authentication required to manage care symbol packs.');
    }
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError('Suspended or inactive accounts cannot manage care symbol packs.');
    }
    const canManage =
      actor.role === 'admin' ||
      actor.role === 'staff' ||
      (actor.role === 'customer' && (actor.isOrgOwner || actor.brandRole === 'owner'));
    if (!canManage) {
      throw new AuthorizationError(
        'Only workspace owners or administrators can manage licensed ISO 3758 symbol packs.',
      );
    }
  }

  private async readWorkspaceCareSymbolPackByOrg(organizationId: string): Promise<WorkspaceCareSymbolPack | null> {
    if (!organizationId) return null;
    const row = await this.driver
      .prepare(
        `SELECT organization_id, pack_name, license_holder, license_reference, license_confirmed,
                active_source, glyphs_json, uploaded_by_user_id, updated_at
         FROM workspace_care_symbol_packs WHERE organization_id = ?`,
      )
      .bind(organizationId)
      .first<{
        organization_id: string;
        pack_name: string;
        license_holder: string;
        license_reference: string;
        license_confirmed: number;
        active_source: string;
        glyphs_json: string;
        uploaded_by_user_id: string;
        updated_at: string;
      }>();
    if (!row) return null;
    try {
      return WorkspaceCareSymbolPackSchema.parse({
        organizationId: row.organization_id,
        packName: row.pack_name,
        licenseHolder: row.license_holder,
        licenseReference: row.license_reference,
        licenseConfirmed: row.license_confirmed === 1,
        activeSource: row.active_source,
        glyphs: JSON.parse(row.glyphs_json || '{}'),
        uploadedByUserId: row.uploaded_by_user_id,
        updatedAt: row.updated_at,
      });
    } catch {
      return null;
    }
  }

  async getWorkspaceCareSymbolPack(actor: ActorIdentity): Promise<WorkspaceCareSymbolPack | null> {
    if (!actor?.userId) {
      throw new AuthorizationError('Authentication required to view workspace care symbol packs.');
    }
    return this.readWorkspaceCareSymbolPackByOrg(actor.organizationId);
  }

  async upsertWorkspaceCareSymbolPack(
    actor: ActorIdentity,
    input: {
      packName: string;
      licenseHolder?: string;
      licenseReference?: string;
      licenseConfirmed: boolean;
      activeSource?: CareSymbolSource;
      glyphs: Partial<Record<CareSymbolDomain, string>>;
    },
  ): Promise<WorkspaceCareSymbolPack> {
    this.assertCanManageCareSymbolPack(actor);

    const packName = input.packName.trim();
    if (!packName) {
      throw new Error('Enter a name for the licensed ISO 3758 symbol pack.');
    }
    if (!input.licenseConfirmed) {
      throw new Error('Confirm that your brand holds an active GINETEX ISO 3758 licence before saving.');
    }

    const sanitizedGlyphs = sanitizeLicensedCareSymbolPackGlyphs(input.glyphs);
    const activeSource = CareSymbolSourceSchema.parse(input.activeSource ?? 'licensed_iso3758');
    const nowIso = new Date().toISOString();

    const record = WorkspaceCareSymbolPackSchema.parse({
      organizationId: actor.organizationId,
      packName,
      licenseHolder: (input.licenseHolder ?? '').trim(),
      licenseReference: (input.licenseReference ?? '').trim(),
      licenseConfirmed: true,
      activeSource,
      glyphs: sanitizedGlyphs,
      uploadedByUserId: actor.userId,
      updatedAt: nowIso,
    });

    await this.driver
      .prepare(
        `INSERT INTO workspace_care_symbol_packs (
           organization_id, pack_name, license_holder, license_reference, license_confirmed,
           active_source, glyphs_json, uploaded_by_user_id, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(organization_id) DO UPDATE SET
           pack_name = excluded.pack_name,
           license_holder = excluded.license_holder,
           license_reference = excluded.license_reference,
           license_confirmed = excluded.license_confirmed,
           active_source = excluded.active_source,
           glyphs_json = excluded.glyphs_json,
           uploaded_by_user_id = excluded.uploaded_by_user_id,
           updated_at = excluded.updated_at`,
      )
      .bind(
        record.organizationId,
        record.packName,
        record.licenseHolder,
        record.licenseReference,
        record.licenseConfirmed ? 1 : 0,
        record.activeSource,
        JSON.stringify(record.glyphs),
        record.uploadedByUserId,
        record.updatedAt,
      )
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'workspace.care_symbol_pack_saved',
      summary: `Saved licensed ISO 3758 care symbol pack "${record.packName}" (${record.activeSource})`,
      metadata: {
        packName: record.packName,
        licenseReference: record.licenseReference,
        activeSource: record.activeSource,
      },
    });

    return record;
  }

  async setWorkspaceCareSymbolSource(
    actor: ActorIdentity,
    activeSource: CareSymbolSource,
  ): Promise<WorkspaceCareSymbolPack | null> {
    this.assertCanManageCareSymbolPack(actor);
    const parsedSource = CareSymbolSourceSchema.parse(activeSource);
    const existing = await this.readWorkspaceCareSymbolPackByOrg(actor.organizationId);
    if (!existing) {
      if (parsedSource === 'licensed_iso3758') {
        throw new Error('Upload a licensed ISO 3758 SVG pack before switching to it.');
      }
      return null;
    }

    const nowIso = new Date().toISOString();
    await this.driver
      .prepare(`UPDATE workspace_care_symbol_packs SET active_source = ?, updated_at = ? WHERE organization_id = ?`)
      .bind(parsedSource, nowIso, actor.organizationId)
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'workspace.care_symbol_source_changed',
      summary: `Switched workspace care symbols to ${parsedSource}`,
      metadata: { activeSource: parsedSource },
    });

    return { ...existing, activeSource: parsedSource, updatedAt: nowIso };
  }

  async deleteWorkspaceCareSymbolPack(actor: ActorIdentity): Promise<{ deleted: boolean }> {
    this.assertCanManageCareSymbolPack(actor);
    const existing = await this.readWorkspaceCareSymbolPackByOrg(actor.organizationId);
    if (!existing) return { deleted: false };

    await this.driver
      .prepare(`DELETE FROM workspace_care_symbol_packs WHERE organization_id = ?`)
      .bind(actor.organizationId)
      .run();

    await this.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'workspace.care_symbol_pack_deleted',
      summary: `Removed licensed ISO 3758 care symbol pack "${existing.packName}" and restored neutral ASTM defaults`,
      metadata: { packName: existing.packName },
    });

    return { deleted: true };
  }
}
