/** Shared watcher for `prefers-reduced-motion: reduce`. */

const QUERY = '(prefers-reduced-motion: reduce)';
const listeners = new Set<(reduce: boolean) => void>();
let query: MediaQueryList | null = null;

function getQuery(): MediaQueryList | null {
  if (query) return query;
  try {
    return typeof matchMedia === 'function' ? matchMedia(QUERY) : null;
  } catch {
    return null;
  }
}

function onChange(event: MediaQueryListEvent): void {
  for (const listener of [...listeners]) listener(event.matches);
}

export function prefersReducedMotion(): boolean {
  return getQuery()?.matches ?? false;
}

/** Call `listener` whenever the setting changes. Returns an unsubscribe function. */
export function watchReducedMotion(listener: (reduce: boolean) => void): () => void {
  if (listeners.size === 0) {
    query = getQuery();
    query?.addEventListener('change', onChange);
  }
  listeners.add(listener);
  return () => {
    if (listeners.delete(listener) && listeners.size === 0) {
      query?.removeEventListener('change', onChange);
      query = null;
    }
  };
}
