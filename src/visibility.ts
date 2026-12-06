/** One IntersectionObserver shared by every effect instance. */

type Listener = (visible: boolean) => void;

const listeners = new Map<Element, Set<Listener>>();
let observer: IntersectionObserver | null = null;

function onEntries(entries: IntersectionObserverEntry[]): void {
  for (const entry of entries) {
    const set = listeners.get(entry.target);
    if (set) for (const listener of [...set]) listener(entry.isIntersecting);
  }
}

/**
 * Report whether `el` is on screen. Without IntersectionObserver the element
 * counts as always visible. Returns an unsubscribe function.
 */
export function watchVisibility(el: Element, listener: Listener): () => void {
  if (typeof IntersectionObserver === 'undefined') return () => {};
  observer ??= new IntersectionObserver(onEntries);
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
    observer?.unobserve(el);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = null;
    }
  };
}
