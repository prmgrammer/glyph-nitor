import { vi } from 'vitest';

/** Fake clock: timers, animation frames and performance.now() all advance together. */
export function useFakeClock(): void {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
    ],
  });
}

/** A controllable `prefers-reduced-motion` media query. */
export function mockReducedMotion(initial = false) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const query = {
    matches: initial,
    media: '(prefers-reduced-motion: reduce)',
    addEventListener: vi.fn((_: string, fn: (event: MediaQueryListEvent) => void) => {
      listeners.add(fn);
    }),
    removeEventListener: vi.fn((_: string, fn: (event: MediaQueryListEvent) => void) => {
      listeners.delete(fn);
    }),
  };
  vi.stubGlobal('matchMedia', vi.fn(() => query));
  return {
    query,
    listenerCount: () => listeners.size,
    set(matches: boolean) {
      query.matches = matches;
      for (const fn of [...listeners]) fn({ matches } as MediaQueryListEvent);
    },
  };
}

/** A controllable IntersectionObserver. */
export function mockIntersection() {
  const observers = new Set<FakeObserver>();
  class FakeObserver {
    targets = new Set<Element>();
    constructor(private readonly callback: IntersectionObserverCallback) {
      observers.add(this);
    }
    observe = vi.fn((el: Element) => void this.targets.add(el));
    unobserve = vi.fn((el: Element) => void this.targets.delete(el));
    disconnect = vi.fn(() => {
      this.targets.clear();
      observers.delete(this);
    });
    takeRecords = () => [];
    fire(el: Element, isIntersecting: boolean) {
      const entry = { target: el, isIntersecting } as IntersectionObserverEntry;
      this.callback([entry], this as unknown as IntersectionObserver);
    }
  }
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  return {
    observed: () => [...observers].reduce((n, o) => n + o.targets.size, 0),
    observerCount: () => observers.size,
    set(el: Element, visible: boolean) {
      for (const observer of observers) if (observer.targets.has(el)) observer.fire(el, visible);
    },
  };
}

export function setPageHidden(hidden: boolean): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Give `el` a layout size, since happy-dom does no layout. */
export function setSize(el: Element, width: number, height: number): void {
  el.getBoundingClientRect = () =>
    ({ width, height, x: 0, y: 0, top: 0, left: 0, right: width, bottom: height }) as DOMRect;
}

export function letters(el: Element): HTMLElement[] {
  return [...el.querySelectorAll<HTMLElement>('.nitor-letter')];
}

export const isLit = (letter: HTMLElement): boolean => letter.style.textShadow !== 'none';

/** Lit state of every letter, as a string of 1s and 0s. */
export const litMap = (el: Element): string =>
  letters(el)
    .map((l) => (isLit(l) ? '1' : '0'))
    .join('');
