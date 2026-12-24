import { AlertTriangle, Check, Circle, X } from 'lucide-react';

export type StatusTone = 'done' | 'todo' | 'warning' | 'error';

const TONES: Record<StatusTone, { icon: typeof Check; className: string }> = {
  done: { icon: Check, className: 'text-accent' },
  todo: { icon: Circle, className: 'text-muted' },
  warning: { icon: AlertTriangle, className: 'text-text' },
  error: { icon: X, className: 'text-danger' },
};

/** A word and an icon, never colour alone. */
export function StatusChip({
  tone,
  children,
  lang,
  dir,
  testId,
}: {
  tone: StatusTone;
  children: string;
  lang?: string;
  dir?: 'ltr' | 'rtl' | 'auto';
  testId?: string;
}) {
  const { icon: Icon, className } = TONES[tone];
  return (
    <span
      lang={lang}
      dir={dir}
      data-testid={testId}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-chip bg-wash px-2.5 py-1 font-mono text-meta forced-colors:border forced-colors:border-[CanvasText] ${className}`}
    >
      <Icon aria-hidden className="size-4 shrink-0" strokeWidth={2.5} />
      {children}
    </span>
  );
}
