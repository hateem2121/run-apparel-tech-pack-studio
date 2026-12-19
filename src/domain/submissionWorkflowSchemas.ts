import { z } from 'zod';
import {
  ProductCategoryIdSchema,
  ProjectAssetCategorySchema,
  WorkspaceRoleSchema,
} from './schemas';
import { PdfDocumentConfigurationSchema } from './pdfPublishingSchemas';

export const SUBMISSION_WORKFLOW_SCHEMA_VERSION = '1.0.0' as const;

/**
 * Explicit Submission Lifecycle States (Prompt 09 §4).
 * Strictly separated from:
 * - Project lifecycle (mutable customer working draft)
 * - Technical review decision (append-only reviewer records)
 * - Factory / manufacturing approval (separate status requiring explicit evidence)
 */
export const SubmissionWorkflowStateSchema = z.enum([
  'submitted_awaiting_review',
  'in_technical_review',
  'revision_requested',
  'staff_accepted',
  'withdrawn',
  'superseded',
  'archived',
]);
export type SubmissionWorkflowState = z.infer<typeof SubmissionWorkflowStateSchema>;

/**
 * Factory / Manufacturing Approval Status (Prompt 09 §5).
 * NEVER inferred from `staff_accepted`.
 */
export const FactoryApprovalStatusSchema = z.enum([
  'not_approved',
  'factory_approved',
]);
export type FactoryApprovalStatus = z.infer<typeof FactoryApprovalStatusSchema>;

export const FactoryApprovalEvidenceSchema = z.object({
  approvedByUserId: z.string().min(1),
  approvedByName: z.string().min(1),
  approvedAt: z.string(),
  verificationBasis: z.string().min(10).max(400),
  sampleOrEvidenceRef: z.string().min(3).max(200),
});
export type FactoryApprovalEvidence = z.infer<typeof FactoryApprovalEvidenceSchema>;

export const ReviewDecisionActionSchema = z.enum([
  'comment_only',
  'revision_requested',
  'staff_accepted',
]);
export type ReviewDecisionAction = z.infer<typeof ReviewDecisionActionSchema>;

export const ReviewDecisionLogTypeSchema = z.enum([
  'comment_only',
  'revision_requested',
  'staff_accepted',
  'review_started',
  'reassigned',
  'withdrawn',
  'superseded',
  'archived',
]);
export type ReviewDecisionLogType = z.infer<typeof ReviewDecisionLogTypeSchema>;

export const StructuredFeedbackCategorySchema = z.enum([
  'measurement_clarification',
  'grading_correction',
  'bom_material_clarification',
  'construction_instruction',
  'artwork_placement',
  'labeling_packaging',
  'drawing_discrepancy',
  'missing_information',
  'quality_requirement',
  'general_technical_observation',
]);
export type StructuredFeedbackCategory = z.infer<typeof StructuredFeedbackCategorySchema>;

export const FeedbackPrioritySchema = z.enum(['low', 'normal', 'high', 'critical']);
export type FeedbackPriority = z.infer<typeof FeedbackPrioritySchema>;

export const FeedbackSectionSchema = z.enum([
  'overview',
  'measurements',
  'grading',
  'materials',
  'bom',
  'construction',
  'colorways',
  'artwork',
  'labels_packaging',
  'quality',
  'drawings',
  'attachments',
  'general',
]);
export type FeedbackSection = z.infer<typeof FeedbackSectionSchema>;

export const FeedbackEntityTypeSchema = z.enum([
  'pom',
  'material',
  'bom',
  'construction',
  'colorway',
  'decoration',
  'label_packaging',
  'quality',
  'drawing',
  'drawing_object',
  'drawing_annotation',
  'asset',
  'none',
]);
export type FeedbackEntityType = z.infer<typeof FeedbackEntityTypeSchema>;

export const FeedbackStatusSchema = z.enum([
  'open',
  'customer_addressed',
  'reviewer_verified',
  'wont_fix_explained',
  'deferred',
]);
export type FeedbackStatus = z.infer<typeof FeedbackStatusSchema>;

export const CustomerFeedbackResponseStatusSchema = z.enum([
  'pending',
  'addressed_by_customer',
  'needs_clarification',
  'acknowledged',
]);
export type CustomerFeedbackResponseStatus = z.infer<
  typeof CustomerFeedbackResponseStatusSchema
>;

export const ReviewerVerificationStatusSchema = z.enum([
  'unverified',
  'verified_resolved',
  'still_open',
]);
export type ReviewerVerificationStatus = z.infer<typeof ReviewerVerificationStatusSchema>;

export const DrawingFeedbackReferenceSchema = z.object({
  drawingId: z.string().min(1),
  drawingTitle: z.string().max(140).default(''),
  viewType: z.enum(['front', 'back', 'side', 'detail', 'interior']),
  drawingObjectId: z.string().optional(),
  drawingObjectName: z.string().max(140).optional(),
  annotationId: z.string().optional(),
  annotationLabel: z.string().max(140).optional(),
  pointX: z.number().min(0).max(4000).optional(),
  pointY: z.number().min(0).max(4000).optional(),
  regionWidth: z.number().min(0).max(4000).optional(),
  regionHeight: z.number().min(0).max(4000).optional(),
  markerNote: z.string().max(240).optional(),
});
export type DrawingFeedbackReference = z.infer<typeof DrawingFeedbackReferenceSchema>;

export const FeedbackResolutionHistoryEntrySchema = z.object({
  id: z.string().min(1),
  timestamp: z.string(),
  actorUserId: z.string().min(1),
  actorName: z.string().min(1),
  actorRole: WorkspaceRoleSchema,
  action: z.enum([
    'created',
    'customer_responded',
    'reviewer_verified',
    'reviewer_reopened',
    'status_updated',
  ]),
  note: z.string().max(2000),
  resultingStatus: FeedbackStatusSchema,
});
export type FeedbackResolutionHistoryEntry = z.infer<
  typeof FeedbackResolutionHistoryEntrySchema
>;

export const StructuredFeedbackItemSchema = z.object({
  id: z.string().min(1),
  submissionId: z.string().min(1),
  projectId: z.string().min(1),
  organizationId: z.string().min(1),
  submittedRevision: z.number().int().min(1),
  authorUserId: z.string().min(1),
  authorName: z.string().min(1),
  authorRole: WorkspaceRoleSchema,
  category: StructuredFeedbackCategorySchema,
  priority: FeedbackPrioritySchema,
  sectionId: FeedbackSectionSchema,
  entityType: FeedbackEntityTypeSchema,
  entityId: z.string().nullable().default(null),
  entityCodeOrLabel: z.string().max(200).default(''),
  drawingRef: DrawingFeedbackReferenceSchema.nullable().default(null),
  description: z.string().min(3).max(2000),
  requestedCorrection: z.string().max(1500).default(''),
  evidenceAssetIds: z.array(z.string()).default([]),
  status: FeedbackStatusSchema,
  customerResponseStatus: CustomerFeedbackResponseStatusSchema,
  reviewerVerificationStatus: ReviewerVerificationStatusSchema,
  customerResponseText: z.string().max(2000).default(''),
  customerRespondedByUserId: z.string().nullable().default(null),
  customerRespondedByName: z.string().nullable().default(null),
  customerRespondedAt: z.string().nullable().default(null),
  resolvedByUserId: z.string().nullable().default(null),
  resolvedByName: z.string().nullable().default(null),
  resolvedAt: z.string().nullable().default(null),
  resolutionHistory: z.array(FeedbackResolutionHistoryEntrySchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type StructuredFeedbackItem = z.infer<typeof StructuredFeedbackItemSchema>;

export const SubmissionFrozenAssetSchema = z.object({
  id: z.string().min(1),
  submissionId: z.string().min(1),
  projectId: z.string().min(1),
  organizationId: z.string().min(1),
  sourceAssetId: z.string().min(1),
  fileName: z.string().min(1).max(180),
  sanitizedName: z.string().min(1).max(180),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().min(0),
  sha256Hex: z.string().min(8),
  immutableR2Key: z.string().min(1),
  assetCategory: ProjectAssetCategorySchema.default('other_attachment'),
  sharingScope: z.literal('submission_shared').default('submission_shared'),
  preservedAt: z.string(),
});
export type SubmissionFrozenAsset = z.infer<typeof SubmissionFrozenAssetSchema>;

export const SubmissionReviewDecisionRecordSchema = z.object({
  id: z.string().min(1),
  submissionId: z.string().min(1),
  projectId: z.string().min(1),
  organizationId: z.string().min(1),
  reviewerUserId: z.string().min(1),
  reviewerName: z.string().min(1),
  reviewerRole: WorkspaceRoleSchema,
  decision: ReviewDecisionLogTypeSchema,
  fromState: SubmissionWorkflowStateSchema,
  toState: SubmissionWorkflowStateSchema,
  rationale: z.string().max(2000).default(''),
  associatedFeedbackIds: z.array(z.string()).default([]),
  idempotencyKey: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type SubmissionReviewDecisionRecord = z.infer<
  typeof SubmissionReviewDecisionRecordSchema
>;

export const SubmissionRetentionPolicyStateSchema = z.enum([
  'retained_immutable',
  'workspace_hidden',
  'archived_retained',
]);
export type SubmissionRetentionPolicyState = z.infer<
  typeof SubmissionRetentionPolicyStateSchema
>;

export const EnrichedSubmissionSummarySchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  organizationId: z.string().min(1),
  organizationName: z.string().default(''),
  styleCode: z.string().default(''),
  styleName: z.string().default(''),
  categoryId: ProductCategoryIdSchema.optional(),
  submissionSequence: z.number().int().min(1),
  submittedRevision: z.number().int().min(1),
  submittedRevisionLabel: z.string().default(''),
  submittedByUserId: z.string().min(1),
  submittedByName: z.string().min(1),
  submittedAt: z.string(),
  title: z.string().default(''),
  customerNotes: z.string().default(''),
  developmentQuestions: z.string().default(''),
  requestedReviewAreas: z.array(z.string()).default([]),
  submissionState: SubmissionWorkflowStateSchema,
  /** Legacy compatibility field synced with submissionState */
  reviewStatus: z.enum(['pending_staff_review', 'accepted', 'revision_requested']),
  factoryApprovalStatus: FactoryApprovalStatusSchema.default('not_approved'),
  factoryApprovalEvidence: FactoryApprovalEvidenceSchema.nullable().default(null),
  previousSubmissionId: z.string().nullable().default(null),
  supersededBySubmissionId: z.string().nullable().default(null),
  assignedReviewerUserId: z.string().nullable().default(null),
  assignedReviewerName: z.string().nullable().default(null),
  assignedAt: z.string().nullable().default(null),
  snapshotSha256Hex: z.string().min(8),
  drawingsSha256Hex: z.string().min(8),
  submittedPdfAvailable: z.boolean().default(false),
  submittedPdfSha256Hex: z.string().nullable().default(null),
  submittedPdfSizeBytes: z.number().int().nullable().default(null),
  submittedPdfPageCount: z.number().int().nullable().default(null),
  submittedPdfStatusLabel: z.string().nullable().default(null),
  validationWarningsCount: z.number().int().min(0).default(0),
  validationErrorsCount: z.number().int().min(0).default(0),
  frozenAssetsCount: z.number().int().min(0).default(0),
  openFeedbackCount: z.number().int().min(0).default(0),
  totalFeedbackCount: z.number().int().min(0).default(0),
  latestDecisionType: ReviewDecisionLogTypeSchema.nullable().default(null),
  latestDecisionAt: z.string().nullable().default(null),
  latestDecisionByName: z.string().nullable().default(null),
  stateVersion: z.number().int().min(1).default(1),
  withdrawnAt: z.string().nullable().default(null),
  withdrawnByUserId: z.string().nullable().default(null),
  withdrawalReason: z.string().nullable().default(null),
  retentionPolicyState: SubmissionRetentionPolicyStateSchema.default('retained_immutable'),
  updatedAt: z.string(),
  queuePriorityRuleReason: z.string().optional(),
});
export type EnrichedSubmissionSummary = z.infer<typeof EnrichedSubmissionSummarySchema>;

export const WorkflowNotificationEventTypeSchema = z.enum([
  'submission_received',
  'review_started',
  'reviewer_assigned',
  'revision_requested',
  'staff_feedback_added',
  'staff_accepted',
  'customer_responded',
  'new_revision_submitted',
  'submission_withdrawn',
  'submission_superseded',
]);
export type WorkflowNotificationEventType = z.infer<
  typeof WorkflowNotificationEventTypeSchema
>;

export const WorkflowNotificationRecordSchema = z.object({
  id: z.string().min(1),
  recipientUserId: z.string().nullable().default(null),
  recipientRole: WorkspaceRoleSchema.nullable().default(null),
  recipientOrganizationId: z.string().min(1),
  eventType: WorkflowNotificationEventTypeSchema,
  projectId: z.string().min(1),
  submissionId: z.string().min(1),
  title: z.string().min(1).max(200),
  message: z.string().min(1).max(600),
  actionUrl: z.string().min(1).max(300),
  isRead: z.boolean().default(false),
  readAt: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type WorkflowNotificationRecord = z.infer<typeof WorkflowNotificationRecordSchema>;

// ============================================================================
// REQUEST PAYLOAD SCHEMAS
// ============================================================================

export const CreateSubmissionRequestSchema = z.object({
  title: z.string().max(160).default(''),
  customerNotes: z.string().max(2000).default(''),
  developmentQuestions: z.string().max(2000).default(''),
  requestedReviewAreas: z.array(z.string().max(80)).max(16).default([]),
  expectedRevision: z.number().int().min(1).optional(),
  expectedUpdatedAt: z.string().optional(),
  previousSubmissionId: z.string().nullable().optional(),
  selectedAssetIds: z.array(z.string()).optional(),
  pdfConfiguration: PdfDocumentConfigurationSchema.optional(),
  includeSubmissionPdf: z.boolean().default(true),
  confirmedByUser: z.boolean().default(true),
  idempotencyKey: z.string().min(4).max(120).optional(),
});
export type CreateSubmissionRequest = z.infer<typeof CreateSubmissionRequestSchema>;
export type CreateSubmissionRequestInput = z.input<typeof CreateSubmissionRequestSchema>;

export const RecordReviewDecisionRequestSchema = z.object({
  decision: ReviewDecisionActionSchema,
  rationale: z.string().max(2000).default(''),
  associatedFeedbackIds: z.array(z.string()).default([]),
  expectedStateVersion: z.number().int().min(1).optional(),
  idempotencyKey: z.string().min(4).max(120).optional(),
});
export type RecordReviewDecisionRequest = z.infer<typeof RecordReviewDecisionRequestSchema>;

export const CreateFeedbackRequestSchema = z.object({
  idempotencyKey: z.string().min(4).max(120).optional(),
  category: StructuredFeedbackCategorySchema,
  priority: FeedbackPrioritySchema.default('normal'),
  sectionId: FeedbackSectionSchema,
  entityType: FeedbackEntityTypeSchema.default('none'),
  entityId: z.string().nullable().optional(),
  entityCodeOrLabel: z.string().max(200).optional(),
  drawingRef: DrawingFeedbackReferenceSchema.nullable().optional(),
  description: z.string().min(3, 'Feedback description must be at least 3 characters.').max(2000),
  requestedCorrection: z.string().max(1500).default(''),
  evidenceAssetIds: z.array(z.string()).default([]),
});
export type CreateFeedbackRequest = z.infer<typeof CreateFeedbackRequestSchema>;
export type CreateFeedbackRequestInput = z.input<typeof CreateFeedbackRequestSchema>;

export const CustomerRespondFeedbackRequestSchema = z.object({
  idempotencyKey: z.string().min(4).max(120).optional(),
  responseText: z
    .string()
    .min(2, 'Please enter a response explaining how this feedback was addressed or clarified.')
    .max(2000),
  customerResponseStatus: CustomerFeedbackResponseStatusSchema.default('addressed_by_customer'),
});
export type CustomerRespondFeedbackRequest = z.infer<
  typeof CustomerRespondFeedbackRequestSchema
>;

export const StaffVerifyFeedbackRequestSchema = z.object({
  reviewerVerificationStatus: ReviewerVerificationStatusSchema,
  status: FeedbackStatusSchema.optional(),
  note: z.string().max(1500).default(''),
});
export type StaffVerifyFeedbackRequest = z.infer<typeof StaffVerifyFeedbackRequestSchema>;

export const AssignReviewerRequestSchema = z.object({
  reviewerUserId: z.string().min(1).nullable(),
  reviewerName: z.string().max(140).nullable().optional(),
  note: z.string().max(500).default(''),
  expectedStateVersion: z.number().int().min(1).optional(),
});
export type AssignReviewerRequest = z.infer<typeof AssignReviewerRequestSchema>;

export const WithdrawSubmissionRequestSchema = z.object({
  reason: z.string().min(3, 'Please provide a brief reason for withdrawing this submission.').max(500),
  expectedStateVersion: z.number().int().min(1).optional(),
});
export type WithdrawSubmissionRequest = z.infer<typeof WithdrawSubmissionRequestSchema>;

export const StaffQueueFilterSchema = z.object({
  search: z.string().max(120).optional(),
  state: z.union([SubmissionWorkflowStateSchema, z.literal('all'), z.literal('active_queue')]).default('all'),
  organizationId: z.string().optional(),
  categoryId: z.union([ProductCategoryIdSchema, z.literal('all')]).default('all'),
  assignment: z.enum(['all', 'unassigned', 'assigned_to_me']).default('all'),
  sortBy: z
    .enum(['priority_default', 'submitted_desc', 'submitted_asc', 'updated_desc'])
    .default('priority_default'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});
export type StaffQueueFilter = z.infer<typeof StaffQueueFilterSchema>;
export type StaffQueueFilterInput = z.input<typeof StaffQueueFilterSchema>;
