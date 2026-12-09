const LOCAL_PNG_TO_WEBP = /^(\/images\/[^?#]+)\.png(\?[^#]*)?$/i;

/**
 * Resolves a WebP source path for optimized local dairy PNG assets,
 * while preserving the original PNG URL for browsers or Supabase Storage URLs.
 */
export function resolveWebpSource(src) {
  const cleaned = String(src || '').trim();
  const match = cleaned.match(LOCAL_PNG_TO_WEBP);
  if (!match) return null;
  return `${match[1]}.webp${match[2] || ''}`;
}

/**
 * Renders responsive dairy images with automatic WebP delivery and PNG fallback,
 * explicit dimensions to prevent layout shift, and decoding/priority optimization.
 */
export function DairyPicture({
  src,
  fallbackSrc,
  alt,
  width,
  height,
  className = '',
  priority = false,
}) {
  const effectiveSrc = src || fallbackSrc || '';
  const webpSrc = resolveWebpSource(effectiveSrc);

  const imgEl = (
    <img
      src={effectiveSrc}
      alt={alt}
      width={width}
      height={height}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      className={className}
    />
  );

  if (!webpSrc) {
    return imgEl;
  }

  return (
    <picture className="contents">
      <source srcSet={webpSrc} type="image/webp" />
      {imgEl}
    </picture>
  );
}
