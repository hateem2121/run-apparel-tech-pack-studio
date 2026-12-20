import { ArrowUpRight } from 'lucide-react';
import { useState } from 'react';
import type { WorkflowNotificationRecord } from '../../domain/submissionWorkflowSchemas';
import { Button } from '../components/Button';
import { Sheet } from '../components/Sheet';
import { SkeletonAlertList } from '../components/Skeleton';
import { StatusChip } from '../components/StatusChip';

export type AlertsSheetProps = {
  isOpen: boolean;
  notifications: WorkflowNotificationRecord[];
  unreadCount: number;
  loading: boolean;
  loadFailed: boolean;
  hasOlder: boolean;
  loadingOlder: boolean;
  olderLoadFailed: boolean;
  staffView: boolean;
  onClose(): void;
  onRefresh(): Promise<void>;
  onLoadOlder(): Promise<void>;
  onMarkRead(notificationId: string): Promise<void>;
  onMarkAllRead(): Promise<void>;
  alertHref(notification: WorkflowNotificationRecord): string;
  onNavigateToNotification(notification: WorkflowNotificationRecord): void;
};

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const LINK =
  'inline-flex min-h-11 items-center gap-2 rounded-button border border-line-control bg-raised px-4 text-label font-semibold text-text outline-hidden data-hovered:bg-wash hover:bg-wash focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus';

/**
 * Alerts in a drawer (Plan 2, Task 9), replacing NotificationsDrawer. Unread
 * alerts say "Unread" in words and sit on a deeper band; Escape closes the
 * drawer and focus goes back to the header button.
 */
export function AlertsSheet(props: AlertsSheetProps) {
  const {
    isOpen,
    notifications,
    unreadCount,
    loading,
    loadFailed,
    hasOlder,
    loadingOlder,
    olderLoadFailed,
    staffView,
  } = props;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const markRead = async (id?: string) => {
    setBusy(id ?? 'all');
    setError('');
    try {
      if (id) await props.onMarkRead(id);
      else await props.onMarkAllRead();
    } catch {
      setError(
        id
          ? 'We could not mark this alert as read. Please try again.'
          : 'We could not mark the alerts as read. Please try again.',
      );
    } finally {
      setBusy(null);
    }
  };
  const blocked = Boolean(busy) || loading || loadingOlder;

  return (
    <Sheet
      title="Alerts"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          setError('');
          props.onClose();
        }
      }}
    >
      {(close) => (
        <div data-testid="notifications-drawer" className="flex flex-col gap-6 font-display text-body text-text">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="text-muted">
              {loading && notifications.length === 0 ? 'Loading alerts…' : `${unreadCount} unread`}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="quiet" size="small" isDisabled={blocked} onPress={() => void props.onRefresh()}>
                Refresh
              </Button>
              {unreadCount > 0 && (
                <Button size="small" isDisabled={blocked} onPress={() => void markRead()}>
                  {busy === 'all' ? 'Marking…' : 'Mark all as read'}
                </Button>
              )}
            </div>
          </div>

          {loadFailed && (
            <div className="flex flex-col items-start gap-3 rounded-card bg-wash p-4">
              <p role="alert">We could not load your alerts.</p>
              <Button isDisabled={loading} onPress={() => void props.onRefresh()}>
                Try again
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="rounded-card bg-wash p-4">
              {error}
            </p>
          )}
          {loading && notifications.length === 0 && (
            <div aria-busy="true">
              <SkeletonAlertList />
            </div>
          )}

          {!loading && !loadFailed && notifications.length === 0 && (
            <p className="rounded-card bg-surface p-4 text-muted">
              No alerts yet. Sent packs, feedback and review decisions show up here.
            </p>
          )}

          {notifications.length > 0 && (
            <ul aria-label="Recent alerts" className="flex flex-col gap-3">
              {notifications.map((alert) => (
                <li
                  key={alert.id}
                  data-testid={`alert-${alert.id}`}
                  className={`flex flex-col gap-2 rounded-card p-4 break-words ${alert.isRead ? 'bg-surface' : 'bg-wash'}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <time dateTime={alert.createdAt} className="font-mono text-meta text-muted">
                      {when(alert.createdAt)}
                    </time>
                    {!alert.isRead && <StatusChip tone="warning">Unread</StatusChip>}
                  </div>
                  <h3 className="font-semibold">{alert.title}</h3>
                  <p className="text-label text-muted">{alert.message}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={props.alertHref(alert)}
                      className={LINK}
                      onClick={(event) => {
                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                        event.preventDefault();
                        close();
                        props.onNavigateToNotification(alert);
                      }}
                    >
                      {alert.eventType === 'factory_comment_mentioned' || alert.eventType === 'factory_comment_added'
                        ? 'Open comment'
                        : staffView
                          ? 'Open review'
                          : 'Open the pack'}
                      <ArrowUpRight aria-hidden className="size-4" />
                    </a>
                    {!alert.isRead && (
                      <Button
                        variant="quiet"
                        size="small"
                        isDisabled={blocked}
                        aria-label={`Mark as read: ${alert.title}`}
                        onPress={() => void markRead(alert.id)}
                      >
                        {busy === alert.id ? 'Marking…' : 'Mark as read'}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {hasOlder && (
            <div className="flex flex-col items-start gap-2">
              {olderLoadFailed && <p role="alert">We could not load older alerts.</p>}
              <Button isDisabled={blocked} onPress={() => void props.onLoadOlder()}>
                {loadingOlder ? 'Loading older alerts…' : 'Show older alerts'}
              </Button>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
