import { ChevronDown, HelpCircle, Menu as MenuIcon, Plus, SunMoon, X } from 'lucide-react';
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { DeferredMenu } from '../components/DeferredMenu';
import { THEME } from '../copy/terms';
import { parseThemeChoice, THEME_OPTIONS, useThemeChoice } from '../theme/themePreference';
import { getSupportUrl, isExternalSupportUrl } from './supportLink';

export type NavPlace =
  'workspace' | 'templates' | 'active_spec' | 'review_queue' | 'access' | 'audit' | 'architecture' | 'account';

export type AppHeaderProps = {
  activeNav: NavPlace;
  hrefFor(place: NavPlace): string;
  onNavigate(place: NavPlace): void;
  /** Staff and admin see the review queue. */
  canReview: boolean;
  /** Admin pages (Manage access, Audit log, and System status). */
  adminLinks: { place: NavPlace; label: string }[];
  /** Null before anyone is known, so the alerts button is hidden. */
  unreadAlerts: number | null;
  onOpenAlerts(): void;
  accountLabel: string;
  onOpenAccount(): void;
  /** Present only for a signed-in session. */
  onSignOut?: () => void;
  /** Present only for people who can start a pack here. */
  onNewPack?: () => void;
};

const ADMIN_PLACES: NavPlace[] = ['access', 'audit', 'architecture'];

function NavLink({
  place,
  activeNav,
  hrefFor,
  onGo,
  children,
}: {
  place: NavPlace;
  activeNav: NavPlace;
  hrefFor(place: NavPlace): string;
  onGo(place: NavPlace): void;
  children: ReactNode;
}) {
  const isCurrent = activeNav === place;
  return (
    <a
      href={hrefFor(place)}
      aria-current={isCurrent ? 'page' : undefined}
      onClick={(event: MouseEvent) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        onGo(place);
      }}
      className={`relative inline-flex min-h-11 items-center whitespace-nowrap rounded-button px-2.5 text-label outline-hidden hover:text-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus xl:px-3 ${
        isCurrent
          ? 'font-semibold text-text after:absolute after:inset-x-3 after:bottom-1.5 after:h-[3px] after:rounded-full after:bg-volt'
          : 'text-muted'
      }`}
    >
      {children}
    </a>
  );
}

/**
 * One row at every width. From 1024px the places sit in the row; below that
 * one Menu button opens the same links. The current place is marked with
 * aria-current="page" and a volt bar, never colour alone.
 */
export function AppHeader(props: AppHeaderProps) {
  const {
    activeNav,
    hrefFor,
    onNavigate,
    canReview,
    adminLinks,
    unreadAlerts,
    onOpenAlerts,
    accountLabel,
    onOpenAccount,
    onSignOut,
    onNewPack,
  } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const [themeChoice, setThemeChoice] = useThemeChoice();
  const adminRef = useRef<HTMLDetailsElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLSpanElement>(null);
  const adminIsCurrent = ADMIN_PLACES.includes(activeNav);
  const supportUrl = getSupportUrl();
  const supportIsExternal = isExternalSupportUrl(supportUrl);

  const go = (place: NavPlace) => {
    setMenuOpen(false);
    if (adminRef.current) adminRef.current.open = false;
    onNavigate(place);
  };

  const prevNavRef = useRef(activeNav);
  // Any change of place closes the menus, including Back and links outside the header.
  useEffect(() => {
    if (prevNavRef.current === activeNav) return;
    prevNavRef.current = activeNav;
    setMenuOpen(false);
    if (adminRef.current) adminRef.current.open = false;
  }, [activeNav]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
        setMenuOpen(false);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (target instanceof Element && target.closest('[role="menu"]')) return;
      if (menuRef.current && !menuRef.current.contains(target) && !menuButtonRef.current?.contains(target)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [menuOpen]);

  const links = (
    <>
      <NavLink place="workspace" activeNav={activeNav} hrefFor={hrefFor} onGo={go}>
        Projects
      </NavLink>
      <NavLink place="templates" activeNav={activeNav} hrefFor={hrefFor} onGo={go}>
        Templates
      </NavLink>
      <NavLink place="active_spec" activeNav={activeNav} hrefFor={hrefFor} onGo={go}>
        Editor
      </NavLink>
      {canReview && (
        <NavLink place="review_queue" activeNav={activeNav} hrefFor={hrefFor} onGo={go}>
          Review queue
        </NavLink>
      )}
      {adminLinks.length > 0 && (
        <details ref={adminRef} className="group relative">
          <summary
            className={`relative inline-flex min-h-11 cursor-pointer list-none items-center gap-1 whitespace-nowrap rounded-button px-2.5 text-label outline-hidden hover:text-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus xl:px-3 [&::-webkit-details-marker]:hidden ${
              adminIsCurrent
                ? 'font-semibold text-text after:absolute after:inset-x-3 after:bottom-1.5 after:h-[3px] after:rounded-full after:bg-volt'
                : 'text-muted'
            }`}
          >
            Admin tools
            <ChevronDown
              aria-hidden
              className="size-4 transition-transform duration-(--ui) ease-ui group-open:rotate-180"
            />
          </summary>
          <div className="z-40 mt-1 flex min-w-48 flex-col rounded-card bg-raised p-2 shadow-lg lg:absolute lg:right-0">
            {adminLinks.map((link) => (
              <NavLink key={link.place} place={link.place} activeNav={activeNav} hrefFor={hrefFor} onGo={go}>
                {link.label}
              </NavLink>
            ))}
          </div>
        </details>
      )}
    </>
  );

  const actions = (
    <>
      <DeferredMenu
        label={THEME.menuLabel}
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[themeChoice]}
        onSelectionChange={(keys) => {
          if (keys === 'all') return;
          const next = keys.values().next().value;
          if (typeof next === 'string') {
            setThemeChoice(parseThemeChoice(next));
            setMenuOpen(false);
          }
        }}
        items={THEME_OPTIONS.map((option) => ({
          id: option.id,
          textValue: option.label,
          content: option.label,
        }))}
        trigger={
          <Button
            variant="quiet"
            size="small"
            aria-label={THEME.menuLabel}
            data-testid="btn-theme-menu"
            className="whitespace-nowrap"
          >
            <SunMoon aria-hidden className="size-4 shrink-0" />
            <span className="lg:hidden 2xl:inline">{THEME.menuLabel}</span>
          </Button>
        }
      />
      <a
        href={supportUrl}
        target={supportIsExternal ? '_blank' : undefined}
        rel={supportIsExternal ? 'noopener noreferrer' : undefined}
        aria-label="Help and support"
        data-testid="link-support"
        onClick={() => setMenuOpen(false)}
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 whitespace-nowrap rounded-button px-3 text-label font-semibold text-text outline-hidden transition-colors duration-(--ui) ease-ui hover:bg-wash focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <HelpCircle aria-hidden className="size-4 shrink-0" />
        <span className="lg:hidden 2xl:inline">Support</span>
      </a>
      {unreadAlerts !== null && (
        <Button
          variant="quiet"
          size="small"
          onPress={onOpenAlerts}
          data-testid="btn-open-notifications"
          className="whitespace-nowrap"
        >
          Alerts{unreadAlerts > 0 ? ` (${unreadAlerts})` : ''}
        </Button>
      )}
      <Button variant="quiet" size="small" onPress={onOpenAccount} className="whitespace-nowrap">
        {accountLabel}
      </Button>
      {onSignOut && (
        <Button variant="quiet" size="small" onPress={onSignOut} className="whitespace-nowrap">
          Sign out
        </Button>
      )}
    </>
  );

  return (
    <header data-testid="app-header" className="relative z-30 bg-surface font-display text-text pt-safe px-safe">
      <div className="flex min-h-14 items-center gap-2 px-4 py-1.5 lg:min-h-16 lg:gap-2 lg:px-4 lg:py-2 xl:gap-4 xl:px-6">
        <a
          href="/"
          onClick={(event) => {
            event.preventDefault();
            go('workspace');
          }}
          className="inline-flex min-h-11 shrink-0 items-baseline gap-2 rounded-button text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
        >
          <span data-brand className="text-body font-extrabold tracking-wide text-text">
            RUN APPAREL
          </span>
          <span className="hidden text-label text-muted 2xl:inline">Tech Pack Studio</span>
        </a>

        {/* One set of links: in the row from 1024px, in the Menu panel below that. */}
        <div
          ref={menuRef}
          id="studio-menu"
          className={`${menuOpen ? 'flex' : 'hidden'} absolute inset-x-0 top-full max-h-[calc(100dvh-4rem)] flex-col gap-2 overflow-y-auto bg-surface px-4 pb-4 shadow-lg lg:static lg:flex lg:max-h-none lg:flex-1 lg:flex-row lg:items-center lg:overflow-visible lg:bg-transparent lg:p-0 lg:shadow-none`}
        >
          <nav aria-label="Primary Navigation" className="flex flex-col lg:flex-row lg:items-center lg:gap-1">
            {links}
          </nav>
          <div className="flex flex-wrap items-center gap-1 lg:ml-auto lg:flex-nowrap">{actions}</div>
        </div>

        <div className="ml-auto flex items-center gap-1 lg:ml-0">
          {onNewPack && (
            // On narrow phones the button shows "+ New"; its name stays "New tech pack".
            <Button
              variant="primary"
              size="small"
              onPress={onNewPack}
              aria-label="New tech pack"
              className="whitespace-nowrap"
            >
              <Plus aria-hidden className="size-5 sm:hidden" />
              <span>
                New<span className="hidden sm:inline">&nbsp;tech pack</span>
              </span>
            </Button>
          )}
          <span ref={menuButtonRef} className="inline-flex lg:hidden">
            <Button
              variant="secondary"
              size="small"
              aria-expanded={menuOpen}
              aria-controls="studio-menu"
              onPress={() => setMenuOpen((open) => !open)}
            >
              {menuOpen ? <X aria-hidden className="size-5" /> : <MenuIcon aria-hidden className="size-5" />}
              <span className="sr-only sm:not-sr-only">Menu</span>
            </Button>
          </span>
        </div>
      </div>
    </header>
  );
}
