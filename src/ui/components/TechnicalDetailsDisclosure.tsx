import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

export type TechnicalDetailsDisclosureProps = {
  title?: string;
  hint?: string;
  defaultOpen?: boolean;
  children: ReactNode;
};

/**
 * Accessible progressive disclosure for manufacturer-only technical fields.
 * Uses native <details>/<summary> (no heading inside summary per modern web guidance),
 * chevron placed directly before the label for vertical scanning, collapsed by default.
 */
export function TechnicalDetailsDisclosure({
  title = 'Technical & factory details (optional — RUN APPAREL can fill these for you)',
  hint,
  defaultOpen = false,
  children,
}: TechnicalDetailsDisclosureProps) {
  return (
    <details
      open={defaultOpen}
      className="group rounded-card bg-wash p-4"
      data-testid="technical-details-disclosure"
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-button text-[15px] font-semibold text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted transition-transform duration-(--ui) ease-ui group-open:rotate-90 motion-reduce:transition-none"
        />
        <span>{title}</span>
      </summary>
      {hint && <p className="mt-2 text-[15px] text-muted">{hint}</p>}
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </details>
  );
}
