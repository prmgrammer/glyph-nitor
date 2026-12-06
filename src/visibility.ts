/** Shared IntersectionObservers: one per threshold, for every effect instance. */

type Listener = (visible: boolean) => void;

interface Shared {
  observer: IntersectionObserver;
  listeners: Map<Element, Set<Listener>>;
}

const shared = new Map<number, Shared>();

/**
 * Report whether at least `threshold` of `el` is on screen (any part of it by
 * default). Without IntersectionObserver the element counts as always visible
 * and `listener` is called once with `true`. Returns an unsubscribe function.
 */
export function watchVisibility(el: Element, listener: Listener, threshold = 0): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    listener(true);
    return () => {};
  }
  let entry = shared.get(threshold);
  if (!entry) {
    const listeners = new Map<Element, Set<Listener>>();
    const observer = new IntersectionObserver(
      (records) => {
        for (const record of records) {
          const set = listeners.get(record.target);
          // A zero threshold counts touching the edge as visible; others need the ratio.
          const visible =
            record.isIntersecting && (threshold === 0 || record.intersectionRatio >= threshold);
          if (set) for (const fn of [...set]) fn(visible);
        }
      },
      { threshold },
    );
    entry = { observer, listeners };
    shared.set(threshold, entry);
  }
  const { observer, listeners } = entry;
  let set = listeners.get(el);
  if (!set) {
    set = new Set();
    listeners.set(el, set);
    observer.observe(el);
  }
  set.add(listener);
  return () => {
    const current = listeners.get(el);
    if (!current?.delete(listener) || current.size > 0) return;
    listeners.delete(el);
    observer.unobserve(el);
    if (listeners.size === 0) {
      observer.disconnect();
      shared.delete(threshold);
    }
  };
}
