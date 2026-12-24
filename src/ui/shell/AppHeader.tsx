import { Bell, ChevronDown, HelpCircle, Menu as MenuIcon, Plus, SunMoon, User, X } from 'lucide-react';
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { DeferredMenu } from '../components/DeferredMenu';
import { THEME } from '../copy/terms';
import { parseThemeChoice, THEME_OPTIONS, useThemeChoice } from '../theme/themePreference';

export type NavPlace =
  | 'workspace'
  | 'templates'
  | 'materials'
  | 'active_spec'
  | 'review_queue'
  | 'access'
  | 'audit'
  | 'architecture'
  | 'account';

export type AppHeaderProps = {
  activeNav: NavPlace;
  hrefFor(place: NavPlace): string;
  onNavigate(place: NavPlace): void;
  /** Staff and admin see the review queue. */
  canReview: boolean;
  /** Non-factory accounts can browse the template library. */
  canUseTemplates?: boolean;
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
  /** Opens the in-app Help and shortcuts drawer. */
  onOpenHelp(): void;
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
      className={`relative inline-flex min-h-11 items-center whitespace-nowrap rounded-button px-2 text-label outline-hidden hover:text-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus xl:px-3 ${
        isCurrent
          ? 'font-semibold text-text after:absolute after:inset-x-2 after:bottom-1.5 after:h-[3px] after:rounded-full after:bg-volt xl:after:inset-x-3'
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
    canUseTemplates = true,
    adminLinks,
    unreadAlerts,
    onOpenAlerts,
    accountLabel,
    onOpenAccount,
    onSignOut,
    onNewPack,
    onOpenHelp,
  } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const [themeChoice, setThemeChoice] = useThemeChoice();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLSpanElement>(null);
  const adminIsCurrent = ADMIN_PLACES.includes(activeNav);

  const go = (place: NavPlace) => {
    setMenuOpen(false);
    onNavigate(place);
  };

  const prevNavRef = useRef(activeNav);
  // Any change of place closes the menus, including Back and links outside the header.
  useEffect(() => {
    if (prevNavRef.current === activeNav) return;
    prevNavRef.current = activeNav;
    setMenuOpen(false);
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
      {canUseTemplates && (
        <>
          <NavLink place="templates" activeNav={activeNav} hrefFor={hrefFor} onGo={go}>
            Templates
          </NavLink>
          <NavLink place="materials" activeNav={activeNav} hrefFor={hrefFor} onGo={go}>
            Materials
          </NavLink>
        </>
      )}
      <NavLink place="active_spec" activeNav={activeNav} hrefFor={hrefFor} onGo={go}>
        Editor
      </NavLink>
      {canReview && (
        <NavLink place="review_queue" activeNav={activeNav} hrefFor={hrefFor} onGo={go}>
          Review queue
        </NavLink>
      )}
      {adminLinks.length > 0 && (
        <DeferredMenu
          label="Admin tools"
          items={adminLinks.map((link) => ({
            id: link.place,
            textValue: link.label,
            content: link.label,
          }))}
          onAction={(key) => {
            const target = adminLinks.find((link) => link.place === key);
            if (target) go(target.place);
          }}
          trigger={
            <Button
              variant="quiet"
              size="small"
              aria-current={adminIsCurrent ? 'page' : undefined}
              data-testid="btn-admin-tools"
              className={`relative whitespace-nowrap lg:gap-1 lg:px-2 xl:gap-2 xl:px-3 ${
                adminIsCurrent
                  ? 'font-semibold text-text after:absolute after:inset-x-2 after:bottom-1.5 after:h-[3px] after:rounded-full after:bg-volt xl:after:inset-x-3'
                  : 'text-muted'
              }`}
            >
              <span>Admin tools</span>
              <ChevronDown aria-hidden className="size-4 shrink-0" />
            </Button>
          }
        />
      )}
    </>
  );

  const isSignedOut = unreadAlerts === null && !onSignOut && accountLabel === 'Sign in';
  const isSampleAccount = !isSignedOut && accountLabel !== 'Account';
  const alertsAriaLabel = unreadAlerts !== null && unreadAlerts > 0 ? `Alerts, ${unreadAlerts} unread` : 'Alerts';

  const accountMenuItems = [
    {
      id: 'account',
      textValue: isSampleAccount ? `Account (${accountLabel})` : 'Account',
      content: isSampleAccount ? (
        <span className="flex min-w-0 flex-col">
          <span>Account</span>
          <span className="truncate text-meta font-normal text-muted">{accountLabel}</span>
        </span>
      ) : (
        'Account'
      ),
    },
    ...(onSignOut
      ? [
          {
            id: 'sign_out',
            textValue: 'Sign out',
            content: 'Sign out',
          },
        ]
      : []),
  ];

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
            className="whitespace-nowrap lg:px-0 2xl:px-3"
          >
            <SunMoon aria-hidden className="size-4 shrink-0" />
            <span className="lg:hidden 2xl:inline">{THEME.menuLabel}</span>
          </Button>
        }
      />
      <Button
        variant="quiet"
        size="small"
        aria-label="Help and support"
        data-testid="link-support"
        onPress={() => {
          setMenuOpen(false);
          onOpenHelp();
        }}
        className="whitespace-nowrap lg:px-0 2xl:px-3"
      >
        <HelpCircle aria-hidden className="size-4 shrink-0" />
        <span className="lg:hidden 2xl:inline">Support</span>
      </Button>
      {unreadAlerts !== null && (
        <Button
          variant="quiet"
          size="small"
          aria-label={alertsAriaLabel}
          onPress={() => {
            setMenuOpen(false);
            onOpenAlerts();
          }}
          data-testid="btn-open-notifications"
          className="relative whitespace-nowrap"
        >
          <Bell aria-hidden className="size-4 shrink-0" />
          <span className="lg:hidden 2xl:inline">Alerts{unreadAlerts > 0 ? ` (${unreadAlerts})` : ''}</span>
          {unreadAlerts > 0 && (
            <span
              aria-hidden="true"
              data-testid="alerts-unread-badge"
              className="pointer-events-none absolute top-1 right-1 hidden h-5 min-w-5 items-center justify-center rounded-full bg-text px-1 text-micro font-bold leading-none text-surface tabular-nums lg:inline-flex 2xl:hidden"
            >
              {unreadAlerts > 99 ? '99+' : unreadAlerts}
            </span>
          )}
        </Button>
      )}
      {isSignedOut ? (
        <Button
          variant="quiet"
          size="small"
          onPress={() => {
            setMenuOpen(false);
            onOpenAccount();
          }}
          className="whitespace-nowrap"
        >
          {accountLabel}
        </Button>
      ) : (
        <DeferredMenu
          label="Account"
          items={accountMenuItems}
          onAction={(key) => {
            setMenuOpen(false);
            if (key === 'account') onOpenAccount();
            else if (key === 'sign_out') onSignOut?.();
          }}
          trigger={
            <Button
              variant="quiet"
              size="small"
              aria-label={accountLabel}
              data-testid="btn-account-menu"
              className="whitespace-nowrap lg:gap-1 lg:px-2.5 xl:gap-2 xl:px-3"
            >
              <User aria-hidden className="size-4 shrink-0" />
              <span className="max-w-40 truncate lg:hidden xl:inline">{accountLabel}</span>
              <ChevronDown aria-hidden className="size-4 shrink-0" />
            </Button>
          }
        />
      )}
    </>
  );

  return (
    <header data-testid="app-header" className="relative z-30 bg-surface font-display text-text pt-safe px-safe">
      <div className="flex min-h-14 items-center gap-2 px-4 py-1.5 lg:min-h-16 lg:gap-1.5 lg:px-3 lg:py-2 xl:gap-4 xl:px-6">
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
          className={`${menuOpen ? 'flex' : 'hidden'} absolute inset-x-0 top-full max-h-[calc(100dvh-4rem)] flex-col gap-2 overflow-y-auto bg-surface px-4 pb-4 shadow-lg lg:static lg:flex lg:max-h-none lg:min-w-0 lg:flex-1 lg:flex-row lg:items-center lg:overflow-visible lg:bg-transparent lg:p-0 lg:shadow-none`}
        >
          <nav
            aria-label="Primary Navigation"
            className="flex flex-col lg:flex-row lg:items-center lg:gap-0.5 xl:gap-1"
          >
            {links}
          </nav>
          <div className="flex flex-wrap items-center gap-1 lg:ml-auto lg:min-w-0 lg:flex-nowrap lg:gap-0.5 xl:gap-1">
            {actions}
          </div>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1 lg:ml-0">
          {onNewPack && (
            // On narrow phones the button shows "+ New"; its name stays "New tech pack".
            <Button
              variant="primary"
              size="small"
              onPress={onNewPack}
              aria-label="New tech pack"
              className="whitespace-nowrap lg:px-2.5 xl:px-3"
            >
              <Plus aria-hidden className="size-5 sm:hidden" />
              <span>
                New<span className="hidden sm:inline lg:hidden xl:inline">&nbsp;tech pack</span>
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
