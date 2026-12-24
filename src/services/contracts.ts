import type {
  AuditEvent,
  BrandRole,
  EditingMode,
  MeasurementUnit,
  PortableProjectArchive,
  ProductCategoryId,
  ProjectLifecycleState,
  ProjectRevisionRecord,
  ProjectRevisionSummary,
  SubmissionSnapshotRecord,
  SubmissionSnapshotSummary,
  TechPackProject,
  WorkspaceRole,
} from '../domain/schemas';
import type { SubmissionWorkflowState } from '../domain/submissionWorkflowSchemas';
import type { TemplateMigrationDiffReport } from '../domain/templateEngine';
import type {
  ProductTemplateBlueprint,
  TemplateCatalogEntry,
  TemplateLifecycleState,
  TemplateProductFamilyId,
  TemplateValidationReport,
  TemplateVersionSnapshot,
} from '../domain/templateSchemas';
import type { ValidationReadinessReport } from '../domain/validationEngine';

export type PlanTier = 'trial' | 'starter' | 'pro' | 'legacy';
export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'canceled' | 'expired';
export type BillingCycle = 'monthly' | 'annual';

export interface BillingPlanOption {
  tier: 'starter' | 'pro';
  name: string;
  seatLimit: number;
  monthlyPriceUsd: number;
  annualPriceUsd: number;
  features: string[];
}

export interface BillingSummary {
  organizationId: string;
  organizationName: string;
  planTier: PlanTier;
  subscriptionStatus: SubscriptionStatus;
  billingCycle: BillingCycle;
  trialEndsAt: string | null;
  trialDaysRemaining: number | null;
  isReadOnly: boolean;
  seatLimit: number;
  activeSeatCount: number;
  pendingInvitationCount: number;
  usedSeatCount: number;
  hasStripeCustomer: boolean;
  providerMode: 'stripe' | 'local_test';
  canManageBilling: boolean;
  plans: BillingPlanOption[];
}

export interface ActorIdentity {
  userId: string;
  displayName: string;
  email: string;
  role: WorkspaceRole;
  brandRole?: BrandRole;
  organizationId: string;
  organizationName: string;
  isDevelopmentFixture: boolean;
  isOrgOwner?: boolean;
  sessionId?: string;
  accountStatus?: 'active' | 'suspended' | 'pending_activation';
  billingReadOnly?: boolean;
  planTier?: PlanTier;
  subscriptionStatus?: SubscriptionStatus;
}

export interface AccountProfileRecord {
  id: string;
  email: string;
  displayName: string;
  role: WorkspaceRole;
  brandRole?: BrandRole;
  organizationId: string;
  organizationName: string;
  isOrgOwner?: boolean;
  status: 'active' | 'suspended' | 'pending_activation';
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export interface TeamMemberSummary {
  id: string;
  email: string;
  displayName: string;
  role: WorkspaceRole;
  brandRole: BrandRole;
  status: 'active' | 'suspended' | 'pending_activation';
  isOrgOwner: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface InvitationRecord {
  id: string;
  email: string;
  role: WorkspaceRole;
  brandRole?: BrandRole;
  organizationId: string;
  organizationName: string;
  invitedByUserId: string;
  status: 'pending' | 'accepted' | 'cancelled' | 'expired';
  expiresAt: string;
  acceptedAt: string | null;
  acceptedByUserId: string | null;
  createdAt: string;
}

export interface ActiveSessionSummary {
  id: string;
  userId: string;
  role: WorkspaceRole;
  organizationId: string;
  ipAddress: string;
  userAgent: string;
  createdAt: string;
  expiresAt: string;
  lastActiveAt: string;
  isCurrent: boolean;
}

export interface DevOutboxEmailRecord {
  id: string;
  recipientEmail: string;
  subject: string;
  templateType: 'invitation' | 'password_recovery' | 'workflow_notification';
  previewBodyText: string;
  actionTokenPreviewOnly?: string;
  createdAt: string;
}

export interface ProjectListFilter {
  searchQuery?: string;
  categoryId?: ProductCategoryId | 'all';
  lifecycleState?: ProjectLifecycleState | 'all_active' | 'all';
  folder?: string | 'all';
  season?: string | 'all';
  tag?: string | 'all';
  onlyFavorites?: boolean;
  sortBy?: 'updated_desc' | 'updated_asc' | 'name_asc' | 'code_asc' | 'season_asc' | 'status_asc';
}

export interface ManagedFolderSummary {
  name: string;
  projectCount: number;
  isDefault: boolean;
}

export interface BatchUpdateProjectsInput {
  projectIds: string[];
  folder?: string;
  lifecycleState?: 'draft' | 'in_progress';
  seasonOrCollection?: string;
  addTags?: string[];
  removeTags?: string[];
  archiveAction?: 'archive' | 'restore';
}

export interface BatchUpdateProjectItemResult {
  projectId: string;
  ok: boolean;
  error?: string;
  project?: {
    id: string;
    lifecycleState: ProjectLifecycleState;
    folder: string;
    seasonOrCollection: string;
    tags: string[];
  };
}

export interface BatchUpdateProjectsResponse {
  updatedCount: number;
  failedCount: number;
  results: BatchUpdateProjectItemResult[];
}

export type ProjectListEntry = Pick<
  TechPackProject,
  'id' | 'organizationId' | 'lifecycleState' | 'revisionLabel' | 'updatedAt'
> & {
  style: Pick<
    TechPackProject['style'],
    'styleCode' | 'styleName' | 'categoryId' | 'customCategoryName' | 'seasonOrCollection' | 'productSummary'
  >;
  organization: Pick<TechPackProject['organization'], 'folder' | 'tags' | 'isFavorite'>;
  counts: Pick<ValidationReadinessReport['counts'], 'errors' | 'verifiedMeasurements' | 'totalMeasurements'>;
  /** The pack's newest submission to RUN APPAREL, from the existing records; absent when never sent. */
  latestSubmission?: { state: SubmissionWorkflowState; submittedAt: string };
};

export interface CreateProjectInput {
  styleCode: string;
  styleName: string;
  categoryId: ProductCategoryId;
  customCategoryName?: string;
  seasonOrCollection?: string;
  customerReference?: string;
  productSummary?: string;
  folder?: string;
  baseMeasurementUnit?: 'cm' | 'mm' | 'in';
  editingMode?: EditingMode;
}

export interface UpdateProjectInput {
  project: TechPackProject;
  expectedRevision?: number;
  expectedUpdatedAt?: string;
  saveRevisionSnapshot?: boolean;
  revisionNotes?: string;
}

export interface ProjectDetailRecord {
  project: TechPackProject;
  revisions: ProjectRevisionSummary[];
  submissions: SubmissionSnapshotSummary[];
}

/**
 * 1. Project Repository Boundary (D1 / SQLite / Portable)
 */
export interface IProjectRepository {
  listProjects(actor: ActorIdentity, filter?: ProjectListFilter): Promise<TechPackProject[]>;
  listProjectSummaries(actor: ActorIdentity, filter?: ProjectListFilter): Promise<ProjectListEntry[]>;
  getProjectById(actor: ActorIdentity, projectId: string): Promise<TechPackProject>;
  getProjectDetail(actor: ActorIdentity, projectId: string): Promise<ProjectDetailRecord>;
  createProject(actor: ActorIdentity, input: CreateProjectInput): Promise<TechPackProject>;
  updateProject(actor: ActorIdentity, input: UpdateProjectInput): Promise<TechPackProject>;
  setProjectFavorite(actor: ActorIdentity, projectId: string, isFavorite: boolean): Promise<void>;
  renameProject(
    actor: ActorIdentity,
    projectId: string,
    newStyleCode: string,
    newStyleName: string,
  ): Promise<TechPackProject>;
  duplicateProject(actor: ActorIdentity, projectId: string, overrideName?: string): Promise<TechPackProject>;
  archiveProject(actor: ActorIdentity, projectId: string): Promise<TechPackProject>;
  restoreProject(actor: ActorIdentity, projectId: string): Promise<TechPackProject>;
  listRevisions(actor: ActorIdentity, projectId: string): Promise<ProjectRevisionRecord[]>;
  listRevisionSummaries(actor: ActorIdentity, projectId: string): Promise<ProjectRevisionSummary[]>;
  getRevisionById(actor: ActorIdentity, projectId: string, revisionId: string): Promise<ProjectRevisionRecord>;
  restoreRevision(actor: ActorIdentity, projectId: string, revisionId: string): Promise<TechPackProject>;
  listSubmissionsForProject(actor: ActorIdentity, projectId: string): Promise<SubmissionSnapshotRecord[]>;
  listSubmissionSummariesForProject(actor: ActorIdentity, projectId: string): Promise<SubmissionSnapshotSummary[]>;
}

/**
 * 2. Identity & Access Control Boundary
 */
export interface IIdentityAccessService {
  canReadProject(actor: ActorIdentity, project: TechPackProject, hasSubmittedSnapshot: boolean): boolean;
  canMutateProject(actor: ActorIdentity, project: Pick<TechPackProject, 'organizationId'>): boolean;
  canSubmitProject(actor: ActorIdentity, project: TechPackProject): boolean;
  canReviewSubmission(actor: ActorIdentity): boolean;
  canInspectTenantAuditLog(actor: ActorIdentity, targetOrgId: string): boolean;
}

/**
 * 3. Audit Logging Boundary
 */
export interface IAuditLogService {
  recordEvent(event: Omit<AuditEvent, 'id' | 'timestamp'>): Promise<AuditEvent>;
  listEvents(actor: ActorIdentity, projectId?: string, limit?: number): Promise<AuditEvent[]>;
}

/**
 * 5. Drawing Document Management Boundary (VectorCraft Adapter Gate)
 */
export interface IDrawingDocumentService {
  getEngineStatus(): {
    activeAdapter: 'svg_native_v1' | 'vectorcraft_wasm_planned' | 'vectorcraft_wasm_v023';
    vectorCraftFeasibilityStage: 'evaluated_pending_wasm_artifact' | 'conditional_pass_v023_wasm_verified';
    vectorCraftReleaseVersion: string;
    vectorCraftSha256: string;
    supportsAnnotationLinking: boolean;
  };
  generateCategorySchematicSvg(
    categoryId: ProductCategoryId,
    viewType: 'front' | 'back' | 'side' | 'interior' | 'detail',
  ): string;
}

export interface TemplateListFilter {
  search?: string;
  familyId?: TemplateProductFamilyId | 'all';
  categoryId?: ProductCategoryId | 'all';
  productType?: string;
  tag?: string;
  lifecycleState?: TemplateLifecycleState | 'all';
}

export interface InstantiateProjectFromTemplateInput {
  templateId: string;
  styleCode: string;
  styleName: string;
  seasonOrCollection?: string;
  customerReference?: string;
  folder?: string;
  editingMode?: EditingMode;
  baseMeasurementUnit?: MeasurementUnit;
  activeComponentBlockIds?: string[];
  excludedSectionIds?: string[];
}

export interface CreateTemplateDraftInput {
  sourceTemplateId?: string;
  name: string;
  slug?: string;
  familyId: TemplateProductFamilyId;
  canonicalCategoryId: ProductCategoryId;
  productType: string;
  productSubtype: string;
  description: string;
  intendedUse?: string;
  tags?: string[];
  activeComponentBlockIds?: string[];
}

export interface UpdateTemplateDraftInput {
  name?: string;
  description?: string;
  intendedUse?: string;
  productType?: string;
  productSubtype?: string;
  tags?: string[];
  defaultComponentBlockIds?: string[];
  compatibleComponentBlockIds?: string[];
  pomDefinitionIds?: string[];
  sectionApplicability?: ProductTemplateBlueprint['sectionApplicability'];
  changeSummary?: string;
  branchNewDraftVersion?: boolean;
}

/**
 * 8. Portable Project Backup & Restore Boundary
 */
export interface IBackupRestoreService {
  createPortableArchive(
    actor: ActorIdentity,
    project: TechPackProject,
    revisions: ProjectRevisionRecord[],
  ): PortableProjectArchive;
  parseAndVerifyArchive(rawJson: string): PortableProjectArchive;
}

/**
 * 9. Product Template Library & Governance Boundary (Milestone 6)
 */
export interface ITemplateLibraryRepository {
  seedBuiltinTemplatesIfEmpty(): void;
  listTemplates(actor: ActorIdentity, filter?: TemplateListFilter): Promise<ProductTemplateBlueprint[]>;
  listTemplateSummaries(actor: ActorIdentity, filter?: TemplateListFilter): Promise<TemplateCatalogEntry[]>;
  getTemplateById(
    actor: ActorIdentity,
    templateId: string,
  ): Promise<{
    template: ProductTemplateBlueprint;
    versions: TemplateVersionSnapshot[];
    validation: TemplateValidationReport;
  }>;
  createTemplateDraft(actor: ActorIdentity, input: CreateTemplateDraftInput): Promise<ProductTemplateBlueprint>;
  updateTemplateDraft(
    actor: ActorIdentity,
    templateId: string,
    input: UpdateTemplateDraftInput,
  ): Promise<ProductTemplateBlueprint>;
  submitTemplateForReview(
    actor: ActorIdentity,
    templateId: string,
    reviewNotes?: string,
  ): Promise<ProductTemplateBlueprint>;
  publishTemplate(
    actor: ActorIdentity,
    templateId: string,
    changeSummary?: string,
  ): Promise<{ template: ProductTemplateBlueprint; versionSnapshot: TemplateVersionSnapshot }>;
  unpublishTemplate(actor: ActorIdentity, templateId: string, reason?: string): Promise<ProductTemplateBlueprint>;
  archiveTemplate(actor: ActorIdentity, templateId: string, reason?: string): Promise<ProductTemplateBlueprint>;
  deprecateTemplate(actor: ActorIdentity, templateId: string, reason?: string): Promise<ProductTemplateBlueprint>;
  instantiateProjectFromTemplate(
    actor: ActorIdentity,
    input: InstantiateProjectFromTemplateInput,
  ): Promise<TechPackProject>;
  previewProjectTemplateMigration(
    actor: ActorIdentity,
    projectId: string,
    targetTemplateId?: string,
  ): Promise<TemplateMigrationDiffReport>;
  migrateProjectToTemplateVersion(
    actor: ActorIdentity,
    projectId: string,
    targetTemplateId: string,
    userConfirmedMigration: boolean,
  ): Promise<{ project: TechPackProject; diff: TemplateMigrationDiffReport }>;
}

import type {
  BatchImportCommitRequest,
  BatchImportPreviewPlan,
  ImportCommitRequest,
  ImportHistoryJobRecord,
  ImportMappingConfiguration,
  ImportPreviewPlan,
  ImportTargetDomain,
  ParsedImportDocument,
  SavedMappingProfile,
  SuggestedWorkbookSheetMapping,
} from '../domain/importSchemas';

/**
 * 10. Document Import, Text Recognition, Mapping & Reconciliation Boundary (Milestone 7)
 */
export interface IDocumentImportRepository {
  saveImportSession(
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
  }>;
  getImportSession(
    actor: ActorIdentity,
    projectId: string,
    importSessionId: string,
  ): Promise<{
    parsedDoc: ParsedImportDocument;
    latestPreviewPlan: ImportPreviewPlan | null;
    latestBatchPreviewPlan: BatchImportPreviewPlan | null;
    status: string;
  }>;
  updateImportSessionParsedDoc(
    actor: ActorIdentity,
    projectId: string,
    importSessionId: string,
    updatedParsedDoc: ParsedImportDocument,
    expectedParsedDocumentJson: string,
  ): Promise<ParsedImportDocument>;
  generateAndSaveImportPreview(
    actor: ActorIdentity,
    projectId: string,
    importSessionId: string,
    mappingConfig: ImportMappingConfiguration,
  ): Promise<ImportPreviewPlan>;
  commitImportPlanTransactionally(
    actor: ActorIdentity,
    projectId: string,
    importSessionId: string,
    commitRequest: ImportCommitRequest,
  ): Promise<{
    project: TechPackProject;
    importJob: ImportHistoryJobRecord;
    wasIdempotentReplay: boolean;
  }>;
  generateAndSaveBatchImportPreview(
    actor: ActorIdentity,
    projectId: string,
    importSessionId: string,
    sheetMappings: ImportMappingConfiguration[],
  ): Promise<BatchImportPreviewPlan>;
  commitBatchImportPlanTransactionally(
    actor: ActorIdentity,
    projectId: string,
    importSessionId: string,
    commitRequest: BatchImportCommitRequest,
  ): Promise<{
    project: TechPackProject;
    importJob: ImportHistoryJobRecord;
    wasIdempotentReplay: boolean;
  }>;
  listImportHistoryForProject(actor: ActorIdentity, projectId: string): Promise<ImportHistoryJobRecord[]>;
  listSavedMappingProfiles(actor: ActorIdentity, targetDomain?: ImportTargetDomain): Promise<SavedMappingProfile[]>;
  saveMappingProfile(
    actor: ActorIdentity,
    input: {
      id?: string;
      name: string;
      description?: string;
      targetDomain: ImportTargetDomain;
      config: ImportMappingConfiguration;
    },
  ): Promise<SavedMappingProfile>;
  deleteMappingProfile(actor: ActorIdentity, profileId: string): Promise<void>;
  importPortableArchiveAsNewProject(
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
  }>;
}

import type { RenderedPdfDocumentResult } from '../domain/pdfPublishingEngine';
import type {
  PdfDocumentConfiguration,
  PdfExportAuditRecord,
  PdfPublishRequestInput,
  SavedPdfLayoutPresetRecord,
} from '../domain/pdfPublishingSchemas';

/**
 * 11. Factory-Grade PDF Tech-Pack Publishing Boundary (Milestone 8)
 */
export interface IPdfPublishingRepository {
  getProjectPdfConfiguration(actor: ActorIdentity, projectId: string): Promise<PdfDocumentConfiguration>;
  saveProjectPdfConfiguration(
    actor: ActorIdentity,
    projectId: string,
    configuration: PdfDocumentConfiguration,
  ): Promise<PdfDocumentConfiguration>;
  listPdfLayoutPresets(actor: ActorIdentity): Promise<SavedPdfLayoutPresetRecord[]>;
  savePdfLayoutPreset(
    actor: ActorIdentity,
    input: {
      id?: string;
      name: string;
      description?: string;
      scope?: 'workspace' | 'system_shared';
      configuration: PdfDocumentConfiguration;
    },
  ): Promise<SavedPdfLayoutPresetRecord>;
  deletePdfLayoutPreset(actor: ActorIdentity, presetId: string): Promise<void>;
  publishProjectTechPackPdf(
    actor: ActorIdentity,
    projectId: string,
    request: PdfPublishRequestInput,
  ): Promise<{
    rendered: RenderedPdfDocumentResult;
    auditRecord: PdfExportAuditRecord;
  }>;
  listPdfExportHistoryForProject(actor: ActorIdentity, projectId: string): Promise<PdfExportAuditRecord[]>;
}

export interface FactoryWorkspaceSummary {
  id: string;
  name: string;
  linkStatus?: 'active' | 'invited';
}

export interface GuestShareLinkSummary {
  id: string;
  projectId: string;
  label: string;
  hasPasscode: boolean;
  allowComments: boolean;
  createdByName: string;
  expiresAt: string;
  revokedAt: string | null;
  isExpired: boolean;
  isRevoked: boolean;
  isActive: boolean;
  lastAccessedAt: string | null;
  createdAt: string;
}

export interface GuestShareInspectResult {
  requiresPasscode: boolean;
  hasSubmittedSnapshot: boolean;
  link: {
    id: string;
    label: string;
    hasPasscode: boolean;
    allowComments: boolean;
    expiresAt: string;
  };
  project: TechPackProject | null;
  comments: Array<{
    id: string;
    author: string;
    factory: string;
    about: string;
    text: string;
    revisionLabel: string;
    receivedAt: string;
    status: 'open' | 'answered' | 'resolved';
    response: string;
    replies?: Array<{
      id: string;
      authorName: string;
      authorRole: 'customer' | 'staff' | 'admin' | 'factory';
      organizationName: string;
      text: string;
      createdAt: string;
    }>;
  }>;
}
