import type { ImgHTMLAttributes } from 'react';

type DrawingPreviewSurfaceSourceProps = { svg: string; src?: never } | { src: string; svg?: never };

export type DrawingPreviewSurfaceProps = DrawingPreviewSurfaceSourceProps & {
  alt: string;
  className?: string;
  imgClassName?: string;
  decoding?: ImgHTMLAttributes<HTMLImageElement>['decoding'];
  loading?: ImgHTMLAttributes<HTMLImageElement>['loading'];
  onError?: ImgHTMLAttributes<HTMLImageElement>['onError'];
  'data-testid'?: string;
};

/**
 * Light-paper preview frame for dark-ink technical drawings (inline SVG or
 * image URL). Opts out of OS forced-colors background overrides so `#1C1917`
 * line art retains high contrast on `#FAF9F6` paper, framed with a system
 * `CanvasText` border in forced-colors mode (WCAG 2.2 SC 1.4.11, G207, G209).
 */
export function DrawingPreviewSurface(props: DrawingPreviewSurfaceProps) {
  const { alt, className, imgClassName, decoding, loading, onError, 'data-testid': testId } = props;
  const imageSrc =
    typeof props.src === 'string' ? props.src : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(props.svg)}`;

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
      <img src={imageSrc} alt={alt} decoding={decoding} loading={loading} onError={onError} className={imgClassName} />
    </div>
  );
}
