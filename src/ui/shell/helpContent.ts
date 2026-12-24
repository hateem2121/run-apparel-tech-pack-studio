import { SHARED_STEPS } from '../../domain/stepNames';

export type HelpTab = 'guides' | 'shortcuts' | 'support';

export interface HelpGuide {
  id: string;
  group: string;
  title: string;
  summary: string;
  tips: readonly string[];
  keywords: readonly string[];
}

interface ShortcutEntry {
  id: string;
  label: string;
  /** Platform-aware key chords; each chord is a sequence of keys joined by '+'. */
  chords: readonly (readonly string[])[];
  keywords: readonly string[];
}

export interface ShortcutGroup {
  id: string;
  title: string;
  items: readonly ShortcutEntry[];
}

export interface DiagnosticContext {
  activeView?: string;
  theme?: string;
  pathname?: string;
  platform?: string;
  timestamp?: string;
}

const STEP_GUIDE_DETAILS: Record<
  (typeof SHARED_STEPS)[number]['key'],
  { summary: string; tips: readonly string[]; keywords: readonly string[] }
> = {
  style: {
    summary: 'Name your garment, add a style code, and pick the sizes you make.',
    tips: [
      'Pick your starting size first. All other sizes grow or shrink from it.',
      'You can add or remove sizes at any time in this step.',
    ],
    keywords: ['style', 'name', 'code', 'size', 'base size', 'starting size', 'season', 'fit'],
  },
  measurements: {
    summary: 'List each place to measure and set the number for your starting size.',
    tips: [
      'We work out the other sizes from your rules. You can edit any cell.',
      'Paste rows straight from a spreadsheet, or press Enter or F2 to type.',
    ],
    keywords: ['pom', 'measurement', 'grading', 'tolerance', 'size chart', 'table', 'paste', 'cm', 'mm', 'inches'],
  },
  materials: {
    summary: 'Add each fabric, trim and colour, plus how much one garment needs.',
    tips: [
      'Write the fibre mix and weight when you know them. Fibre shares add up to 100%.',
      'Track each dye test from the mill under Colours and lab dips.',
    ],
    keywords: ['bom', 'material', 'fabric', 'trim', 'colour', 'lab dip', 'fibre', 'supplier', 'parts'],
  },
  sewing: {
    summary: 'Show how seams are sewn, where prints sit, and how to label and pack.',
    tips: [
      'Use the tabs to add sewing steps, artwork, care rules, packing and lab checks.',
      'Skip Artwork if the garment is plain.',
    ],
    keywords: ['sewing', 'stitch', 'seam', 'artwork', 'print', 'label', 'care', 'packing', 'quality'],
  },
  drawings: {
    summary: 'Add front and back flat drawings and drop numbered pins on key spots.',
    tips: [
      'Tap a drawing to place a pin and link it to a size, part or seam.',
      'Attach patterns, sketches or extra notes as PDF, PNG, JPG or SVG files.',
    ],
    keywords: ['drawing', 'flat', 'sketch', 'pin', 'callout', 'file', 'svg', 'pdf'],
  },
  markets: {
    summary: 'Tick where you plan to sell this style to see the rules for each place.',
    tips: [
      'Add garment weights, batch numbers and fabric checks for your chosen markets.',
      'Rules still to check show at the bottom of the step.',
    ],
    keywords: ['market', 'compliance', 'rules', 'eu', 'us', 'france', 'pfas', 'rsl', 'passport', 'batch'],
  },
  samples: {
    summary: 'Measure each sample beside the spec and write down what to fix.',
    tips: [
      'Start a round for each sample size, then apply agreed changes to update the pack.',
      'Bring in notes from the factory. You can also link 3D files here.',
    ],
    keywords: ['sample', 'fit', 'comment', 'factory', 'round', '3d', 'u3m'],
  },
};

export const HELP_GUIDES: readonly HelpGuide[] = [
  ...SHARED_STEPS.map((step, index) => {
    const detail = STEP_GUIDE_DETAILS[step.key];
    return {
      id: `step-${step.key}`,
      group: `Step ${index + 1}`,
      title: step.name,
      summary: detail.summary,
      tips: detail.tips,
      keywords: [step.key, step.name.toLowerCase(), ...detail.keywords],
    };
  }),
  {
    id: 'sharing-review',
    group: 'Sharing and review',
    title: 'Check, PDF and send for review',
    summary: 'See what is still missing, make a factory PDF, and send a locked copy.',
    tips: [
      'Your working draft stays private until you send a round for review.',
      'Save a snapshot any time so you can compare two rounds or go back later.',
    ],
    keywords: ['share', 'send', 'review', 'pdf', 'factory', 'export', 'compare', 'snapshot', 'version'],
  },
  {
    id: 'account-access',
    group: 'Account and access',
    title: 'Sign in, passwords and devices',
    summary: 'Manage your password, see where you are signed in, and switch themes.',
    tips: [
      'Open Account in the top bar to change your password. You can also sign out of other devices.',
      'If email reset is turned off, use the Support tab to copy our help email.',
    ],
    keywords: ['account', 'sign in', 'login', 'password', 'reset', 'invite', 'session', 'device', 'theme', 'dark'],
  },
];

export const HELP_COPY = {
  drawerTitle: 'Help and shortcuts',
  searchLabel: 'Search guides and shortcuts',
  searchPlaceholder: 'Search guides and shortcuts',
  noGuidesMatch: 'No guides match your search. Try a shorter word or clear the box.',
  noShortcutsMatch: 'No shortcuts match your search. Try a key name like Save or Paste.',
  supportIntro: 'Need help with a tech pack or your account? Copy our support email or send a note.',
  diagnosticsIntro: 'Copy these basic page details if you write to us. No passwords or pack data are included.',
  manualCopyHint: 'Clipboard copy is blocked here. Select the text below and copy it.',
  emailCopiedStatus: 'We copied the support email for you.',
  diagnosticsCopiedStatus: 'We copied the support details for you.',
  emailManualCopyStatus: 'Copy is blocked here. Select the email box below and copy it.',
  diagnosticsManualCopyStatus: 'Copy is blocked here. Select the details box below and copy them.',
} as const;

export function isMacPlatform(platformHint?: string): boolean {
  const source =
    platformHint ??
    (typeof navigator !== 'undefined'
      ? ((navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform ??
        navigator.platform ??
        navigator.userAgent ??
        '')
      : '');
  return /mac|iphone|ipad|ipod/i.test(source);
}

export function getShortcutGroups(isMac = isMacPlatform()): readonly ShortcutGroup[] {
  const mod = isMac ? 'Cmd' : 'Ctrl';
  return [
    {
      id: 'workspace',
      title: 'Workspace & saving',
      items: [
        {
          id: 'save-pack',
          label: 'Save pack',
          chords: [[mod, 'S']],
          keywords: ['save', 'pack', 'draft', 'store'],
        },
        {
          id: 'save-costing',
          label: 'Save costing sheet',
          chords: [[mod, 'S']],
          keywords: ['save', 'costing', 'fob', 'moq', 'quote'],
        },
        {
          id: 'undo',
          label: 'Undo pack change (outside text fields)',
          chords: [[mod, 'Z']],
          keywords: ['undo', 'revert', 'back', 'pack', 'text'],
        },
        {
          id: 'redo',
          label: 'Redo pack change (outside text fields)',
          chords: isMac
            ? [[mod, 'Shift', 'Z']]
            : [
                [mod, 'Shift', 'Z'],
                ['Ctrl', 'Y'],
              ],
          keywords: ['redo', 'repeat', 'forward', 'pack', 'text'],
        },
        {
          id: 'open-shortcuts',
          label: 'Open shortcuts',
          chords: [[mod, '/']],
          keywords: ['help', 'shortcuts', 'keys', 'slash', 'question'],
        },
      ],
    },
    {
      id: 'measurements',
      title: 'Measurements table',
      items: [
        {
          id: 'fill-down',
          label: 'Fill down from cell above',
          chords: [[mod, 'D']],
          keywords: ['fill', 'down', 'copy', 'above', 'pom', 'table'],
        },
        {
          id: 'move-cells',
          label: 'Move between cells',
          chords: [['Arrow keys']],
          keywords: ['arrow', 'move', 'navigate', 'grid', 'cell'],
        },
        {
          id: 'row-start-end',
          label: 'Jump to row start or end',
          chords: [['Home'], ['End']],
          keywords: ['home', 'end', 'row', 'start', 'jump'],
        },
        {
          id: 'edit-cell',
          label: 'Edit cell',
          chords: [['Enter'], ['F2']],
          keywords: ['edit', 'type', 'enter', 'f2', 'cell'],
        },
        {
          id: 'type-number',
          label: 'Start typing a number',
          chords: [['0–9'], ['.'], ['-']],
          keywords: ['number', 'digit', 'type', 'decimal', 'minus'],
        },
        {
          id: 'clear-cell',
          label: 'Clear cell',
          chords: [['Delete'], ['Backspace']],
          keywords: ['clear', 'delete', 'backspace', 'empty'],
        },
        {
          id: 'cancel-edit',
          label: 'Cancel cell edit',
          chords: [['Esc']],
          keywords: ['escape', 'esc', 'cancel'],
        },
        {
          id: 'paste-spreadsheet',
          label: 'Paste from spreadsheet',
          chords: [[mod, 'V']],
          keywords: ['paste', 'excel', 'sheet', 'spreadsheet', 'clipboard'],
        },
      ],
    },
  ];
}

export function filterHelpGuides(query: string, guides: readonly HelpGuide[] = HELP_GUIDES): readonly HelpGuide[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return guides;
  const terms = normalized.split(/\s+/).filter(Boolean);
  return guides.filter((guide) => {
    const haystack = [guide.group, guide.title, guide.summary, ...guide.tips, ...guide.keywords]
      .join(' ')
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export function filterShortcutGroups(query: string, groups: readonly ShortcutGroup[]): readonly ShortcutGroup[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return groups;
  const terms = normalized.split(/\s+/).filter(Boolean);
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        const keyText = item.chords.flat().join(' ');
        const haystack = [group.title, item.label, keyText, ...item.keywords].join(' ').toLowerCase();
        return terms.every((term) => haystack.includes(term));
      }),
    }))
    .filter((group) => group.items.length > 0);
}

export interface HelpHotkeyEventLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  defaultPrevented?: boolean;
  target?: unknown;
}

const EDITABLE_TAGS = new Set(['TEXTAREA', 'SELECT']);
const NON_TEXT_INPUT_TYPES = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image']);
const CONTENT_EDITABLE_ANCESTOR_SELECTOR =
  '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';

/**
 * Returns `true` when `target` is an editable form control (`textarea`, `select`,
 * text-like `input`) or a `contenteditable` element / descendant.
 * Non-text inputs such as `checkbox`, `radio`, `button`, and `submit` return `false`.
 */
export function isEditableTarget(target: unknown): boolean {
  const el = target as
    | {
        tagName?: string;
        type?: string;
        isContentEditable?: boolean;
        getAttribute?: (name: string) => string | null;
        closest?: (selector: string) => unknown;
      }
    | null
    | undefined;

  if (!el || typeof el !== 'object') return false;

  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (EDITABLE_TAGS.has(tag)) return true;
  if (tag === 'INPUT') {
    const rawType =
      typeof el.type === 'string'
        ? el.type
        : typeof el.getAttribute === 'function'
          ? (el.getAttribute('type') ?? '')
          : '';
    return !NON_TEXT_INPUT_TYPES.has(rawType.trim().toLowerCase());
  }

  if (el.isContentEditable) return true;
  if (typeof el.getAttribute === 'function') {
    const contentEditable = el.getAttribute('contenteditable');
    if (contentEditable !== null) {
      const normalized = contentEditable.trim().toLowerCase();
      if (normalized === '' || normalized === 'true' || normalized === 'plaintext-only') return true;
      if (normalized === 'false') return false;
    }
  }
  if (typeof el.closest === 'function') {
    if (el.closest(CONTENT_EDITABLE_ANCESTOR_SELECTOR)) {
      return true;
    }
  }

  return false;
}

/**
 * Returns `true` when the global `Ctrl+/` (Windows/Linux) or `Cmd+/` (macOS)
 * help shortcut should be ignored:
 * - key is not `/` or `?` (accepting `?` with `Shift` for international layouts)
 * - neither `Ctrl` nor `Meta` is pressed, or `Alt` is pressed
 * - focus inside an editable field (`input`, `textarea`, `select`, `[contenteditable="true"]`)
 * - focus inside or presence of an open modal dialog (`[role="dialog"]`, `[aria-modal="true"]`)
 */
export function shouldIgnoreHelpHotkey(event: HelpHotkeyEventLike, options?: { hasOpenDialog?: boolean }): boolean {
  if (event.defaultPrevented) return true;
  if (event.key !== '/' && event.key !== '?') return true;
  const hasPrimaryModifier = Boolean(event.ctrlKey || event.metaKey);
  if (!hasPrimaryModifier || event.altKey) return true;
  if (options?.hasOpenDialog) return true;
  if (isEditableTarget(event.target)) return true;

  const target = event.target as { closest?: (selector: string) => unknown } | null | undefined;
  if (target && typeof target.closest === 'function') {
    if (target.closest('[role="dialog"], [aria-modal="true"]')) {
      return true;
    }
  }

  if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
    if (document.querySelector('[role="dialog"], [aria-modal="true"]')) {
      return true;
    }
  }

  return false;
}

export function buildDiagnosticSummary(context: DiagnosticContext = {}): string {
  const view = context.activeView || 'unknown';
  const theme =
    context.theme ?? (typeof document !== 'undefined' ? document.documentElement.dataset.theme || 'system' : 'system');
  const pathname =
    context.pathname ?? (typeof window !== 'undefined' ? window.location.pathname + window.location.search : '/');
  const platform =
    context.platform ??
    (typeof navigator !== 'undefined' ? navigator.platform || navigator.userAgent || 'unknown' : 'unknown');
  const timestamp = context.timestamp ?? new Date().toISOString();

  return [
    'RUN APPAREL Tech Pack Studio — Support details',
    `View: ${view}`,
    `Path: ${pathname}`,
    `Theme: ${theme}`,
    `Platform: ${platform}`,
    `Time: ${timestamp}`,
  ].join('\n');
}
