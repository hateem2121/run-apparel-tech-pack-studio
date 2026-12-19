import { Check, ChevronDown, HelpCircle, Menu as MenuIcon, Plus, SunMoon, X } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Button } from '../components/Button';
import { THEME } from '../copy/terms';
import { THEME_OPTIONS, useThemeChoice } from '../theme/themePreference';
import { getSupportUrl, isExternalSupportUrl } from './supportLink';

export type NavPlace = 'workspace' | 'templates' | 'active_spec' | 'review_queue' | 'audit' | 'architecture' | 'account';

export type AppHeaderProps = {
  activeNav: NavPlace;
  hrefFor(place: NavPlace): string;
  onNavigate(place: NavPlace): void;
  /** Staff and admin see the review queue. */
  canReview: boolean;
  /** Admin pages (System status and Audit log). */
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

const ADMIN_PLACES: NavPlace[] = ['audit', 'architecture'];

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
      className={`relative inline-flex min-h-11 items-center whitespace-nowrap rounded-button px-2.5 text-[15px] outline-hidden hover:text-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus lg:px-2 2xl:px-3 ${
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
  const { activeNav, hrefFor, onNavigate, canReview, adminLinks, unreadAlerts, onOpenAlerts, accountLabel, onOpenAccount, onSignOut, onNewPack } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [themeChoice, setThemeChoice] = useThemeChoice();
  const adminRef = useRef<HTMLDetailsElement>(null);
  const themeWrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLSpanElement>(null);
  const adminIsCurrent = ADMIN_PLACES.includes(activeNav);
  const supportUrl = getSupportUrl();
  const supportIsExternal = isExternalSupportUrl(supportUrl);

  const go = (place: NavPlace) => {
    setMenuOpen(false);
    setThemeOpen(false);
    if (adminRef.current) adminRef.current.open = false;
    onNavigate(place);
  };

  // Any change of place closes the menus, including Back and links outside the header.
  useEffect(() => {
    setMenuOpen(false);
    setThemeOpen(false);
    if (adminRef.current) adminRef.current.open = false;
  }, [activeNav]);

  useEffect(() => {
    if (!menuOpen && !themeOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setThemeOpen(false);
        setMenuOpen(false);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (themeOpen && themeWrapRef.current && !themeWrapRef.current.contains(target)) {
        setThemeOpen(false);
      }
      if (
        menuOpen &&
        menuRef.current &&
        !menuRef.current.contains(target) &&
        (!menuButtonRef.current || !menuButtonRef.current.contains(target))
      ) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [menuOpen, themeOpen]);

  const links = (
    <>
      <NavLink place="workspace" activeNav={activeNav} hrefFor={hrefFor} onGo={go}>Projects</NavLink>
      <NavLink place="templates" activeNav={activeNav} hrefFor={hrefFor} onGo={go}>Templates</NavLink>
      <NavLink place="active_spec" activeNav={activeNav} hrefFor={hrefFor} onGo={go}>Editor</NavLink>
      {canReview && (
        <NavLink place="review_queue" activeNav={activeNav} hrefFor={hrefFor} onGo={go}>Review queue</NavLink>
      )}
      {adminLinks.length > 0 && (
        <details ref={adminRef} className="group relative">
          <summary
            className={`inline-flex min-h-11 cursor-pointer list-none items-center gap-1 whitespace-nowrap rounded-button px-2.5 text-[15px] outline-hidden hover:text-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus lg:px-2 2xl:px-3 [&::-webkit-details-marker]:hidden ${
              adminIsCurrent ? 'font-semibold text-text' : 'text-muted'
            }`}
          >
            Admin tools
            <ChevronDown aria-hidden className="size-4 transition-transform duration-(--ui) group-open:rotate-180" />
          </summary>
          <div className="z-40 mt-1 flex min-w-48 flex-col rounded-card bg-raised p-2 shadow-lg lg:absolute lg:right-0">
            {adminLinks.map(link => (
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
      <div ref={themeWrapRef} className="relative">
        <Button
          variant="quiet"
          size="small"
          aria-label={THEME.menuLabel}
          aria-haspopup="menu"
          aria-expanded={themeOpen}
          data-testid="btn-theme-menu"
          onPress={() => setThemeOpen(open => !open)}
        >
          <SunMoon aria-hidden className="size-4 shrink-0" />
          <span className="lg:hidden xl:inline">{THEME.menuLabel}</span>
        </Button>
        {themeOpen && (
          <div
            role="menu"
            aria-label={THEME.menuLabel}
            className="z-40 mt-1 flex min-w-52 flex-col rounded-card bg-raised p-1.5 shadow-lg lg:absolute lg:right-0"
          >
            {THEME_OPTIONS.map(option => (
              <button
                key={option.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  setThemeChoice(option.id);
                  setThemeOpen(false);
                  setMenuOpen(false);
                }}
                className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-button px-3 text-left text-[15px] text-text outline-hidden hover:bg-wash focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
              >
                <span>{option.label}</span>
                {themeChoice === option.id && <Check aria-hidden className="size-4 shrink-0 text-accent" />}
              </button>
            ))}
          </div>
        )}
      </div>
      <a
        href={supportUrl}
        target={supportIsExternal ? '_blank' : undefined}
        rel={supportIsExternal ? 'noopener noreferrer' : undefined}
        aria-label="Help and support"
        title="Help and support"
        data-testid="link-support"
        onClick={() => setMenuOpen(false)}
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 whitespace-nowrap rounded-button px-3 text-[15px] font-semibold text-text outline-hidden transition-colors duration-(--ui) ease-ui hover:bg-wash focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus lg:px-2.5 2xl:px-3"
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
          className="whitespace-nowrap lg:px-2.5 2xl:px-3"
        >
          Alerts{unreadAlerts > 0 ? ` (${unreadAlerts})` : ''}
        </Button>
      )}
      <Button
        variant="quiet"
        size="small"
        onPress={onOpenAccount}
        className="whitespace-nowrap lg:px-2.5 2xl:px-3"
      >
        {accountLabel}
      </Button>
      {onSignOut && (
        <Button
          variant="quiet"
          size="small"
          onPress={onSignOut}
          className="whitespace-nowrap lg:px-2.5 2xl:px-3"
        >
          Sign out
        </Button>
      )}
    </>
  );

  return (
    <header data-testid="app-header" className="relative z-30 bg-surface font-display text-text">
      <div className="flex min-h-14 items-center gap-2 px-4 py-1.5 lg:min-h-16 lg:gap-1.5 lg:px-3 lg:py-2 xl:gap-2 xl:px-4 2xl:gap-4 2xl:px-6 2xl:py-2.5">
        <a
          href="/"
          onClick={event => {
            event.preventDefault();
            go('workspace');
          }}
          className="inline-flex min-h-11 shrink-0 items-baseline gap-2 rounded-button text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
        >
          <span data-brand className="text-[17px] font-extrabold tracking-wide text-text">RUN APPAREL</span>
          <span className="hidden text-[15px] text-muted xl:inline">Tech Pack Studio</span>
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
          <div className="flex flex-wrap items-center gap-1 lg:ml-auto lg:flex-nowrap">
            {actions}
          </div>
        </div>

        <div className="ml-auto flex items-center gap-1 lg:ml-0">
          {onNewPack && (
            // On narrow phones the button shows "+ New"; its name stays "New tech pack".
            <Button variant="primary" size="small" onPress={onNewPack} aria-label="New tech pack">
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
              onPress={() => setMenuOpen(open => !open)}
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
