import { useId, useMemo, useRef, useState } from 'react';
import { MessageSquarePlus, Upload } from 'lucide-react';
import {
  commentsFromFile,
  createManualFactoryComment,
  isDuplicateComment,
  parseFactoryCommentFile,
} from '../../../domain/factoryCommentEngine';
import type { FactoryComment, FactoryCommentFile } from '../../../domain/factoryCommentSchemas';
import type { TechPackProject } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { Select, SelectItem } from '../../components/Select';
import { StatusChip } from '../../components/StatusChip';
import { TextField } from '../../components/TextField';
import { SAMPLES_STEP } from '../../copy/terms';
import { updateFactoryComment } from './sampleChanges';

export type FactoryCommentsSectionProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
};

const STATUS_LABELS: Record<FactoryComment['status'], string> = {
  open: 'Waiting for a reply',
  answered: 'Answered',
  resolved: 'Resolved',
};

const now = () => new Date().toISOString();

export function FactoryCommentsSection({
  project,
  isReadOnly,
  actorId,
  onChange,
}: FactoryCommentsSectionProps) {
  const composerId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ file: FactoryCommentFile; fileName: string } | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [manualAuthor, setManualAuthor] = useState('');
  const [manualFactory, setManualFactory] = useState('');
  const [manualAbout, setManualAbout] = useState('General');
  const [manualText, setManualText] = useState('');

  const topicOptions = useMemo(() => {
    const base = ['General', 'Measurements', 'Materials & trims', 'Colours', 'Artwork & labels', 'Sewing & packing'];
    const poms = project.pointsOfMeasure.map(p => `${p.pomCode} ${p.name}`);
    return [...base, ...poms];
  }, [project.pointsOfMeasure]);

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
    setComposerOpen(false);
    setMessage({ tone: 'ok', text: 'Comment added to this pack.' });
  };

  const comments = project.factoryComments ?? [];
  const pomById = useMemo(
    () => new Map(project.pointsOfMeasure.map(p => [p.id, p.pomCode])),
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
    const fresh = candidates.filter(candidate => !isDuplicateComment(comments, candidate));
    onChange({ ...project, factoryComments: [...comments, ...fresh], updatedAt: now() });
    setMessage({
      tone: 'ok',
      text: `Added ${fresh.length} comment${fresh.length === 1 ? '' : 's'}${
        candidates.length > fresh.length ? ` (${candidates.length - fresh.length} already in the pack)` : ''
      }. Save the pack to keep them.`,
    });
    setPending(null);
  };

  return (
    <section
      aria-labelledby="samples-factory-title"
      data-testid="factory-comments-panel"
      className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 id="samples-factory-title" className="text-body font-bold">
            {SAMPLES_STEP.factoryTitle} ({comments.length})
          </h3>
          <p className="text-[15px] text-muted">{SAMPLES_STEP.factoryHelp}</p>
        </div>
        {!isReadOnly && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="small"
              isExpanded={composerOpen}
              aria-controls={composerId}
              data-testid="btn-open-manual-factory-comment"
              onPress={() => {
                setComposerOpen(open => !open);
                setMessage(null);
              }}
            >
              <MessageSquarePlus className="size-4" aria-hidden />
              {composerOpen ? 'Close note form' : 'Write a note'}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={e => {
                handleFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <Button size="small" variant="quiet" onPress={() => fileInputRef.current?.click()}>
              <Upload className="size-4" aria-hidden />
              {SAMPLES_STEP.importComments}
            </Button>
          </div>
        )}
      </div>

      {composerOpen && !isReadOnly && (
        <div
          id={composerId}
          data-testid="manual-factory-comment-form"
          className="flex flex-col gap-3 rounded-card border border-hair bg-raised p-4"
        >
          <p className="text-[15px] font-semibold text-text">Add a factory or sample-room comment</p>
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
              onChange={key => {
                if (key !== null) setManualAbout(String(key));
              }}
            >
              {topicOptions.map(topic => (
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
            <Button size="small" variant="quiet" onPress={() => setComposerOpen(false)}>
              {SAMPLES_STEP.cancel}
            </Button>
          </div>
        </div>
      )}

      <div role="status" aria-live="polite">
        {message && (
          <p
            className={`rounded-card bg-wash p-3 text-[15px] ${
              message.tone === 'ok' ? 'text-text' : 'text-danger'
            }`}
          >
            {message.text}
          </p>
        )}
      </div>

      {pending && (
        <div className="flex flex-col gap-3 rounded-card bg-raised p-4">
          <p className="text-[15px] text-text">
            <strong>{pending.fileName}</strong>: {pending.file.comments.length} comment
            {pending.file.comments.length === 1 ? '' : 's'} from {pending.file.author}
            {pending.file.factory ? `, ${pending.file.factory}` : ''}, written on{' '}
            {pending.file.revisionLabel || 'an unknown version'}.
          </p>
          {pending.file.styleCode !== project.style.styleCode && (
            <p className="rounded-button bg-wash p-3 text-[15px] text-danger">
              This file is for style {pending.file.styleCode}, not {project.style.styleCode}. Check you opened the right pack.
            </p>
          )}
          <ul className="flex list-disc flex-col gap-1 pl-5 text-[15px] text-text">
            {pending.file.comments.slice(0, 5).map((comment, idx) => (
              <li key={idx}>
                <strong>{comment.about}:</strong> {comment.text}
              </li>
            ))}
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
        <p className="text-[15px] text-muted">{SAMPLES_STEP.noFactoryComments}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {ordered.map(comment => {
            const code = comment.pomId ? pomById.get(comment.pomId) : undefined;
            return (
              <li key={comment.id} className="flex flex-col gap-3 rounded-card bg-raised p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusChip tone={comment.status === 'open' ? 'warning' : 'done'}>
                    {STATUS_LABELS[comment.status]}
                  </StatusChip>
                  {code && <StatusChip tone="todo">{code}</StatusChip>}
                  <StatusChip tone="todo">
                    {comment.source === 'factory_account' ? 'Factory account' : 'Comment file'}
                  </StatusChip>
                </div>
                <p className="text-[15px] text-muted">
                  <strong className="text-text">{comment.about}</strong> · {comment.author}
                  {comment.factory ? `, ${comment.factory}` : ''} · read{' '}
                  {comment.revisionLabel || 'unknown version'} · received {comment.receivedAt.slice(0, 10)}
                </p>
                <p className="whitespace-pre-wrap text-body text-text">{comment.text}</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <Select
                    label="Status"
                    value={comment.status}
                    isDisabled={isReadOnly}
                    onChange={key => {
                      if (key === null) return;
                      onChange(
                        updateFactoryComment(
                          project,
                          comment.id,
                          { status: String(key) as FactoryComment['status'] },
                          now(),
                        ),
                      );
                    }}
                  >
                    {Object.entries(STATUS_LABELS).map(([val, text]) => (
                      <SelectItem key={val} id={val}>
                        {text}
                      </SelectItem>
                    ))}
                  </Select>
                  <div className="sm:col-span-2">
                    <TextField
                      label="Reply"
                      multiline
                      value={comment.response}
                      isReadOnly={isReadOnly}
                      onChange={response =>
                        onChange(
                          updateFactoryComment(
                            project,
                            comment.id,
                            { response: response.slice(0, 1000) },
                            now(),
                          ),
                        )
                      }
                    />
                    {comment.respondedByName && comment.respondedAt && (
                      <p className="mt-1 text-[13px] text-muted">
                        Replied by {comment.respondedByName} on {comment.respondedAt.slice(0, 10)}.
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
