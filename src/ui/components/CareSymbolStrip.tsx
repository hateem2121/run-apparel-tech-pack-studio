import type { CareGlyphPrimitive, CareSymbolGlyph, ResolvedCareSymbolStrip } from '../../domain/careSymbols';

export type CareSymbolIconProps = {
  glyph: CareSymbolGlyph;
  label: string;
  sizeClass?: string;
  strokeWidth?: number;
};

function renderPrimitive(prim: CareGlyphPrimitive, index: number, strokeWidth: number) {
  const key = `${prim.kind}-${index}`;
  const dash = 'dashed' in prim && prim.dashed ? '3 2.5' : undefined;

  switch (prim.kind) {
    case 'path':
      return (
        <path
          key={key}
          d={prim.d}
          fill={prim.filled ? 'currentColor' : 'none'}
          stroke={prim.stroked === false ? 'none' : 'currentColor'}
          strokeWidth={strokeWidth}
          strokeDasharray={dash}
        />
      );
    case 'line':
      return (
        <line
          key={key}
          x1={prim.x1}
          y1={prim.y1}
          x2={prim.x2}
          y2={prim.y2}
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeDasharray={dash}
        />
      );
    case 'rect':
      return (
        <rect
          key={key}
          x={prim.x}
          y={prim.y}
          width={prim.width}
          height={prim.height}
          rx={prim.rx}
          fill={prim.filled ? 'currentColor' : 'none'}
          stroke={prim.stroked === false ? 'none' : 'currentColor'}
          strokeWidth={strokeWidth}
          strokeDasharray={dash}
        />
      );
    case 'circle':
      return (
        <circle
          key={key}
          cx={prim.cx}
          cy={prim.cy}
          r={prim.r}
          fill={prim.filled ? 'currentColor' : 'none'}
          stroke={prim.stroked === false ? 'none' : 'currentColor'}
          strokeWidth={strokeWidth}
          strokeDasharray={dash}
        />
      );
    case 'ellipse':
      return (
        <ellipse
          key={key}
          cx={prim.cx}
          cy={prim.cy}
          rx={prim.rx}
          ry={prim.ry}
          fill={prim.filled ? 'currentColor' : 'none'}
          stroke={prim.stroked === false ? 'none' : 'currentColor'}
          strokeWidth={strokeWidth}
          strokeDasharray={dash}
        />
      );
    case 'polygon':
      return (
        <polygon
          key={key}
          points={prim.points.map((pt) => `${pt.x},${pt.y}`).join(' ')}
          fill={prim.filled ? 'currentColor' : 'none'}
          stroke={prim.stroked === false ? 'none' : 'currentColor'}
          strokeWidth={strokeWidth}
        />
      );
    case 'polyline':
      return (
        <polyline
          key={key}
          points={prim.points.map((pt) => `${pt.x},${pt.y}`).join(' ')}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
        />
      );
    case 'text':
      return (
        <text
          key={key}
          x={prim.x}
          y={prim.y}
          fill="currentColor"
          stroke="none"
          fontSize={prim.fontSize}
          fontWeight={600}
          fontFamily="var(--font-mono), ui-monospace, monospace"
          textAnchor="middle"
        >
          {prim.text}
        </text>
      );
  }
}

export function CareSymbolIcon({ glyph, label, sizeClass = 'h-9 w-9', strokeWidth = 1.75 }: CareSymbolIconProps) {
  const { x, y, width, height } = glyph.viewBox;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`${x} ${y} ${width} ${height}`}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`${sizeClass} shrink-0 text-text`}
    >
      <title>{label}</title>
      {glyph.primitives.map((prim, idx) => renderPrimitive(prim, idx, strokeWidth))}
    </svg>
  );
}

export type CareSymbolStripProps = {
  strip: ResolvedCareSymbolStrip;
  variant?: 'full' | 'compact';
  className?: string;
};

/**
 * Five-domain monochrome vector care symbol strip.
 * Matches the approved Labels & Care layout in both full (summary card / live drawer)
 * and compact (market label sheet) presentations.
 */
export function CareSymbolStrip({ strip, variant = 'full', className = '' }: CareSymbolStripProps) {
  if (variant === 'compact') {
    return (
      <ul
        aria-label={`Care symbols (${strip.sourceBadge})`}
        data-testid="care-symbol-strip-compact"
        data-symbol-source={strip.source}
        className={`flex list-none flex-wrap items-center gap-4 p-0 ${className}`}
      >
        {strip.symbols.map((sym) => (
          <li key={sym.domain} title={sym.accessibleLabel} data-symbol-code={sym.code}>
            <CareSymbolIcon glyph={sym.glyph} label={sym.accessibleLabel} sizeClass="h-6 w-6" strokeWidth={2} />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <ul
      aria-label={`Care symbols (${strip.sourceBadge})`}
      data-testid="care-symbol-strip"
      data-symbol-source={strip.source}
      className={`flex list-none flex-wrap items-start gap-5 p-0 ${className}`}
    >
      {strip.symbols.map((sym) => (
        <li
          key={sym.domain}
          title={sym.accessibleLabel}
          data-symbol-code={sym.code}
          className="flex w-20 flex-col items-center text-center"
        >
          <CareSymbolIcon glyph={sym.glyph} label={sym.accessibleLabel} sizeClass="h-9 w-9" strokeWidth={1.75} />
          <span className="mt-1.5 font-mono text-micro leading-tight text-muted">{sym.shortLabel}</span>
        </li>
      ))}
    </ul>
  );
}
