import { type FactoryComment, type FactoryCommentFile, FactoryCommentFileSchema } from './factoryCommentSchemas';
import type { TechPackProject } from './schemas';
import { sharedStepName } from './stepNames';

const MAX_COMMENT_FILE_BYTES = 512 * 1024;

export type ParsedCommentFile = { ok: true; file: FactoryCommentFile } | { ok: false; error: string };

/** Reads a comment file sent back by a factory. The file is untrusted: size, shape and lengths are checked. */
export function parseFactoryCommentFile(text: string): ParsedCommentFile {
  if (new TextEncoder().encode(text).byteLength > MAX_COMMENT_FILE_BYTES) {
    return { ok: false, error: 'The comment file is larger than 512 KB.' };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This is not a comment file saved from a reading copy.' };
  }
  const parsed = FactoryCommentFileSchema.safeParse(data);
  if (!parsed.success) {
    return {
      ok: false,
      error:
        `The comment file is not in the expected format: ${parsed.error.issues[0]?.path.join('.') || 'unknown field'} ${parsed.error.issues[0]?.message ?? ''}`.trim(),
    };
  }
  return { ok: true, file: parsed.data };
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
}

/** Matches "POM-01" or "POM-01 Chest width" to a measurement code. */
export function pomForTopic(project: Pick<TechPackProject, 'pointsOfMeasure'>, about: string): string | undefined {
  const head = about.trim().split(/\s+/)[0]?.toUpperCase();
  return project.pointsOfMeasure.find((pom) => pom.pomCode.toUpperCase() === head)?.id;
}

export function commentsFromFile(
  project: TechPackProject,
  file: FactoryCommentFile,
  actorId: string,
  nowIso = new Date().toISOString(),
  makeId: (prefix: string) => string = newId,
): FactoryComment[] {
  return file.comments.map((comment) => {
    const pomId = pomForTopic(project, comment.about);
    return {
      id: makeId('fcm'),
      source: 'reading_copy_file',
      author: file.author,
      factory: file.factory,
      about: comment.about || 'General',
      ...(pomId ? { pomId } : {}),
      text: comment.text,
      revisionLabel: file.revisionLabel,
      receivedAt: nowIso,
      receivedByUserId: actorId,
      status: 'open',
      response: '',
    };
  });
}

/** Creates a single factory/production note typed directly in the studio without a JSON upload. */
export function createManualFactoryComment(
  project: Pick<TechPackProject, 'pointsOfMeasure' | 'revisionLabel'>,
  input: { author: string; factory?: string; about: string; text: string },
  actorId: string,
  nowIso = new Date().toISOString(),
  makeId: (prefix: string) => string = newId,
): FactoryComment {
  const about = input.about.trim() || 'General';
  const text = input.text.trim();
  const author = input.author.trim() || 'Production note';
  const factory = (input.factory ?? '').trim();
  const pomId = pomForTopic(project, about);
  return {
    id: makeId('fcm'),
    source: 'reading_copy_file',
    author,
    factory,
    about,
    ...(pomId ? { pomId } : {}),
    text,
    revisionLabel: project.revisionLabel,
    receivedAt: nowIso,
    receivedByUserId: actorId,
    status: 'open',
    response: '',
  };
}

/** Comments already in the pack whose author, topic and text match, so a file imported twice adds nothing. */
export function isDuplicateComment(existing: FactoryComment[], candidate: FactoryComment): boolean {
  return existing.some(
    (comment) =>
      comment.author === candidate.author && comment.about === candidate.about && comment.text === candidate.text,
  );
}

/**
 * Server-side rules for factory comments: what the factory wrote never changes and is never deleted;
 * the server stamps who brought a comment in and who replied; comments sent through a browser save are
 * always file comments (only the factory-account endpoint creates account comments).
 */
export function guardFactoryCommentsOnSave(
  existingComments: FactoryComment[] | undefined,
  incomingComments: FactoryComment[] | undefined,
  actor: { userId: string; displayName: string },
  nowIso: string,
): FactoryComment[] | undefined {
  if (!existingComments && !incomingComments) return undefined;
  const existingById = new Map((existingComments ?? []).map((comment) => [comment.id, comment]));
  const result = (incomingComments ?? []).map((incoming): FactoryComment => {
    const before = existingById.get(incoming.id);
    const base: FactoryComment = before
      ? {
          ...before,
          status: incoming.status,
          response: incoming.response,
          ...(before.replies ? { replies: before.replies } : {}),
          ...(before.mentions ? { mentions: before.mentions } : {}),
        }
      : (() => {
          const { factoryOrganizationId: _org, guestLinkId: _guestLinkId, replies: _replies, ...rest } = incoming;
          return { ...rest, source: 'reading_copy_file' as const, receivedAt: nowIso, receivedByUserId: actor.userId };
        })();
    const responseChanged = (before?.response ?? '') !== base.response;
    if (responseChanged && base.response.trim()) {
      return { ...base, respondedByUserId: actor.userId, respondedByName: actor.displayName, respondedAt: nowIso };
    }
    if (!before) {
      const { respondedByUserId: _u, respondedByName: _n, respondedAt: _a, ...rest } = base;
      return rest;
    }
    return {
      ...base,
      respondedByUserId: before.respondedByUserId,
      respondedByName: before.respondedByName,
      respondedAt: before.respondedAt,
    };
  });
  const incomingIds = new Set(result.map((comment) => comment.id));
  for (const comment of existingComments ?? []) if (!incomingIds.has(comment.id)) result.push(comment);
  return result;
}

export function factoryCommentFindings(project: Pick<TechPackProject, 'factoryComments'>): Array<{
  id: string;
  ruleId: 'FAC-001';
  severity: 'info';
  category: 'sample_follow_up';
  section: 'samples';
  entityId: string;
  title: string;
  detail: string;
  remediationHint: string;
}> {
  const open = (project.factoryComments ?? []).filter((comment) => comment.status === 'open');
  if (open.length === 0) return [];
  return [
    {
      id: 'fac001',
      ruleId: 'FAC-001',
      severity: 'info',
      category: 'sample_follow_up',
      section: 'samples',
      entityId: open[0].id,
      title: `${open.length} factory comment${open.length === 1 ? '' : 's'} waiting for a reply`,
      detail: open
        .slice(0, 3)
        .map((comment) => `${comment.about}: ${comment.text.slice(0, 80)}`)
        .join(' · '),
      remediationHint: `Open ${sharedStepName('samples')}, then Factory comments.`,
    },
  ];
}
