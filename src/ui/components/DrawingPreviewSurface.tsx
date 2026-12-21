import type { ImgHTMLAttributes } from 'react';

export interface DrawingPreviewSurfaceProps {
  svg: string;
  alt: string;
  className?: string;
  imgClassName?: string;
  decoding?: ImgHTMLAttributes<HTMLImageElement>['decoding'];
  loading?: ImgHTMLAttributes<HTMLImageElement>['loading'];
  onError?: ImgHTMLAttributes<HTMLImageElement>['onError'];
  'data-testid'?: string;
}

/**
 * Light-paper preview frame for dark-ink `data:image/svg+xml` flat drawings.
 * Opts out of OS forced-colors background overrides so `#1C1917` line art
 * retains high contrast on `#FAF9F6` paper, framed with a system `CanvasText`
 * border in forced-colors mode (WCAG 2.2 SC 1.4.11, G207, G209).
 */
export function DrawingPreviewSurface({
  svg,
  alt,
  className,
  imgClassName,
  decoding,
  loading,
  onError,
  'data-testid': testId,
}: DrawingPreviewSurfaceProps) {
  return (
    <div
      data-testid={testId}
      className={[
        'flex items-center justify-center overflow-hidden bg-[#FAF9F6] text-[#1D1F1A] forced-color-adjust-none forced-colors:border forced-colors:border-[CanvasText]',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <img
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
        alt={alt}
        decoding={decoding}
        loading={loading}
        onError={onError}
        className={imgClassName}
      />
    </div>
  );
}
