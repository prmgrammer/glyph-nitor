import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { neonFrame, type NeonFrameController, type NeonFrameOptions } from '../src/index.js';
import { FAULT_MAX_MS } from '../src/faults.js';
import { SAFE_STEP_MS } from '../src/flash.js';
import { debug } from '../src/scheduler.js';
import { mockIntersection, mockReducedMotion, setPageHidden, setSize, useFakeClock } from './helpers.js';

const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const HTML = '<h2>Selected work</h2><p>Rows</p>';

let motion: ReturnType<typeof mockReducedMotion>;
let intersection: ReturnType<typeof mockIntersection>;
let controllers: NeonFrameController[] = [];

function mount(options: NeonFrameOptions = {}, size: [number, number] = [1100, 600]) {
  const el = document.createElement('section');
  el.innerHTML = HTML;
  setSize(el, ...size);
  document.body.append(el);
  const heading = el.querySelector('h2')!;
  // Faults are random, so only the tests about them turn them on.
  const controller = neonFrame(el, { heading, faults: false, ...options });
  controllers.push(controller);
  return { el, heading, controller };
}

const tubes = (el: Element): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('.nitor-tube')];
const tube = (el: Element, side: (typeof SIDES)[number]): HTMLElement =>
  el.querySelector<HTMLElement>(`.nitor-tube-${side}`)!;
const core = (el: Element): HTMLElement => el.querySelector<HTMLElement>('.nitor-core')!;
const isLit = (t: HTMLElement): boolean => t.style.boxShadow !== 'none';
/** A pointer event from a mouse, pen or touch. */
const pointer = (type: string, pointerType: string): Event => Object.assign(new Event(type), { pointerType });
/** Lit state of top, right, bottom and left, as a string of 1s and 0s. */
const litMap = (el: Element): string => tubes(el).map((t) => (isLit(t) ? '1' : '0')).join('');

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
  for (const controller of controllers) controller.destroy();
  controllers = [];
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('markup', () => {
  it('adds four decorative tubes, one on each edge', () => {
    const { el } = mount();
    expect(tubes(el)).toHaveLength(4);
    for (const t of tubes(el)) {
      expect(t.getAttribute('aria-hidden')).toBe('true');
      expect(t.style.pointerEvents).toBe('none');
      expect(t.style.position).toBe('absolute');
    }
    // The tubes themselves are one decorative box, one border per side.
    expect(el.querySelectorAll('.nitor-core')).toHaveLength(1);
    expect(core(el).getAttribute('aria-hidden')).toBe('true');
    expect(core(el).style.pointerEvents).toBe('none');
    expect(core(el).style.borderTopWidth).toBe('3px');
    expect(core(el).style.borderRadius).toBe('0px');
  });

  it('masks each glow softly to its own side of the frame', () => {
    const { el } = mount();
    const masks = tubes(el).map((t) => t.style.getPropertyValue('mask-image'));
    for (const mask of masks) {
      expect(mask.match(/conic-gradient/g)).toHaveLength(2);
      expect(mask).toContain('linear-gradient');
    }
    expect(new Set(masks).size).toBe(4);
    // The tube itself is never masked, so it stays at full strength round the corners.
    expect(core(el).style.getPropertyValue('mask-image')).toBe('');
  });

  it('rounds the corners with radius', () => {
    const { el } = mount({ radius: 16 });
    expect(core(el).style.borderRadius).toBe('16px');
    for (const t of tubes(el)) expect(t.style.borderRadius).toBe('16px');
    // The mask's corners are centred on the arcs (16px in, plus the 120px overhang).
    expect(tube(el, 'top').style.getPropertyValue('mask-image')).toContain('136px 136px');
  });

  it('leaves the content and its accessible text alone', () => {
    const { el } = mount();
    expect(el.querySelector('h2')?.textContent).toBe('Selected work');
    expect(el.querySelector('p')?.textContent).toBe('Rows');
    expect(el.textContent).toBe('Selected workRows');
  });

  it('positions a static host and marks it as framed', () => {
    const { el } = mount();
    expect(el.style.position).toBe('relative');
    expect(el.hasAttribute('data-nitor-frame')).toBe(true);
  });

  it('keeps a host that is already positioned', () => {
    const el = document.createElement('section');
    el.style.position = 'absolute';
    document.body.append(el);
    controllers.push(neonFrame(el));
    expect(el.style.position).toBe('absolute');
  });

  it('honours thickness', () => {
    const { el } = mount({ thickness: 2 });
    expect(core(el).style.borderTopWidth).toBe('2px');
    expect(core(el).style.borderLeftWidth).toBe('2px');
  });

  it('starts lit, heading included', () => {
    const { el, heading } = mount({ color: '#FF3EA5', coreColor: '#FFC6E4' });
    expect(litMap(el)).toBe('1111');
    for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
      expect(core(el).style[`border${side}Color`]).toBe('#FFC6E4');
    }
    expect(tube(el, 'top').style.boxShadow).toContain('26px');
    // It glows inwards as well as outwards.
    expect(tube(el, 'top').style.boxShadow).toContain('inset');
    expect(tube(el, 'top').style.boxShadow).toContain('#FF3EA5');
    expect(heading.style.color).toBe('#E4FDFF');
  });

  it('restores the element exactly on destroy', () => {
    const el = document.createElement('section');
    el.innerHTML = '<h2 style="margin: 0px;">Work</h2>';
    document.body.append(el);
    const before = el.outerHTML;
    const controller = neonFrame(el, { heading: el.querySelector('h2') });
    controller.destroy();
    expect(el.outerHTML).toBe(before);
  });
});

describe('ignite', () => {
  it('goes dark at once, heading too, then traces every side and resolves', async () => {
    const { el, heading, controller } = mount();
    const done = vi.fn();
    controller.ignite().then(done);
    expect(litMap(el)).toBe('0000');
    expect(core(el).style.borderTopColor).toBe('#2A2148');
    expect(core(el).style.borderLeftColor).toBe('#2A2148');
    expect(heading.style.color).toBe('#2C3B55');
    expect(heading.style.textShadow).toBe('none');

    vi.advanceTimersByTime(4000);
    expect(litMap(el)).toBe('1111');
    expect(heading.style.color).toBe('#E4FDFF');
    await Promise.resolve();
    expect(done).toHaveBeenCalledOnce();
  });

  it('lights the sides in order: top, right, bottom, left', () => {
    const { el, controller } = mount();
    controller.ignite();
    const first = SIDES.map(() => -1);
    for (let t = 1; t <= 4000; t++) {
      vi.advanceTimersByTime(1);
      tubes(el).forEach((tb, i) => {
        if (first[i] === -1 && isLit(tb)) first[i] = t;
      });
    }
    for (let i = 1; i < 4; i++) expect(first[i]!).toBeGreaterThan(first[i - 1]!);
  });

  it('lights the heading with the top side', () => {
    const { el, heading, controller } = mount();
    controller.ignite();
    for (let t = 0; t < 4000; t++) {
      vi.advanceTimersByTime(1);
      expect(heading.style.textShadow !== 'none').toBe(isLit(tube(el, 'top')));
    }
  });

  it('stops the frame loop once lit', async () => {
    const { controller } = mount();
    await Promise.all([controller.ignite(), vi.advanceTimersByTimeAsync(4000)]);
    expect(debug.taskCount()).toBe(0);
  });
});

describe('hover glow', () => {
  it('grows the glow while the pointer is over the frame, with no flicker', () => {
    const { el } = mount();
    el.dispatchEvent(new Event('pointerenter'));
    for (const t of tubes(el)) expect(t.style.boxShadow).toContain('80px');
    expect(recordChanges(el, 500)).toEqual([]);
    el.dispatchEvent(new Event('pointerleave'));
    for (const t of tubes(el)) expect(t.style.boxShadow).not.toContain('48px');
    expect(litMap(el)).toBe('1111');
  });

  it('applies to sides as they light during a trace', () => {
    const { el, controller } = mount();
    el.dispatchEvent(new Event('pointerenter'));
    controller.ignite();
    expect(litMap(el)).toBe('0000');
    vi.advanceTimersByTime(4000);
    for (const t of tubes(el)) expect(t.style.boxShadow).toContain('80px');
  });

  it('can be turned off', () => {
    const { el } = mount({ hoverGlow: false });
    el.dispatchEvent(new Event('pointerenter'));
    for (const t of tubes(el)) expect(t.style.boxShadow).not.toContain('80px');
  });

  it('ignores touch, since a finger only hovers while pressing', () => {
    const { el } = mount();
    el.dispatchEvent(pointer('pointerenter', 'touch'));
    for (const t of tubes(el)) expect(t.style.boxShadow).not.toContain('80px');
    el.dispatchEvent(pointer('pointerenter', 'pen'));
    for (const t of tubes(el)) expect(t.style.boxShadow).toContain('80px');
  });
});

describe('setHot', () => {
  it('holds the hover glow on and off from a script, with no flicker', () => {
    const { el, controller } = mount();
    controller.setHot(true);
    for (const t of tubes(el)) expect(t.style.boxShadow).toContain('80px');
    expect(recordChanges(el, 500)).toEqual([]);
    controller.setHot(false);
    for (const t of tubes(el)) expect(t.style.boxShadow).not.toContain('48px');
    expect(litMap(el)).toBe('1111');
  });

  it('shows only on lit sides, and sides that light later come on hot', () => {
    const { el, controller } = mount();
    controller.ignite();
    controller.setHot(true);
    expect(litMap(el)).toBe('0000');
    vi.advanceTimersByTime(4000);
    for (const t of tubes(el)) expect(t.style.boxShadow).toContain('80px');
  });

  it('combines with hover: the glow stays while either is on', () => {
    const { el, controller } = mount();
    controller.setHot(true);
    el.dispatchEvent(pointer('pointerenter', 'mouse'));
    el.dispatchEvent(new Event('pointerleave'));
    for (const t of tubes(el)) expect(t.style.boxShadow).toContain('80px');
    el.dispatchEvent(pointer('pointerenter', 'mouse'));
    controller.setHot(false);
    for (const t of tubes(el)) expect(t.style.boxShadow).toContain('80px');
    el.dispatchEvent(new Event('pointerleave'));
    for (const t of tubes(el)) expect(t.style.boxShadow).not.toContain('80px');
  });

  it('works under reduced motion, since it is not motion', () => {
    motion.set(true);
    const { el, controller } = mount();
    controller.setHot(true);
    for (const t of tubes(el)) expect(t.style.boxShadow).toContain('80px');
  });

  it('does nothing once destroyed', () => {
    const { el, controller } = mount();
    controller.destroy();
    expect(() => controller.setHot(true)).not.toThrow();
    expect(tubes(el)).toHaveLength(0);
  });
});

describe('knock', () => {
  it('flickers only the named side, then relights it', () => {
    const { el, controller } = mount();
    controller.knock('right');
    const seen = new Set<string>();
    let flickered = false;
    for (let t = 0; t < 700; t++) {
      vi.advanceTimersByTime(1);
      const map = litMap(el);
      seen.add(map[0]! + map[2]! + map[3]!);
      if (map[1] === '0') flickered = true;
    }
    expect(flickered).toBe(true);
    expect([...seen]).toEqual(['111']);
    expect(litMap(el)).toBe('1111');
  });

  it('flickers a random side when none is named', () => {
    const { el, controller } = mount();
    controller.knock();
    expect(recordChanges(el, 700).length).toBeGreaterThan(0);
  });
});

describe('trace on view', () => {
  it('starts dark and waits until a quarter of the frame is on screen', () => {
    const { el } = mount({ traceOnView: true });
    expect(litMap(el)).toBe('0000');
    vi.advanceTimersByTime(3000);
    expect(litMap(el)).toBe('0000');

    intersection.set(el, 0.1);
    vi.advanceTimersByTime(3000);
    expect(litMap(el)).toBe('0000');

    intersection.set(el, 0.3);
    vi.advanceTimersByTime(4000);
    expect(litMap(el)).toBe('1111');
  });

  it('traces only once', () => {
    const { el } = mount({ traceOnView: true });
    intersection.set(el, 1);
    vi.advanceTimersByTime(4000);
    intersection.set(el, 0);
    intersection.set(el, 1);
    expect(recordChanges(el, 4000)).toEqual([]);
  });

  it('waits for `after` as well', async () => {
    let resolve!: () => void;
    const after = new Promise<void>((r) => (resolve = r));
    const { el } = mount({ traceOnView: true, after });
    intersection.set(el, 1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(litMap(el)).toBe('0000');
    resolve();
    await vi.advanceTimersByTimeAsync(4000);
    expect(litMap(el)).toBe('1111');
  });

  it('still traces if `after` rejects', async () => {
    const { el } = mount({ traceOnView: true, after: Promise.reject(new Error('no')) });
    intersection.set(el, 1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(litMap(el)).toBe('1111');
  });

  it('stops watching once destroyed while waiting', () => {
    const { controller } = mount({ traceOnView: true });
    expect(intersection.observerCount()).toBe(2); // pausing, and the 25% trigger
    controller.destroy();
    expect(intersection.observerCount()).toBe(0);
  });

  it('never faults while waiting in the dark', () => {
    const { el } = mount({ traceOnView: true, faults: true });
    expect(recordChanges(el, FAULT_MAX_MS * 3)).toEqual([]);
  });

  it('cancels the wait when ignited by hand', async () => {
    const { el, controller } = mount({ traceOnView: true });
    await Promise.all([controller.ignite(), vi.advanceTimersByTimeAsync(4000)]);
    expect(litMap(el)).toBe('1111');
    intersection.set(el, 1);
    expect(recordChanges(el, 4000)).toEqual([]);
  });
});

describe('idle faults', () => {
  it('flickers a side every 2.5 to 6.5 seconds', () => {
    const { el } = mount({ faults: true });
    const changes = recordChanges(el, FAULT_MAX_MS + 500);
    expect(changes.length).toBeGreaterThan(0);
    expect(Math.min(...changes)).toBeGreaterThanOrEqual(2500);
  });

  it('never faults off-screen', () => {
    const { el } = mount({ faults: true });
    intersection.set(el, false);
    expect(recordChanges(el, FAULT_MAX_MS * 3)).toEqual([]);
  });
});

describe('reduced motion', () => {
  beforeEach(() => motion.set(true));

  it('stays lit with trace on view, and never goes dark', () => {
    const { el } = mount({ traceOnView: true, faults: true });
    expect(litMap(el)).toBe('1111');
    intersection.set(el, 1);
    expect(recordChanges(el, FAULT_MAX_MS * 3)).toEqual([]);
  });

  it('ignites straight to lit and ignores knocks', async () => {
    const { el, controller } = mount();
    await expect(controller.ignite()).resolves.toBeUndefined();
    controller.knock('top');
    expect(recordChanges(el, 1000)).toEqual([]);
    expect(litMap(el)).toBe('1111');
  });

  it('keeps the hover glow, which is not motion', () => {
    const { el } = mount();
    el.dispatchEvent(new Event('pointerenter'));
    expect(tube(el, 'top').style.boxShadow).toContain('80px');
  });

  it('lights a dark frame when the setting turns on', () => {
    motion.set(false);
    const { el, heading } = mount({ traceOnView: true });
    expect(litMap(el)).toBe('0000');
    motion.set(true);
    expect(litMap(el)).toBe('1111');
    expect(heading.style.color).toBe('#E4FDFF');
  });
});

describe('flash safety (WCAG 2.3.1)', () => {
  it('keeps a large frame to six changes in any second, knocks and faults included', () => {
    const { el, controller } = mount({ faults: true });
    controller.ignite();
    const changes = recordChanges(el, 12_000, (t) => {
      if (t % 30 === 0) controller.knock(SIDES[(t / 30) % 4]);
    });
    expect(changes.length).toBeGreaterThan(15);
    expect(maxChangesPerSecond(changes)).toBeLessThanOrEqual(6);
    for (let i = 1; i < changes.length; i++) {
      expect(changes[i]! - changes[i - 1]!).toBeGreaterThanOrEqual(SAFE_STEP_MS);
    }
  });

  it('keeps the fast rhythm for a small frame', () => {
    const { el, controller } = mount({}, [120, 40]);
    controller.ignite();
    expect(maxChangesPerSecond(recordChanges(el, 3000))).toBeGreaterThan(6);
  });
});

describe('pausing and destroy', () => {
  it('pauses a trace while the frame is off-screen', () => {
    const { el, controller } = mount();
    controller.ignite();
    vi.advanceTimersByTime(400);
    const before = litMap(el);
    intersection.set(el, false);
    vi.advanceTimersByTime(10_000);
    expect(litMap(el)).toBe(before);
    intersection.set(el, true);
    vi.advanceTimersByTime(4000);
    expect(litMap(el)).toBe('1111');
  });

  it('removes tubes, listeners, observers, timers and frames', () => {
    const remove = vi.spyOn(HTMLElement.prototype, 'removeEventListener');
    const { el, controller } = mount({ traceOnView: true, faults: true });
    controller.ignite();
    vi.advanceTimersByTime(200);
    controller.destroy();
    expect(tubes(el)).toHaveLength(0);
    expect(remove).toHaveBeenCalledWith('pointerenter', expect.any(Function));
    expect(remove).toHaveBeenCalledWith('pointerleave', expect.any(Function));
    expect(intersection.observerCount()).toBe(0);
    expect(motion.listenerCount()).toBe(0);
    expect(debug.taskCount()).toBe(0);
    expect(debug.users()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(el.hasAttribute('data-nitor-frame')).toBe(false);
  });

  it('replaces an earlier instance on the same element', () => {
    const { el, heading } = mount();
    controllers.push(neonFrame(el, { heading }));
    expect(tubes(el)).toHaveLength(4);
  });
});

describe('glow', () => {
  it('scales the tube, hover and heading glow', () => {
    const { el, heading } = mount({ glow: 0.5 });
    const top = tube(el, 'top');
    expect(top.style.boxShadow).toContain('13px');
    expect(top.style.boxShadow).not.toContain('26px');
    expect(heading.style.textShadow).toContain('9px');
    el.dispatchEvent(new Event('pointerenter'));
    expect(top.style.boxShadow).toContain('40px');
    expect(top.style.boxShadow).not.toContain('80px');
  });

  it('widens the masks for a stronger glow, so it is not cut off', () => {
    const { el } = mount({ glow: 2, radius: 16 });
    // 16px in, plus twice the 120px overhang.
    expect(tube(el, 'top').style.getPropertyValue('mask-image')).toContain('256px 256px');
  });

  it('accepts CSS custom properties as colours', () => {
    const { el, heading } = mount({ color: 'var(--glow)', coreColor: 'var(--core)', headingColor: 'var(--sign)' });
    expect(tube(el, 'top').style.boxShadow).toContain('var(--glow)');
    expect(core(el).style.getPropertyValue('border-top-color')).toBe('var(--core)');
    expect(heading.style.color).toBe('var(--sign)');
  });
});
