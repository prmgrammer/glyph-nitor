import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { neonText, setFaultInterval, type IgniteStep, type NeonTextController, type NeonTextOptions } from '../src/index.js';
import { FAULT_MAX_MS, FAULT_MIN_MS } from '../src/faults.js';
import { FAST_STEP_MS, SAFE_STEP_MS } from '../src/flash.js';
import { debug } from '../src/scheduler.js';
import {
  isLit,
  letters,
  litMap,
  mockIntersection,
  mockReducedMotion,
  setPageHidden,
  setSize,
  useFakeClock,
} from './helpers.js';

const NAME = 'Paul McIntosh';
const ALL_LIT = '1'.repeat(12);
const ALL_OFF = '0'.repeat(12);

let motion: ReturnType<typeof mockReducedMotion>;
let intersection: ReturnType<typeof mockIntersection>;
let controllers: NeonTextController[] = [];

function mount(html = NAME, options: NeonTextOptions = {}) {
  const el = document.createElement('h1');
  el.innerHTML = html;
  document.body.append(el);
  // Faults are random, so only the tests about them turn them on.
  const controller = neonText(el, { faults: false, ...options });
  controllers.push(controller);
  return { el, controller };
}

/** Record the times at which any letter changed state, sampling every millisecond. */
function recordChanges(el: Element, duration: number, during?: (t: number) => void): number[] {
  const changes: number[] = [];
  let previous = litMap(el);
  for (let t = 1; t <= duration; t++) {
    during?.(t);
    vi.advanceTimersByTime(1);
    const current = litMap(el);
    if (current !== previous) changes.push(t);
    previous = current;
  }
  return changes;
}

/** The most changes found in any one-second window. */
function maxChangesPerSecond(changes: number[]): number {
  return Math.max(0, ...changes.map((start) => changes.filter((t) => t >= start && t < start + 1000).length));
}

beforeEach(() => {
  useFakeClock();
  motion = mockReducedMotion(false);
  intersection = mockIntersection();
  setPageHidden(false);
});

afterEach(() => {
  setFaultInterval(FAULT_MIN_MS, FAULT_MAX_MS);
  for (const controller of controllers) controller.destroy();
  controllers = [];
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('markup and ARIA', () => {
  it('keeps the accessible text in a visually hidden span', () => {
    const { el } = mount('  Paul\n   McIntosh ');
    const label = el.querySelector<HTMLElement>('.nitor-sr');
    expect(label?.textContent).toBe(NAME);
    expect(label?.getAttribute('aria-hidden')).toBeNull();
    expect(label?.style.position).toBe('absolute');
    expect(label?.style.clipPath).toBe('inset(50%)');
  });

  it('hides the split letters from assistive technology', () => {
    const { el } = mount();
    const art = el.querySelector('.nitor-letters');
    expect(art?.getAttribute('aria-hidden')).toBe('true');
    expect(letters(el)).toHaveLength(12);
    for (const letter of letters(el)) expect(letter.closest('[aria-hidden="true"]')).toBe(art);
    expect(art?.textContent).toBe(NAME);
  });

  it('keeps words together so lines only break between words', () => {
    const { el } = mount();
    const words = [...el.querySelectorAll<HTMLElement>('.nitor-word')];
    expect(words.map((w) => w.textContent)).toEqual(['Paul', 'McIntosh']);
    for (const word of words) expect(word.style.whiteSpace).toBe('nowrap');
  });

  it('splits by grapheme, so combined characters stay whole', () => {
    const { el } = mount('Café');
    expect(letters(el).map((l) => l.textContent)).toEqual(['C', 'a', 'f', 'é']);
  });

  it('starts lit, with the tube glow and letter colour', () => {
    const { el } = mount(NAME, { color: '#B266FF', litColor: '#FFFFFF' });
    expect(litMap(el)).toBe(ALL_LIT);
    const first = letters(el)[0]!;
    expect(first.style.textShadow).toContain('60px');
    expect(first.style.textShadow).toContain('#B266FF');
    expect(first.style.color).toBe('#FFFFFF');
  });

  it('restores the original markup on destroy', () => {
    const html = 'Paul <em>McIntosh</em>';
    const { el, controller } = mount(html);
    controller.destroy();
    expect(el.innerHTML).toBe(html);
  });

  it('replaces an earlier instance on the same element', () => {
    const { el } = mount();
    controllers.push(neonText(el));
    expect(el.querySelectorAll('.nitor-sr')).toHaveLength(1);
    expect(letters(el)).toHaveLength(12);
  });
});

describe('ignite', () => {
  it('goes dark at once, then lights every letter and resolves', async () => {
    const { el, controller } = mount();
    const done = vi.fn();
    controller.ignite().then(done);
    expect(litMap(el)).toBe(ALL_OFF);

    vi.advanceTimersByTime(300);
    expect(litMap(el)).toBe(ALL_OFF);

    vi.advanceTimersByTime(3000);
    expect(litMap(el)).toBe(ALL_LIT);
    await Promise.resolve();
    expect(done).toHaveBeenCalledOnce();
  });

  it('starts letters in order, about 110 ms apart', () => {
    const { el, controller } = mount('ABCD', { delay: 0 });
    controller.ignite();
    const firstChange = letters(el).map(() => -1);
    for (let t = 1; t <= 1500; t++) {
      vi.advanceTimersByTime(1);
      letters(el).forEach((letter, i) => {
        if (firstChange[i] === -1 && isLit(letter)) firstChange[i] = t;
      });
    }
    for (let i = 1; i < firstChange.length; i++) {
      expect(firstChange[i]!).toBeGreaterThan(firstChange[i - 1]!);
    }
  });

  it('returns the same promise when called again mid-ignition', () => {
    const { controller } = mount();
    expect(controller.ignite()).toBe(controller.ignite());
  });

  it('stops the frame loop once lit', async () => {
    const { controller } = mount();
    await Promise.all([controller.ignite(), vi.advanceTimersByTimeAsync(4000)]);
    expect(debug.taskCount()).toBe(0);
    expect(debug.running()).toBe(false);
  });

  it('resolves when destroyed mid-ignition', async () => {
    const { controller } = mount();
    const promise = controller.ignite();
    controller.destroy();
    await expect(promise).resolves.toBeUndefined();
  });

  it('resolves at once for empty text', async () => {
    const { controller } = mount('   ');
    await expect(controller.ignite()).resolves.toBeUndefined();
  });
});

describe('knock', () => {
  it('flickers one letter for about half a second, then relights it', () => {
    const { el, controller } = mount();
    const changes = recordChanges(el, 600, (t) => t === 1 && controller.knock(3));
    expect(changes.length).toBeGreaterThan(0);
    expect(Math.max(...changes)).toBeLessThan(560);
    expect(litMap(el)).toBe(ALL_LIT);
  });

  it('only touches the knocked letter', () => {
    const { el, controller } = mount();
    const seen = new Set<string>();
    controller.knock(0);
    for (let t = 0; t < 600; t++) {
      vi.advanceTimersByTime(1);
      seen.add(litMap(el).slice(1));
    }
    expect([...seen]).toEqual(['1'.repeat(11)]);
  });

  it('knocks the letter under the pointer', () => {
    const { el } = mount();
    const target = letters(el)[5]!;
    target.dispatchEvent(new Event('pointerover', { bubbles: true }));
    let flickered = false;
    for (let t = 0; t < 600; t++) {
      vi.advanceTimersByTime(1);
      if (!isLit(target)) flickered = true;
    }
    expect(flickered).toBe(true);
  });

  it('ignores hover when knockOnHover is false', () => {
    const { el } = mount(NAME, { knockOnHover: false });
    letters(el)[5]!.dispatchEvent(new Event('pointerover', { bubbles: true }));
    expect(recordChanges(el, 600)).toEqual([]);
  });

  it('ignores an index out of range', () => {
    const { el, controller } = mount();
    controller.knock(99);
    controller.knock(-1);
    expect(recordChanges(el, 600)).toEqual([]);
    expect(debug.taskCount()).toBe(0);
  });
});

describe('idle faults', () => {
  it('flickers a letter every 2.5 to 6.5 seconds', () => {
    const { el } = mount(NAME, { faults: true });
    const changes = recordChanges(el, FAULT_MAX_MS + 500);
    expect(changes.length).toBeGreaterThan(0);
    expect(Math.min(...changes)).toBeGreaterThanOrEqual(2500);
  });

  it('never faults while the tab is hidden', () => {
    const { el } = mount(NAME, { faults: true });
    setPageHidden(true);
    expect(recordChanges(el, FAULT_MAX_MS * 3)).toEqual([]);
  });

  it('never faults while the element is off-screen', () => {
    const { el } = mount(NAME, { faults: true });
    intersection.set(el, false);
    expect(recordChanges(el, FAULT_MAX_MS * 3)).toEqual([]);
  });

  it('never faults when faults is false', () => {
    const { el } = mount(NAME, { faults: false });
    expect(recordChanges(el, FAULT_MAX_MS * 3)).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('reduced motion', () => {
  beforeEach(() => motion.set(true));

  it('ignites straight to the lit state without animating', async () => {
    const { el, controller } = mount();
    await expect(controller.ignite()).resolves.toBeUndefined();
    expect(litMap(el)).toBe(ALL_LIT);
    expect(debug.taskCount()).toBe(0);
  });

  it('ignores knocks, hover and faults', () => {
    const { el, controller } = mount(NAME, { faults: true });
    controller.knock(2);
    letters(el)[4]!.dispatchEvent(new Event('pointerover', { bubbles: true }));
    expect(recordChanges(el, FAULT_MAX_MS * 3)).toEqual([]);
  });

  it('jumps to lit when the setting turns on mid-ignition', async () => {
    motion.set(false);
    const { el, controller } = mount();
    const promise = controller.ignite();
    vi.advanceTimersByTime(500);
    expect(litMap(el)).not.toBe(ALL_LIT);

    motion.set(true);
    expect(litMap(el)).toBe(ALL_LIT);
    await expect(promise).resolves.toBeUndefined();
    expect(recordChanges(el, 3000)).toEqual([]);
  });

  it('animates again when the setting turns off', () => {
    const { el, controller } = mount();
    motion.set(false);
    controller.ignite();
    expect(litMap(el)).toBe(ALL_OFF);
  });
});

describe('pausing', () => {
  it('pauses ignition while the tab is hidden and resumes where it left off', () => {
    const { el, controller } = mount();
    controller.ignite();
    vi.advanceTimersByTime(1000);
    const before = litMap(el);

    setPageHidden(true);
    expect(debug.running()).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(litMap(el)).toBe(before);

    setPageHidden(false);
    expect(debug.running()).toBe(true);
    vi.advanceTimersByTime(20);
    expect(litMap(el)).not.toBe(ALL_LIT);
    vi.advanceTimersByTime(3000);
    expect(litMap(el)).toBe(ALL_LIT);
  });

  it('pauses ignition while the element is off-screen', () => {
    const { el, controller } = mount();
    controller.ignite();
    vi.advanceTimersByTime(1000);
    const before = litMap(el);

    intersection.set(el, false);
    expect(debug.taskCount()).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(litMap(el)).toBe(before);

    intersection.set(el, true);
    expect(debug.taskCount()).toBe(1);
    vi.advanceTimersByTime(3000);
    expect(litMap(el)).toBe(ALL_LIT);
  });

  it('goes dark at once even when ignited off-screen, then waits', () => {
    const { el, controller } = mount();
    intersection.set(el, false);
    controller.ignite();
    expect(litMap(el)).toBe(ALL_OFF);
    vi.advanceTimersByTime(5000);
    expect(litMap(el)).toBe(ALL_OFF);
  });
});

describe('flash safety (WCAG 2.3.1)', () => {
  /** Ignite, then knock a letter every 40 ms and let faults run: the worst case. */
  function worstCase(el: HTMLElement, controller: NeonTextController): number[] {
    controller.ignite();
    return recordChanges(el, 12_000, (t) => {
      if (t % 40 === 0) letters(el)[(t / 40) % 12]!.dispatchEvent(new Event('pointerover', { bubbles: true }));
    });
  }

  it('keeps a large element to three flashes (six changes) in any second', () => {
    const el = document.createElement('h1');
    el.textContent = NAME;
    setSize(el, 1100, 160);
    document.body.append(el);
    const controller = neonText(el); // faults on: the worst case
    controllers.push(controller);

    const changes = worstCase(el, controller);
    expect(changes.length).toBeGreaterThan(20);
    expect(maxChangesPerSecond(changes)).toBeLessThanOrEqual(6);
    for (let i = 1; i < changes.length; i++) {
      expect(changes[i]! - changes[i - 1]!).toBeGreaterThanOrEqual(SAFE_STEP_MS);
    }
  });

  it('treats an element as large when one 341 × 256 field holds a quarter of it', () => {
    const el = document.createElement('p');
    el.textContent = 'a long subline that wraps';
    setSize(el, 2000, 64); // 341 × 64 = 21,824 px²: exactly the limit, so not small
    document.body.append(el);
    const controller = neonText(el, { faults: false });
    controllers.push(controller);
    controller.ignite();
    const changes = recordChanges(el, 5000);
    expect(maxChangesPerSecond(changes)).toBeLessThanOrEqual(6);
  });

  it('keeps the fast prototype rhythm for a small element', () => {
    const el = document.createElement('a');
    el.textContent = 'pmcintosh';
    setSize(el, 110, 30);
    document.body.append(el);
    const controller = neonText(el, { faults: false });
    controllers.push(controller);
    controller.ignite();
    const changes = recordChanges(el, 3000);
    expect(maxChangesPerSecond(changes)).toBeGreaterThan(6);
    for (let i = 1; i < changes.length; i++) {
      expect(changes[i]! - changes[i - 1]!).toBeGreaterThanOrEqual(FAST_STEP_MS - 16);
    }
  });

  it('measures again on each ignite, so a resize takes effect', () => {
    const el = document.createElement('h1');
    el.textContent = NAME;
    setSize(el, 100, 30);
    document.body.append(el);
    const controller = neonText(el, { faults: false });
    controllers.push(controller);
    setSize(el, 1100, 160);
    controller.ignite();
    expect(maxChangesPerSecond(recordChanges(el, 5000))).toBeLessThanOrEqual(6);
  });
});

describe('destroy', () => {
  it('removes every listener, observer, timer and frame', () => {
    const docRemove = vi.spyOn(document, 'removeEventListener');
    const { el, controller } = mount(NAME, { faults: true });
    const art = el.querySelector('.nitor-letters')!;
    const artRemove = vi.spyOn(art, 'removeEventListener');
    controller.ignite();
    controller.knock(1);
    vi.advanceTimersByTime(200);
    expect(intersection.observed()).toBe(1);
    expect(motion.listenerCount()).toBe(1);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    controller.destroy();

    expect(artRemove).toHaveBeenCalledWith('pointerover', expect.any(Function));
    expect(docRemove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(intersection.observerCount()).toBe(0);
    expect(motion.listenerCount()).toBe(0);
    expect(debug.taskCount()).toBe(0);
    expect(debug.users()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps shared resources until the last instance is destroyed', () => {
    const a = mount(NAME, { faults: true });
    const b = mount('Second', { faults: true });
    a.controller.destroy();
    expect(intersection.observed()).toBe(1);
    expect(motion.listenerCount()).toBe(1);
    expect(debug.users()).toBe(1);
    expect(vi.getTimerCount()).toBe(1); // the shared fault timer
    b.controller.destroy();
    expect(intersection.observerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is safe to call twice, and later calls do nothing', () => {
    const { el, controller } = mount();
    controller.destroy();
    controller.destroy();
    controller.knock(0);
    void controller.ignite();
    expect(el.innerHTML).toBe(NAME);
    expect(debug.taskCount()).toBe(0);
  });
});

describe('colours and glow', () => {
  it('accepts CSS custom properties as colours, so a theme can change them', () => {
    const { el } = mount(NAME, { color: 'var(--tube)', litColor: 'var(--lit)', offColor: 'var(--off)' });
    const first = letters(el)[0]!;
    expect(first.style.color).toBe('var(--lit)');
    expect(first.style.textShadow).toContain('var(--tube)');
  });

  it('scales every glow layer with glow', () => {
    const { el } = mount(NAME, { glow: 0.5 });
    const shadow = letters(el)[0]!.style.textShadow;
    expect(shadow).toContain('2px');
    expect(shadow).toContain('30px');
    expect(shadow).not.toContain('60px');
  });
});

describe('scripted ignite', () => {
  const WORDMARK = 'pmcintosh';
  /** The p lights at once, goes dark while the rest flicker on, then relights. */
  const SCRIPT: IgniteStep[] = [
    { letters: [0], at: 0, pattern: [1] },
    { letters: [1, 2, 3, 4, 5, 6, 7, 8], at: 600, stagger: 60 },
    { letters: [0], at: 600, pattern: [1, 0, 1, 0, 0] },
    { letters: [0], at: 1600, pattern: [0, 1, 0, 1, 1] },
  ];

  function mountSmall(options: NeonTextOptions = {}) {
    const el = document.createElement('a');
    el.textContent = WORDMARK;
    setSize(el, 110, 30);
    document.body.append(el);
    const controller = neonText(el, { faults: false, ...options });
    controllers.push(controller);
    return { el, controller };
  }

  it('plays each step on its own letters, holding the last state between steps', async () => {
    const { el, controller } = mountSmall();
    const done = vi.fn();
    controller.ignite(SCRIPT).then(done);
    expect(litMap(el)).toBe('000000000');

    vi.advanceTimersByTime(300);
    expect(litMap(el)).toBe('100000000');

    vi.advanceTimersByTime(900); // 1200 ms: p held dark, the rest lighting
    expect(litMap(el)[0]).toBe('0');
    expect(litMap(el).slice(1)).toContain('1');

    vi.advanceTimersByTime(900); // 2100 ms: settled
    expect(litMap(el)).toBe('111111111');
    await Promise.resolve();
    expect(done).toHaveBeenCalledOnce();
  });

  it('leaves letters that no step names dark until the script ends', () => {
    const { el, controller } = mount('Ab');
    controller.ignite([{ letters: [0], pattern: [1, 1, 1, 1, 1, 1] }]);
    vi.advanceTimersByTime(200);
    expect(litMap(el)).toBe('10');
    vi.advanceTimersByTime(1000);
    expect(litMap(el)).toBe('11');
  });

  it('ignores letter indices out of range', () => {
    const { el, controller } = mount('Ab');
    expect(() => controller.ignite([{ letters: [0, 99, -1, 1.5], pattern: [1] }])).not.toThrow();
    vi.advanceTimersByTime(1000);
    expect(litMap(el)).toBe('11');
  });

  it('plays the default ignition for an empty script', () => {
    const { el, controller } = mount();
    controller.ignite([]);
    vi.advanceTimersByTime(300);
    expect(litMap(el)).toBe(ALL_OFF);
    vi.advanceTimersByTime(3000);
    expect(litMap(el)).toBe(ALL_LIT);
  });

  it('shows the final lit state at once under reduced motion', async () => {
    motion.set(true);
    const { el, controller } = mountSmall();
    await expect(controller.ignite(SCRIPT)).resolves.toBeUndefined();
    expect(litMap(el)).toBe('111111111');
    expect(debug.taskCount()).toBe(0);
  });

  it('keeps a large element to three flashes in any second', () => {
    const el = document.createElement('h1');
    el.textContent = WORDMARK;
    setSize(el, 1100, 160);
    document.body.append(el);
    const controller = neonText(el, { faults: false });
    controllers.push(controller);
    controller.ignite(SCRIPT);
    const changes = recordChanges(el, 6000);
    expect(changes.length).toBeGreaterThan(5);
    expect(maxChangesPerSecond(changes)).toBeLessThanOrEqual(6);
    expect(litMap(el)).toBe('111111111');
  });
});

describe('loose letters', () => {
  /** A small sign whose p is loose, faulting every `interval` ms (the default when null). */
  function mountLoose(interval: [number, number] | null = [1000, 2000]) {
    const el = document.createElement('a');
    el.textContent = 'pmcintosh';
    setSize(el, 110, 30);
    document.body.append(el);
    const options: NeonTextOptions = { faults: false, loose: [0] };
    if (interval) options.looseInterval = interval;
    const controller = neonText(el, options);
    controllers.push(controller);
    return { el, controller };
  }

  it('flickers only the loose letter, on its own timer', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { el } = mountLoose();
    const rest = new Set<string>();
    // One fault at 1 s, lasting about 450 ms; the next is not due until about 2.45 s.
    const changes = recordChanges(el, 2000, () => rest.add(litMap(el).slice(1)));
    expect(changes.length).toBeGreaterThan(0);
    expect(Math.min(...changes)).toBeGreaterThanOrEqual(1000);
    expect([...rest]).toEqual(['11111111']);
    expect(litMap(el)).toBe('111111111');
  });

  it('keeps faulting, every 1.5 to 4 seconds by default', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { el } = mountLoose(null);
    const changes = recordChanges(el, 3600);
    expect(Math.min(...changes)).toBeGreaterThanOrEqual(1500);
    expect(Math.min(...changes)).toBeLessThan(1600);
    // A second fault starts about 1.5 s after the first one ends.
    expect(changes.some((t) => t > 3000)).toBe(true);
  });

  it('never faults while the tab is hidden or the element is off-screen', () => {
    const hidden = mountLoose();
    setPageHidden(true);
    expect(recordChanges(hidden.el, 6000)).toEqual([]);
    setPageHidden(false);
    intersection.set(hidden.el, false);
    expect(recordChanges(hidden.el, 6000)).toEqual([]);
  });

  it('never faults under reduced motion, and needs no timer then', () => {
    motion.set(true);
    const { el } = mountLoose();
    expect(vi.getTimerCount()).toBe(0);
    expect(recordChanges(el, 6000)).toEqual([]);

    motion.set(false);
    expect(vi.getTimerCount()).toBe(1);
    expect(recordChanges(el, 2600).length).toBeGreaterThan(0);
  });

  it('waits for an ignition to finish', () => {
    const { el, controller } = mountLoose([100, 100]);
    controller.ignite([{ pattern: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] }]);
    vi.advanceTimersByTime(120);
    // The p's own stutter is all lit, so any change to it during the ignition would be a fault.
    const p = letters(el)[0]!;
    for (let t = 0; t < 1500; t++) {
      vi.advanceTimersByTime(1);
      expect(isLit(p)).toBe(true);
    }
  });

  it('clears its timer on destroy', () => {
    const { controller } = mountLoose();
    expect(vi.getTimerCount()).toBe(1);
    controller.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a large element to three flashes in any second', () => {
    const el = document.createElement('h1');
    el.textContent = NAME;
    setSize(el, 1100, 160);
    document.body.append(el);
    const controller = neonText(el, { loose: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], looseInterval: [100, 100] });
    controllers.push(controller);
    const changes = recordChanges(el, 8000);
    expect(changes.length).toBeGreaterThan(10);
    expect(maxChangesPerSecond(changes)).toBeLessThanOrEqual(6);
  });
});

describe('setFaultInterval', () => {
  it('changes the page-wide fault interval at once', () => {
    const { el } = mount(NAME, { faults: true });
    setFaultInterval(10_000, 12_000);
    const changes = recordChanges(el, 12_600);
    expect(changes.length).toBeGreaterThan(0);
    expect(Math.min(...changes)).toBeGreaterThanOrEqual(10_000);
  });

  it('rejects an invalid interval', () => {
    expect(() => setFaultInterval(-1)).toThrow(RangeError);
    expect(() => setFaultInterval(5000, 2000)).toThrow(RangeError);
    expect(() => setFaultInterval(Number.NaN)).toThrow(RangeError);
  });
});
