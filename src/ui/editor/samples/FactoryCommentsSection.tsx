import { ArrowUpRight, AtSign, Languages, MessageSquarePlus, Send, Upload } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  commentsFromFile,
  createManualFactoryComment,
  isDuplicateComment,
  parseFactoryCommentFile,
} from '../../../domain/factoryCommentEngine';
import type { FactoryComment, FactoryCommentFile, FactoryCommentMention } from '../../../domain/factoryCommentSchemas';
import {
  PORTAL_LANGUAGES,
  type PortalLanguageCode,
  translateFactoryStatus,
  translateFactoryText,
  translateFactoryUiLabel,
  translateTopicLabel,
} from '../../../domain/factoryTranslation';
import type { TechPackProject, WorkspaceRole } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { Select, SelectItem } from '../../components/Select';
import { StatusChip } from '../../components/StatusChip';
import { TextField } from '../../components/TextField';
import { SAMPLES_STEP } from '../../copy/terms';
import { updateFactoryComment } from './sampleChanges';

export type MentionCandidate = {
  userId?: string;
  displayName: string;
  handle: string;
  role: WorkspaceRole;
  organizationName: string;
};

export type FactoryCommentsSectionProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  canPostLiveFactoryComments?: boolean;
  canReplyFactoryComments?: boolean;
  actorId: string;
  actorRole?: WorkspaceRole;
  portalLanguage?: PortalLanguageCode;
  onPortalLanguageChange?: (lang: PortalLanguageCode) => void;
  onFactoryCommentUpdated?: (comment: FactoryComment) => void;
  onNavigateToPom?: (pomId: string) => void;
  onChange(next: TechPackProject): void;
};

const now = () => new Date().toISOString();

function toHandle(displayName: string): string {
  const clean = displayName
    .split('(')[0]
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
  return clean || 'member';
}

function activeMentionQuery(text: string): { query: string; startIndex: number } | null {
  const match = /(^|\s)@([a-zA-Z0-9._-]{0,40})$/.exec(text);
  if (!match) return null;
  const startIndex = match.index + match[1].length;
  return { query: match[2].toLowerCase(), startIndex };
}

function collectMentionsInText(text: string, candidates: MentionCandidate[]): FactoryCommentMention[] {
  const seen = new Set<string>();
  const matched: FactoryCommentMention[] = [];
  for (const candidate of candidates) {
    const token = `@${candidate.handle}`;
    if (text.toLowerCase().includes(token.toLowerCase()) && !seen.has(candidate.handle)) {
      seen.add(candidate.handle);
      matched.push({
        ...(candidate.userId ? { userId: candidate.userId } : {}),
        displayName: candidate.displayName,
        handle: candidate.handle,
      });
    }
  }
  return matched;
}

function renderTextWithMentions(text: string) {
  const parts = text.split(/(@[a-zA-Z0-9._-]+)/g);
  const seen = new Map<string, number>();
  return parts.map((part) => {
    const n = seen.get(part) ?? 0;
    seen.set(part, n + 1);
    const key = n === 0 ? part : `${part}:${n}`;
    return part.startsWith('@') && part.length > 1 ? (
      <span
        key={key}
        className="inline-block rounded-chip bg-wash px-1.5 py-0.5 font-mono text-meta font-semibold text-accent"
      >
        {part}
      </span>
    ) : (
      <span key={key}>{part}</span>
    );
  });
}

const ROLE_BADGE_LABELS: Record<WorkspaceRole, string> = {
  factory: 'Factory',
  staff: 'RUN Staff',
  admin: 'Admin',
  customer: 'Brand',
};

export function FactoryCommentsSection({
  project,
  isReadOnly,
  canPostLiveFactoryComments = false,
  canReplyFactoryComments = !isReadOnly,
  actorId,
  actorRole = 'customer',
  portalLanguage = 'en',
  onPortalLanguageChange,
  onFactoryCommentUpdated,
  onNavigateToPom,
  onChange,
}: FactoryCommentsSectionProps) {
  const baseId = useId();
  const liveComposerId = `${baseId}-live-composer`;
  const composerId = `${baseId}-manual-composer`;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ file: FactoryCommentFile; fileName: string } | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  // Live comment composer state (available to factory accounts, staff, and admin)
  const [liveComposerOpen, setLiveComposerOpen] = useState(actorRole === 'factory');
  const [liveAbout, setLiveAbout] = useState('General');
  const [liveText, setLiveText] = useState('');
  const [submittingLive, setSubmittingLive] = useState(false);

  // Offline / manual note form state (kept for non-read-only pack editors)
  const [manualComposerOpen, setManualComposerOpen] = useState(false);
  const [manualAuthor, setManualAuthor] = useState('');
  const [manualFactory, setManualFactory] = useState('');
  const [manualAbout, setManualAbout] = useState('General');
  const [manualText, setManualText] = useState('');

  // Threaded replies state per commentId
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replySubmittingId, setReplySubmittingId] = useState<string | null>(null);
  const [statusUpdatingId, setStatusUpdatingId] = useState<string | null>(null);

  // Display-only translation toggle state
  const [localLanguage, setLocalLanguage] = useState<PortalLanguageCode>(portalLanguage);
  const [showOriginalByComment, setShowOriginalByComment] = useState<Record<string, boolean>>({});
  const activeLanguage = onPortalLanguageChange ? portalLanguage : localLanguage;
  const setLanguage = (next: PortalLanguageCode) => {
    if (onPortalLanguageChange) onPortalLanguageChange(next);
    else setLocalLanguage(next);
  };

  // Mentionable workspace members
  const [remoteMembers, setRemoteMembers] = useState<MentionCandidate[]>([]);

  useEffect(() => {
    if (!canPostLiveFactoryComments && !canReplyFactoryComments) return;
    let cancelled = false;
    techPackApiClient
      .listProjectMentionableMembers(project.id)
      .then((res) => {
        if (cancelled) return;
        setRemoteMembers(
          res.members.map((m) => ({
            userId: m.userId,
            displayName: m.displayName,
            handle: toHandle(m.displayName),
            role: m.role,
            organizationName: m.organizationName,
          })),
        );
      })
      .catch(() => {
        if (!cancelled) setRemoteMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, canPostLiveFactoryComments, canReplyFactoryComments]);

  const comments = project.factoryComments ?? [];

  const mentionCandidates = useMemo(() => {
    const byHandle = new Map<string, MentionCandidate>();
    for (const member of remoteMembers) {
      byHandle.set(member.handle, member);
    }
    for (const comment of comments) {
      if (comment.author) {
        const handle = toHandle(comment.author);
        if (!byHandle.has(handle)) {
          byHandle.set(handle, {
            displayName: comment.author,
            handle,
            role: comment.source === 'factory_account' ? 'factory' : 'staff',
            organizationName: comment.factory || '',
          });
        }
      }
      for (const reply of comment.replies ?? []) {
        const handle = toHandle(reply.authorName);
        if (!byHandle.has(handle)) {
          byHandle.set(handle, {
            userId: reply.authorUserId,
            displayName: reply.authorName,
            handle,
            role: reply.authorRole,
            organizationName: reply.organizationName,
          });
        }
      }
    }
    return [...byHandle.values()];
  }, [remoteMembers, comments]);

  const topicOptions = useMemo(() => {
    const base = ['General', 'Measurements', 'Materials & trims', 'Colours', 'Artwork & labels', 'Sewing & packing'];
    const poms = project.pointsOfMeasure.map((p) => `${p.pomCode} ${p.name}`);
    return [...base, ...poms];
  }, [project.pointsOfMeasure]);

  const pomById = useMemo(
    () => new Map(project.pointsOfMeasure.map((p) => [p.id, { code: p.pomCode, name: p.name }])),
    [project.pointsOfMeasure],
  );

  const ordered = useMemo(
    () =>
      [...comments].sort((a, b) =>
        a.status === b.status
          ? b.receivedAt.localeCompare(a.receivedAt)
          : a.status === 'open'
            ? -1
            : b.status === 'open'
              ? 1
              : 0,
      ),
    [comments],
  );

  const applyMentionToText = (currentText: string, candidate: MentionCandidate, setter: (next: string) => void) => {
    const active = activeMentionQuery(currentText);
    if (active) {
      const before = currentText.slice(0, active.startIndex);
      setter(`${before}@${candidate.handle} `);
    } else {
      const separator = currentText.length === 0 || /\s$/.test(currentText) ? '' : ' ';
      setter(`${currentText}${separator}@${candidate.handle} `);
    }
  };

  const handleSubmitLiveComment = async () => {
    const trimmed = liveText.trim();
    if (!trimmed) {
      setMessage({ tone: 'error', text: 'Write a comment before submitting.' });
      return;
    }
    setSubmittingLive(true);
    setMessage(null);
    try {
      const mentions = collectMentionsInText(trimmed, mentionCandidates);
      const { comment } = await techPackApiClient.addProjectFactoryComment(project.id, {
        about: liveAbout,
        text: trimmed,
        mentions,
      });
      if (onFactoryCommentUpdated) {
        onFactoryCommentUpdated(comment);
      } else {
        onChange({ ...project, factoryComments: [...comments, comment], updatedAt: now() });
      }
      setLiveText('');
      setMessage({ tone: 'ok', text: `Live comment posted on ${comment.revisionLabel || project.revisionLabel}.` });
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not post comment. Try again.',
      });
    } finally {
      setSubmittingLive(false);
    }
  };

  const handlePostReply = async (comment: FactoryComment) => {
    const draft = (replyDrafts[comment.id] ?? '').trim();
    if (!draft) {
      setMessage({ tone: 'error', text: 'Write a reply before sending.' });
      return;
    }
    setReplySubmittingId(comment.id);
    setMessage(null);
    try {
      const mentions = collectMentionsInText(draft, mentionCandidates);
      const { comment: updated } = await techPackApiClient.addProjectFactoryCommentReply(project.id, comment.id, {
        text: draft,
        mentions,
      });
      if (onFactoryCommentUpdated) {
        onFactoryCommentUpdated(updated);
      } else {
        onChange(updateFactoryComment(project, comment.id, updated, now()));
      }
      setReplyDrafts((prev) => ({ ...prev, [comment.id]: '' }));
      setMessage({ tone: 'ok', text: 'Reply posted to thread.' });
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not post reply. Try again.',
      });
    } finally {
      setReplySubmittingId(null);
    }
  };

  const handleStatusChange = async (comment: FactoryComment, nextStatus: FactoryComment['status']) => {
    if (nextStatus === comment.status) return;
    if (canReplyFactoryComments) {
      setStatusUpdatingId(comment.id);
      setMessage(null);
      try {
        const { comment: updated } = await techPackApiClient.updateProjectFactoryCommentStatus(
          project.id,
          comment.id,
          nextStatus,
        );
        if (onFactoryCommentUpdated) {
          onFactoryCommentUpdated(updated);
        } else {
          onChange(updateFactoryComment(project, comment.id, updated, now()));
        }
      } catch (err) {
        setMessage({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Could not update status.',
        });
      } finally {
        setStatusUpdatingId(null);
      }
      return;
    }
    if (!isReadOnly) {
      onChange(updateFactoryComment(project, comment.id, { status: nextStatus }, now()));
    }
  };

  const handleAddManualComment = () => {
    if (!manualText.trim()) {
      setMessage({ tone: 'error', text: 'Write a short note before adding the comment.' });
      return;
    }
    const created = createManualFactoryComment(
      project,
      {
        author: manualAuthor.trim() || 'Team note',
        factory: manualFactory.trim(),
        about: manualAbout,
        text: manualText.trim(),
      },
      actorId,
      now(),
    );
    onChange({ ...project, factoryComments: [...comments, created], updatedAt: now() });
    setManualText('');
    setManualComposerOpen(false);
    setMessage({ tone: 'ok', text: 'Comment added to this pack.' });
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    const parsed = parseFactoryCommentFile(await file.text());
    if (!parsed.ok) {
      setPending(null);
      setMessage({ tone: 'error', text: parsed.error });
      return;
    }
    setPending({ file: parsed.file, fileName: file.name });
    setMessage(null);
  };

  const importPending = () => {
    if (!pending) return;
    const candidates = commentsFromFile(project, pending.file, actorId);
    const fresh = candidates.filter((candidate) => !isDuplicateComment(comments, candidate));
    onChange({ ...project, factoryComments: [...comments, ...fresh], updatedAt: now() });
    setMessage({
      tone: 'ok',
      text: `Added ${fresh.length} comment${fresh.length === 1 ? '' : 's'}${
        candidates.length > fresh.length ? ` (${candidates.length - fresh.length} already in the pack)` : ''
      }. Save the pack to keep them.`,
    });
    setPending(null);
  };

  const availableStatuses: FactoryComment['status'][] =
    actorRole === 'factory' ? ['open', 'resolved'] : ['open', 'answered', 'resolved'];

  const liveMentionActive = activeMentionQuery(liveText);
  const liveMentionSuggestions = useMemo(() => {
    if (!liveMentionActive) return [];
    const q = liveMentionActive.query;
    return mentionCandidates.filter((c) => c.handle.includes(q) || c.displayName.toLowerCase().includes(q)).slice(0, 6);
  }, [liveMentionActive, mentionCandidates]);

  const sectionTitle = translateFactoryUiLabel('factoryTitle', SAMPLES_STEP.factoryTitle, activeLanguage);
  const sectionHelp = translateFactoryUiLabel('factoryHelp', SAMPLES_STEP.factoryHelp, activeLanguage);

  return (
    <section
      aria-labelledby="samples-factory-title"
      data-testid="factory-comments-panel"
      className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 id="samples-factory-title" className="text-body font-bold">
            {sectionTitle} ({comments.length})
          </h3>
          {activeLanguage !== 'en' && (
            <p className="text-meta text-muted" data-testid="factory-translation-active-notice">
              {translateFactoryUiLabel(
                'translatedNotice',
                'Showing translation (original English preserved)',
                activeLanguage,
              )}
            </p>
          )}
          <p className="text-label text-muted">{sectionHelp}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5" data-testid="factory-translation-control">
            <Languages className="size-4 text-muted" aria-hidden />
            <label htmlFor="factory-comments-lang-select" className="sr-only">
              Display language
            </label>
            <select
              id="factory-comments-lang-select"
              data-testid="factory-translation-select"
              value={activeLanguage}
              onChange={(e) => setLanguage(e.target.value as PortalLanguageCode)}
              className="min-h-11 rounded-button border border-line-control bg-raised px-2.5 py-1 text-compact text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
            >
              {PORTAL_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.code === 'en' ? lang.label : `${lang.nativeLabel} — ${lang.label}`}
                </option>
              ))}
            </select>
          </div>

          {canPostLiveFactoryComments && (
            <Button
              size="small"
              variant="primary"
              isExpanded={liveComposerOpen}
              aria-controls={liveComposerId}
              data-testid="btn-open-live-factory-comment"
              onPress={() => {
                setLiveComposerOpen((open) => !open);
                setMessage(null);
              }}
            >
              <MessageSquarePlus className="size-4" aria-hidden />
              {liveComposerOpen
                ? 'Hide comment box'
                : translateFactoryUiLabel('writeComment', 'Post live comment', activeLanguage)}
            </Button>
          )}

          {!isReadOnly && (
            <>
              <Button
                size="small"
                variant="quiet"
                isExpanded={manualComposerOpen}
                aria-controls={composerId}
                data-testid="btn-open-manual-factory-comment"
                onPress={() => {
                  setManualComposerOpen((open) => !open);
                  setMessage(null);
                }}
              >
                <MessageSquarePlus className="size-4" aria-hidden />
                {manualComposerOpen ? 'Close note form' : 'Write a note'}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  handleFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <Button
                size="small"
                variant="quiet"
                data-testid="btn-import-factory-comments-json"
                onPress={() => fileInputRef.current?.click()}
              >
                <Upload className="size-4" aria-hidden />
                {SAMPLES_STEP.importComments}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Live server-backed factory comment composer */}
      {canPostLiveFactoryComments && liveComposerOpen && (
        <div
          id={liveComposerId}
          data-testid="live-factory-comment-form"
          className="flex flex-col gap-3 rounded-card border border-line bg-raised p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-label font-semibold text-text">
              {translateFactoryUiLabel('writeComment', 'Post a live factory comment', activeLanguage)}
            </p>
            <span className="font-mono text-meta text-muted">
              Active revision: {project.revisionLabel || `Rev ${project.revisionNumber}`}
            </span>
          </div>

          <Select
            label="Topic or measurement (POM)"
            value={liveAbout}
            onChange={(key) => {
              if (key !== null) setLiveAbout(String(key));
            }}
          >
            {topicOptions.map((topic) => (
              <SelectItem key={topic} id={topic}>
                {topic}
              </SelectItem>
            ))}
          </Select>

          <div className="flex flex-col gap-1.5">
            <TextField
              label="Comment or question"
              value={liveText}
              onChange={setLiveText}
              multiline
              isDisabled={submittingLive}
              placeholder="Ask about a measurement, fabric, or sewing detail. Type @ to mention a teammate…"
            />
            {liveMentionSuggestions.length > 0 && (
              <ul
                aria-label="Mention suggestions"
                data-testid="live-comment-mention-menu"
                className="flex flex-col gap-1 rounded-card border border-line bg-surface p-1.5 shadow-sm"
              >
                {liveMentionSuggestions.map((candidate) => (
                  <li key={candidate.handle}>
                    <button
                      type="button"
                      data-testid={`mention-option-${candidate.handle}`}
                      onClick={() => applyMentionToText(liveText, candidate, setLiveText)}
                      className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-button px-2.5 py-1.5 text-left text-compact hover:bg-wash"
                    >
                      <span className="font-semibold text-text">@{candidate.handle}</span>
                      <span className="text-meta text-muted">
                        {candidate.displayName} · {ROLE_BADGE_LABELS[candidate.role]}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="small"
              variant="primary"
              data-testid="btn-submit-live-factory-comment"
              isDisabled={submittingLive || !liveText.trim()}
              onPress={() => void handleSubmitLiveComment()}
            >
              <Send className="size-4" aria-hidden />
              {submittingLive ? 'Posting…' : 'Post live comment'}
            </Button>
            {mentionCandidates.length > 0 && (
              <Button
                size="small"
                variant="quiet"
                onPress={() =>
                  setLiveText((prev) => (prev.endsWith('@') ? prev : `${prev}${prev && !/\s$/.test(prev) ? ' ' : ''}@`))
                }
              >
                <AtSign className="size-4" aria-hidden />
                Mention
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Manual offline note form (preserved for pack editors) */}
      {manualComposerOpen && !isReadOnly && (
        <div
          id={composerId}
          data-testid="manual-factory-comment-form"
          className="flex flex-col gap-3 rounded-card border border-line bg-raised p-4"
        >
          <p className="text-label font-semibold text-text">Add a factory or sample-room note (saved with pack)</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <TextField
              label="From (name)"
              value={manualAuthor}
              onChange={setManualAuthor}
              placeholder="e.g. Pattern master"
            />
            <TextField
              label="Factory or unit (optional)"
              value={manualFactory}
              onChange={setManualFactory}
              placeholder="e.g. RUN Unit 2"
            />
            <Select
              label="Topic"
              value={manualAbout}
              onChange={(key) => {
                if (key !== null) setManualAbout(String(key));
              }}
            >
              {topicOptions.map((topic) => (
                <SelectItem key={topic} id={topic}>
                  {topic}
                </SelectItem>
              ))}
            </Select>
          </div>
          <TextField
            label="Comment or question"
            value={manualText}
            onChange={setManualText}
            multiline
            placeholder="Write what the sample room asked or spotted…"
          />
          <div className="flex flex-wrap gap-2">
            <Button size="small" data-testid="btn-submit-manual-factory-comment" onPress={handleAddManualComment}>
              Add comment
            </Button>
            <Button size="small" variant="quiet" onPress={() => setManualComposerOpen(false)}>
              {SAMPLES_STEP.cancel}
            </Button>
          </div>
        </div>
      )}

      <div role="status" aria-live="polite">
        {message && (
          <p
            data-testid="factory-comments-status-message"
            className={`rounded-card bg-wash p-3 text-label ${message.tone === 'ok' ? 'text-text' : 'text-danger'}`}
          >
            {message.text}
          </p>
        )}
      </div>

      {/* Offline .json import preview */}
      {pending && (
        <div className="flex flex-col gap-3 rounded-card bg-raised p-4">
          <p className="text-label text-text">
            <strong>{pending.fileName}</strong>: {pending.file.comments.length} comment
            {pending.file.comments.length === 1 ? '' : 's'} from {pending.file.author}
            {pending.file.factory ? `, ${pending.file.factory}` : ''}, written on{' '}
            {pending.file.revisionLabel || 'an unknown version'}.
          </p>
          {pending.file.styleCode !== project.style.styleCode && (
            <p className="rounded-button bg-wash p-3 text-label text-danger">
              This file is for style {pending.file.styleCode}, not {project.style.styleCode}. Check you opened the right
              pack.
            </p>
          )}
          <ul className="flex list-disc flex-col gap-1 pl-5 text-label text-text">
            {(() => {
              const seen = new Map<string, number>();
              return pending.file.comments.slice(0, 5).map((comment) => {
                const base = `${comment.about}:${comment.text}`;
                const n = seen.get(base) ?? 0;
                seen.set(base, n + 1);
                return (
                  <li key={n === 0 ? base : `${base}:${n}`}>
                    <strong>{comment.about}:</strong> {comment.text}
                  </li>
                );
              });
            })()}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button onPress={importPending}>Add to this pack</Button>
            <Button variant="quiet" onPress={() => setPending(null)}>
              {SAMPLES_STEP.cancel}
            </Button>
          </div>
        </div>
      )}

      {ordered.length === 0 ? (
        <p className="text-label text-muted">{SAMPLES_STEP.noFactoryComments}</p>
      ) : (
        <ul className="flex flex-col gap-4" data-testid="factory-comments-list">
          {ordered.map((comment) => {
            const pomInfo = comment.pomId ? pomById.get(comment.pomId) : undefined;
            const showOriginal = Boolean(showOriginalByComment[comment.id]);
            const effectiveLang: PortalLanguageCode = showOriginal ? 'en' : activeLanguage;
            const displayedAbout = translateTopicLabel(comment.about, effectiveLang);
            const displayedText = translateFactoryText(comment.text, effectiveLang);
            const replies = comment.replies ?? [];
            const replyDraft = replyDrafts[comment.id] ?? '';
            const replyMentionActive = activeMentionQuery(replyDraft);
            const replyMentionSuggestions = replyMentionActive
              ? mentionCandidates
                  .filter(
                    (c) =>
                      c.handle.includes(replyMentionActive.query) ||
                      c.displayName.toLowerCase().includes(replyMentionActive.query),
                  )
                  .slice(0, 6)
              : [];

            return (
              <li
                key={comment.id}
                data-testid={`factory-comment-card-${comment.id}`}
                className="flex flex-col gap-3 rounded-card bg-raised p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusChip tone={comment.status === 'open' ? 'warning' : 'done'}>
                      {translateFactoryStatus(comment.status, effectiveLang)}
                    </StatusChip>
                    {pomInfo &&
                      comment.pomId &&
                      (() => {
                        const linkedPomId = comment.pomId;
                        return onNavigateToPom ? (
                          <button
                            type="button"
                            data-testid={`pom-link-chip-${pomInfo.code}`}
                            onClick={() => onNavigateToPom(linkedPomId)}
                            className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-chip bg-wash px-2.5 py-0.5 font-mono text-meta font-semibold text-accent outline-hidden transition-colors hover:bg-surface focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                            title={`Jump to ${pomInfo.code} ${pomInfo.name} in Measurements`}
                          >
                            <span>{pomInfo.code}</span>
                            <ArrowUpRight className="size-3.5" aria-hidden />
                          </button>
                        ) : (
                          <StatusChip tone="todo">{pomInfo.code}</StatusChip>
                        );
                      })()}
                    <StatusChip tone="todo">
                      {comment.source === 'factory_account' ? 'Factory account' : 'Comment file'}
                    </StatusChip>
                    {comment.revisionLabel && (
                      <span className="font-mono text-meta text-muted">{comment.revisionLabel}</span>
                    )}
                  </div>

                  {activeLanguage !== 'en' && (
                    <Button
                      size="small"
                      variant="quiet"
                      data-testid={`btn-toggle-original-${comment.id}`}
                      onPress={() => setShowOriginalByComment((prev) => ({ ...prev, [comment.id]: !prev[comment.id] }))}
                    >
                      {showOriginal
                        ? translateFactoryUiLabel('showTranslated', 'Show translation', activeLanguage)
                        : translateFactoryUiLabel('showOriginal', 'Show original English', activeLanguage)}
                    </Button>
                  )}
                </div>

                <p className="text-label text-muted">
                  <strong className="text-text">{displayedAbout}</strong> · {comment.author}
                  {comment.factory ? `, ${comment.factory}` : ''} · read {comment.revisionLabel || 'unknown version'} ·
                  received {comment.receivedAt.slice(0, 10)}
                </p>

                <p
                  className="whitespace-pre-wrap text-body text-text"
                  data-testid={`factory-comment-body-${comment.id}`}
                >
                  {renderTextWithMentions(displayedText)}
                </p>

                {/* Legacy flat response (backward compatibility without data loss) */}
                {comment.response.trim() !== '' && (
                  <div
                    data-testid={`factory-comment-legacy-response-${comment.id}`}
                    className="flex flex-col gap-1 rounded-card border-l-2 border-accent bg-wash px-3.5 py-2.5"
                  >
                    <p className="text-meta font-semibold text-muted">
                      {comment.respondedByName ? `${comment.respondedByName}` : 'Previous reply'}
                      {comment.respondedAt ? ` · ${comment.respondedAt.slice(0, 10)}` : ''}
                    </p>
                    <p className="whitespace-pre-wrap text-label text-text">
                      {renderTextWithMentions(translateFactoryText(comment.response, effectiveLang))}
                    </p>
                  </div>
                )}

                {/* Multi-turn append-only threaded replies */}
                {replies.length > 0 && (
                  <ol
                    className="flex flex-col gap-2 border-l-2 border-line pl-3.5"
                    data-testid={`factory-comment-replies-${comment.id}`}
                  >
                    {replies.map((reply) => (
                      <li
                        key={reply.id}
                        data-testid={`factory-comment-reply-${reply.id}`}
                        className="flex flex-col gap-1 rounded-card bg-wash px-3.5 py-2.5"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-meta text-muted">
                          <strong className="text-text">{reply.authorName}</strong>
                          <span className="rounded-chip bg-surface px-1.5 py-0.5 text-micro font-semibold text-muted">
                            {ROLE_BADGE_LABELS[reply.authorRole]}
                          </span>
                          {reply.organizationName && <span>{reply.organizationName}</span>}
                          <span>· {reply.createdAt.slice(0, 10)}</span>
                        </div>
                        <p className="whitespace-pre-wrap text-label text-text">
                          {renderTextWithMentions(translateFactoryText(reply.text, effectiveLang))}
                        </p>
                      </li>
                    ))}
                  </ol>
                )}

                {/* Status & Threaded Reply Composer */}
                <div className="grid grid-cols-1 gap-4 border-t border-line pt-3 sm:grid-cols-3">
                  <Select
                    label="Status"
                    value={comment.status}
                    isDisabled={
                      statusUpdatingId === comment.id ||
                      (!canReplyFactoryComments && isReadOnly) ||
                      (actorRole === 'factory' &&
                        comment.status === 'answered' &&
                        !availableStatuses.includes('answered'))
                    }
                    onChange={(key) => {
                      if (key === null) return;
                      void handleStatusChange(comment, String(key) as FactoryComment['status']);
                    }}
                  >
                    {(actorRole === 'factory' && comment.status === 'answered'
                      ? (['open', 'answered', 'resolved'] as const)
                      : availableStatuses
                    ).map((val) => (
                      <SelectItem key={val} id={val}>
                        {translateFactoryStatus(val, effectiveLang)}
                      </SelectItem>
                    ))}
                  </Select>

                  <div className="flex flex-col gap-2 sm:col-span-2">
                    {canReplyFactoryComments ? (
                      <>
                        <TextField
                          label="Add a reply"
                          multiline
                          value={replyDraft}
                          isDisabled={replySubmittingId === comment.id}
                          placeholder={translateFactoryUiLabel(
                            'replyPlaceholder',
                            'Write a reply. Type @ to mention a teammate…',
                            effectiveLang,
                          )}
                          onChange={(val) => setReplyDrafts((prev) => ({ ...prev, [comment.id]: val }))}
                        />
                        {replyMentionSuggestions.length > 0 && (
                          <ul
                            aria-label="Reply mention suggestions"
                            data-testid={`reply-mention-menu-${comment.id}`}
                            className="flex flex-col gap-1 rounded-card border border-line bg-surface p-1.5 shadow-sm"
                          >
                            {replyMentionSuggestions.map((candidate) => (
                              <li key={candidate.handle}>
                                <button
                                  type="button"
                                  data-testid={`reply-mention-option-${candidate.handle}`}
                                  onClick={() =>
                                    applyMentionToText(replyDraft, candidate, (next) =>
                                      setReplyDrafts((prev) => ({ ...prev, [comment.id]: next })),
                                    )
                                  }
                                  className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-button px-2.5 py-1.5 text-left text-compact hover:bg-wash"
                                >
                                  <span className="font-semibold text-text">@{candidate.handle}</span>
                                  <span className="text-meta text-muted">
                                    {candidate.displayName} · {ROLE_BADGE_LABELS[candidate.role]}
                                  </span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="small"
                            data-testid={`btn-post-reply-${comment.id}`}
                            isDisabled={replySubmittingId === comment.id || !replyDraft.trim()}
                            onPress={() => void handlePostReply(comment)}
                          >
                            <Send className="size-4" aria-hidden />
                            {replySubmittingId === comment.id
                              ? 'Sending…'
                              : translateFactoryUiLabel('postReply', 'Post reply', effectiveLang)}
                          </Button>
                          {mentionCandidates.length > 0 && (
                            <Button
                              size="small"
                              variant="quiet"
                              onPress={() =>
                                setReplyDrafts((prev) => {
                                  const cur = prev[comment.id] ?? '';
                                  return {
                                    ...prev,
                                    [comment.id]: cur.endsWith('@')
                                      ? cur
                                      : `${cur}${cur && !/\s$/.test(cur) ? ' ' : ''}@`,
                                  };
                                })
                              }
                            >
                              <AtSign className="size-4" aria-hidden />
                              Mention
                            </Button>
                          )}
                        </div>
                      </>
                    ) : (
                      <p className="text-compact text-muted">
                        {project.lifecycleState === 'archived'
                          ? 'Replies are read-only on archived packs.'
                          : 'Replies are read-only for viewer accounts.'}
                      </p>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
