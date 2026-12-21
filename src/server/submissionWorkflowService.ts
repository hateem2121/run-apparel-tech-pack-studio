import crypto from 'node:crypto';
import { PDFDocument, rgb } from 'pdf-lib';
import type { FactoryComment, FactoryCommentReply } from '../domain/factoryCommentSchemas';
import {
  buildTypedDocumentLayoutModel,
  captureConsistentExportSource,
  type ExportSubmissionMetadata,
  type PdfDocumentLayoutModel,
  renderTechPackPdfDocument,
} from '../domain/pdfPublishingEngine';
import {
  CURRENT_PDF_CONFIG_SCHEMA_VERSION,
  createDefaultPdfConfigurationForPreset,
  PDF_PUBLISHING_ENGINE_VERSION,
  type PdfDocumentConfiguration,
  PdfDocumentConfigurationSchema,
} from '../domain/pdfPublishingSchemas';
import { beginPdfStructure, markPdfDecoration } from '../domain/pdfStructure';
import {
  drawPdfText,
  embedPdfBodyFont,
  installPdfLanguageFonts,
  measurePdfText,
  preparePdfText,
} from '../domain/pdfText';
import {
  migrateProjectSchema,
  type ProductCategoryId,
  type TechPackProject,
  type WorkspaceRole,
} from '../domain/schemas';
import { compareSubmissionSnapshots, type SubmissionComparisonReport } from '../domain/submissionComparisonEngine';
import {
  computeExplicitQueuePriority,
  getAllowedTriggersForActor,
  mapDecisionActionToTrigger,
  mapWorkflowStateToLegacyReviewStatus,
  SUBMISSION_STATE_LABELS,
  type SubmissionTransitionTrigger,
  validateSubmissionStateTransition,
} from '../domain/submissionStateMachine';
import {
  type AssignReviewerRequest,
  AssignReviewerRequestSchema,
  type CreateFeedbackRequestInput,
  CreateFeedbackRequestSchema,
  type CreateSubmissionRequestInput,
  CreateSubmissionRequestSchema,
  type CustomerRespondFeedbackRequest,
  CustomerRespondFeedbackRequestSchema,
  type EnrichedSubmissionSummary,
  type FactoryApprovalStatus,
  type FeedbackResolutionHistoryEntry,
  type RecordReviewDecisionRequest,
  RecordReviewDecisionRequestSchema,
  type StaffQueueFilter,
  type StaffQueueFilterInput,
  StaffQueueFilterSchema,
  type StaffVerifyFeedbackRequest,
  StaffVerifyFeedbackRequestSchema,
  type StructuredFeedbackItem,
  type SubmissionFrozenAsset,
  type SubmissionReviewDecisionRecord,
  type SubmissionWorkflowState,
  type WithdrawSubmissionRequest,
  WithdrawSubmissionRequestSchema,
  type WorkflowNotificationEventType,
  type WorkflowNotificationRecord,
} from '../domain/submissionWorkflowSchemas';
import { type ValidationReadinessReport, validateTechPackProject } from '../domain/validationEngine';
import { AuthorizationError, identityAccessService } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';
import { buildPdfReadingCopy } from '../services/pdfReadingCopy';
import {
  type ID1PreparedStatement,
  type IR2CompatibleObjectStorageDriver,
  validateSafeStorageObjectKey,
} from './cloudStorageAbstraction';
import { decodeHistoryCursor, encodeHistoryCursor } from './historyCursor';
import type { AccountSessionService } from './securityService';
import { NotFoundError, OptimisticConcurrencyError, type SqliteTechPackStore } from './sqliteRepository';

const WORKFLOW_NOTIFICATION_AUDIENCE = `
  n.recipient_organization_id = ?
  AND (n.recipient_user_id IS NULL OR n.recipient_user_id = ?)
  AND (n.recipient_role IS NULL OR CASE
    WHEN ? IN ('staff', 'admin') THEN n.recipient_role IN ('staff', 'admin')
    ELSE n.recipient_role = ?
  END)`;

function normalizeMentionHandle(displayName: string): string {
  const clean = displayName
    .split('(')[0]
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
  return clean || 'member';
}

function extractHandlesFromText(text: string): Set<string> {
  const handles = new Set<string>();
  const matches = text.matchAll(/(?:^|\s)@([a-zA-Z0-9._-]{1,60})/g);
  for (const match of matches) {
    const handle = match[1]?.replace(/[.,!?;:]+$/, '').toLowerCase();
    if (handle) handles.add(handle);
  }
  return handles;
}

export class InvalidWorkflowTransitionError extends Error {
  public readonly statusCode = 409;
  public readonly errorCode: string;
  constructor(message: string, errorCode = 'INVALID_TRANSITION') {
    super(message);
    this.name = 'InvalidWorkflowTransitionError';
    this.errorCode = errorCode;
  }
}

export interface SubmissionFailureInjectionHooks {
  failAfterAssetStage?: boolean;
  failPdfGeneration?: boolean;
  failNotificationDelivery?: boolean;
}

export interface CreateSubmissionResult {
  submission: EnrichedSubmissionSummary;
  frozenAssets: SubmissionFrozenAsset[];
  idempotentReplay: boolean;
  supersededSubmissionIds: string[];
  notificationWarning: string | null;
}

export interface SubmissionDetailPayload {
  submission: EnrichedSubmissionSummary;
  snapshotProject: TechPackProject;
  frozenAssets: SubmissionFrozenAsset[];
  decisions: SubmissionReviewDecisionRecord[];
  feedbackItems: StructuredFeedbackItem[];
  validationReport: ValidationReadinessReport;
  allowedTransitions: SubmissionTransitionTrigger[];
  siblingSubmissions: EnrichedSubmissionSummary[];
  activeWorkingDraftRevision: number | null;
}

export interface StaffReviewQueuePage {
  items: EnrichedSubmissionSummary[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  stateCounts: Record<string, number>;
  organizations: Array<{ organizationId: string; organizationName: string; count: number }>;
  priorityPolicySummary: string;
}

function sha256Hex(data: string | Uint8Array): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function sanitizeSegment(raw: string, maxLen = 80): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^\.+/, '');
  return (cleaned || 'file').slice(0, maxLen);
}

interface RawSubmissionJoinedRow {
  id: string;
  project_id: string;
  submitted_revision: number;
  submitted_by_user_id: string;
  submitted_by_name: string;
  submitted_at: string;
  customer_notes: string;
  review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
  feedback_json: string;
  project_org_id: string;
  project_style_code: string;
  project_name: string;
  project_category_id: string;
  meta_submission_sequence: number | null;
  meta_submission_state: string | null;
  meta_factory_approval_status: string | null;
  meta_factory_approval_evidence_json: string | null;
  meta_title: string | null;
  meta_development_questions: string | null;
  meta_requested_review_areas_json: string | null;
  meta_previous_submission_id: string | null;
  meta_superseded_by_submission_id: string | null;
  meta_assigned_reviewer_user_id: string | null;
  meta_assigned_reviewer_name: string | null;
  meta_assigned_at: string | null;
  meta_snapshot_sha256_hex: string | null;
  meta_drawings_sha256_hex: string | null;
  meta_submitted_pdf_r2_key: string | null;
  meta_submitted_pdf_sha256_hex: string | null;
  meta_submitted_pdf_size_bytes: number | null;
  meta_submitted_pdf_page_count: number | null;
  meta_submitted_pdf_status_label: string | null;
  meta_validation_warnings_count: number | null;
  meta_validation_errors_count: number | null;
  meta_state_version: number | null;
  meta_withdrawn_at: string | null;
  meta_withdrawn_by_user_id: string | null;
  meta_withdrawal_reason: string | null;
  meta_retention_policy_state: string | null;
  meta_updated_at: string | null;
  org_name_lookup: string | null;
  frozen_assets_count: number | null;
  open_feedback_count: number | null;
  total_feedback_count: number | null;
  latest_decision_type: string | null;
  latest_decision_at: string | null;
  latest_decision_by_name: string | null;
}

const SUBMISSION_SUMMARY_SELECT_SQL = `
  SELECT
    s.id,
    s.project_id,
    s.submitted_revision,
    s.submitted_by_user_id,
    s.submitted_by_name,
    s.submitted_at,
    s.customer_notes,
    s.review_status,
    s.feedback_json,
    p.organization_id AS project_org_id,
    COALESCE(m.style_code, json_extract(s.immutable_payload_json, '$.style.styleCode'), p.style_code) AS project_style_code,
    COALESCE(m.style_name, json_extract(s.immutable_payload_json, '$.style.styleName'), p.style_name) AS project_name,
    COALESCE(m.category_id, json_extract(s.immutable_payload_json, '$.style.categoryId'), p.category_id) AS project_category_id,
    m.submission_sequence AS meta_submission_sequence,
    m.submission_state AS meta_submission_state,
    m.factory_approval_status AS meta_factory_approval_status,
    m.factory_approval_evidence_json AS meta_factory_approval_evidence_json,
    m.title AS meta_title,
    m.development_questions AS meta_development_questions,
    m.requested_review_areas_json AS meta_requested_review_areas_json,
    m.previous_submission_id AS meta_previous_submission_id,
    m.superseded_by_submission_id AS meta_superseded_by_submission_id,
    m.assigned_reviewer_user_id AS meta_assigned_reviewer_user_id,
    m.assigned_reviewer_name AS meta_assigned_reviewer_name,
    m.assigned_at AS meta_assigned_at,
    m.snapshot_sha256_hex AS meta_snapshot_sha256_hex,
    m.drawings_sha256_hex AS meta_drawings_sha256_hex,
    m.submitted_pdf_r2_key AS meta_submitted_pdf_r2_key,
    m.submitted_pdf_sha256_hex AS meta_submitted_pdf_sha256_hex,
    m.submitted_pdf_size_bytes AS meta_submitted_pdf_size_bytes,
    m.submitted_pdf_page_count AS meta_submitted_pdf_page_count,
    m.submitted_pdf_status_label AS meta_submitted_pdf_status_label,
    m.validation_warnings_count AS meta_validation_warnings_count,
    m.validation_errors_count AS meta_validation_errors_count,
    m.state_version AS meta_state_version,
    m.withdrawn_at AS meta_withdrawn_at,
    m.withdrawn_by_user_id AS meta_withdrawn_by_user_id,
    m.withdrawal_reason AS meta_withdrawal_reason,
    m.retention_policy_state AS meta_retention_policy_state,
    m.updated_at AS meta_updated_at,
    (SELECT u.organization_name FROM users u WHERE u.organization_id = p.organization_id LIMIT 1) AS org_name_lookup,
    (SELECT COUNT(*) FROM submission_frozen_assets fa WHERE fa.submission_id = s.id) AS frozen_assets_count,
    (SELECT COUNT(*) FROM submission_feedback_items fi WHERE fi.submission_id = s.id AND fi.status IN ('open', 'customer_addressed')) AS open_feedback_count,
    (SELECT COUNT(*) FROM submission_feedback_items fi WHERE fi.submission_id = s.id) AS total_feedback_count,
    (SELECT d.decision FROM submission_review_decisions d WHERE d.submission_id = s.id ORDER BY d.created_at DESC LIMIT 1) AS latest_decision_type,
    (SELECT d.created_at FROM submission_review_decisions d WHERE d.submission_id = s.id ORDER BY d.created_at DESC LIMIT 1) AS latest_decision_at,
    (SELECT d.reviewer_name FROM submission_review_decisions d WHERE d.submission_id = s.id ORDER BY d.created_at DESC LIMIT 1) AS latest_decision_by_name
  FROM submissions s
  INNER JOIN projects p ON p.id = s.project_id
  LEFT JOIN submission_records_meta m ON m.submission_id = s.id
`;

const EFFECTIVE_SUBMISSION_STATE_SQL = `
  COALESCE(
    NULLIF(m.submission_state, ''),
    CASE s.review_status
      WHEN 'accepted' THEN 'staff_accepted'
      WHEN 'revision_requested' THEN 'revision_requested'
      ELSE 'submitted_awaiting_review'
    END
  )
`;

const EFFECTIVE_UPDATED_AT_SQL = `COALESCE(NULLIF(m.updated_at, ''), s.submitted_at)`;

const EFFECTIVE_TITLE_SQL = `
  COALESCE(
    NULLIF(m.title, ''),
    'Submission #' || COALESCE(m.submission_sequence, 1) || ' — Rev ' || s.submitted_revision
  )
`;

export const REVIEW_QUEUE_STATE_FACETS_SQL = `
  SELECT
    ${EFFECTIVE_SUBMISSION_STATE_SQL} AS submission_state,
    COUNT(*) AS cnt
  FROM submissions s
  INNER JOIN projects p ON p.id = s.project_id
  LEFT JOIN submission_records_meta m ON m.submission_id = s.id
  GROUP BY 1
`;

export const REVIEW_QUEUE_ORG_FACETS_SQL = `
  SELECT
    g.organization_id AS organization_id,
    (SELECT u.organization_name FROM users u WHERE u.organization_id = g.organization_id LIMIT 1) AS org_name_lookup,
    g.cnt AS cnt
  FROM (
    SELECT
      p.organization_id AS organization_id,
      COUNT(*) AS cnt
    FROM submissions s
    INNER JOIN projects p ON p.id = s.project_id
    GROUP BY p.organization_id
  ) g
`;

function resolveOrganizationName(orgId: string, orgNameLookup: string | null): string {
  return (
    orgNameLookup ||
    (orgId === 'org_customer_alpha'
      ? 'Atelier Nord Athletics'
      : orgId === 'org_customer_beta'
        ? 'Vertex Track Club'
        : orgId)
  );
}

export function buildStaffReviewQueueSql(params: {
  filter: StaffQueueFilter;
  actorUserId: string;
  matchingOrgIds: string[];
  limit: number;
  offset: number;
}): {
  countSql: string;
  countParams: Array<string | number | null>;
  pageSql: string;
  pageParams: Array<string | number | null>;
} {
  const { filter, actorUserId, matchingOrgIds, limit, offset } = params;
  const conditions: string[] = [];
  const whereParams: Array<string | number | null> = [];

  if (filter.state === 'active_queue') {
    conditions.push(
      `(m.submission_state IN ('submitted_awaiting_review', 'in_technical_review')
        OR ((m.submission_state IS NULL OR m.submission_state = '')
            AND s.review_status NOT IN ('accepted', 'revision_requested')))`,
    );
  } else if (filter.state === 'submitted_awaiting_review') {
    conditions.push(
      `(m.submission_state = 'submitted_awaiting_review'
        OR ((m.submission_state IS NULL OR m.submission_state = '')
            AND s.review_status NOT IN ('accepted', 'revision_requested')))`,
    );
  } else if (filter.state === 'staff_accepted') {
    conditions.push(
      `(m.submission_state = 'staff_accepted'
        OR ((m.submission_state IS NULL OR m.submission_state = '')
            AND s.review_status = 'accepted'))`,
    );
  } else if (filter.state === 'revision_requested') {
    conditions.push(
      `(m.submission_state = 'revision_requested'
        OR ((m.submission_state IS NULL OR m.submission_state = '')
            AND s.review_status = 'revision_requested'))`,
    );
  } else if (filter.state !== 'all') {
    conditions.push('m.submission_state = ?');
    whereParams.push(filter.state);
  }

  if (filter.organizationId && filter.organizationId !== 'all') {
    conditions.push('p.organization_id = ?');
    whereParams.push(filter.organizationId);
  }

  if (filter.categoryId && filter.categoryId !== 'all') {
    conditions.push('COALESCE(m.category_id, p.category_id) = ?');
    whereParams.push(filter.categoryId);
  }

  if (filter.assignment === 'unassigned') {
    conditions.push("(m.assigned_reviewer_user_id IS NULL OR m.assigned_reviewer_user_id = '')");
  } else if (filter.assignment === 'assigned_to_me') {
    conditions.push('m.assigned_reviewer_user_id = ?');
    whereParams.push(actorUserId);
  }

  const trimmedSearch = filter.search?.trim() ?? '';
  if (trimmedSearch.length > 0) {
    const q = trimmedSearch.toLowerCase();
    const searchClauses = [
      "INSTR(LOWER(COALESCE(m.style_code, p.style_code, '')), ?) > 0",
      "INSTR(LOWER(COALESCE(m.style_name, p.style_name, '')), ?) > 0",
      "INSTR(LOWER(COALESCE(s.submitted_by_name, '')), ?) > 0",
      `INSTR(LOWER(${EFFECTIVE_TITLE_SQL}), ?) > 0`,
      'INSTR(LOWER(s.id), ?) > 0',
    ];
    whereParams.push(q, q, q, q, q);

    if (matchingOrgIds.length > 0) {
      const placeholders = matchingOrgIds.map(() => '?').join(', ');
      searchClauses.push(`p.organization_id IN (${placeholders})`);
      whereParams.push(...matchingOrgIds);
    }

    conditions.push(`(${searchClauses.join(' OR ')})`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countSql = `
    SELECT COUNT(*) AS total_count
    FROM submissions s
    INNER JOIN projects p ON p.id = s.project_id
    LEFT JOIN submission_records_meta m ON m.submission_id = s.id
    ${whereClause}
  `;

  let extraSortSelect = '';
  let innerOrderBy = '';
  let outerOrderBy = '';

  if (filter.sortBy === 'submitted_desc') {
    extraSortSelect = ', s.submitted_at AS _sort_submitted_at';
    innerOrderBy = 's.submitted_at DESC, s.id ASC';
    outerOrderBy = 'pi._sort_submitted_at DESC, pi.id ASC';
  } else if (filter.sortBy === 'submitted_asc') {
    extraSortSelect = ', s.submitted_at AS _sort_submitted_at';
    innerOrderBy = 's.submitted_at ASC, s.id DESC';
    outerOrderBy = 'pi._sort_submitted_at ASC, pi.id DESC';
  } else if (filter.sortBy === 'updated_desc') {
    extraSortSelect = `, ${EFFECTIVE_UPDATED_AT_SQL} AS _sort_updated_at`;
    innerOrderBy = '_sort_updated_at DESC, s.id ASC';
    outerOrderBy = 'pi._sort_updated_at DESC, pi.id ASC';
  } else {
    extraSortSelect = `,
      s.submitted_at AS _sort_submitted_at,
      CASE
        WHEN ${EFFECTIVE_SUBMISSION_STATE_SQL} = 'submitted_awaiting_review'
          AND m.previous_submission_id IS NOT NULL
          AND m.previous_submission_id != '' THEN 1
        WHEN ${EFFECTIVE_SUBMISSION_STATE_SQL} = 'submitted_awaiting_review' THEN 2
        WHEN ${EFFECTIVE_SUBMISSION_STATE_SQL} = 'in_technical_review' THEN 3
        WHEN ${EFFECTIVE_SUBMISSION_STATE_SQL} = 'revision_requested' THEN 4
        ELSE 5
      END AS _sort_tier,
      CASE
        WHEN ${EFFECTIVE_SUBMISSION_STATE_SQL} = 'submitted_awaiting_review' THEN s.submitted_at
        WHEN ${EFFECTIVE_SUBMISSION_STATE_SQL} = 'in_technical_review' THEN ${EFFECTIVE_UPDATED_AT_SQL}
        ELSE NULL
      END AS _sort_asc_ts,
      CASE
        WHEN ${EFFECTIVE_SUBMISSION_STATE_SQL} = 'revision_requested' THEN ${EFFECTIVE_UPDATED_AT_SQL}
        WHEN ${EFFECTIVE_SUBMISSION_STATE_SQL} NOT IN ('submitted_awaiting_review', 'in_technical_review') THEN s.submitted_at
        ELSE NULL
      END AS _sort_desc_ts`;
    innerOrderBy = '_sort_tier ASC, _sort_asc_ts ASC, _sort_desc_ts DESC, s.submitted_at DESC, s.id ASC';
    outerOrderBy =
      'pi._sort_tier ASC, pi._sort_asc_ts ASC, pi._sort_desc_ts DESC, pi._sort_submitted_at DESC, pi.id ASC';
  }

  const pageSql = `
    WITH page_ids AS MATERIALIZED (
      SELECT
        s.id${extraSortSelect}
      FROM submissions s
      INNER JOIN projects p ON p.id = s.project_id
      LEFT JOIN submission_records_meta m ON m.submission_id = s.id
      ${whereClause}
      ORDER BY ${innerOrderBy}
      LIMIT ? OFFSET ?
    ),
    frozen_counts AS (
      SELECT
        fa.submission_id,
        COUNT(*) AS frozen_assets_count
      FROM submission_frozen_assets fa
      WHERE fa.submission_id IN (SELECT id FROM page_ids)
      GROUP BY fa.submission_id
    ),
    feedback_counts AS (
      SELECT
        fi.submission_id,
        SUM(CASE WHEN fi.status IN ('open', 'customer_addressed') THEN 1 ELSE 0 END) AS open_feedback_count,
        COUNT(*) AS total_feedback_count
      FROM submission_feedback_items fi
      WHERE fi.submission_id IN (SELECT id FROM page_ids)
      GROUP BY fi.submission_id
    ),
    latest_decisions AS (
      SELECT
        submission_id,
        decision AS latest_decision_type,
        created_at AS latest_decision_at,
        reviewer_name AS latest_decision_by_name
      FROM (
        SELECT
          d.submission_id,
          d.decision,
          d.created_at,
          d.reviewer_name,
          ROW_NUMBER() OVER (
            PARTITION BY d.submission_id
            ORDER BY d.created_at DESC, d.id DESC
          ) AS rn
        FROM submission_review_decisions d
        WHERE d.submission_id IN (SELECT id FROM page_ids)
      )
      WHERE rn = 1
    )
    SELECT
      s.id,
      s.project_id,
      s.submitted_revision,
      s.submitted_by_user_id,
      s.submitted_by_name,
      s.submitted_at,
      s.customer_notes,
      s.review_status,
      s.feedback_json,
      p.organization_id AS project_org_id,
      COALESCE(m.style_code, p.style_code) AS project_style_code,
      COALESCE(m.style_name, p.style_name) AS project_name,
      COALESCE(m.category_id, p.category_id) AS project_category_id,
      m.submission_sequence AS meta_submission_sequence,
      m.submission_state AS meta_submission_state,
      m.factory_approval_status AS meta_factory_approval_status,
      m.factory_approval_evidence_json AS meta_factory_approval_evidence_json,
      m.title AS meta_title,
      m.development_questions AS meta_development_questions,
      m.requested_review_areas_json AS meta_requested_review_areas_json,
      m.previous_submission_id AS meta_previous_submission_id,
      m.superseded_by_submission_id AS meta_superseded_by_submission_id,
      m.assigned_reviewer_user_id AS meta_assigned_reviewer_user_id,
      m.assigned_reviewer_name AS meta_assigned_reviewer_name,
      m.assigned_at AS meta_assigned_at,
      m.snapshot_sha256_hex AS meta_snapshot_sha256_hex,
      m.drawings_sha256_hex AS meta_drawings_sha256_hex,
      m.submitted_pdf_r2_key AS meta_submitted_pdf_r2_key,
      m.submitted_pdf_sha256_hex AS meta_submitted_pdf_sha256_hex,
      m.submitted_pdf_size_bytes AS meta_submitted_pdf_size_bytes,
      m.submitted_pdf_page_count AS meta_submitted_pdf_page_count,
      m.submitted_pdf_status_label AS meta_submitted_pdf_status_label,
      m.validation_warnings_count AS meta_validation_warnings_count,
      m.validation_errors_count AS meta_validation_errors_count,
      m.state_version AS meta_state_version,
      m.withdrawn_at AS meta_withdrawn_at,
      m.withdrawn_by_user_id AS meta_withdrawn_by_user_id,
      m.withdrawal_reason AS meta_withdrawal_reason,
      m.retention_policy_state AS meta_retention_policy_state,
      m.updated_at AS meta_updated_at,
      COALESCE(fc.frozen_assets_count, 0) AS frozen_assets_count,
      COALESCE(fbc.open_feedback_count, 0) AS open_feedback_count,
      COALESCE(fbc.total_feedback_count, 0) AS total_feedback_count,
      ld.latest_decision_type,
      ld.latest_decision_at,
      ld.latest_decision_by_name
    FROM page_ids pi
    INNER JOIN submissions s ON s.id = pi.id
    INNER JOIN projects p ON p.id = s.project_id
    LEFT JOIN submission_records_meta m ON m.submission_id = s.id
    LEFT JOIN frozen_counts fc ON fc.submission_id = pi.id
    LEFT JOIN feedback_counts fbc ON fbc.submission_id = pi.id
    LEFT JOIN latest_decisions ld ON ld.submission_id = pi.id
    ORDER BY ${outerOrderBy}
  `;

  return {
    countSql,
    countParams: whereParams,
    pageSql,
    pageParams: [...whereParams, limit, offset],
  };
}

function mapLegacyStatusToWorkflowState(
  reviewStatus: 'pending_staff_review' | 'accepted' | 'revision_requested',
): SubmissionWorkflowState {
  switch (reviewStatus) {
    case 'accepted':
      return 'staff_accepted';
    case 'revision_requested':
      return 'revision_requested';
    default:
      return 'submitted_awaiting_review';
  }
}

function hydrateSummaryRow(row: RawSubmissionJoinedRow): EnrichedSubmissionSummary {
  const workflowState: SubmissionWorkflowState = row.meta_submission_state
    ? (row.meta_submission_state as SubmissionWorkflowState)
    : mapLegacyStatusToWorkflowState(row.review_status);

  const factoryApprovalStatus: FactoryApprovalStatus =
    row.meta_factory_approval_status === 'factory_approved' ? 'factory_approved' : 'not_approved';

  let parsedAreas: string[] = [];
  if (row.meta_requested_review_areas_json) {
    try {
      const parsed = JSON.parse(row.meta_requested_review_areas_json);
      if (Array.isArray(parsed)) parsedAreas = parsed.map(String);
    } catch {
      parsedAreas = [];
    }
  }

  let parsedFactoryEvidence = null;
  if (row.meta_factory_approval_evidence_json) {
    try {
      parsedFactoryEvidence = JSON.parse(row.meta_factory_approval_evidence_json);
    } catch {
      parsedFactoryEvidence = null;
    }
  }

  const orgName = resolveOrganizationName(row.project_org_id, row.org_name_lookup);

  const summary: EnrichedSubmissionSummary = {
    id: row.id,
    projectId: row.project_id,
    organizationId: row.project_org_id,
    organizationName: orgName,
    styleCode: row.project_style_code || '',
    styleName: row.project_name || '',
    categoryId: row.project_category_id as ProductCategoryId,
    submissionSequence: row.meta_submission_sequence ?? 1,
    submittedRevision: row.submitted_revision,
    submittedRevisionLabel: `Rev ${row.submitted_revision}`,
    submittedByUserId: row.submitted_by_user_id,
    submittedByName: row.submitted_by_name,
    submittedAt: row.submitted_at,
    title: row.meta_title || `Submission #${row.meta_submission_sequence ?? 1} — Rev ${row.submitted_revision}`,
    customerNotes: row.customer_notes || '',
    developmentQuestions: row.meta_development_questions || '',
    requestedReviewAreas: parsedAreas,
    submissionState: workflowState,
    reviewStatus: row.review_status,
    factoryApprovalStatus,
    factoryApprovalEvidence: parsedFactoryEvidence,
    previousSubmissionId: row.meta_previous_submission_id ?? null,
    supersededBySubmissionId: row.meta_superseded_by_submission_id ?? null,
    assignedReviewerUserId: row.meta_assigned_reviewer_user_id ?? null,
    assignedReviewerName: row.meta_assigned_reviewer_name ?? null,
    assignedAt: row.meta_assigned_at ?? null,
    snapshotSha256Hex: row.meta_snapshot_sha256_hex || sha256Hex(row.id),
    drawingsSha256Hex: row.meta_drawings_sha256_hex || sha256Hex(`${row.id}:drawings`),
    submittedPdfAvailable: Boolean(row.meta_submitted_pdf_r2_key && row.meta_submitted_pdf_sha256_hex),
    submittedPdfSha256Hex: row.meta_submitted_pdf_sha256_hex ?? null,
    submittedPdfSizeBytes: row.meta_submitted_pdf_size_bytes ?? null,
    submittedPdfPageCount: row.meta_submitted_pdf_page_count ?? null,
    submittedPdfStatusLabel: row.meta_submitted_pdf_status_label ?? null,
    validationWarningsCount: row.meta_validation_warnings_count ?? 0,
    validationErrorsCount: row.meta_validation_errors_count ?? 0,
    frozenAssetsCount: Number(row.frozen_assets_count ?? 0),
    openFeedbackCount: Number(row.open_feedback_count ?? 0),
    totalFeedbackCount: Number(row.total_feedback_count ?? 0),
    latestDecisionType: (row.latest_decision_type as EnrichedSubmissionSummary['latestDecisionType']) ?? null,
    latestDecisionAt: row.latest_decision_at ?? null,
    latestDecisionByName: row.latest_decision_by_name ?? null,
    stateVersion: row.meta_state_version ?? 1,
    withdrawnAt: row.meta_withdrawn_at ?? null,
    withdrawnByUserId: row.meta_withdrawn_by_user_id ?? null,
    withdrawalReason: row.meta_withdrawal_reason ?? null,
    retentionPolicyState:
      (row.meta_retention_policy_state as EnrichedSubmissionSummary['retentionPolicyState']) ?? 'retained_immutable',
    updatedAt: row.meta_updated_at || row.submitted_at,
  };

  summary.queuePriorityRuleReason = computeExplicitQueuePriority(summary).ruleReason;
  return summary;
}

export class SubmissionWorkflowService {
  constructor(
    private readonly store: SqliteTechPackStore,
    private readonly r2Driver: IR2CompatibleObjectStorageDriver,
    private readonly accountService: AccountSessionService,
  ) {}

  private assertActiveActor(actor: ActorIdentity): void {
    if (!actor?.userId || !actor.organizationId) {
      throw new AuthorizationError('Authentication required.');
    }
    if (actor.accountStatus && actor.accountStatus !== 'active') {
      throw new AuthorizationError('Account is suspended or inactive.');
    }
  }

  private async ensureMetaRowExistsForLegacySubmission(submissionId: string): Promise<void> {
    const existing = await this.store.driver
      .prepare('SELECT submission_id FROM submission_records_meta WHERE submission_id = ?')
      .bind(submissionId)
      .first<{ submission_id: string }>();
    if (existing) return;

    const legacy = await this.store.driver
      .prepare(
        `SELECT s.id, s.project_id, s.submitted_revision, s.submitted_at, s.review_status,
                s.immutable_payload_json, p.organization_id
         FROM submissions s
         INNER JOIN projects p ON p.id = s.project_id
         WHERE s.id = ?`,
      )
      .bind(submissionId)
      .first<{
        id: string;
        project_id: string;
        submitted_revision: number;
        submitted_at: string;
        review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
        immutable_payload_json: string;
        organization_id: string;
      }>();
    if (!legacy) return;

    const seqRow = await this.store.driver
      .prepare(
        `SELECT COUNT(*) AS cnt FROM submissions
         WHERE project_id = ? AND submitted_at <= ?`,
      )
      .bind(legacy.project_id, legacy.submitted_at)
      .first<{ cnt: number }>();

    const parsedProject = migrateProjectSchema(JSON.parse(legacy.immutable_payload_json));
    const validation = validateTechPackProject(parsedProject);
    const snapshotHash = sha256Hex(legacy.immutable_payload_json);
    const drawingsHash = sha256Hex(JSON.stringify(parsedProject.drawings ?? []));
    const mappedState = mapLegacyStatusToWorkflowState(legacy.review_status);

    await this.store.driver
      .prepare(
        `INSERT OR IGNORE INTO submission_records_meta (
          submission_id, project_id, organization_id, submission_sequence,
          submission_state, factory_approval_status, title, development_questions,
          requested_review_areas_json, snapshot_sha256_hex, drawings_sha256_hex,
          validation_warnings_count, validation_errors_count, validation_snapshot_json,
          state_version, commit_stage, retention_policy_state, updated_at,
          style_code, style_name, category_id
        ) VALUES (?, ?, ?, ?, ?, 'not_approved', ?, '', '[]', ?, ?, ?, ?, ?, 1, 'committed', 'retained_immutable', ?, ?, ?, ?)`,
      )
      .bind(
        legacy.id,
        legacy.project_id,
        legacy.organization_id,
        Math.max(1, Number(seqRow?.cnt ?? 1)),
        mappedState,
        `Submission #${Math.max(1, Number(seqRow?.cnt ?? 1))} — Rev ${legacy.submitted_revision}`,
        snapshotHash,
        drawingsHash,
        validation.counts.warnings,
        validation.counts.errors,
        JSON.stringify(validation),
        legacy.submitted_at,
        parsedProject.style?.styleCode ?? null,
        parsedProject.style?.styleName ?? null,
        parsedProject.style?.categoryId ?? null,
      )
      .run();
  }

  private async getSummaryByIdInternal(submissionId: string): Promise<EnrichedSubmissionSummary | null> {
    const row = await this.store.driver
      .prepare(`${SUBMISSION_SUMMARY_SELECT_SQL} WHERE s.id = ?`)
      .bind(submissionId)
      .first<RawSubmissionJoinedRow>();
    return row ? hydrateSummaryRow(row) : null;
  }

  private async listFrozenAssetsInternal(submissionId: string): Promise<SubmissionFrozenAsset[]> {
    const rows = await this.store.driver
      .prepare(
        `SELECT id, submission_id, project_id, organization_id, source_asset_id,
                file_name, sanitized_name, mime_type, size_bytes, sha256_hex,
                immutable_r2_key, asset_category, sharing_scope, preserved_at
         FROM submission_frozen_assets
         WHERE submission_id = ?
         ORDER BY preserved_at ASC, file_name ASC`,
      )
      .bind(submissionId)
      .all<{
        id: string;
        submission_id: string;
        project_id: string;
        organization_id: string;
        source_asset_id: string;
        file_name: string;
        sanitized_name: string;
        mime_type: string;
        size_bytes: number;
        sha256_hex: string;
        immutable_r2_key: string;
        asset_category: SubmissionFrozenAsset['assetCategory'];
        sharing_scope: 'submission_shared';
        preserved_at: string;
      }>();

    return rows.map((r) => ({
      id: r.id,
      submissionId: r.submission_id,
      projectId: r.project_id,
      organizationId: r.organization_id,
      sourceAssetId: r.source_asset_id,
      fileName: r.file_name,
      sanitizedName: r.sanitized_name,
      mimeType: r.mime_type,
      sizeBytes: r.size_bytes,
      sha256Hex: r.sha256_hex,
      immutableR2Key: r.immutable_r2_key,
      assetCategory: r.asset_category,
      sharingScope: 'submission_shared',
      preservedAt: r.preserved_at,
    }));
  }

  private async listDecisionsInternal(submissionId: string): Promise<SubmissionReviewDecisionRecord[]> {
    const rows = await this.store.driver
      .prepare(
        `SELECT id, submission_id, project_id, organization_id, reviewer_user_id,
                reviewer_name, reviewer_role, decision, from_state, to_state,
                rationale, associated_feedback_ids_json, idempotency_key, created_at
         FROM submission_review_decisions
         WHERE submission_id = ?
         ORDER BY created_at DESC`,
      )
      .bind(submissionId)
      .all<{
        id: string;
        submission_id: string;
        project_id: string;
        organization_id: string;
        reviewer_user_id: string;
        reviewer_name: string;
        reviewer_role: SubmissionReviewDecisionRecord['reviewerRole'];
        decision: SubmissionReviewDecisionRecord['decision'];
        from_state: SubmissionWorkflowState;
        to_state: SubmissionWorkflowState;
        rationale: string;
        associated_feedback_ids_json: string;
        idempotency_key: string | null;
        created_at: string;
      }>();

    return rows.map((r) => ({
      id: r.id,
      submissionId: r.submission_id,
      projectId: r.project_id,
      organizationId: r.organization_id,
      reviewerUserId: r.reviewer_user_id,
      reviewerName: r.reviewer_name,
      reviewerRole: r.reviewer_role,
      decision: r.decision,
      fromState: r.from_state,
      toState: r.to_state,
      rationale: r.rationale,
      associatedFeedbackIds: JSON.parse(r.associated_feedback_ids_json || '[]'),
      idempotencyKey: r.idempotency_key,
      createdAt: r.created_at,
    }));
  }

  private async listFeedbackInternal(submissionId: string): Promise<StructuredFeedbackItem[]> {
    const rows = await this.store.driver
      .prepare(
        `SELECT id, submission_id, project_id, organization_id, submitted_revision,
                author_user_id, author_name, author_role, category, priority, section_id,
                entity_type, entity_id, entity_code_or_label, drawing_ref_json,
                description, requested_correction, evidence_asset_ids_json, status,
                customer_response_status, reviewer_verification_status,
                customer_response_text, customer_responded_by_user_id,
                customer_responded_by_name, customer_responded_at,
                resolved_by_user_id, resolved_by_name, resolved_at,
                resolution_history_json, created_at, updated_at
         FROM submission_feedback_items
         WHERE submission_id = ?
         ORDER BY created_at DESC`,
      )
      .bind(submissionId)
      .all<{
        id: string;
        submission_id: string;
        project_id: string;
        organization_id: string;
        submitted_revision: number;
        author_user_id: string;
        author_name: string;
        author_role: StructuredFeedbackItem['authorRole'];
        category: StructuredFeedbackItem['category'];
        priority: StructuredFeedbackItem['priority'];
        section_id: StructuredFeedbackItem['sectionId'];
        entity_type: StructuredFeedbackItem['entityType'];
        entity_id: string | null;
        entity_code_or_label: string;
        drawing_ref_json: string | null;
        description: string;
        requested_correction: string;
        evidence_asset_ids_json: string;
        status: StructuredFeedbackItem['status'];
        customer_response_status: StructuredFeedbackItem['customerResponseStatus'];
        reviewer_verification_status: StructuredFeedbackItem['reviewerVerificationStatus'];
        customer_response_text: string;
        customer_responded_by_user_id: string | null;
        customer_responded_by_name: string | null;
        customer_responded_at: string | null;
        resolved_by_user_id: string | null;
        resolved_by_name: string | null;
        resolved_at: string | null;
        resolution_history_json: string;
        created_at: string;
        updated_at: string;
      }>();

    return rows.map((r) => ({
      id: r.id,
      submissionId: r.submission_id,
      projectId: r.project_id,
      organizationId: r.organization_id,
      submittedRevision: r.submitted_revision,
      authorUserId: r.author_user_id,
      authorName: r.author_name,
      authorRole: r.author_role,
      category: r.category,
      priority: r.priority,
      sectionId: r.section_id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      entityCodeOrLabel: r.entity_code_or_label,
      drawingRef: r.drawing_ref_json ? JSON.parse(r.drawing_ref_json) : null,
      description: r.description,
      requestedCorrection: r.requested_correction,
      evidenceAssetIds: JSON.parse(r.evidence_asset_ids_json || '[]'),
      status: r.status,
      customerResponseStatus: r.customer_response_status,
      reviewerVerificationStatus: r.reviewer_verification_status,
      customerResponseText: r.customer_response_text,
      customerRespondedByUserId: r.customer_responded_by_user_id,
      customerRespondedByName: r.customer_responded_by_name,
      customerRespondedAt: r.customer_responded_at,
      resolvedByUserId: r.resolved_by_user_id,
      resolvedByName: r.resolved_by_name,
      resolvedAt: r.resolved_at,
      resolutionHistory: JSON.parse(r.resolution_history_json || '[]'),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  private async dispatchWorkflowNotification(params: {
    recipientOrganizationId: string;
    recipientRole?: WorkspaceRole | null;
    recipientUserId?: string | null;
    eventType: WorkflowNotificationEventType;
    projectId: string;
    submissionId: string;
    title: string;
    message: string;
    actionUrl: string;
    idempotencyKey: string;
    recipientEmailFallback?: string;
    failHook?: boolean;
  }): Promise<string | null> {
    try {
      if (params.failHook) {
        throw new Error('Simulated notification delivery failure (injected reliability hook).');
      }
      const now = new Date().toISOString();
      const notifId = `ntf_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      await this.store.driver
        .prepare(
          `INSERT OR IGNORE INTO workflow_notifications (
            id, recipient_user_id, recipient_role, recipient_organization_id,
            event_type, project_id, submission_id, title, message, action_url,
            is_read, read_at, idempotency_key, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
        )
        .bind(
          notifId,
          params.recipientUserId ?? null,
          params.recipientRole ?? null,
          params.recipientOrganizationId,
          params.eventType,
          params.projectId,
          params.submissionId,
          params.title.slice(0, 200),
          params.message.slice(0, 600),
          params.actionUrl.slice(0, 300),
          params.idempotencyKey,
          now,
        )
        .run();

      // Capture safe email preview in local dev email outbox (never contains confidential BOM/POM values)
      let targetEmail = params.recipientEmailFallback;
      if (!targetEmail && params.recipientUserId) {
        const u = await this.store.driver
          .prepare('SELECT email FROM users WHERE id = ?')
          .bind(params.recipientUserId)
          .first<{ email: string }>();
        targetEmail = u?.email;
      }
      if (!targetEmail) {
        const orgUser = await this.store.driver
          .prepare(
            `SELECT email FROM users
             WHERE organization_id = ? AND status = 'active'
             ORDER BY created_at ASC LIMIT 1`,
          )
          .bind(params.recipientOrganizationId)
          .first<{ email: string }>();
        targetEmail = orgUser?.email;
      }
      if (!targetEmail) {
        targetEmail =
          params.recipientOrganizationId === 'org_run_apparel_internal'
            ? 'review-queue@wear-run.example'
            : `${params.recipientOrganizationId}@customer-workspace.example`;
      }

      await this.accountService.emailAdapter.sendWorkflowNotificationEmail({
        recipientEmail: targetEmail,
        subject: `[RUN APPAREL Tech Pack Studio] ${params.title}`,
        bodyText: `${params.message} Reference link: ${params.actionUrl} (Confidential BOM/POM values omitted from email preview.)`,
      });
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Notification dispatch encountered an error.';
    }
  }

  private async rollbackStagedR2Keys(keys: string[]): Promise<void> {
    for (const key of keys) {
      try {
        await this.r2Driver.delete(key);
      } catch {
        // Best-effort cleanup of staged objects on failure
      }
    }
  }

  // ============================================================================
  // 1. CREATE IMMUTABLE CUSTOMER SUBMISSION (RELIABLE, ATOMIC, IDEMPOTENT)
  // ============================================================================

  async createSubmission(
    actor: ActorIdentity,
    projectId: string,
    rawInput: CreateSubmissionRequestInput,
    hooks?: SubmissionFailureInjectionHooks,
  ): Promise<CreateSubmissionResult> {
    this.assertActiveActor(actor);
    const input = CreateSubmissionRequestSchema.parse(rawInput ?? {});

    if (!input.confirmedByUser) {
      throw new Error('Explicit user confirmation is required before sharing an immutable snapshot with RUN APPAREL.');
    }

    // 1. Load live project row & enforce strict customer ownership
    const projectRow = await this.store.driver
      .prepare('SELECT id, organization_id, payload_json, updated_at FROM projects WHERE id = ?')
      .bind(projectId)
      .first<{
        id: string;
        organization_id: string;
        payload_json: string;
        updated_at: string;
      }>();

    if (!projectRow) {
      throw new NotFoundError(`Project "${projectId}" not found.`);
    }

    const project = migrateProjectSchema(JSON.parse(projectRow.payload_json));
    if (!identityAccessService.canSubmitProject(actor, project)) {
      await this.store.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        targetProjectId: projectId,
        summary: `Rejected unauthorized submission attempt on ${project.style.styleCode} by ${actor.userId} (${actor.role})`,
        metadata: { projectOrgId: project.organizationId },
      });
      throw new AuthorizationError(
        'Only the owning Customer organization can formally submit a project snapshot to RUN APPAREL.',
      );
    }

    // 2. Idempotency replay check (Prompt 09 §20)
    if (input.idempotencyKey) {
      const existingMeta = await this.store.driver
        .prepare(
          `SELECT submission_id FROM submission_records_meta
           WHERE project_id = ? AND idempotency_key = ?`,
        )
        .bind(projectId, input.idempotencyKey)
        .first<{ submission_id: string }>();

      if (existingMeta) {
        const existingSummary = await this.getSummaryByIdInternal(existingMeta.submission_id);
        if (existingSummary) {
          const frozenAssets = await this.listFrozenAssetsInternal(existingSummary.id);
          await this.store.recordEvent({
            actorUserId: actor.userId,
            actorRole: actor.role,
            organizationId: actor.organizationId,
            action: 'submission.idempotent_replay',
            targetProjectId: projectId,
            summary: `Idempotent replay matched existing Submission #${existingSummary.submissionSequence} (${existingSummary.id})`,
            metadata: {
              submissionId: existingSummary.id,
              idempotencyKey: input.idempotencyKey,
            },
          });
          return {
            submission: existingSummary,
            frozenAssets,
            idempotentReplay: true,
            supersededSubmissionIds: [],
            notificationWarning: null,
          };
        }
      }
    }

    // 3. Optimistic concurrency check against live draft revision & updatedAt (Prompt 09 §20)
    if (typeof input.expectedRevision === 'number' && input.expectedRevision !== project.revisionNumber) {
      throw new OptimisticConcurrencyError(
        `Project revision changed from Rev ${input.expectedRevision} to Rev ${project.revisionNumber} before submission. Reload and confirm the latest revision.`,
      );
    }
    if (input.expectedUpdatedAt && input.expectedUpdatedAt !== project.updatedAt) {
      throw new OptimisticConcurrencyError(
        `Project working draft was modified concurrently (expected updatedAt ${input.expectedUpdatedAt}, current ${project.updatedAt}). Review the updated draft before submitting.`,
      );
    }

    // 4. Determine next submission sequence & prior active submissions to supersede
    const seqRow = await this.store.driver
      .prepare(
        `SELECT COALESCE(MAX(submission_sequence), 0) AS max_seq
         FROM submission_records_meta WHERE project_id = ?`,
      )
      .bind(projectId)
      .first<{ max_seq: number }>();
    const legacyCountRow = await this.store.driver
      .prepare('SELECT COUNT(*) AS cnt FROM submissions WHERE project_id = ?')
      .bind(projectId)
      .first<{ cnt: number }>();

    const nextSequence = Math.max(Number(seqRow?.max_seq ?? 0), Number(legacyCountRow?.cnt ?? 0)) + 1;

    const priorActiveRows = await this.store.driver
      .prepare(
        `SELECT m.submission_id, m.submission_state, m.state_version
         FROM submission_records_meta m
         WHERE m.project_id = ?
           AND m.submission_state IN ('submitted_awaiting_review', 'in_technical_review', 'revision_requested')
         ORDER BY m.submission_sequence DESC`,
      )
      .bind(projectId)
      .all<{
        submission_id: string;
        submission_state: SubmissionWorkflowState;
        state_version: number;
      }>();

    // Determine explicit previousSubmissionId (either requested or most recent submission)
    let resolvedPreviousSubmissionId: string | null = input.previousSubmissionId || null;
    if (resolvedPreviousSubmissionId) {
      const prevCheck = await this.store.driver
        .prepare('SELECT id FROM submissions WHERE id = ? AND project_id = ?')
        .bind(resolvedPreviousSubmissionId, projectId)
        .first<{ id: string }>();
      if (!prevCheck) {
        throw new NotFoundError(
          `Previous submission reference "${resolvedPreviousSubmissionId}" does not belong to this project.`,
        );
      }
    } else if (input.previousSubmissionId !== null) {
      const latestSubRow = await this.store.driver
        .prepare('SELECT id FROM submissions WHERE project_id = ? ORDER BY submitted_at DESC LIMIT 1')
        .bind(projectId)
        .first<{ id: string }>();
      resolvedPreviousSubmissionId = latestSubRow?.id ?? null;
    }

    // 5. Evaluate validation report (warnings disclosed, never falsely blocked)
    const validationReport = validateTechPackProject(project);
    const outdatedGrading = validationReport.findings.find((finding) => finding.ruleId === 'VAL-GRD-006');
    if (outdatedGrading) {
      throw new InvalidWorkflowTransitionError(
        `${outdatedGrading.detail} ${outdatedGrading.remediationHint}`,
        'OUTDATED_GRADING',
      );
    }
    const now = new Date().toISOString();
    const submissionId = `sub_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const submissionTitle =
      input.title.trim() || `${project.style.styleCode} — Submission #${nextSequence} (Rev ${project.revisionNumber})`;

    // Snapshot payload freezes the exact project revision as submitted
    const frozenProjectSnapshot: TechPackProject = {
      ...project,
      lifecycleState: 'submitted',
    };
    const immutablePayloadJson = JSON.stringify(frozenProjectSnapshot);
    const snapshotSha256Hex = sha256Hex(immutablePayloadJson);
    const drawingsSha256Hex = sha256Hex(JSON.stringify(frozenProjectSnapshot.drawings ?? []));

    const stagedR2Keys: string[] = [];

    try {
      // 6. Stage immutable frozen asset copies for submission-shared assets ONLY (Prompt 09 §9)
      const allProjectAssets = await this.store.driver
        .prepare(
          `SELECT id, project_id, organization_id, file_name, sanitized_name,
                  mime_type, size_bytes, sha256_hex, r2_object_key,
                  asset_category, is_submission_shared, deleted_at
           FROM project_assets
           WHERE project_id = ? AND deleted_at IS NULL
           ORDER BY created_at ASC`,
        )
        .bind(projectId)
        .all<{
          id: string;
          project_id: string;
          organization_id: string;
          file_name: string;
          sanitized_name: string;
          mime_type: string;
          size_bytes: number;
          sha256_hex: string;
          r2_object_key: string;
          asset_category: SubmissionFrozenAsset['assetCategory'];
          is_submission_shared: number;
          deleted_at: string | null;
        }>();

      let assetsToFreeze = allProjectAssets.filter((a) => a.is_submission_shared === 1);
      if (Array.isArray(input.selectedAssetIds)) {
        const requestedSet = new Set(input.selectedAssetIds);
        // Verify none of the selected assets are private or foreign
        for (const requestedId of requestedSet) {
          const match = allProjectAssets.find((a) => a.id === requestedId);
          if (!match) {
            throw new AuthorizationError(`Asset "${requestedId}" does not belong to this project or has been deleted.`);
          }
          if (match.is_submission_shared !== 1) {
            throw new AuthorizationError(
              `Asset "${match.file_name}" is marked private and cannot be included in a submission without enabling submission sharing first.`,
            );
          }
        }
        assetsToFreeze = assetsToFreeze.filter((a) => requestedSet.has(a.id));
      }

      const frozenAssetsToInsert: SubmissionFrozenAsset[] = [];
      for (const srcAsset of assetsToFreeze) {
        const fetched = await this.r2Driver.get(srcAsset.r2_object_key);
        if (!fetched) {
          throw new Error(
            `Submission aborted: shared attachment "${srcAsset.file_name}" binary object is missing in storage.`,
          );
        }
        const verifiedSha = sha256Hex(fetched.body);
        const safeName = sanitizeSegment(srcAsset.sanitized_name || srcAsset.file_name, 90);
        const frozenKey = validateSafeStorageObjectKey(
          `orgs/${sanitizeSegment(project.organizationId, 60)}/projects/${sanitizeSegment(
            projectId,
            60,
          )}/submissions/${sanitizeSegment(submissionId, 60)}/assets/${sanitizeSegment(
            srcAsset.id,
            50,
          )}_${verifiedSha.slice(0, 8)}_${safeName}`,
        );

        await this.r2Driver.put(frozenKey, fetched.body, {
          contentType: srcAsset.mime_type,
          customMetadata: {
            submissionId,
            sourceAssetId: srcAsset.id,
            sha256Hex: verifiedSha,
            immutable: 'true',
          },
        });
        stagedR2Keys.push(frozenKey);

        frozenAssetsToInsert.push({
          id: `sfa_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
          submissionId,
          projectId,
          organizationId: project.organizationId,
          sourceAssetId: srcAsset.id,
          fileName: srcAsset.file_name,
          sanitizedName: safeName,
          mimeType: srcAsset.mime_type,
          sizeBytes: fetched.body.byteLength,
          sha256Hex: verifiedSha,
          immutableR2Key: frozenKey,
          assetCategory: srcAsset.asset_category || 'other_attachment',
          sharingScope: 'submission_shared',
          preservedAt: now,
        });
      }

      if (hooks?.failAfterAssetStage) {
        throw new Error('Simulated failure after frozen asset preservation stage.');
      }

      // Stage the submitted pack files from the same frozen content and print settings.
      const pdfConfig: PdfDocumentConfiguration =
        input.pdfConfiguration ?? createDefaultPdfConfigurationForPreset('compact_sample_room');
      pdfConfig.showSupplierNames ??= await this.store.supplierNamesShownByDefault(project.organizationId);
      const revisions = await this.store.listRevisionMetadata(actor, projectId);
      const submissionRecord: ExportSubmissionMetadata = {
        id: submissionId,
        projectId,
        submittedRevision: project.revisionNumber,
        submittedByUserId: actor.userId,
        submittedByName: actor.displayName,
        submittedAt: now,
        customerNotes: input.customerNotes,
        reviewStatus: 'pending_staff_review',
        feedbackEntries: [],
      };
      const captured = captureConsistentExportSource({
        project: frozenProjectSnapshot,
        revisions,
        submissions: [submissionRecord],
        sourceType: 'submitted_snapshot',
        sourceReferenceId: submissionId,
        submissionSequence: nextSequence,
        explicitSubmissionState: 'submitted_awaiting_review',
        useProvidedProject: true,
      });
      captured.capturedAt = now;
      const actorLabel = `${actor.displayName} (Submitted Snapshot #${nextSequence})`;
      const submissionStoragePath = `orgs/${sanitizeSegment(project.organizationId, 60)}/projects/${sanitizeSegment(projectId, 60)}/submissions/${sanitizeSegment(submissionId, 60)}`;
      let readingLayout: PdfDocumentLayoutModel | undefined;

      let submittedPdfR2Key: string | null = null;
      let submittedPdfSha256Hex: string | null = null;
      let submittedPdfSizeBytes: number | null = null;
      let submittedPdfPageCount: number | null = null;
      let submittedPdfStatusLabel: string | null = null;
      let submittedPdfWarningsCount = 0;

      if (input.includeSubmissionPdf) {
        if (hooks?.failPdfGeneration) {
          throw new Error('Simulated submission PDF generation failure.');
        }

        const rendered = await renderTechPackPdfDocument(captured, pdfConfig, actorLabel);
        readingLayout = rendered.layoutModel;
        submittedPdfR2Key = validateSafeStorageObjectKey(`${submissionStoragePath}/submitted_snapshot.pdf`);

        await this.r2Driver.put(submittedPdfR2Key, rendered.pdfBytes, {
          contentType: 'application/pdf',
          customMetadata: {
            submissionId,
            sha256Hex: rendered.fileSha256Hex,
            documentStatusLabel: captured.documentStatusLabel,
            immutable: 'true',
          },
        });
        stagedR2Keys.push(submittedPdfR2Key);

        submittedPdfSha256Hex = rendered.fileSha256Hex;
        submittedPdfSizeBytes = rendered.fileSizeBytes;
        submittedPdfPageCount = rendered.pageCount;
        submittedPdfStatusLabel = captured.documentStatusLabel;
        submittedPdfWarningsCount = rendered.layoutModel.warnings.length;
      }

      readingLayout ??= buildTypedDocumentLayoutModel(captured, pdfConfig, actorLabel);
      const readingCopyKey = validateSafeStorageObjectKey(`${submissionStoragePath}/reading_copy.html`);
      const readingCopy = Buffer.from(
        buildPdfReadingCopy(readingLayout, pdfConfig.includeTableOfContents, pdfConfig.eastAsianLocale),
      );
      const readingCopyHash = sha256Hex(readingCopy);
      await this.r2Driver.put(readingCopyKey, readingCopy, { contentType: 'text/html; charset=utf-8' });
      stagedR2Keys.push(readingCopyKey);

      // 8. Build atomic database batch commit (Prompt 09 §20)
      const batchStmts: ID1PreparedStatement[] = [];

      // 8a. Ensure revision snapshot exists for current revision number
      const existingRev = await this.store.driver
        .prepare('SELECT id FROM project_revisions WHERE project_id = ? AND revision_number = ?')
        .bind(projectId, project.revisionNumber)
        .first<{ id: string }>();
      if (!existingRev) {
        const revId = `rev_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        batchStmts.push(
          this.store.driver
            .prepare(
              `INSERT INTO project_revisions (
                id, project_id, organization_id, revision_number, revision_label,
                revision_notes, created_by_user_id, created_at, snapshot_json
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              revId,
              projectId,
              project.organizationId,
              project.revisionNumber,
              `Rev ${project.revisionNumber} — Submission #${nextSequence}`,
              input.customerNotes || `Auto-captured on Submission #${nextSequence}`,
              actor.userId,
              now,
              JSON.stringify(project),
            ),
        );
      }

      // 8b. Insert legacy submissions row (keeps Milestones 1–8 compatible)
      batchStmts.push(
        this.store.driver
          .prepare(
            `INSERT INTO submissions (
              id, project_id, organization_id, submitted_revision, submitted_by_user_id, submitted_by_name,
              submitted_at, customer_notes, review_status, immutable_payload_json, feedback_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_staff_review', ?, '[]')`,
          )
          .bind(
            submissionId,
            projectId,
            project.organizationId,
            project.revisionNumber,
            actor.userId,
            actor.displayName,
            now,
            input.customerNotes,
            immutablePayloadJson,
          ),
      );

      // 8c. Insert Milestone 9 submission_records_meta row
      batchStmts.push(
        this.store.driver
          .prepare(
            `INSERT INTO submission_records_meta (
              submission_id, project_id, organization_id, submission_sequence,
              submission_state, factory_approval_status, factory_approval_evidence_json,
              title, development_questions, requested_review_areas_json,
              previous_submission_id, superseded_by_submission_id,
              snapshot_sha256_hex, drawings_sha256_hex, pdf_config_json,
              submitted_pdf_r2_key, submitted_pdf_sha256_hex, submitted_pdf_size_bytes,
              submitted_pdf_page_count, submitted_pdf_status_label,
              validation_warnings_count, validation_errors_count, validation_snapshot_json,
              idempotency_key, state_version, commit_stage, retention_policy_state, updated_at,
              style_code, style_name, category_id
            ) VALUES (
              ?, ?, ?, ?,
              'submitted_awaiting_review', 'not_approved', NULL,
              ?, ?, ?,
              ?, NULL,
              ?, ?, ?,
              ?, ?, ?,
              ?, ?,
              ?, ?, ?,
              ?, 1, 'committed', 'retained_immutable', ?,
              ?, ?, ?
            )`,
          )
          .bind(
            submissionId,
            projectId,
            project.organizationId,
            nextSequence,
            submissionTitle,
            input.developmentQuestions,
            JSON.stringify(input.requestedReviewAreas),
            resolvedPreviousSubmissionId,
            snapshotSha256Hex,
            drawingsSha256Hex,
            JSON.stringify(pdfConfig),
            submittedPdfR2Key,
            submittedPdfSha256Hex,
            submittedPdfSizeBytes,
            submittedPdfPageCount,
            submittedPdfStatusLabel,
            validationReport.counts.warnings,
            validationReport.counts.errors,
            JSON.stringify(validationReport),
            input.idempotencyKey ?? null,
            now,
            project.style.styleCode,
            project.style.styleName,
            project.style.categoryId,
          ),
      );

      // 8d. Insert frozen asset records
      for (const fa of frozenAssetsToInsert) {
        batchStmts.push(
          this.store.driver
            .prepare(
              `INSERT INTO submission_frozen_assets (
                id, submission_id, project_id, organization_id, source_asset_id,
                file_name, sanitized_name, mime_type, size_bytes, sha256_hex,
                immutable_r2_key, asset_category, sharing_scope, preserved_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submission_shared', ?)`,
            )
            .bind(
              fa.id,
              fa.submissionId,
              fa.projectId,
              fa.organizationId,
              fa.sourceAssetId,
              fa.fileName,
              fa.sanitizedName,
              fa.mimeType,
              fa.sizeBytes,
              fa.sha256Hex,
              fa.immutableR2Key,
              fa.assetCategory,
              fa.preservedAt,
            ),
        );
      }

      batchStmts.push(
        this.store.driver
          .prepare(
            'INSERT INTO submission_reading_copies (submission_id, immutable_r2_key, sha256_hex) VALUES (?, ?, ?)',
          )
          .bind(submissionId, readingCopyKey, readingCopyHash),
      );

      // 8e. Record PDF export audit row for frozen submission PDF
      if (submittedPdfR2Key && submittedPdfSha256Hex) {
        const pdfAuditId = `pdfexp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        batchStmts.push(
          this.store.driver
            .prepare(
              `INSERT INTO pdf_export_audits (
                id, project_id, organization_id, project_revision, source_type,
                source_reference_id, actor_user_id, actor_display_name, actor_role,
                exported_at, config_schema_version, publishing_engine_version,
                preset_id, document_status_label, result_status, file_sha256_hex,
                file_size_bytes, page_count, warnings_count, failure_reason,
                config_json
              ) VALUES (?, ?, ?, ?, 'submitted_snapshot', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'succeeded', ?, ?, ?, ?, NULL, ?)`,
            )
            .bind(
              pdfAuditId,
              projectId,
              project.organizationId,
              project.revisionNumber,
              submissionId,
              actor.userId,
              actor.displayName,
              actor.role,
              now,
              CURRENT_PDF_CONFIG_SCHEMA_VERSION,
              PDF_PUBLISHING_ENGINE_VERSION,
              pdfConfig.presetId,
              submittedPdfStatusLabel || 'In Review',
              submittedPdfSha256Hex,
              submittedPdfSizeBytes,
              submittedPdfPageCount,
              submittedPdfWarningsCount,
              JSON.stringify(pdfConfig),
            ),
        );
      }

      // 8f. Supersede prior active submissions atomically (never deleting history)
      const supersededIds: string[] = [];
      for (const prior of priorActiveRows) {
        supersededIds.push(prior.submission_id);
        batchStmts.push(
          this.store.driver
            .prepare(
              `UPDATE submission_records_meta
               SET submission_state = 'superseded',
                   superseded_by_submission_id = ?,
                   state_version = state_version + 1,
                   updated_at = ?
               WHERE submission_id = ?`,
            )
            .bind(submissionId, now, prior.submission_id),
        );
        const supDecisionId = `dec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        batchStmts.push(
          this.store.driver
            .prepare(
              `INSERT INTO submission_review_decisions (
                id, submission_id, project_id, organization_id, reviewer_user_id,
                reviewer_name, reviewer_role, decision, from_state, to_state,
                rationale, associated_feedback_ids_json, idempotency_key, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'superseded', ?, 'superseded', ?, '[]', NULL, ?)`,
            )
            .bind(
              supDecisionId,
              prior.submission_id,
              projectId,
              project.organizationId,
              actor.userId,
              actor.displayName,
              actor.role,
              prior.submission_state,
              `Superseded automatically by Submission #${nextSequence} (Rev ${project.revisionNumber}).`,
              now,
            ),
        );
      }

      // 8g. Update project lifecycle indicator without mutating working draft specs
      const updatedWorkingProject: TechPackProject = {
        ...project,
        lifecycleState: 'submitted',
        updatedAt: now,
      };
      batchStmts.push(
        this.store.driver
          .prepare(
            `UPDATE projects
             SET lifecycle_state = 'submitted', payload_json = ?, updated_at = ?
             WHERE id = ?`,
          )
          .bind(JSON.stringify(updatedWorkingProject), now, projectId),
      );

      await this.store.driver.batch(batchStmts);

      // 9. Audit events
      await this.store.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: project.organizationId,
        action: 'submission.created',
        targetProjectId: projectId,
        summary: `Customer submitted immutable snapshot Submission #${nextSequence} (${submissionId}) at Rev ${project.revisionNumber} with ${frozenAssetsToInsert.length} frozen asset(s)`,
        metadata: {
          submissionId,
          submissionSequence: nextSequence,
          submittedRevision: project.revisionNumber,
          snapshotSha256Hex,
          drawingsSha256Hex,
          submittedPdfSha256Hex,
          frozenAssetsCount: frozenAssetsToInsert.length,
          previousSubmissionId: resolvedPreviousSubmissionId,
          supersededSubmissionIds: supersededIds,
          warningsCount: validationReport.counts.warnings,
          errorsCount: validationReport.counts.errors,
        },
      });

      for (const supId of supersededIds) {
        await this.store.recordEvent({
          actorUserId: actor.userId,
          actorRole: actor.role,
          organizationId: project.organizationId,
          action: 'submission.superseded',
          targetProjectId: projectId,
          summary: `Submission ${supId} superseded by newer Submission #${nextSequence} (${submissionId})`,
          metadata: {
            supersededSubmissionId: supId,
            newSubmissionId: submissionId,
          },
        });
      }

      // 10. Dispatch safe workflow notifications (failures caught & disclosed without corrupting commit)
      const eventType: WorkflowNotificationEventType = resolvedPreviousSubmissionId
        ? 'new_revision_submitted'
        : 'submission_received';
      const notificationWarning = await this.dispatchWorkflowNotification({
        recipientOrganizationId: 'org_run_apparel_internal',
        recipientRole: 'staff',
        eventType,
        projectId,
        submissionId,
        title: resolvedPreviousSubmissionId
          ? `Resubmission #${nextSequence} received: ${project.style.styleCode}`
          : `New submission #${nextSequence} received: ${project.style.styleCode}`,
        message: `${actor.displayName} submitted "${project.style.styleName}" (${project.style.styleCode}, Rev ${project.revisionNumber}) for RUN APPAREL technical review.`,
        actionUrl: `/review-queue/${submissionId}`,
        idempotencyKey: `notif:sub_created:${submissionId}`,
        failHook: hooks?.failNotificationDelivery,
      });

      const summary = await this.getSummaryByIdInternal(submissionId);
      if (!summary) {
        throw new Error('Failed to load newly committed submission summary.');
      }

      return {
        submission: summary,
        frozenAssets: frozenAssetsToInsert,
        idempotentReplay: false,
        supersededSubmissionIds: supersededIds,
        notificationWarning,
      };
    } catch (err) {
      // Clean rollback of all staged R2 objects so zero orphaned binaries remain
      await this.rollbackStagedR2Keys(stagedR2Keys);
      throw err;
    }
  }

  // ============================================================================
  // 2. LIST PROJECT SUBMISSIONS (CUSTOMER OR AUTHORIZED STAFF)
  // ============================================================================

  async listProjectSubmissions(actor: ActorIdentity, projectId: string): Promise<EnrichedSubmissionSummary[]> {
    this.assertActiveActor(actor);

    const projectRow = await this.store.driver
      .prepare('SELECT id, organization_id, payload_json FROM projects WHERE id = ?')
      .bind(projectId)
      .first<{ id: string; organization_id: string; payload_json: string }>();

    if (!projectRow) {
      throw new NotFoundError(`Project "${projectId}" not found.`);
    }

    const countRow = await this.store.driver
      .prepare('SELECT COUNT(*) AS cnt FROM submissions WHERE project_id = ?')
      .bind(projectId)
      .first<{ cnt: number }>();
    const hasSubmittedSnapshot = Number(countRow?.cnt ?? 0) > 0;

    const project = migrateProjectSchema(JSON.parse(projectRow.payload_json));
    // Submission summaries carry review state and notes; factory accounts do not receive them.
    if (actor.role === 'factory') return [];
    if (!identityAccessService.canReadProject(actor, project, hasSubmittedSnapshot)) {
      await this.store.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        targetProjectId: projectId,
        summary: `Rejected unauthorized submission list attempt on ${projectId} by ${actor.userId} (${actor.role})`,
        metadata: {},
      });
      throw new AuthorizationError('Access denied: cannot view submissions for this project.');
    }

    const rows = await this.store.driver
      .prepare(
        `${SUBMISSION_SUMMARY_SELECT_SQL}
         WHERE s.project_id = ?
         ORDER BY COALESCE(m.submission_sequence, 0) DESC, s.submitted_at DESC`,
      )
      .bind(projectId)
      .all<RawSubmissionJoinedRow>();

    return rows.map(hydrateSummaryRow);
  }

  async getLatestSubmissionSummariesByProjectIds(
    actor: ActorIdentity,
    projectIds: string[],
  ): Promise<Map<string, { state: SubmissionWorkflowState; submittedAt: string }>> {
    this.assertActiveActor(actor);

    const summaries = new Map<string, { state: SubmissionWorkflowState; submittedAt: string }>();
    // Factory accounts do not receive submission workflow summaries.
    if (actor.role === 'factory') {
      return summaries;
    }

    const uniqueProjectIds = Array.from(new Set(projectIds));
    if (uniqueProjectIds.length === 0) {
      return summaries;
    }

    if (actor.role !== 'customer' && actor.role !== 'staff' && actor.role !== 'admin') {
      return summaries;
    }

    const CHUNK_SIZE = 500;
    const isCustomer = actor.role === 'customer';

    for (let i = 0; i < uniqueProjectIds.length; i += CHUNK_SIZE) {
      const chunk = uniqueProjectIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const orgFilterSql = isCustomer ? ' AND s.organization_id = ?' : '';
      const bindings = isCustomer ? [...chunk, actor.organizationId] : chunk;

      const rows = await this.store.driver
        .prepare(
          `SELECT project_id, submitted_at, review_status, meta_submission_state
           FROM (
             SELECT
               s.project_id,
               s.submitted_at,
               s.review_status,
               m.submission_state AS meta_submission_state,
               ROW_NUMBER() OVER (
                 PARTITION BY s.project_id
                 ORDER BY COALESCE(m.submission_sequence, 0) DESC, s.submitted_at DESC
               ) AS rn
             FROM submissions s
             LEFT JOIN submission_records_meta m ON m.submission_id = s.id
             WHERE s.project_id IN (${placeholders})${orgFilterSql}
           )
           WHERE rn = 1`,
        )
        .bind(...bindings)
        .all<{
          project_id: string;
          submitted_at: string;
          review_status: 'pending_staff_review' | 'accepted' | 'revision_requested';
          meta_submission_state: string | null;
        }>();

      for (const row of rows) {
        const state: SubmissionWorkflowState = row.meta_submission_state
          ? (row.meta_submission_state as SubmissionWorkflowState)
          : mapLegacyStatusToWorkflowState(row.review_status);
        summaries.set(row.project_id, {
          state,
          submittedAt: row.submitted_at,
        });
      }
    }

    return summaries;
  }

  // ============================================================================
  // 3. STAFF TECHNICAL REVIEW QUEUE (PAGINATED, FILTERED, LIGHTWEIGHT)
  // ============================================================================

  async listStaffReviewQueue(actor: ActorIdentity, rawFilter?: StaffQueueFilterInput): Promise<StaffReviewQueuePage> {
    this.assertActiveActor(actor);
    if (!identityAccessService.canReviewSubmission(actor)) {
      await this.store.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected non-staff access to RUN APPAREL Review Queue by ${actor.userId} (${actor.role})`,
        metadata: {},
      });
      throw new AuthorizationError('Only RUN APPAREL Staff or Administrators may access the Technical Review Queue.');
    }

    const filter = StaffQueueFilterSchema.parse(rawFilter ?? {});

    // 1. Compute global state and organization facets via lightweight SQL GROUP BY
    //    (never reads immutable_payload_json or child tables).
    const [stateFacetRows, orgFacetRows] = await Promise.all([
      this.store.driver.prepare(REVIEW_QUEUE_STATE_FACETS_SQL).all<{ submission_state: string; cnt: number }>(),
      this.store.driver
        .prepare(REVIEW_QUEUE_ORG_FACETS_SQL)
        .all<{ organization_id: string; org_name_lookup: string | null; cnt: number }>(),
    ]);

    const stateCounts: Record<string, number> = {
      all: 0,
      active_queue: 0,
      submitted_awaiting_review: 0,
      in_technical_review: 0,
      revision_requested: 0,
      staff_accepted: 0,
      withdrawn: 0,
      superseded: 0,
      archived: 0,
    };

    for (const row of stateFacetRows) {
      const cnt = Number(row.cnt ?? 0);
      stateCounts.all += cnt;
      stateCounts[row.submission_state] = (stateCounts[row.submission_state] ?? 0) + cnt;
      if (row.submission_state === 'submitted_awaiting_review' || row.submission_state === 'in_technical_review') {
        stateCounts.active_queue += cnt;
      }
    }

    const orgNameLookupById = new Map<string, string | null>();
    const organizations = orgFacetRows
      .map((row) => {
        orgNameLookupById.set(row.organization_id, row.org_name_lookup ?? null);
        return {
          organizationId: row.organization_id,
          organizationName: resolveOrganizationName(row.organization_id, row.org_name_lookup),
          count: Number(row.cnt ?? 0),
        };
      })
      .sort((a, b) => a.organizationName.localeCompare(b.organizationName));

    const trimmedSearch = filter.search?.trim().toLowerCase() ?? '';
    const matchingOrgIds =
      trimmedSearch.length > 0
        ? organizations
            .filter((org) => org.organizationName.toLowerCase().includes(trimmedSearch))
            .map((org) => org.organizationId)
        : [];

    // 2. Count filtered matches in SQLite so out-of-range page numbers can be clamped
    const initialQueries = buildStaffReviewQueueSql({
      filter,
      actorUserId: actor.userId,
      matchingOrgIds,
      limit: filter.pageSize,
      offset: 0,
    });

    const countRow = await this.store.driver
      .prepare(initialQueries.countSql)
      .bind(...initialQueries.countParams)
      .first<{ total_count: number }>();

    const totalCount = Number(countRow?.total_count ?? 0);
    const totalPages = Math.max(1, Math.ceil(totalCount / filter.pageSize));
    const safePage = Math.min(filter.page, totalPages);
    const offset = (safePage - 1) * filter.pageSize;

    // 3. Fetch only the requested page with SQL sorting, LIMIT/OFFSET, and page-scoped CTE enrichment
    let items: EnrichedSubmissionSummary[] = [];
    if (totalCount > 0) {
      const pageQuery =
        offset === 0
          ? initialQueries
          : buildStaffReviewQueueSql({
              filter,
              actorUserId: actor.userId,
              matchingOrgIds,
              limit: filter.pageSize,
              offset,
            });

      const pageRows = await this.store.driver
        .prepare(pageQuery.pageSql)
        .bind(...pageQuery.pageParams)
        .all<Omit<RawSubmissionJoinedRow, 'org_name_lookup'>>();

      items = pageRows.map((row) =>
        hydrateSummaryRow({
          ...row,
          org_name_lookup: orgNameLookupById.get(row.project_org_id) ?? null,
        }),
      );
    }

    return {
      items,
      totalCount,
      page: safePage,
      pageSize: filter.pageSize,
      totalPages,
      stateCounts,
      organizations,
      priorityPolicySummary:
        'Revised packs waiting for review come first, followed by new packs waiting for review. Older packs come first within each group. Next are packs already in review, packs waiting for changes, and past submissions.',
    };
  }

  // ============================================================================
  // 4. GET SUBMISSION DETAIL (READ-ONLY SNAPSHOT + FEEDBACK + DECISIONS + ASSETS)
  // ============================================================================

  private async authorizeSubmissionRead(
    actor: ActorIdentity,
    submissionId: string,
  ): Promise<{
    summary: EnrichedSubmissionSummary;
    immutablePayloadJson: string;
    submittedPdfR2Key: string | null;
    pdfConfigJson: string;
  }> {
    this.assertActiveActor(actor);
    await this.ensureMetaRowExistsForLegacySubmission(submissionId);

    const summary = await this.getSummaryByIdInternal(submissionId);
    if (!summary) {
      throw new NotFoundError(`Submission "${submissionId}" not found.`);
    }

    const isStaffOrAdmin = identityAccessService.canReviewSubmission(actor);
    const isOwningCustomer = actor.role === 'customer' && actor.organizationId === summary.organizationId;

    if (!isStaffOrAdmin && !isOwningCustomer) {
      await this.store.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        targetProjectId: summary.projectId,
        summary: `Rejected cross-tenant submission inspection (${submissionId}) by ${actor.userId} (${actor.organizationId})`,
        metadata: { submissionId, owningOrgId: summary.organizationId },
      });
      throw new AuthorizationError('Access denied: you are not authorized to inspect this submission.');
    }

    const raw = await this.store.driver
      .prepare(
        `SELECT s.immutable_payload_json, m.submitted_pdf_r2_key, m.pdf_config_json
         FROM submissions s
         LEFT JOIN submission_records_meta m ON m.submission_id = s.id
         WHERE s.id = ?`,
      )
      .bind(submissionId)
      .first<{ immutable_payload_json: string; submitted_pdf_r2_key: string | null; pdf_config_json: string }>();

    if (!raw) {
      throw new NotFoundError(`Submission "${submissionId}" payload not found.`);
    }

    return {
      summary,
      immutablePayloadJson: raw.immutable_payload_json,
      submittedPdfR2Key: raw.submitted_pdf_r2_key,
      pdfConfigJson: raw.pdf_config_json,
    };
  }

  async getSubmissionDetail(actor: ActorIdentity, submissionId: string): Promise<SubmissionDetailPayload> {
    const { summary, immutablePayloadJson } = await this.authorizeSubmissionRead(actor, submissionId);

    const snapshotProject = migrateProjectSchema(JSON.parse(immutablePayloadJson));
    const validationReport = validateTechPackProject(snapshotProject);
    const [frozenAssets, decisions, feedbackItems, siblingSubmissions] = await Promise.all([
      this.listFrozenAssetsInternal(submissionId),
      this.listDecisionsInternal(submissionId),
      this.listFeedbackInternal(submissionId),
      this.listProjectSubmissions(actor, summary.projectId),
    ]);

    const allowedTransitions = getAllowedTriggersForActor({
      currentState: summary.submissionState,
      actorRole: actor.role,
      actorBrandRole: actor.brandRole,
      actorOrganizationId: actor.organizationId,
      submissionOrganizationId: summary.organizationId,
    });

    // Only owning customer can see live working draft revision number (never leak draft edits to external staff!)
    let activeWorkingDraftRevision: number | null = null;
    if (actor.organizationId === summary.organizationId) {
      const liveRow = await this.store.driver
        .prepare('SELECT revision_number FROM projects WHERE id = ?')
        .bind(summary.projectId)
        .first<{ revision_number: number }>();
      activeWorkingDraftRevision = liveRow?.revision_number ?? null;
    }

    return {
      submission: summary,
      snapshotProject,
      frozenAssets,
      decisions,
      feedbackItems,
      validationReport,
      allowedTransitions,
      siblingSubmissions,
      activeWorkingDraftRevision,
    };
  }

  // ============================================================================
  // 5. STATE TRANSITIONS: START REVIEW, ASSIGN, DECIDE, WITHDRAW, ARCHIVE
  // ============================================================================

  async startTechnicalReview(
    actor: ActorIdentity,
    submissionId: string,
    options?: { expectedStateVersion?: number; idempotencyKey?: string },
  ): Promise<{ submission: EnrichedSubmissionSummary; decision: SubmissionReviewDecisionRecord }> {
    this.assertActiveActor(actor);
    await this.ensureMetaRowExistsForLegacySubmission(submissionId);
    const current = await this.getSummaryByIdInternal(submissionId);
    if (!current) {
      throw new NotFoundError(`Submission "${submissionId}" not found.`);
    }

    // Check idempotency replay first
    if (options?.idempotencyKey) {
      const existingDec = await this.store.driver
        .prepare('SELECT id FROM submission_review_decisions WHERE submission_id = ? AND idempotency_key = ?')
        .bind(submissionId, options.idempotencyKey)
        .first<{ id: string }>();
      if (existingDec) {
        const decisions = await this.listDecisionsInternal(submissionId);
        const match = decisions.find((d) => d.id === existingDec.id) ?? decisions[0];
        return { submission: current, decision: match };
      }
    }

    const validation = validateSubmissionStateTransition({
      currentState: current.submissionState,
      trigger: 'start_technical_review',
      actorRole: actor.role,
      actorOrganizationId: actor.organizationId,
      submissionOrganizationId: current.organizationId,
    });

    if (!validation.allowed) {
      await this.store.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'submission.invalid_transition_rejected',
        targetProjectId: current.projectId,
        summary: `Rejected invalid transition start_technical_review on ${submissionId}: ${validation.errorMessage}`,
        metadata: { submissionId, currentState: current.submissionState, errorCode: validation.errorCode },
      });
      if (validation.errorCode === 'FORBIDDEN_ACTOR') {
        throw new AuthorizationError(validation.errorMessage || 'Forbidden transition.');
      }
      throw new InvalidWorkflowTransitionError(
        validation.errorMessage || 'Invalid workflow transition.',
        validation.errorCode,
      );
    }

    if (typeof options?.expectedStateVersion === 'number' && options.expectedStateVersion !== current.stateVersion) {
      throw new OptimisticConcurrencyError(
        `Submission state changed concurrently (expected version ${options.expectedStateVersion}, current ${current.stateVersion}). Refresh before retrying.`,
      );
    }

    const now = new Date().toISOString();
    const decisionId = `dec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const assignUserId = current.assignedReviewerUserId ?? actor.userId;
    const assignName = current.assignedReviewerName ?? actor.displayName;
    const assignedAt = current.assignedAt ?? now;

    const results = await this.store.driver.batch([
      this.store.driver
        .prepare(
          `UPDATE submission_records_meta
           SET submission_state = 'in_technical_review',
               assigned_reviewer_user_id = ?,
               assigned_reviewer_name = ?,
               assigned_at = ?,
               state_version = state_version + 1,
               updated_at = ?
           WHERE submission_id = ? AND state_version = ?`,
        )
        .bind(assignUserId, assignName, assignedAt, now, submissionId, current.stateVersion),
      this.store.driver
        .prepare(
          `INSERT INTO submission_review_decisions (
            id, submission_id, project_id, organization_id, reviewer_user_id,
            reviewer_name, reviewer_role, decision, from_state, to_state,
            rationale, associated_feedback_ids_json, idempotency_key, created_at
          ) SELECT ?, ?, ?, ?, ?, ?, ?, 'review_started', ?, 'in_technical_review', ?, '[]', ?, ?
            WHERE changes() = 1`,
        )
        .bind(
          decisionId,
          submissionId,
          current.projectId,
          current.organizationId,
          actor.userId,
          actor.displayName,
          actor.role,
          current.submissionState,
          `Technical review started by ${actor.displayName}.`,
          options?.idempotencyKey ?? null,
          now,
        ),
    ]);

    if (Number(results[0].changes) === 0) {
      throw new OptimisticConcurrencyError(
        'Submission was updated concurrently by another reviewer. Refresh and retry.',
      );
    }

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: current.organizationId,
      action: 'submission.review_started',
      targetProjectId: current.projectId,
      summary: `RUN APPAREL reviewer ${actor.displayName} started technical review on Submission #${current.submissionSequence} (${submissionId})`,
      metadata: { submissionId, assignedReviewerUserId: assignUserId },
    });

    await this.dispatchWorkflowNotification({
      recipientOrganizationId: current.organizationId,
      recipientRole: 'customer',
      eventType: 'review_started',
      projectId: current.projectId,
      submissionId,
      title: `Technical review started: ${current.styleCode} (Submission #${current.submissionSequence})`,
      message: `${actor.displayName} at RUN APPAREL has started inspecting your submitted specification snapshot.`,
      actionUrl: `/projects/${current.projectId}/submissions/${submissionId}`,
      idempotencyKey: `notif:review_started:${submissionId}:${decisionId}`,
    });

    const updated = await this.getSummaryByIdInternal(submissionId);
    if (!updated) {
      throw new NotFoundError(`Submission "${submissionId}" not found.`);
    }
    const decisions = await this.listDecisionsInternal(submissionId);
    return {
      submission: updated,
      decision: decisions.find((d) => d.id === decisionId) ?? decisions[0],
    };
  }

  async assignReviewer(
    actor: ActorIdentity,
    submissionId: string,
    rawInput: AssignReviewerRequest,
  ): Promise<EnrichedSubmissionSummary> {
    this.assertActiveActor(actor);
    if (!identityAccessService.canReviewSubmission(actor)) {
      throw new AuthorizationError('Only RUN APPAREL Staff or Administrators can assign reviewers.');
    }

    const input = AssignReviewerRequestSchema.parse(rawInput);
    await this.ensureMetaRowExistsForLegacySubmission(submissionId);
    const current = await this.getSummaryByIdInternal(submissionId);
    if (!current) {
      throw new NotFoundError(`Submission "${submissionId}" not found.`);
    }

    if (typeof input.expectedStateVersion === 'number' && input.expectedStateVersion !== current.stateVersion) {
      throw new OptimisticConcurrencyError(
        `Submission state changed concurrently (expected version ${input.expectedStateVersion}, current ${current.stateVersion}).`,
      );
    }

    // The reviewer's identity and name always come from the server, never from the request
    // (OWASP Authorization Cheat Sheet). `input.reviewerName` is accepted for older callers and ignored.
    let resolvedReviewerName: string | null = null;
    if (input.reviewerUserId === actor.userId) {
      // The signed-in actor has already passed the active-account and staff-or-admin checks above.
      resolvedReviewerName = actor.displayName;
    } else if (input.reviewerUserId) {
      const userRow = await this.store.driver
        .prepare('SELECT display_name, role, status FROM users WHERE id = ?')
        .bind(input.reviewerUserId)
        .first<{ display_name: string; role: string; status: string }>();
      if (!userRow) {
        throw new NotFoundError('The chosen reviewer account does not exist.');
      }
      if (userRow.status !== 'active') {
        throw new AuthorizationError('Assigned reviewer account is not active.');
      }
      if (userRow.role !== 'staff' && userRow.role !== 'admin') {
        throw new AuthorizationError('Assigned reviewer must hold a RUN APPAREL Staff or Admin role.');
      }
      resolvedReviewerName = userRow.display_name;
    }

    const now = new Date().toISOString();
    const decisionId = `dec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    // Save only if nobody changed the submission since it was read. The history entry is written
    // only when that save changed a row (`changes() = 1`), so a lost race leaves no stray record.
    const results = await this.store.driver.batch([
      this.store.driver
        .prepare(
          `UPDATE submission_records_meta
           SET assigned_reviewer_user_id = ?,
               assigned_reviewer_name = ?,
               assigned_at = ?,
               state_version = state_version + 1,
               updated_at = ?
           WHERE submission_id = ? AND state_version = ?`,
        )
        .bind(
          input.reviewerUserId,
          input.reviewerUserId ? resolvedReviewerName : null,
          input.reviewerUserId ? now : null,
          now,
          submissionId,
          current.stateVersion,
        ),
      this.store.driver
        .prepare(
          `INSERT INTO submission_review_decisions (
            id, submission_id, project_id, organization_id, reviewer_user_id,
            reviewer_name, reviewer_role, decision, from_state, to_state,
            rationale, associated_feedback_ids_json, idempotency_key, created_at
          ) SELECT ?, ?, ?, ?, ?, ?, ?, 'reassigned', ?, ?, ?, '[]', NULL, ?
            WHERE changes() = 1`,
        )
        .bind(
          decisionId,
          submissionId,
          current.projectId,
          current.organizationId,
          actor.userId,
          actor.displayName,
          actor.role,
          current.submissionState,
          current.submissionState,
          input.reviewerUserId
            ? `Assigned to ${resolvedReviewerName}${input.note ? `: ${input.note}` : ''}`
            : `Unassigned reviewer${input.note ? `: ${input.note}` : ''}`,
          now,
        ),
    ]);

    if (Number(results[0].changes) === 0) {
      throw new OptimisticConcurrencyError(
        'Submission was updated concurrently by another reviewer. Refresh and retry.',
      );
    }

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: current.organizationId,
      action: 'submission.reviewer_assigned',
      targetProjectId: current.projectId,
      summary: input.reviewerUserId
        ? `Assigned reviewer ${resolvedReviewerName} to Submission #${current.submissionSequence} (${submissionId})`
        : `Cleared reviewer assignment on Submission #${current.submissionSequence} (${submissionId})`,
      metadata: {
        submissionId,
        assignedReviewerUserId: input.reviewerUserId,
        assignedReviewerName: resolvedReviewerName,
      },
    });

    if (input.reviewerUserId && input.reviewerUserId !== actor.userId) {
      await this.dispatchWorkflowNotification({
        recipientOrganizationId: 'org_run_apparel_internal',
        recipientUserId: input.reviewerUserId,
        eventType: 'reviewer_assigned',
        projectId: current.projectId,
        submissionId,
        title: `Assigned for review: ${current.styleCode} (Submission #${current.submissionSequence})`,
        message: `${actor.displayName} assigned you as technical reviewer for "${current.styleName}" (${current.styleCode}).`,
        actionUrl: `/review-queue/${submissionId}`,
        idempotencyKey: `notif:assigned:${submissionId}:${decisionId}`,
      });
    }

    const updated = await this.getSummaryByIdInternal(submissionId);
    if (!updated) {
      throw new NotFoundError(`Submission "${submissionId}" not found.`);
    }
    return updated;
  }

  async recordReviewDecision(
    actor: ActorIdentity,
    submissionId: string,
    rawInput: RecordReviewDecisionRequest,
  ): Promise<{
    submission: EnrichedSubmissionSummary;
    decision: SubmissionReviewDecisionRecord;
    idempotentReplay: boolean;
  }> {
    this.assertActiveActor(actor);
    const input = RecordReviewDecisionRequestSchema.parse(rawInput);

    await this.ensureMetaRowExistsForLegacySubmission(submissionId);
    const current = await this.getSummaryByIdInternal(submissionId);
    if (!current) {
      throw new NotFoundError(`Submission "${submissionId}" not found.`);
    }

    // 1. Check idempotency key replay
    if (input.idempotencyKey) {
      const existingDec = await this.store.driver
        .prepare('SELECT id FROM submission_review_decisions WHERE submission_id = ? AND idempotency_key = ?')
        .bind(submissionId, input.idempotencyKey)
        .first<{ id: string }>();
      if (existingDec) {
        const decisions = await this.listDecisionsInternal(submissionId);
        const match = decisions.find((d) => d.id === existingDec.id) ?? decisions[0];
        return { submission: current, decision: match, idempotentReplay: true };
      }
    }

    // 2. Validate state machine transition server-side
    const trigger = mapDecisionActionToTrigger(input.decision);
    const validation = validateSubmissionStateTransition({
      currentState: current.submissionState,
      trigger,
      actorRole: actor.role,
      actorOrganizationId: actor.organizationId,
      submissionOrganizationId: current.organizationId,
      rationale: input.rationale,
    });

    if (!validation.allowed) {
      await this.store.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'submission.invalid_transition_rejected',
        targetProjectId: current.projectId,
        summary: `Rejected invalid decision "${input.decision}" from "${current.submissionState}" on ${submissionId}: ${validation.errorMessage}`,
        metadata: {
          submissionId,
          requestedDecision: input.decision,
          currentState: current.submissionState,
          errorCode: validation.errorCode,
        },
      });
      if (validation.errorCode === 'FORBIDDEN_ACTOR') {
        throw new AuthorizationError(validation.errorMessage || 'Unauthorized review decision.');
      }
      throw new InvalidWorkflowTransitionError(
        validation.errorMessage || 'Invalid review transition.',
        validation.errorCode,
      );
    }

    // 3. Optimistic concurrency check against concurrent reviewers (Prompt 09 §20)
    if (typeof input.expectedStateVersion === 'number' && input.expectedStateVersion !== current.stateVersion) {
      throw new OptimisticConcurrencyError(
        `Submission was modified concurrently (expected stateVersion ${input.expectedStateVersion}, current ${current.stateVersion}). Refresh to inspect the latest review state before submitting your decision.`,
      );
    }

    const now = new Date().toISOString();
    const decisionId = `dec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const nextState = validation.nextState;
    const legacyReviewStatus = mapWorkflowStateToLegacyReviewStatus(nextState);

    // Append legacy feedback entry for backward compatibility
    const legacyRow = await this.store.driver
      .prepare('SELECT feedback_json FROM submissions WHERE id = ?')
      .bind(submissionId)
      .first<{ feedback_json: string }>();
    const legacyFeedback = JSON.parse(legacyRow?.feedback_json || '[]');
    legacyFeedback.push({
      id: decisionId,
      reviewerUserId: actor.userId,
      reviewerName: actor.displayName,
      decision: legacyReviewStatus,
      summaryNotes: input.rationale.trim(),
      createdAt: now,
    });

    // CRITICAL APPROVAL BOUNDARY (Prompt 09 §5):
    // `staff_accepted` NEVER changes `factory_approval_status` from `'not_approved'`,
    // and NEVER mutates the original submitted PDF.
    const batchStmts: ID1PreparedStatement[] = [
      this.store.driver
        .prepare(
          `UPDATE submission_records_meta
           SET submission_state = ?,
               factory_approval_status = 'not_approved',
               assigned_reviewer_user_id = COALESCE(assigned_reviewer_user_id, ?),
               assigned_reviewer_name = COALESCE(assigned_reviewer_name, ?),
               assigned_at = COALESCE(assigned_at, ?),
               state_version = state_version + 1,
               updated_at = ?
           WHERE submission_id = ? AND state_version = ?`,
        )
        .bind(nextState, actor.userId, actor.displayName, now, now, submissionId, current.stateVersion),
      // The history entry is written only when the guarded save above changed a row, and the
      // legacy status below changes only when that entry exists, so a lost race writes nothing.
      this.store.driver
        .prepare(
          `INSERT INTO submission_review_decisions (
            id, submission_id, project_id, organization_id, reviewer_user_id,
            reviewer_name, reviewer_role, decision, from_state, to_state,
            rationale, associated_feedback_ids_json, idempotency_key, created_at
          ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            WHERE changes() = 1`,
        )
        .bind(
          decisionId,
          submissionId,
          current.projectId,
          current.organizationId,
          actor.userId,
          actor.displayName,
          actor.role,
          input.decision,
          current.submissionState,
          nextState,
          input.rationale.trim(),
          JSON.stringify(input.associatedFeedbackIds),
          input.idempotencyKey ?? null,
          now,
        ),
      this.store.driver
        .prepare(
          `UPDATE submissions
           SET review_status = ?, feedback_json = ?
           WHERE id = ? AND EXISTS (SELECT 1 FROM submission_review_decisions WHERE id = ?)`,
        )
        .bind(legacyReviewStatus, JSON.stringify(legacyFeedback), submissionId, decisionId),
    ];

    const results = await this.store.driver.batch(batchStmts);
    if (Number(results[0].changes) === 0) {
      throw new OptimisticConcurrencyError(
        'Concurrent review update detected. Reload the submission and verify the latest decision.',
      );
    }

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: current.organizationId,
      action: 'submission.decision_recorded',
      targetProjectId: current.projectId,
      summary: `RUN APPAREL reviewer ${actor.displayName} recorded "${input.decision}" (${current.submissionState} -> ${nextState}; factoryApprovalStatus remains not_approved) on Submission #${current.submissionSequence}`,
      metadata: {
        submissionId,
        decisionId,
        decision: input.decision,
        fromState: current.submissionState,
        toState: nextState,
        factoryApprovalStatus: 'not_approved',
        associatedFeedbackCount: input.associatedFeedbackIds.length,
      },
    });

    const notifEvent: WorkflowNotificationEventType =
      input.decision === 'staff_accepted'
        ? 'staff_accepted'
        : input.decision === 'revision_requested'
          ? 'revision_requested'
          : 'staff_feedback_added';

    const notifTitle =
      input.decision === 'staff_accepted'
        ? `Staff Accepted (Not Factory Approved): ${current.styleCode} Submission #${current.submissionSequence}`
        : input.decision === 'revision_requested'
          ? `Revision Requested: ${current.styleCode} Submission #${current.submissionSequence}`
          : `Technical review comment added: ${current.styleCode} Submission #${current.submissionSequence}`;

    await this.dispatchWorkflowNotification({
      recipientOrganizationId: current.organizationId,
      recipientRole: 'customer',
      eventType: notifEvent,
      projectId: current.projectId,
      submissionId,
      title: notifTitle,
      message: `${actor.displayName} recorded "${SUBMISSION_STATE_LABELS[nextState].shortLabel}" on Submission #${current.submissionSequence}. Open your workspace to view structured feedback and next steps.`,
      actionUrl: `/projects/${current.projectId}/submissions/${submissionId}`,
      idempotencyKey: `notif:decision:${submissionId}:${decisionId}`,
    });

    const updated = await this.getSummaryByIdInternal(submissionId);
    if (!updated) {
      throw new NotFoundError(`Submission "${submissionId}" not found.`);
    }
    const decisions = await this.listDecisionsInternal(submissionId);
    return {
      submission: updated,
      decision: decisions.find((d) => d.id === decisionId) ?? decisions[0],
      idempotentReplay: false,
    };
  }

  async withdrawSubmission(
    actor: ActorIdentity,
    submissionId: string,
    rawInput: WithdrawSubmissionRequest,
  ): Promise<EnrichedSubmissionSummary> {
    this.assertActiveActor(actor);
    const input = WithdrawSubmissionRequestSchema.parse(rawInput);
    await this.ensureMetaRowExistsForLegacySubmission(submissionId);
    const current = await this.getSummaryByIdInternal(submissionId);
    if (!current) {
      throw new NotFoundError(`Submission "${submissionId}" not found.`);
    }

    const validation = validateSubmissionStateTransition({
      currentState: current.submissionState,
      trigger: 'withdraw_submission',
      actorRole: actor.role,
      actorBrandRole: actor.brandRole,
      actorOrganizationId: actor.organizationId,
      submissionOrganizationId: current.organizationId,
      rationale: input.reason,
    });

    if (!validation.allowed) {
      await this.store.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'submission.invalid_transition_rejected',
        targetProjectId: current.projectId,
        summary: `Rejected submission withdrawal on ${submissionId}: ${validation.errorMessage}`,
        metadata: { submissionId, currentState: current.submissionState, errorCode: validation.errorCode },
      });
      if (validation.errorCode === 'FORBIDDEN_ACTOR') {
        throw new AuthorizationError(validation.errorMessage || 'Only the owning customer can withdraw a submission.');
      }
      throw new InvalidWorkflowTransitionError(
        validation.errorMessage || 'Cannot withdraw submission from its current state.',
        validation.errorCode,
      );
    }

    if (typeof input.expectedStateVersion === 'number' && input.expectedStateVersion !== current.stateVersion) {
      throw new OptimisticConcurrencyError(
        `Submission state changed concurrently (expected version ${input.expectedStateVersion}, current ${current.stateVersion}).`,
      );
    }

    const now = new Date().toISOString();
    const decisionId = `dec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    const results = await this.store.driver.batch([
      this.store.driver
        .prepare(
          `UPDATE submission_records_meta
           SET submission_state = 'withdrawn',
               withdrawn_at = ?,
               withdrawn_by_user_id = ?,
               withdrawal_reason = ?,
               retention_policy_state = 'retained_immutable',
               state_version = state_version + 1,
               updated_at = ?
           WHERE submission_id = ? AND state_version = ?`,
        )
        .bind(now, actor.userId, input.reason.trim(), now, submissionId, current.stateVersion),
      this.store.driver
        .prepare(
          `INSERT INTO submission_review_decisions (
            id, submission_id, project_id, organization_id, reviewer_user_id,
            reviewer_name, reviewer_role, decision, from_state, to_state,
            rationale, associated_feedback_ids_json, idempotency_key, created_at
          ) SELECT ?, ?, ?, ?, ?, ?, ?, 'withdrawn', ?, 'withdrawn', ?, '[]', NULL, ?
            WHERE changes() = 1`,
        )
        .bind(
          decisionId,
          submissionId,
          current.projectId,
          current.organizationId,
          actor.userId,
          actor.displayName,
          actor.role,
          current.submissionState,
          input.reason.trim(),
          now,
        ),
    ]);

    if (Number(results[0].changes) === 0) {
      throw new OptimisticConcurrencyError('Submission changed concurrently. Refresh and retry.');
    }

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: current.organizationId,
      action: 'submission.withdrawn',
      targetProjectId: current.projectId,
      summary: `Customer ${actor.displayName} withdrew Submission #${current.submissionSequence} (${submissionId}); immutable snapshot retained for audit traceability`,
      metadata: { submissionId, reason: input.reason.trim() },
    });

    await this.dispatchWorkflowNotification({
      recipientOrganizationId: 'org_run_apparel_internal',
      recipientRole: 'staff',
      eventType: 'submission_withdrawn',
      projectId: current.projectId,
      submissionId,
      title: `Submission withdrawn: ${current.styleCode} (Submission #${current.submissionSequence})`,
      message: `${actor.displayName} withdrew Submission #${current.submissionSequence}. Snapshot remains archived for audit traceability.`,
      actionUrl: `/review-queue/${submissionId}`,
      idempotencyKey: `notif:withdrawn:${submissionId}:${decisionId}`,
    });

    const updated = await this.getSummaryByIdInternal(submissionId);
    if (!updated) {
      throw new NotFoundError(`Submission "${submissionId}" not found.`);
    }
    return updated;
  }

  async archiveSubmission(
    actor: ActorIdentity,
    submissionId: string,
    options?: { note?: string; expectedStateVersion?: number },
  ): Promise<EnrichedSubmissionSummary> {
    this.assertActiveActor(actor);
    await this.ensureMetaRowExistsForLegacySubmission(submissionId);
    const current = await this.getSummaryByIdInternal(submissionId);
    if (!current) {
      throw new NotFoundError(`Submission "${submissionId}" not found.`);
    }

    const validation = validateSubmissionStateTransition({
      currentState: current.submissionState,
      trigger: 'archive_submission',
      actorRole: actor.role,
      actorOrganizationId: actor.organizationId,
      submissionOrganizationId: current.organizationId,
    });

    if (!validation.allowed) {
      await this.store.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'submission.invalid_transition_rejected',
        targetProjectId: current.projectId,
        summary: `Rejected archive transition on ${submissionId}: ${validation.errorMessage}`,
        metadata: { submissionId, currentState: current.submissionState },
      });
      if (validation.errorCode === 'FORBIDDEN_ACTOR') {
        throw new AuthorizationError(
          validation.errorMessage || 'Only RUN APPAREL staff/admin may archive submissions.',
        );
      }
      throw new InvalidWorkflowTransitionError(
        validation.errorMessage || 'Cannot archive submission from its current state.',
        validation.errorCode,
      );
    }

    if (typeof options?.expectedStateVersion === 'number' && options.expectedStateVersion !== current.stateVersion) {
      throw new OptimisticConcurrencyError(
        `Submission state changed concurrently (expected version ${options.expectedStateVersion}, current ${current.stateVersion}).`,
      );
    }

    const now = new Date().toISOString();
    const decisionId = `dec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    const results = await this.store.driver.batch([
      this.store.driver
        .prepare(
          `UPDATE submission_records_meta
           SET submission_state = 'archived',
               retention_policy_state = 'archived_retained',
               state_version = state_version + 1,
               updated_at = ?
           WHERE submission_id = ? AND state_version = ?`,
        )
        .bind(now, submissionId, current.stateVersion),
      this.store.driver
        .prepare(
          `INSERT INTO submission_review_decisions (
            id, submission_id, project_id, organization_id, reviewer_user_id,
            reviewer_name, reviewer_role, decision, from_state, to_state,
            rationale, associated_feedback_ids_json, idempotency_key, created_at
          ) SELECT ?, ?, ?, ?, ?, ?, ?, 'archived', ?, 'archived', ?, '[]', NULL, ?
            WHERE changes() = 1`,
        )
        .bind(
          decisionId,
          submissionId,
          current.projectId,
          current.organizationId,
          actor.userId,
          actor.displayName,
          actor.role,
          current.submissionState,
          options?.note?.trim() || 'Archived from active review queue; immutable snapshot retained.',
          now,
        ),
    ]);

    if (Number(results[0].changes) === 0) {
      throw new OptimisticConcurrencyError('Submission changed concurrently. Refresh and retry.');
    }

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: current.organizationId,
      action: 'submission.archived',
      targetProjectId: current.projectId,
      summary: `Archived Submission #${current.submissionSequence} (${submissionId}) while retaining immutable snapshot & audit records`,
      metadata: { submissionId },
    });

    const updated = await this.getSummaryByIdInternal(submissionId);
    if (!updated) {
      throw new NotFoundError(`Submission "${submissionId}" not found.`);
    }
    return updated;
  }

  // ============================================================================
  // 6. STRUCTURED TECHNICAL FEEDBACK & DRAWING REVIEW OVERLAYS
  // ============================================================================

  async createFeedbackItem(
    actor: ActorIdentity,
    submissionId: string,
    rawInput: CreateFeedbackRequestInput,
  ): Promise<StructuredFeedbackItem> {
    this.assertActiveActor(actor);
    if (!identityAccessService.canReviewSubmission(actor)) {
      await this.store.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        summary: `Rejected non-staff attempt to create technical feedback on ${submissionId} by ${actor.userId} (${actor.role})`,
        metadata: { submissionId },
      });
      throw new AuthorizationError(
        'Only RUN APPAREL Staff or Administrators can author structured technical review feedback.',
      );
    }

    const input = CreateFeedbackRequestSchema.parse(rawInput);
    const { summary, immutablePayloadJson } = await this.authorizeSubmissionRead(actor, submissionId);
    const snapshotProject = migrateProjectSchema(JSON.parse(immutablePayloadJson));

    // Validate drawing reference exists in the frozen snapshot (NEVER mutates drawing geometry)
    const drawingRef = input.drawingRef;
    if (drawingRef) {
      const targetDrawing = snapshotProject.drawings.find((d) => d.id === drawingRef.drawingId);
      if (!targetDrawing) {
        throw new Error(
          `Referenced drawing "${drawingRef.drawingId}" was not found in Submission #${summary.submissionSequence}.`,
        );
      }
      if (!drawingRef.drawingTitle) {
        drawingRef.drawingTitle = targetDrawing.title;
      }
    }

    const now = new Date().toISOString();
    const feedbackId = input.idempotencyKey
      ? `fbk_${crypto
          .createHash('sha256')
          .update(JSON.stringify([submissionId, actor.userId, input.idempotencyKey]))
          .digest('hex')
          .slice(0, 32)}`
      : `fbk_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const initialHistory: FeedbackResolutionHistoryEntry[] = [
      {
        id: `fhe_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: now,
        actorUserId: actor.userId,
        actorName: actor.displayName,
        actorRole: actor.role,
        action: 'created',
        note: input.description.trim(),
        resultingStatus: 'open',
      },
    ];

    const inserted = await this.store.driver
      .prepare(
        `INSERT INTO submission_feedback_items (
          id, submission_id, project_id, organization_id, submitted_revision,
          author_user_id, author_name, author_role, category, priority, section_id,
          entity_type, entity_id, entity_code_or_label, drawing_ref_json,
          description, requested_correction, evidence_asset_ids_json, status,
          customer_response_status, reviewer_verification_status,
          customer_response_text, resolution_history_json, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, 'open',
          'pending', 'unverified',
          '', ?, ?, ?
        ) ON CONFLICT(id) DO NOTHING`,
      )
      .bind(
        feedbackId,
        submissionId,
        summary.projectId,
        summary.organizationId,
        summary.submittedRevision,
        actor.userId,
        actor.displayName,
        actor.role,
        input.category,
        input.priority,
        input.sectionId,
        input.entityType,
        input.entityId ?? null,
        input.entityCodeOrLabel ?? '',
        input.drawingRef ? JSON.stringify(input.drawingRef) : null,
        input.description.trim(),
        input.requestedCorrection.trim(),
        JSON.stringify(input.evidenceAssetIds),
        JSON.stringify(initialHistory),
        now,
        now,
      )
      .run();

    if (Number(inserted.changes) === 0) {
      const items = await this.listFeedbackInternal(submissionId);
      const existing = items.find((item) => item.id === feedbackId);
      if (existing) return existing;
      throw new Error('The feedback could not be saved. Try again.');
    }

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: summary.organizationId,
      action: 'submission.feedback_created',
      targetProjectId: summary.projectId,
      summary: `Created ${input.priority} structured feedback (${input.category}) on ${input.sectionId}${input.entityCodeOrLabel ? ` [${input.entityCodeOrLabel}]` : ''} for Submission #${summary.submissionSequence}`,
      metadata: {
        submissionId,
        feedbackId,
        category: input.category,
        priority: input.priority,
        sectionId: input.sectionId,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        hasDrawingRef: Boolean(input.drawingRef),
      },
    });

    await this.dispatchWorkflowNotification({
      recipientOrganizationId: summary.organizationId,
      recipientRole: 'customer',
      eventType: 'staff_feedback_added',
      projectId: summary.projectId,
      submissionId,
      title: `Technical feedback added: ${summary.styleCode} (${input.sectionId})`,
      message: `${actor.displayName} added structured feedback on Submission #${summary.submissionSequence} (${input.entityCodeOrLabel || input.sectionId}).`,
      actionUrl: `/projects/${summary.projectId}/submissions/${submissionId}`,
      idempotencyKey: `notif:feedback_created:${feedbackId}`,
    });

    const items = await this.listFeedbackInternal(submissionId);
    const created = items.find((f) => f.id === feedbackId);
    if (!created) {
      throw new NotFoundError(`Feedback item "${feedbackId}" not found on submission "${submissionId}".`);
    }
    return created;
  }

  async respondToFeedbackItem(
    actor: ActorIdentity,
    submissionId: string,
    feedbackId: string,
    rawInput: CustomerRespondFeedbackRequest,
  ): Promise<StructuredFeedbackItem> {
    this.assertActiveActor(actor);
    const input = CustomerRespondFeedbackRequestSchema.parse(rawInput);
    const { summary } = await this.authorizeSubmissionRead(actor, submissionId);

    const isViewer = identityAccessService.isBrandViewer(actor);
    if (actor.role !== 'customer' || actor.organizationId !== summary.organizationId || isViewer) {
      await this.store.recordEvent({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'auth.unauthorized_rejected',
        targetProjectId: summary.projectId,
        summary: `Rejected unauthorized customer feedback response attempt on ${feedbackId} by ${actor.userId} (${actor.role}${actor.brandRole ? `:${actor.brandRole}` : ''})`,
        metadata: { submissionId, feedbackId, brandRole: actor.brandRole ?? null },
      });
      throw new AuthorizationError(
        isViewer
          ? 'Read-only brand viewers cannot submit customer responses to technical feedback.'
          : 'Only the owning Customer organization can submit customer responses to technical feedback.',
      );
    }

    const existingList = await this.listFeedbackInternal(submissionId);
    const target = existingList.find((f) => f.id === feedbackId);
    if (!target) {
      throw new NotFoundError(`Feedback item "${feedbackId}" not found on submission "${submissionId}".`);
    }

    const responseEventId = input.idempotencyKey
      ? `fhe_${sha256Hex(JSON.stringify([submissionId, feedbackId, actor.userId, input.idempotencyKey])).slice(0, 32)}`
      : `fhe_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    if (target.resolutionHistory.some((entry) => entry.id === responseEventId)) return target;

    const now = new Date().toISOString();
    const nextStatus: StructuredFeedbackItem['status'] =
      target.reviewerVerificationStatus === 'verified_resolved'
        ? target.status
        : input.customerResponseStatus === 'addressed_by_customer'
          ? 'customer_addressed'
          : target.status === 'customer_addressed'
            ? 'open'
            : target.status;
    const nextHistory: FeedbackResolutionHistoryEntry[] = [
      ...target.resolutionHistory,
      {
        id: responseEventId,
        timestamp: now,
        actorUserId: actor.userId,
        actorName: actor.displayName,
        actorRole: actor.role,
        action: 'customer_responded',
        note: input.responseText.trim(),
        resultingStatus: nextStatus,
      },
    ];

    const updated = await this.store.driver
      .prepare(
        `UPDATE submission_feedback_items
         SET status = ?,
             customer_response_status = ?,
             customer_response_text = ?,
             customer_responded_by_user_id = ?,
             customer_responded_by_name = ?,
             customer_responded_at = ?,
             resolution_history_json = ?,
             updated_at = ?
         WHERE id = ? AND submission_id = ? AND json_array_length(resolution_history_json) = ?`,
      )
      .bind(
        nextStatus,
        input.customerResponseStatus,
        input.responseText.trim(),
        actor.userId,
        actor.displayName,
        now,
        JSON.stringify(nextHistory),
        now,
        feedbackId,
        submissionId,
        target.resolutionHistory.length,
      )
      .run();

    if (Number(updated.changes) !== 1) {
      const latest = (await this.listFeedbackInternal(submissionId)).find((item) => item.id === feedbackId);
      if (latest?.resolutionHistory.some((entry) => entry.id === responseEventId)) return latest;
      throw new OptimisticConcurrencyError('This feedback changed while you replied. Try saving your reply again.');
    }

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: summary.organizationId,
      action: 'submission.feedback_customer_responded',
      targetProjectId: summary.projectId,
      summary: `Customer ${actor.displayName} responded to feedback ${feedbackId} (${input.customerResponseStatus}; reviewer verification remains ${target.reviewerVerificationStatus})`,
      metadata: {
        submissionId,
        feedbackId,
        customerResponseStatus: input.customerResponseStatus,
      },
    });

    await this.dispatchWorkflowNotification({
      recipientOrganizationId: 'org_run_apparel_internal',
      recipientRole: 'staff',
      recipientUserId: summary.assignedReviewerUserId,
      eventType: 'customer_responded',
      projectId: summary.projectId,
      submissionId,
      title: `Customer responded to feedback: ${summary.styleCode} (Submission #${summary.submissionSequence})`,
      message: `${actor.displayName} marked feedback item (${target.entityCodeOrLabel || target.sectionId}) as "${input.customerResponseStatus}". Reviewer verification pending.`,
      actionUrl: `/review-queue/${submissionId}`,
      idempotencyKey: `notif:cust_resp:${feedbackId}:${responseEventId}`,
    });

    const refreshed = await this.listFeedbackInternal(submissionId);
    const saved = refreshed.find((f) => f.id === feedbackId);
    if (!saved) {
      throw new NotFoundError(`Feedback item "${feedbackId}" not found on submission "${submissionId}".`);
    }
    return saved;
  }

  async verifyFeedbackItem(
    actor: ActorIdentity,
    submissionId: string,
    feedbackId: string,
    rawInput: StaffVerifyFeedbackRequest,
  ): Promise<StructuredFeedbackItem> {
    this.assertActiveActor(actor);
    if (!identityAccessService.canReviewSubmission(actor)) {
      throw new AuthorizationError(
        'Only RUN APPAREL Staff or Administrators can verify or close technical feedback items.',
      );
    }

    const input = StaffVerifyFeedbackRequestSchema.parse(rawInput);
    const { summary } = await this.authorizeSubmissionRead(actor, submissionId);
    const existingList = await this.listFeedbackInternal(submissionId);
    const target = existingList.find((f) => f.id === feedbackId);
    if (!target) {
      throw new NotFoundError(`Feedback item "${feedbackId}" not found on submission "${submissionId}".`);
    }

    const now = new Date().toISOString();
    const resolvedStatus: StructuredFeedbackItem['status'] =
      input.status ?? (input.reviewerVerificationStatus === 'verified_resolved' ? 'reviewer_verified' : 'open');

    const isVerified = input.reviewerVerificationStatus === 'verified_resolved';
    const nextHistory: FeedbackResolutionHistoryEntry[] = [
      ...target.resolutionHistory,
      {
        id: `fhe_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: now,
        actorUserId: actor.userId,
        actorName: actor.displayName,
        actorRole: actor.role,
        action: isVerified ? 'reviewer_verified' : 'reviewer_reopened',
        note:
          input.note.trim() ||
          (isVerified
            ? 'Verified resolved by RUN APPAREL technical reviewer.'
            : 'Marked still open by RUN APPAREL technical reviewer.'),
        resultingStatus: resolvedStatus,
      },
    ];

    const updated = await this.store.driver
      .prepare(
        `UPDATE submission_feedback_items
         SET status = ?,
             reviewer_verification_status = ?,
             resolved_by_user_id = ?,
             resolved_by_name = ?,
             resolved_at = ?,
             resolution_history_json = ?,
             updated_at = ?
         WHERE id = ? AND submission_id = ? AND json_array_length(resolution_history_json) = ?`,
      )
      .bind(
        resolvedStatus,
        input.reviewerVerificationStatus,
        isVerified ? actor.userId : null,
        isVerified ? actor.displayName : null,
        isVerified ? now : null,
        JSON.stringify(nextHistory),
        now,
        feedbackId,
        submissionId,
        target.resolutionHistory.length,
      )
      .run();
    if (Number(updated.changes) !== 1) {
      throw new OptimisticConcurrencyError(
        'This feedback changed while you checked it. Refresh the review and try again.',
      );
    }

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: summary.organizationId,
      action: 'submission.feedback_reviewer_verified',
      targetProjectId: summary.projectId,
      summary: `Reviewer ${actor.displayName} set feedback ${feedbackId} verification to "${input.reviewerVerificationStatus}" (status: ${resolvedStatus})`,
      metadata: {
        submissionId,
        feedbackId,
        reviewerVerificationStatus: input.reviewerVerificationStatus,
        status: resolvedStatus,
      },
    });

    const refreshed = await this.listFeedbackInternal(submissionId);
    const saved = refreshed.find((f) => f.id === feedbackId);
    if (!saved) {
      throw new NotFoundError(`Feedback item "${feedbackId}" not found on submission "${submissionId}".`);
    }
    return saved;
  }

  // ============================================================================
  // 7. IMMUTABLE SUBMITTED PDF, SEPARATE REVIEW SUMMARY PDF & FROZEN ASSETS
  // ============================================================================

  async downloadSubmittedReadingCopy(
    actor: ActorIdentity,
    submissionId: string,
  ): Promise<{
    fileName: string;
    html: string;
  }> {
    const { summary, immutablePayloadJson, pdfConfigJson } = await this.authorizeSubmissionRead(actor, submissionId);
    const fileName = `${sanitizeSegment(summary.styleCode || 'techpack', 40)}_Sub${summary.submissionSequence}_Rev${summary.submittedRevision}_Reading_copy.html`;
    const saved = await this.store.driver
      .prepare('SELECT immutable_r2_key, sha256_hex FROM submission_reading_copies WHERE submission_id = ?')
      .bind(submissionId)
      .first<{ immutable_r2_key: string; sha256_hex: string }>();
    if (saved) {
      const object = await this.r2Driver.get(saved.immutable_r2_key);
      if (!object || sha256Hex(object.body) !== saved.sha256_hex) {
        throw new Error('The saved reading copy could not be verified.');
      }
      return { fileName, html: Buffer.from(object.body).toString('utf8') };
    }

    if (sha256Hex(immutablePayloadJson) !== summary.snapshotSha256Hex) {
      throw new Error('The saved submission could not be verified.');
    }
    const savedConfig = JSON.parse(pdfConfigJson);
    // Older submissions saved no print settings and were made with the full pack, so they keep it.
    const config =
      Object.keys(savedConfig).length === 0
        ? createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack')
        : PdfDocumentConfigurationSchema.parse(savedConfig);
    const project = migrateProjectSchema(JSON.parse(immutablePayloadJson));
    config.showSupplierNames ??= await this.store.supplierNamesShownByDefault(project.organizationId);
    const captured = captureConsistentExportSource({
      project,
      revisions: [],
      sourceType: 'submitted_snapshot',
      sourceReferenceId: submissionId,
      submissionSequence: summary.submissionSequence,
      explicitSubmissionState: 'submitted_awaiting_review',
      useProvidedProject: true,
      submissions: [
        {
          id: submissionId,
          projectId: summary.projectId,
          submittedRevision: summary.submittedRevision,
          submittedByUserId: summary.submittedByUserId,
          submittedByName: summary.submittedByName,
          submittedAt: summary.submittedAt,
          customerNotes: summary.customerNotes,
          reviewStatus: 'pending_staff_review',
          feedbackEntries: [],
        },
      ],
    });
    captured.capturedAt = summary.submittedAt;
    const layout = buildTypedDocumentLayoutModel(captured, config, summary.submittedByName);
    return { fileName, html: buildPdfReadingCopy(layout, config.includeTableOfContents, config.eastAsianLocale, true) };
  }

  async downloadSubmittedPdf(
    actor: ActorIdentity,
    submissionId: string,
  ): Promise<{
    pdfBytes: Uint8Array;
    fileName: string;
    sha256Hex: string;
    sizeBytes: number;
    pageCount: number | null;
    statusLabel: string | null;
  }> {
    const { summary, submittedPdfR2Key } = await this.authorizeSubmissionRead(actor, submissionId);
    if (!submittedPdfR2Key || !summary.submittedPdfSha256Hex) {
      throw new NotFoundError(
        `Submission #${summary.submissionSequence} does not have an immutable submitted PDF stored.`,
      );
    }

    const obj = await this.r2Driver.get(submittedPdfR2Key);
    if (!obj) {
      throw new NotFoundError(
        `Immutable submitted PDF binary for Submission #${summary.submissionSequence} could not be loaded from storage.`,
      );
    }

    const actualSha = sha256Hex(obj.body);
    if (actualSha !== summary.submittedPdfSha256Hex) {
      throw new Error(
        `Integrity mismatch on submitted PDF for ${submissionId}: expected SHA-256 ${summary.submittedPdfSha256Hex}, got ${actualSha}.`,
      );
    }

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: summary.organizationId,
      action: 'submission.pdf_downloaded',
      targetProjectId: summary.projectId,
      summary: `Downloaded immutable submitted PDF for Submission #${summary.submissionSequence} (${submissionId})`,
      metadata: { submissionId, sha256Hex: actualSha, sizeBytes: obj.body.byteLength },
    });

    return {
      pdfBytes: obj.body,
      fileName: `${sanitizeSegment(summary.styleCode || 'techpack', 40)}_Sub${summary.submissionSequence}_Rev${summary.submittedRevision}_Immutable.pdf`,
      sha256Hex: actualSha,
      sizeBytes: obj.body.byteLength,
      pageCount: summary.submittedPdfPageCount,
      statusLabel: summary.submittedPdfStatusLabel,
    };
  }

  /**
   * Generates a SEPARATE Review Status & Structured Feedback Summary PDF.
   * NEVER mutates or overwrites the original submitted PDF (Prompt 09 §17).
   */
  async generateReviewSummaryPdf(
    actor: ActorIdentity,
    submissionId: string,
  ): Promise<{
    pdfBytes: Uint8Array;
    fileName: string;
    sha256Hex: string;
    sizeBytes: number;
    pageCount: number;
  }> {
    const detail = await this.getSubmissionDetail(actor, submissionId);
    const { submission, decisions, feedbackItems, frozenAssets } = detail;

    const pdfDoc = await PDFDocument.create();
    pdfDoc.setTitle(
      `Technical Review Summary | ${submission.styleCode} | Submission ${submission.submissionSequence}`,
      { showInWindowTitleBar: true },
    );
    pdfDoc.setAuthor('RUN APPAREL');
    const tags = beginPdfStructure(pdfDoc);
    const fontRegular = await embedPdfBodyFont(pdfDoc, 'Archivo-Regular');
    const fontBold = await embedPdfBodyFont(pdfDoc, 'Archivo-Bold');
    const fontMono = await embedPdfBodyFont(pdfDoc, 'IBMPlexMono-Regular');
    await installPdfLanguageFonts(pdfDoc, [fontRegular, fontBold, fontMono], { submission, decisions, feedbackItems });

    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const margin = 40;
    let page = pdfDoc.addPage([pageWidth, pageHeight]);
    let y = pageHeight - margin;

    const drawHeader = (pg: typeof page) => {
      drawPdfText(
        pg,
        preparePdfText(
          `RUN APPAREL TECHNICAL REVIEW SUMMARY  |  ${submission.styleCode}  |  Submission #${submission.submissionSequence} (Rev ${submission.submittedRevision})`,
        ),
        { role: 'Artifact', x: margin, y: pageHeight - 24, size: 8, font: fontBold, color: rgb(0.11, 0.1, 0.09) },
      );
      markPdfDecoration(pg, () =>
        pg.drawLine({
          start: { x: margin, y: pageHeight - 30 },
          end: { x: pageWidth - margin, y: pageHeight - 30 },
          thickness: 0.75,
          color: rgb(0.11, 0.1, 0.09),
        }),
      );
    };

    drawHeader(page);
    y = pageHeight - 52;

    const ensureSpace = (needed: number) => {
      if (y - needed < 46) {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        drawHeader(page);
        y = pageHeight - 52;
      }
    };

    const drawLineText = (
      text: string,
      opts?: {
        size?: number;
        bold?: boolean;
        mono?: boolean;
        color?: ReturnType<typeof rgb>;
        indent?: number;
        role?: 'H1' | 'H2';
      },
    ) => {
      const size = opts?.size ?? 9;
      const font = opts?.mono ? fontMono : opts?.bold ? fontBold : fontRegular;
      const color = opts?.color ?? rgb(0.11, 0.1, 0.09);
      const indent = opts?.indent ?? 0;
      const maxWidth = pageWidth - margin * 2 - indent;
      const clean = preparePdfText(text);
      const words = clean.split(/\s+/);
      let line = '';
      for (const w of words) {
        if (measurePdfText(font, `${line} ${w}`.trim(), size) > maxWidth && line.length > 0) {
          ensureSpace(size + 5);
          drawPdfText(page, line, { x: margin + indent, y, size, font, color, role: opts?.role });
          y -= size + 4;
          line = w;
        } else {
          line = line ? `${line} ${w}` : w;
        }
      }
      if (line) {
        ensureSpace(size + 5);
        drawPdfText(page, line, { x: margin + indent, y, size, font, color, role: opts?.role });
        y -= size + 4;
      }
    };

    // Title block
    drawLineText('TECHNICAL REVIEW STATUS & STRUCTURED FEEDBACK REPORT', { size: 13, bold: true, role: 'H1' });
    drawLineText(
      `Notice: This report is generated separately from the original immutable customer submission PDF (SHA-256: ${submission.submittedPdfSha256Hex?.slice(0, 16) || 'N/A'}...).`,
      { size: 8, color: rgb(0.35, 0.33, 0.31) },
    );
    y -= 6;

    // Status disclosure box
    ensureSpace(88);
    markPdfDecoration(page, () =>
      page.drawRectangle({
        x: margin,
        y: y - 78,
        width: pageWidth - margin * 2,
        height: 78,
        borderColor: rgb(0.11, 0.1, 0.09),
        borderWidth: 1,
        color: rgb(0.98, 0.976, 0.96),
      }),
    );
    const boxTop = y - 14;
    drawPdfText(
      page,
      preparePdfText(
        `Product: ${submission.styleName} (${submission.styleCode})  |  Org: ${submission.organizationName}`,
      ),
      { x: margin + 10, y: boxTop, size: 9, font: fontBold, color: rgb(0.11, 0.1, 0.09) },
    );
    drawPdfText(
      page,
      preparePdfText(
        `Submission #${submission.submissionSequence}  |  Source Rev: Rev ${submission.submittedRevision}  |  Submitted: ${submission.submittedAt}`,
      ),
      { x: margin + 10, y: boxTop - 15, size: 8.5, font: fontMono, color: rgb(0.25, 0.24, 0.22) },
    );
    drawPdfText(page, preparePdfText(`Workflow State: ${SUBMISSION_STATE_LABELS[submission.submissionState].label}`), {
      x: margin + 10,
      y: boxTop - 31,
      size: 9,
      font: fontBold,
      color: rgb(0.11, 0.1, 0.09),
    });
    drawPdfText(
      page,
      preparePdfText(
        `Factory / Sample Approval Status: ${submission.factoryApprovalStatus === 'factory_approved' ? 'FACTORY APPROVED' : 'NOT FACTORY APPROVED (Staff acceptance does not grant factory production approval)'}`,
      ),
      { x: margin + 10, y: boxTop - 47, size: 8.5, font: fontBold, color: rgb(0.65, 0.18, 0.12) },
    );
    drawPdfText(
      page,
      preparePdfText(
        `Snapshot SHA-256: ${submission.snapshotSha256Hex.slice(0, 24)}...  |  Frozen Assets: ${frozenAssets.length}  |  Generated: ${new Date().toISOString()}`,
      ),
      { x: margin + 10, y: boxTop - 62, size: 7.5, font: fontMono, color: rgb(0.35, 0.33, 0.31) },
    );
    y -= 92;

    // Decisions History
    drawLineText(`1. APPEND-ONLY REVIEW DECISION HISTORY (${decisions.length})`, {
      size: 10.5,
      bold: true,
      role: 'H2',
    });
    y -= 2;
    if (decisions.length === 0) {
      drawLineText('No formal review decisions have been recorded yet.', {
        size: 8.5,
        color: rgb(0.4, 0.38, 0.35),
      });
    } else {
      for (const d of decisions) {
        drawLineText(
          `[${d.createdAt}] ${d.decision.toUpperCase()} (${d.fromState} -> ${d.toState}) by ${d.reviewerName} (${d.reviewerRole})`,
          { size: 8.5, bold: true },
        );
        if (d.rationale) {
          drawLineText(`Rationale: ${d.rationale}`, { size: 8.5, indent: 12 });
        }
        y -= 3;
      }
    }

    y -= 8;
    drawLineText(`2. STRUCTURED TECHNICAL FEEDBACK ITEMS (${feedbackItems.length})`, {
      size: 10.5,
      bold: true,
      role: 'H2',
    });
    y -= 2;
    if (feedbackItems.length === 0) {
      drawLineText('No structured technical feedback items logged on this submission.', {
        size: 8.5,
        color: rgb(0.4, 0.38, 0.35),
      });
    } else {
      for (let i = 0; i < feedbackItems.length; i++) {
        const fb = feedbackItems[i];
        drawLineText(
          `#${i + 1} [${fb.priority.toUpperCase()}] ${fb.category} — Section: ${fb.sectionId}${fb.entityCodeOrLabel ? ` | Target: ${fb.entityCodeOrLabel}` : ''} | Status: ${fb.status}`,
          { size: 8.5, bold: true },
        );
        drawLineText(`Author: ${fb.authorName} (${fb.createdAt})`, {
          size: 8,
          indent: 12,
          color: rgb(0.35, 0.33, 0.31),
        });
        drawLineText(`Finding: ${fb.description}`, { size: 8.5, indent: 12 });
        if (fb.requestedCorrection) {
          drawLineText(`Requested Correction: ${fb.requestedCorrection}`, {
            size: 8.5,
            indent: 12,
          });
        }
        if (fb.drawingRef) {
          drawLineText(
            `Drawing Reference: ${fb.drawingRef.drawingTitle || fb.drawingRef.drawingId} (${fb.drawingRef.viewType})${fb.drawingRef.pointX !== undefined ? ` @ (${Math.round(fb.drawingRef.pointX)}, ${Math.round(fb.drawingRef.pointY ?? 0)})` : ''}`,
            { size: 8, indent: 12, mono: true },
          );
        }
        if (fb.customerResponseText) {
          drawLineText(`Customer Response (${fb.customerResponseStatus}): ${fb.customerResponseText}`, {
            size: 8.5,
            indent: 12,
          });
        }
        drawLineText(
          `Reviewer Verification: ${fb.reviewerVerificationStatus}${fb.resolvedByName ? ` by ${fb.resolvedByName} at ${fb.resolvedAt}` : ''}`,
          { size: 8, indent: 12, color: rgb(0.3, 0.28, 0.25) },
        );
        y -= 4;
      }
    }

    const allPages = pdfDoc.getPages();
    const totalPages = allPages.length;
    const approvalNotice =
      submission.factoryApprovalStatus === 'factory_approved'
        ? 'FACTORY APPROVED (EVIDENCE RECORDED)'
        : 'NOT FACTORY APPROVED — REVIEW RECORD ONLY';
    allPages.forEach((p, idx) => {
      markPdfDecoration(p, () =>
        p.drawLine({
          start: { x: margin, y: 36 },
          end: { x: pageWidth - margin, y: 36 },
          thickness: 0.5,
          color: rgb(0.75, 0.72, 0.68),
        }),
      );
      drawPdfText(p, preparePdfText(approvalNotice), {
        x: margin,
        y: 22,
        size: 7.5,
        font: fontMono,
        color: rgb(0.35, 0.33, 0.3),
      });
      drawPdfText(p, `Page ${idx + 1} of ${totalPages}`, {
        x: pageWidth - margin - 65,
        y: 22,
        size: 7.5,
        font: fontMono,
        color: rgb(0.2, 0.2, 0.2),
        role: 'Artifact',
      });
    });

    tags.finish();
    const pdfBytes = await pdfDoc.save();
    const digest = sha256Hex(pdfBytes);

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: submission.organizationId,
      action: 'submission.review_summary_exported',
      targetProjectId: submission.projectId,
      summary: `Generated separate Technical Review Summary PDF for Submission #${submission.submissionSequence} (${submissionId})`,
      metadata: {
        submissionId,
        sha256Hex: digest,
        sizeBytes: pdfBytes.byteLength,
        pageCount: pdfDoc.getPageCount(),
      },
    });

    return {
      pdfBytes,
      fileName: `${sanitizeSegment(submission.styleCode || 'techpack', 40)}_Sub${submission.submissionSequence}_ReviewSummary.pdf`,
      sha256Hex: digest,
      sizeBytes: pdfBytes.byteLength,
      pageCount: pdfDoc.getPageCount(),
    };
  }

  async downloadFrozenAsset(
    actor: ActorIdentity,
    submissionId: string,
    frozenAssetId: string,
  ): Promise<{
    asset: SubmissionFrozenAsset;
    bytes: Uint8Array;
  }> {
    const { summary } = await this.authorizeSubmissionRead(actor, submissionId);
    const frozenAssets = await this.listFrozenAssetsInternal(submissionId);
    const target = frozenAssets.find((a) => a.id === frozenAssetId);
    if (!target) {
      throw new NotFoundError(`Frozen asset "${frozenAssetId}" not found on submission "${submissionId}".`);
    }

    const obj = await this.r2Driver.get(target.immutableR2Key);
    if (!obj) {
      throw new NotFoundError(`Frozen asset binary "${target.fileName}" is missing from immutable storage.`);
    }

    const actualSha = sha256Hex(obj.body);
    if (actualSha !== target.sha256Hex) {
      throw new Error(
        `Integrity mismatch on frozen asset "${target.fileName}": expected SHA-256 ${target.sha256Hex}, got ${actualSha}.`,
      );
    }

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: summary.organizationId,
      action: 'submission.frozen_asset_downloaded',
      targetProjectId: summary.projectId,
      summary: `Downloaded immutable frozen asset "${target.fileName}" from Submission #${summary.submissionSequence}`,
      metadata: {
        submissionId,
        frozenAssetId,
        sha256Hex: actualSha,
        sizeBytes: obj.body.byteLength,
      },
    });

    return { asset: target, bytes: obj.body };
  }

  // ============================================================================
  // 8. DETERMINISTIC SUBMISSION COMPARISON (ALL 14 DOMAINS)
  // ============================================================================

  async compareSubmissions(
    actor: ActorIdentity,
    baseSubmissionId: string,
    targetSubmissionId: string,
  ): Promise<SubmissionComparisonReport> {
    const [baseAuth, targetAuth] = await Promise.all([
      this.authorizeSubmissionRead(actor, baseSubmissionId),
      this.authorizeSubmissionRead(actor, targetSubmissionId),
    ]);

    if (baseAuth.summary.projectId !== targetAuth.summary.projectId) {
      throw new AuthorizationError('Cannot compare submissions belonging to different projects or organizations.');
    }

    const baseProject = migrateProjectSchema(JSON.parse(baseAuth.immutablePayloadJson));
    const targetProject = migrateProjectSchema(JSON.parse(targetAuth.immutablePayloadJson));
    const [baseAssets, targetAssets] = await Promise.all([
      this.listFrozenAssetsInternal(baseSubmissionId),
      this.listFrozenAssetsInternal(targetSubmissionId),
    ]);

    const report = compareSubmissionSnapshots({
      baseSubmission: {
        id: baseAuth.summary.id,
        submissionSequence: baseAuth.summary.submissionSequence,
        submittedRevision: baseAuth.summary.submittedRevision,
        project: baseProject,
        frozenAssets: baseAssets,
      },
      targetSubmission: {
        id: targetAuth.summary.id,
        submissionSequence: targetAuth.summary.submissionSequence,
        submittedRevision: targetAuth.summary.submittedRevision,
        project: targetProject,
        frozenAssets: targetAssets,
      },
    });

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: baseAuth.summary.organizationId,
      action: 'submission.compared',
      targetProjectId: baseAuth.summary.projectId,
      summary: `Compared Submission #${baseAuth.summary.submissionSequence} vs Submission #${targetAuth.summary.submissionSequence} (${report.summaryCounts.totalChanges} field diff(s))`,
      metadata: {
        baseSubmissionId,
        targetSubmissionId,
        totalChanges: report.summaryCounts.totalChanges,
        isIdenticalTechnicalContent: report.isIdenticalTechnicalContent,
      },
    });

    return report;
  }

  async compareProjectVersions(
    actor: ActorIdentity,
    projectId: string,
    baseRefRaw: string,
    targetRefRaw: string,
  ): Promise<SubmissionComparisonReport> {
    this.assertActiveActor(actor);

    const parseVersionRef = (
      raw: string,
      paramName: string,
    ): { kind: 'draft' } | { kind: 'revision'; id: string } | { kind: 'submission'; id: string } => {
      const trimmed = raw.trim();
      if (trimmed === 'draft') return { kind: 'draft' };
      if (trimmed.startsWith('revision:')) {
        const id = trimmed.slice('revision:'.length).trim();
        if (id) return { kind: 'revision', id };
      }
      if (trimmed.startsWith('submission:')) {
        const id = trimmed.slice('submission:'.length).trim();
        if (id) return { kind: 'submission', id };
      }
      throw new Error(`Invalid ${paramName} "${raw}". Expected "draft", "revision:<id>", or "submission:<id>".`);
    };

    const baseRef = parseVersionRef(baseRefRaw, 'baseRef');
    const targetRef = parseVersionRef(targetRefRaw, 'targetRef');

    const rawRow = await this.store.driver
      .prepare('SELECT id, organization_id, payload_json FROM projects WHERE id = ?')
      .bind(projectId)
      .first<{ id: string; organization_id: string; payload_json: string }>();

    if (!rawRow) {
      throw new NotFoundError(`Project "${projectId}" not found.`);
    }

    const subExistsRow = await this.store.driver
      .prepare('SELECT 1 AS found FROM submissions WHERE project_id = ? LIMIT 1')
      .bind(projectId)
      .first<{ found: number }>();
    const hasSubmittedSnapshot = Boolean(subExistsRow);
    const liveProject = migrateProjectSchema(JSON.parse(rawRow.payload_json));

    if (!identityAccessService.canReadProject(actor, liveProject, hasSubmittedSnapshot)) {
      throw new AuthorizationError('Access denied: you are not authorized to compare versions of this project.');
    }

    const canReadWorkingDraft = identityAccessService.canReadWorkingDraft(actor, liveProject);

    const resolveVersionRef = async (
      ref: { kind: 'draft' } | { kind: 'revision'; id: string } | { kind: 'submission'; id: string },
    ): Promise<{
      id: string;
      submissionSequence: number;
      submittedRevision: number;
      project: TechPackProject;
      frozenAssets: SubmissionFrozenAsset[];
    }> => {
      if (ref.kind === 'draft') {
        if (!canReadWorkingDraft) {
          throw new AuthorizationError(
            'Access denied: you are not authorized to compare the private working draft of this project.',
          );
        }
        return {
          id: 'draft',
          submissionSequence: 0,
          submittedRevision: liveProject.revisionNumber,
          project: liveProject,
          frozenAssets: [],
        };
      }

      if (ref.kind === 'revision') {
        if (!canReadWorkingDraft) {
          throw new AuthorizationError(
            'Access denied: you are not authorized to compare private revision snapshots of this project.',
          );
        }
        const revision = await this.store.getRevisionById(actor, projectId, ref.id);
        const revProject = migrateProjectSchema(JSON.parse(revision.snapshotJson));
        return {
          id: `revision:${revision.id}`,
          submissionSequence: 0,
          submittedRevision: revision.revisionNumber,
          project: revProject,
          frozenAssets: [],
        };
      }

      const auth = await this.authorizeSubmissionRead(actor, ref.id);
      if (auth.summary.projectId !== projectId) {
        throw new NotFoundError(`Submission "${ref.id}" does not belong to project "${projectId}".`);
      }
      const subProject = migrateProjectSchema(JSON.parse(auth.immutablePayloadJson));
      const frozenAssets = await this.listFrozenAssetsInternal(ref.id);
      return {
        id: auth.summary.id,
        submissionSequence: auth.summary.submissionSequence,
        submittedRevision: auth.summary.submittedRevision,
        project: subProject,
        frozenAssets,
      };
    };

    const [baseSubmission, targetSubmission] = await Promise.all([
      resolveVersionRef(baseRef),
      resolveVersionRef(targetRef),
    ]);

    const report = compareSubmissionSnapshots({
      baseSubmission,
      targetSubmission,
    });

    await this.store.recordEvent({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: rawRow.organization_id,
      action: 'submission.compared',
      targetProjectId: projectId,
      summary: `Compared ${baseRefRaw.trim()} vs ${targetRefRaw.trim()} (${report.summaryCounts.totalChanges} field diff(s))`,
      metadata: {
        baseRef: baseRefRaw.trim(),
        targetRef: targetRefRaw.trim(),
        totalChanges: report.summaryCounts.totalChanges,
        isIdenticalTechnicalContent: report.isIdenticalTechnicalContent,
      },
    });

    return report;
  }

  // ============================================================================
  // 9. TENANT-ISOLATED IN-APP WORKFLOW NOTIFICATIONS
  // ============================================================================

  async notifyFactoryCommentActivity(
    actor: ActorIdentity,
    params: {
      projectId: string;
      comment: FactoryComment;
      reply?: FactoryCommentReply;
    },
  ): Promise<{ dispatchedCount: number; warnings: string[] }> {
    const warnings: string[] = [];
    let dispatchedCount = 0;

    const projectRow = await this.store.driver
      .prepare('SELECT id, organization_id, payload_json FROM projects WHERE id = ?')
      .bind(params.projectId)
      .first<{ id: string; organization_id: string; payload_json: string }>();
    if (!projectRow) {
      return { dispatchedCount: 0, warnings: [] };
    }

    const project = migrateProjectSchema(JSON.parse(projectRow.payload_json));
    const styleCode = project.style.styleCode || project.style.styleName || 'Tech Pack';
    const sharedFactoryOrgs = new Set(project.sharedWithFactoryOrganizationIds ?? []);

    // Strict tenant isolation: only internal RUN staff/admin, the owning brand org,
    // and factory orgs explicitly shared on this pack (narrowed to comment.factoryOrganizationId when set).
    const allowedOrgIds = new Set<string>(['org_run_apparel_internal', projectRow.organization_id]);
    if (params.comment.factoryOrganizationId) {
      if (sharedFactoryOrgs.has(params.comment.factoryOrganizationId)) {
        allowedOrgIds.add(params.comment.factoryOrganizationId);
      }
    } else {
      for (const factoryOrgId of sharedFactoryOrgs) {
        allowedOrgIds.add(factoryOrgId);
      }
    }

    const orgList = [...allowedOrgIds];
    const placeholders = orgList.map(() => '?').join(', ');
    const eligibleUsers = await this.store.driver
      .prepare(
        `SELECT id, email, display_name, role, organization_id
         FROM users
         WHERE status = 'active' AND organization_id IN (${placeholders})`,
      )
      .bind(...orgList)
      .all<{
        id: string;
        email: string;
        display_name: string;
        role: WorkspaceRole;
        organization_id: string;
      }>();

    const isEligibleUser = (user: { role: WorkspaceRole; organization_id: string }): boolean => {
      if (user.role === 'factory') {
        if (!sharedFactoryOrgs.has(user.organization_id)) return false;
        if (params.comment.factoryOrganizationId && user.organization_id !== params.comment.factoryOrganizationId) {
          return false;
        }
      }
      return allowedOrgIds.has(user.organization_id);
    };

    const userById = new Map<
      string,
      { id: string; email: string; display_name: string; role: WorkspaceRole; organization_id: string }
    >();
    const usersByHandle = new Map<
      string,
      Array<{ id: string; email: string; display_name: string; role: WorkspaceRole; organization_id: string }>
    >();

    for (const user of eligibleUsers) {
      if (!isEligibleUser(user)) continue;
      userById.set(user.id, user);
      const handle = normalizeMentionHandle(user.display_name);
      const existing = usersByHandle.get(handle) ?? [];
      existing.push(user);
      usersByHandle.set(handle, existing);
      const firstToken = handle.split('.')[0];
      if (firstToken && firstToken !== handle) {
        const shortList = usersByHandle.get(firstToken) ?? [];
        shortList.push(user);
        usersByHandle.set(firstToken, shortList);
      }
    }

    const activeText = params.reply ? params.reply.text : params.comment.text;
    const rawMentions = params.reply ? params.reply.mentions : (params.comment.mentions ?? []);
    const textHandles = extractHandlesFromText(activeText);
    const previewSnippet = activeText.length > 220 ? `${activeText.slice(0, 217).trimEnd()}...` : activeText;
    const actionUrl = `/?view=specification&project=${encodeURIComponent(params.projectId)}&place=samples&comment=${encodeURIComponent(params.comment.id)}`;
    const entityKey = params.reply ? params.reply.id : params.comment.id;

    // 1. Resolve valid @mentioned users (skipping the comment/reply author)
    const mentionedUsers = new Map<
      string,
      { id: string; email: string; display_name: string; role: WorkspaceRole; organization_id: string }
    >();

    for (const mention of rawMentions) {
      if (mention.userId) {
        const direct = userById.get(mention.userId);
        if (direct && direct.id !== actor.userId) {
          mentionedUsers.set(direct.id, direct);
          continue;
        }
      }
      const handleKey = mention.handle.trim().toLowerCase();
      const matched = usersByHandle.get(handleKey) ?? [];
      for (const user of matched) {
        if (user.id !== actor.userId) {
          mentionedUsers.set(user.id, user);
        }
      }
    }

    for (const handle of textHandles) {
      const matched = usersByHandle.get(handle) ?? [];
      for (const user of matched) {
        if (user.id !== actor.userId) {
          mentionedUsers.set(user.id, user);
        }
      }
    }

    for (const recipient of mentionedUsers.values()) {
      const warn = await this.dispatchWorkflowNotification({
        recipientOrganizationId: recipient.organization_id,
        recipientRole: recipient.role,
        recipientUserId: recipient.id,
        eventType: 'factory_comment_mentioned',
        projectId: params.projectId,
        submissionId: params.comment.id,
        title: `${actor.displayName} mentioned you in ${styleCode}`,
        message: previewSnippet,
        actionUrl,
        idempotencyKey: `fcm_mention:${entityKey}:${recipient.id}`,
        recipientEmailFallback: recipient.email,
      });
      if (warn) warnings.push(warn);
      else dispatchedCount++;
    }

    // 2. Notify active thread participants (skipping author and users already notified via @mention)
    const participantUserIds = new Set<string>();
    if (params.reply) {
      if (params.comment.receivedByUserId) participantUserIds.add(params.comment.receivedByUserId);
      for (const priorReply of params.comment.replies ?? []) {
        if (priorReply.id !== params.reply.id && priorReply.authorUserId) {
          participantUserIds.add(priorReply.authorUserId);
        }
      }
    } else if (actor.role === 'factory' && project.ownerUserId) {
      participantUserIds.add(project.ownerUserId);
    }

    for (const participantId of participantUserIds) {
      if (participantId === actor.userId || mentionedUsers.has(participantId)) continue;
      const recipient = userById.get(participantId);
      if (!recipient) continue;
      const warn = await this.dispatchWorkflowNotification({
        recipientOrganizationId: recipient.organization_id,
        recipientRole: recipient.role,
        recipientUserId: recipient.id,
        eventType: 'factory_comment_added',
        projectId: params.projectId,
        submissionId: params.comment.id,
        title: params.reply ? `${actor.displayName} replied on ${styleCode}` : `New factory comment on ${styleCode}`,
        message: previewSnippet,
        actionUrl,
        idempotencyKey: `fcm_added:${entityKey}:${recipient.id}`,
        recipientEmailFallback: recipient.email,
      });
      if (warn) warnings.push(warn);
      else dispatchedCount++;
    }

    return { dispatchedCount, warnings };
  }

  private notificationAudience(actor: ActorIdentity): [string, string, WorkspaceRole, WorkspaceRole] {
    this.assertActiveActor(actor);
    return [actor.organizationId, actor.userId, actor.role, actor.role];
  }

  private async countUnreadNotifications(actor: ActorIdentity): Promise<number> {
    const row = await this.store.driver
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM workflow_notifications n
         LEFT JOIN workflow_notification_reads r
           ON r.notification_id = n.id AND r.reader_user_id = ?
         WHERE ${WORKFLOW_NOTIFICATION_AUDIENCE}
           AND n.is_read = 0 AND r.read_at IS NULL`,
      )
      .bind(actor.userId, ...this.notificationAudience(actor))
      .first<{ cnt: number }>();
    return Number(row?.cnt ?? 0);
  }

  async listNotifications(
    actor: ActorIdentity,
    options?: { unreadOnly?: boolean; limit?: number; before?: string },
  ): Promise<{ notifications: WorkflowNotificationRecord[]; unreadCount: number; nextBefore: string | null }> {
    const audience = this.notificationAudience(actor);
    const requestedLimit = options?.limit ?? 40;
    const limit = Number.isSafeInteger(requestedLimit) ? Math.min(100, Math.max(1, requestedLimit)) : 40;
    const unreadFilter = options?.unreadOnly ? 'AND n.is_read = 0 AND r.read_at IS NULL' : '';

    const before = decodeHistoryCursor(options?.before);

    const rows = await this.store.driver
      .prepare(
        `SELECT n.id, n.recipient_user_id, n.recipient_role, n.recipient_organization_id,
                n.event_type, n.project_id, n.submission_id, n.title, n.message, n.action_url,
                (n.is_read = 1 OR r.read_at IS NOT NULL) AS is_read,
                COALESCE(n.read_at, r.read_at) AS read_at, n.created_at
         FROM workflow_notifications n
         LEFT JOIN workflow_notification_reads r
           ON r.notification_id = n.id AND r.reader_user_id = ?
         WHERE ${WORKFLOW_NOTIFICATION_AUDIENCE}
           ${unreadFilter}
           ${before ? 'AND (n.created_at, n.id) < (?, ?)' : ''}
         ORDER BY n.created_at DESC, n.id DESC
         LIMIT ?`,
      )
      .bind(actor.userId, ...audience, ...(before ?? []), limit + 1)
      .all<{
        id: string;
        recipient_user_id: string | null;
        recipient_role: WorkflowNotificationRecord['recipientRole'];
        recipient_organization_id: string;
        event_type: WorkflowNotificationEventType;
        project_id: string;
        submission_id: string;
        title: string;
        message: string;
        action_url: string;
        is_read: number;
        read_at: string | null;
        created_at: string;
      }>();

    const visible = rows.slice(0, limit);
    const oldest = visible.at(-1);
    const nextBefore = oldest && rows.length > limit ? encodeHistoryCursor(oldest.created_at, oldest.id) : null;
    return {
      notifications: visible.map((row) => ({
        id: row.id,
        recipientUserId: row.recipient_user_id,
        recipientRole: row.recipient_role,
        recipientOrganizationId: row.recipient_organization_id,
        eventType: row.event_type,
        projectId: row.project_id,
        submissionId: row.submission_id,
        title: row.title,
        message: row.message,
        actionUrl: row.action_url,
        isRead: row.is_read === 1,
        readAt: row.read_at,
        createdAt: row.created_at,
      })),
      unreadCount: await this.countUnreadNotifications(actor),
      nextBefore,
    };
  }

  async markNotificationRead(actor: ActorIdentity, notificationId: string): Promise<number> {
    const audience = this.notificationAudience(actor);
    const alert = await this.store.driver
      .prepare(`SELECT n.id, n.is_read FROM workflow_notifications n
        WHERE n.id = ? AND ${WORKFLOW_NOTIFICATION_AUDIENCE}`)
      .bind(notificationId, ...audience)
      .first<{ id: string; is_read: number }>();

    if (!alert) throw new NotFoundError('This alert is unavailable.');
    if (alert.is_read === 0) {
      await this.store.driver
        .prepare(
          'INSERT OR IGNORE INTO workflow_notification_reads (notification_id, reader_user_id, read_at) VALUES (?, ?, ?)',
        )
        .bind(alert.id, actor.userId, new Date().toISOString())
        .run();
    }
    return this.countUnreadNotifications(actor);
  }

  async markAllNotificationsRead(actor: ActorIdentity): Promise<{ updatedCount: number; unreadCount: number }> {
    const audience = this.notificationAudience(actor);
    const result = await this.store.driver
      .prepare(
        `INSERT OR IGNORE INTO workflow_notification_reads (notification_id, reader_user_id, read_at)
         SELECT n.id, ?, ? FROM workflow_notifications n
         LEFT JOIN workflow_notification_reads r
           ON r.notification_id = n.id AND r.reader_user_id = ?
         WHERE ${WORKFLOW_NOTIFICATION_AUDIENCE}
           AND n.is_read = 0 AND r.read_at IS NULL`,
      )
      .bind(actor.userId, new Date().toISOString(), actor.userId, ...audience)
      .run();
    return { updatedCount: Number(result.changes ?? 0), unreadCount: await this.countUnreadNotifications(actor) };
  }
}
