import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AuditEvent } from '../domain/schemas';
import { techPackApiClient } from '../services/apiClient';
import type { ActorIdentity } from '../services/contracts';

interface SystemGovernanceViewProps {
  activeTab: 'audit' | 'architecture';
  activeActor: ActorIdentity | null;
}

const activityNames: Partial<Record<AuditEvent['action'], string>> = {
  'auth.login_succeeded': 'Signed in',
  'auth.login_failed': 'Sign-in failed',
  'auth.invitation_created': 'Invitation created',
  'auth.invitation_accepted': 'Invitation accepted',
  'auth.password_recovery_requested': 'Password reset requested',
  'auth.password_reset_completed': 'Password changed',
  'project.created': 'Pack created',
  'project.updated': 'Pack saved',
  'submission.created': 'Pack submitted',
  'submission.review_started': 'Review started',
  'submission.decision_recorded': 'Review decision recorded',
  'pdf.exported': 'PDF created',
};

const areaNames: Record<string, string> = {
  auth: 'Account',
  project: 'Pack',
  submission: 'Review',
  bom: 'Materials',
  pdf: 'PDF',
};

function activityTitle(action: AuditEvent['action']) {
  const [area, name] = action.split('.');
  return activityNames[action] ?? `${areaNames[area] ?? area} · ${name?.replaceAll('_', ' ') ?? 'activity'}`;
}

function AuditLog({ actor }: { actor: ActorIdentity }) {
  const [search, setSearch] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<{
    key: string;
    events: AuditEvent[];
    nextBefore: string | null;
  } | null>(null);
  const [failedKey, setFailedKey] = useState('');
  const [older, setOlder] = useState<{ key: string; loading: boolean; failed: boolean } | null>(null);
  const olderRequest = useRef<AbortController | null>(null);
  const olderFocus = useRef<{ count: number; from: HTMLButtonElement } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const query = search.trim();
  const key = JSON.stringify([query, attempt]);
  const current = data?.key === key ? data : null;
  const failure = failedKey === key;
  const loading = !current && !failure;
  const loadingOlder = older?.key === key && older.loading;
  const olderFailed = older?.key === key && older.failed;
  const count = current?.events.length ?? 0;

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        techPackApiClient.listAuditEvents({ search: query, limit: 25, signal: controller.signal }).then(
          (result) => {
            if (!controller.signal.aborted) setData({ key, ...result });
          },
          () => {
            if (!controller.signal.aborted) setFailedKey(key);
          },
        );
      },
      query ? 200 : 0,
    );

    return () => {
      window.clearTimeout(timer);
      controller.abort();
      olderRequest.current?.abort();
      olderRequest.current = null;
      olderFocus.current = null;
    };
  }, [key, query]);

  useLayoutEffect(() => {
    const previous = olderFocus.current;
    if (!previous || loadingOlder) return;
    olderFocus.current = null;
    if (
      count <= previous.count ||
      (document.activeElement !== previous.from && document.activeElement !== document.body)
    )
      return;
    const newActivity = list.current?.children[previous.count]?.querySelector('h3');
    newActivity?.focus({ preventScroll: true });
    newActivity?.scrollIntoView({ block: 'nearest' });
  }, [count, loadingOlder]);

  async function showOlder(button: HTMLButtonElement) {
    if (!current?.nextBefore || olderRequest.current) return;
    const controller = new AbortController();
    olderRequest.current = controller;
    if (document.activeElement === button) olderFocus.current = { count, from: button };
    setOlder({ key, loading: true, failed: false });
    try {
      const result = await techPackApiClient.listAuditEvents({
        search: query,
        before: current.nextBefore,
        limit: 25,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setData({ key, events: [...current.events, ...result.events], nextBefore: result.nextBefore });
        setOlder({ key, loading: false, failed: false });
      }
    } catch {
      if (!controller.signal.aborted) setOlder({ key, loading: false, failed: true });
    } finally {
      if (olderRequest.current === controller) olderRequest.current = null;
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Audit log</h1>
          <p className="mt-1 text-sm text-muted">
            {actor.role === 'admin' ? 'Activity across workspaces' : `Activity in ${actor.organizationName}`}
          </p>
        </div>
        <button
          type="button"
          disabled={loading || loadingOlder}
          onClick={() => setAttempt((n) => n + 1)}
          className="studio-secondary text-sm"
        >
          Refresh activity
        </button>
      </header>

      <label className="block max-w-lg text-sm font-semibold">
        Search activity
        <input
          type="search"
          value={search}
          maxLength={160}
          onChange={(event) => {
            const next = event.target.value;
            setSearch(next);
            if (next.trim() !== query) setAttempt((n) => n + 1);
          }}
          placeholder="Event, workspace, person or pack"
          className="mt-1 block min-h-11 w-full rounded-lg border border-line-control bg-raised px-3 py-2 text-sm font-normal"
        />
      </label>

      <section aria-label="Audit results" className="min-w-0 rounded-xl border border-hair bg-raised">
        <div className="border-b border-hair bg-surface p-4">
          <p role="status" className="text-sm text-muted">
            {loading ? 'Loading activity…' : current ? `${count} ${count === 1 ? 'record' : 'records'} shown` : ''}
          </p>
        </div>
        {failure && (
          <div className="space-y-2 p-4">
            <p role="alert" className="text-sm text-danger">
              Couldn’t load the audit log.
            </p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="studio-secondary text-sm">
              Try again
            </button>
          </div>
        )}
        {current && !count && (
          <p className="p-4 text-sm text-muted">
            {query ? 'No activity matches your search.' : 'No activity recorded yet.'}
          </p>
        )}
        {!!count && (
          <ul ref={list} aria-label="Audit entries" className="divide-y divide-hair">
            {current?.events.map((event) => (
              <li
                key={event.id}
                className="space-y-1.5 px-4 py-3.5 text-sm [overflow-wrap:anywhere]"
                data-testid={`audit-event-${event.id}`}
              >
                <h3 tabIndex={-1} className="font-semibold">
                  {activityTitle(event.action)}
                </h3>
                <p>{event.summary}</p>
                <time dateTime={event.timestamp} className="text-muted">
                  {new Date(event.timestamp).toLocaleString()}
                </time>
                <details className="text-muted">
                  <summary className="min-h-11 w-fit cursor-pointer py-2.5 text-sm font-semibold">
                    Record details
                  </summary>
                  <dl className="grid gap-2 rounded-lg bg-wash p-3 sm:grid-cols-2">
                    <div>
                      <dt className="font-semibold">Person</dt>
                      <dd>
                        {event.actorUserId} · {event.actorRole}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold">Workspace</dt>
                      <dd>{event.organizationId}</dd>
                    </div>
                    {event.targetProjectId && (
                      <div>
                        <dt className="font-semibold">Pack reference</dt>
                        <dd>{event.targetProjectId}</dd>
                      </div>
                    )}
                    <div>
                      <dt className="font-semibold">Record reference</dt>
                      <dd>{event.id}</dd>
                    </div>
                  </dl>
                </details>
              </li>
            ))}
          </ul>
        )}
        {current?.nextBefore && (
          <div className="space-y-2 border-t border-hair p-4">
            {olderFailed && (
              <p role="alert" className="text-sm text-danger">
                Couldn’t load older activity.
              </p>
            )}
            <button
              type="button"
              disabled={loadingOlder}
              onClick={(event) => void showOlder(event.currentTarget)}
              className="studio-secondary text-sm"
            >
              {loadingOlder ? 'Loading older activity…' : 'Show older activity'}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

type SystemStatus = Awaited<ReturnType<typeof techPackApiClient.getSystemStatus>>;
type ScanStatus = Awaited<ReturnType<typeof techPackApiClient.getImportCapabilityMatrix>>['scanRecognition'];

function InstallationStatus() {
  const [attempt, setAttempt] = useState(0);
  const [check, setCheck] = useState<{ attempt: number; system: SystemStatus | null; scan: ScanStatus | null } | null>(
    null,
  );
  const loading = check?.attempt !== attempt;

  useEffect(() => {
    const controller = new AbortController();
    void Promise.allSettled([
      techPackApiClient.getSystemStatus(controller.signal),
      techPackApiClient.getImportCapabilityMatrix(controller.signal),
    ]).then(([system, scan]) => {
      if (!controller.signal.aborted)
        setCheck({
          attempt,
          system: system.status === 'fulfilled' ? system.value : null,
          scan: scan.status === 'fulfilled' ? scan.value.scanRecognition : null,
        });
    });
    return () => controller.abort();
  }, [attempt]);

  const system = check?.system;
  const scan = check?.scan;
  const drawing = system?.drawingEngine?.vectorCraftWasmRuntimeMounted;

  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      <section
        aria-labelledby="system-storage-heading"
        className="space-y-3 rounded-xl border border-hair bg-raised p-4 sm:p-5"
      >
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 id="system-storage-heading" className="text-2xl font-semibold">
            Project storage
          </h1>
          <button
            type="button"
            disabled={loading}
            onClick={() => setAttempt((n) => n + 1)}
            className="studio-secondary text-sm"
          >
            Refresh system status
          </button>
        </header>
        {loading && (
          <p role="status" className="text-sm text-muted">
            Checking this installation…
          </p>
        )}
        {!loading && !system && (
          <p role="alert" className="text-sm text-danger">
            Couldn’t check the storage and email settings. Try refreshing.
          </p>
        )}
        {system && (
          <>
            <p className="text-sm text-muted">{system.dataLossDisclaimer}</p>
            <dl className="grid gap-3 border-t border-hair pt-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="font-semibold">Hosted storage and backup</dt>
                <dd>
                  {system.isProductionDurable
                    ? 'Managed storage is connected. Check backup recovery on the host.'
                    : 'Disk and backup need verification on the host.'}
                </dd>
              </div>
              <div>
                <dt className="font-semibold">Attachment storage</dt>
                <dd>{system.r2AssetAdapter}</dd>
              </div>
            </dl>
            <details className="rounded-lg border border-hair bg-surface p-3 text-sm">
              <summary className="cursor-pointer font-semibold">Storage details</summary>
              <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                <div>
                  <dt className="font-semibold">Database location</dt>
                  <dd>{system.databasePath}</dd>
                </div>
                <div>
                  <dt className="font-semibold">Database type</dt>
                  <dd>{system.persistenceAdapter}</dd>
                </div>
              </dl>
            </details>
          </>
        )}
      </section>

      <section aria-label="Tools and email" className="rounded-xl border border-hair bg-raised p-4 sm:p-5">
        <h2 className="text-lg font-semibold">Tools and email</h2>
        <dl className="mt-3 grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="font-semibold">VectorCraft drawing tool</dt>
            <dd data-testid="system-drawing-status">
              {drawing === true
                ? 'Available here'
                : drawing === false
                  ? 'Unavailable here. The built-in drawing tools are available.'
                  : loading
                    ? 'Checking…'
                    : 'Couldn’t check'}
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Read printed text from a scan</dt>
            <dd data-testid="system-scan-status">
              {scan
                ? scan.pdf && scan.image
                  ? 'Available for PDFs and images'
                  : scan.image
                    ? 'Available for images'
                    : scan.pdf
                      ? 'Available for PDFs'
                      : 'Unavailable here'
                : loading
                  ? 'Checking…'
                  : 'Couldn’t check'}
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Invitation and password reset email</dt>
            <dd data-testid="system-email-status">
              {system?.emailDeliveryMode === 'email'
                ? 'Mail service configured'
                : system?.emailDeliveryMode === 'development_outbox'
                  ? 'Messages go to the local test inbox'
                  : system?.emailDeliveryMode === 'unavailable'
                    ? 'Email delivery needs to be connected'
                    : loading
                      ? 'Checking…'
                      : 'Couldn’t check'}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}

export function SystemGovernanceView({ activeTab, activeActor }: SystemGovernanceViewProps) {
  if (activeTab === 'architecture') return <InstallationStatus key={activeActor?.userId} />;
  if (activeActor) return <AuditLog key={`${activeActor.userId}:${activeActor.organizationId}`} actor={activeActor} />;
  return (
    <section className="space-y-2 rounded-xl border border-hair bg-raised p-5">
      <h1 className="text-2xl font-semibold">Audit log</h1>
      <p className="text-sm">Sign in to see your workspace’s activity.</p>
    </section>
  );
}
