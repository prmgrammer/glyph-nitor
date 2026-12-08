import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineNitorElements, NitorFrame, NitorText } from '../src/elements.js';
import { debug } from '../src/scheduler.js';
import { letters, litMap, mockIntersection, mockReducedMotion, setPageHidden, setSize, useFakeClock } from './helpers.js';

let motion: ReturnType<typeof mockReducedMotion>;
let intersection: ReturnType<typeof mockIntersection>;

/** Add markup to the page and return the first element matching `selector`. */
function render<K extends 'nitor-text' | 'nitor-frame'>(html: string, tag: K): HTMLElementTagNameMap[K] {
  document.body.insertAdjacentHTML('beforeend', html);
  const el = document.body.querySelector(tag)!;
  setSize(el, 1100, 600);
  return el;
}

const tubes = (el: Element): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('.nitor-tube')];
const tubeMap = (el: Element): string =>
  tubes(el)
    .map((t) => (t.style.boxShadow !== 'none' ? '1' : '0'))
    .join('');

beforeEach(() => {
  useFakeClock();
  motion = mockReducedMotion(false);
  intersection = mockIntersection();
  setPageHidden(false);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('registration', () => {
  it('registers both elements on import', () => {
    expect(customElements.get('nitor-text')).toBe(NitorText);
    expect(customElements.get('nitor-frame')).toBe(NitorFrame);
  });

  it('can be called again without throwing', () => {
    expect(() => defineNitorElements()).not.toThrow();
  });

  it('upgrades to the element classes', () => {
    expect(document.createElement('nitor-text')).toBeInstanceOf(NitorText);
    expect(document.createElement('nitor-frame')).toBeInstanceOf(NitorFrame);
  });
});

describe('<nitor-text>', () => {
  it('splits its text when connected and keeps the accessible text', () => {
    const el = render('<nitor-text no-faults>Paul McIntosh</nitor-text>', 'nitor-text');
    expect(el.querySelector('.nitor-sr')?.textContent).toBe('Paul McIntosh');
    expect(el.querySelector('.nitor-letters')?.getAttribute('aria-hidden')).toBe('true');
    expect(letters(el)).toHaveLength(12);
    expect(litMap(el)).toBe('1'.repeat(12));
  });

  it('does nothing until it is connected', () => {
    const el = document.createElement('nitor-text');
    el.textContent = 'Paul';
    expect(letters(el)).toHaveLength(0);
    return expect(el.ignite()).resolves.toBeUndefined();
  });

  it('maps attributes to options', () => {
    const el = render(
      '<nitor-text color="#FF4A3D" lit-color="#FFFFFF" off-color="#111111" delay="0" stagger="50" no-knock no-faults>Ab</nitor-text>',
      'nitor-text',
    );
    expect(el.options).toEqual({
      color: '#FF4A3D',
      litColor: '#FFFFFF',
      offColor: '#111111',
      delay: 0,
      stagger: 50,
      knockOnHover: false,
      faults: false,
    });
    const [first] = letters(el);
    expect(first?.style.color).toBe('#FFFFFF');
    expect(first?.style.textShadow).toContain('#FF4A3D');
  });

  it('leaves unset or invalid attributes at their defaults', () => {
    const el = render('<nitor-text delay="soon" stagger="">Ab</nitor-text>', 'nitor-text');
    expect(el.options).toEqual({});
  });

  it('maps glow and loose letters', () => {
    const el = render(
      '<nitor-text glow="0.5" loose="0, 2" loose-interval="1000 2000" no-faults>Abc</nitor-text>',
      'nitor-text',
    );
    expect(el.options).toEqual({ glow: 0.5, loose: [0, 2], looseInterval: [1000, 2000], faults: false });
  });

  it('ignores invalid loose letters and intervals', () => {
    const el = render('<nitor-text loose="a" loose-interval="5000 2000">Abc</nitor-text>', 'nitor-text');
    expect(el.options).toEqual({});
    el.setAttribute('loose-interval', '1000');
    expect(el.options).toEqual({});
  });

  it('passes a script to ignite()', () => {
    const el = render('<nitor-text no-faults>Ab</nitor-text>', 'nitor-text');
    void el.ignite([{ letters: [0], pattern: [1, 1, 1, 1, 1, 1] }]);
    vi.advanceTimersByTime(200);
    expect(litMap(el)).toBe('10');
  });

  it('knocks a letter on hover unless `no-knock` is set', () => {
    const on = render('<nitor-text no-faults>Ab</nitor-text>', 'nitor-text');
    letters(on)[0]?.dispatchEvent(new Event('pointerover', { bubbles: true }));
    vi.advanceTimersByTime(60);
    expect(litMap(on)).not.toBe('11');

    document.body.replaceChildren();
    const off = render('<nitor-text no-faults no-knock>Ab</nitor-text>', 'nitor-text');
    letters(off)[0]?.dispatchEvent(new Event('pointerover', { bubbles: true }));
    vi.advanceTimersByTime(600);
    expect(litMap(off)).toBe('11');
  });

  it('ignites on first connect when it has `ignite`', async () => {
    const el = render('<nitor-text ignite no-faults>Paul</nitor-text>', 'nitor-text');
    expect(litMap(el)).toBe('0000');
    let lit = false;
    void el.whenLit().then(() => (lit = true));
    await vi.advanceTimersByTimeAsync(5000);
    expect(litMap(el)).toBe('1111');
    expect(lit).toBe(true);
  });

  it('does not ignite again when moved', () => {
    const el = render('<nitor-text ignite no-faults>Paul</nitor-text>', 'nitor-text');
    vi.advanceTimersByTime(5000);
    document.body.prepend(el);
    expect(litMap(el)).toBe('1111');
  });

  it('shows lit at once under reduced motion', async () => {
    motion.set(true);
    const el = render('<nitor-text ignite no-faults>Paul</nitor-text>', 'nitor-text');
    expect(litMap(el)).toBe('1111');
    await expect(el.whenLit()).resolves.toBeUndefined();
  });

  it('forwards ignite() and knock()', async () => {
    const el = render('<nitor-text no-faults>Paul</nitor-text>', 'nitor-text');
    const done = el.ignite();
    expect(litMap(el)).toBe('0000');
    await vi.advanceTimersByTimeAsync(5000);
    await expect(done).resolves.toBeUndefined();
    el.knock(0);
    vi.advanceTimersByTime(60);
    expect(litMap(el)).not.toBe('1111');
  });

  it('resolves whenLit() at once when there is nothing to wait for', async () => {
    const el = render('<nitor-text no-faults>Paul</nitor-text>', 'nitor-text');
    await expect(el.whenLit()).resolves.toBeUndefined();
  });

  it('rebuilds when an option attribute changes', () => {
    const el = render('<nitor-text no-faults>Paul</nitor-text>', 'nitor-text');
    el.setAttribute('color', '#B266FF');
    expect(el.querySelectorAll('.nitor-letters')).toHaveLength(1);
    expect(el.querySelectorAll('.nitor-sr')).toHaveLength(1);
    expect(letters(el)[0]?.style.textShadow).toContain('#B266FF');
  });

  it('restores its content and releases everything when disconnected', () => {
    const el = render('<nitor-text ignite>Paul <b>McIntosh</b></nitor-text>', 'nitor-text');
    el.remove();
    expect(el.innerHTML).toBe('Paul <b>McIntosh</b>');
    expect(motion.listenerCount()).toBe(0);
    expect(intersection.observerCount()).toBe(0);
    expect(debug.taskCount()).toBe(0);
    expect(debug.users()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('splits again when reconnected', () => {
    const el = render('<nitor-text no-faults>Paul</nitor-text>', 'nitor-text');
    el.remove();
    document.body.append(el);
    expect(letters(el)).toHaveLength(4);
    expect(el.querySelectorAll('.nitor-sr')).toHaveLength(1);
  });
});

describe('<nitor-frame>', () => {
  const FRAME = '<h2>Selected work</h2><p>Rows</p>';

  it('draws decorative tubes when connected', () => {
    const el = render(`<nitor-frame no-faults>${FRAME}</nitor-frame>`, 'nitor-frame');
    expect(tubes(el)).toHaveLength(4);
    for (const tube of tubes(el)) {
      expect(tube.getAttribute('aria-hidden')).toBe('true');
      expect(tube.style.pointerEvents).toBe('none');
    }
    expect(el.hasAttribute('data-nitor-frame')).toBe(true);
  });

  it('maps attributes to options', () => {
    const el = render(
      `<nitor-frame color="#FF3EA5" core-color="#FFC6E4" off-color="#000000" thickness="2" radius="12" stagger="100" heading-color="#FFFFFF" heading-off-color="#222222" trace-on-view no-hover-glow no-faults>${FRAME}</nitor-frame>`,
      'nitor-frame',
    );
    expect(el.options).toEqual({
      color: '#FF3EA5',
      coreColor: '#FFC6E4',
      offColor: '#000000',
      thickness: 2,
      radius: 12,
      stagger: 100,
      headingColor: '#FFFFFF',
      headingOffColor: '#222222',
      traceOnView: true,
      hoverGlow: false,
      faults: false,
    });
    expect(el.querySelector<HTMLElement>('.nitor-core')?.style.borderTopWidth).toBe('2px');
    expect(el.querySelector<HTMLElement>('.nitor-core')?.style.borderRadius).toBe('12px');
  });

  it('maps glow', () => {
    const el = render('<nitor-frame glow="0.5"><h2>Work</h2></nitor-frame>', 'nitor-frame');
    expect(el.options.glow).toBe(0.5);
    expect(tubes(el)[0]?.style.boxShadow).toContain('13px');
  });

  it('uses its first heading when `heading` is empty', () => {
    const el = render(`<nitor-frame heading no-faults>${FRAME}</nitor-frame>`, 'nitor-frame');
    const h2 = el.querySelector('h2');
    expect(el.options.heading).toBe(h2);
    expect(h2?.style.textShadow).toContain('#36F1FF');
  });

  it('finds the heading by selector', () => {
    const el = render(`<nitor-frame heading="p" no-faults>${FRAME}</nitor-frame>`, 'nitor-frame');
    expect(el.options.heading).toBe(el.querySelector('p'));
  });

  it('has no heading without the attribute', () => {
    const el = render(`<nitor-frame no-faults>${FRAME}</nitor-frame>`, 'nitor-frame');
    expect(el.options.heading).toBeUndefined();
    expect(el.querySelector('h2')?.hasAttribute('style')).toBe(false);
  });

  it('traces on view', () => {
    const el = render(`<nitor-frame trace-on-view no-faults>${FRAME}</nitor-frame>`, 'nitor-frame');
    expect(tubeMap(el)).toBe('0000');
    intersection.set(el, 1);
    vi.advanceTimersByTime(4000);
    expect(tubeMap(el)).toBe('1111');
  });

  it('waits for the element named by `after` to finish igniting', async () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      `<nitor-text id="name" ignite no-faults>Paul McIntosh</nitor-text>
       <nitor-frame after="name" trace-on-view no-faults>${FRAME}</nitor-frame>`,
    );
    const name = document.querySelector('nitor-text')!;
    const frame = document.querySelector('nitor-frame')!;
    setSize(frame, 1100, 600);
    intersection.set(frame, 1);
    await vi.advanceTimersByTimeAsync(500);
    expect(litMap(name)).not.toBe('1'.repeat(12));
    expect(tubeMap(frame)).toBe('0000');

    await vi.advanceTimersByTimeAsync(10000);
    expect(litMap(name)).toBe('1'.repeat(12));
    expect(tubeMap(frame)).toBe('1111');
  });

  it('stops waiting once the `after` target is off-screen, where it is paused', async () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      `<nitor-text id="name" ignite no-faults>Paul McIntosh</nitor-text>
       <nitor-frame after="name" trace-on-view no-faults>${FRAME}</nitor-frame>`,
    );
    const name = document.querySelector('nitor-text')!;
    const frame = document.querySelector('nitor-frame')!;
    setSize(frame, 1100, 600);
    intersection.set(frame, 1);
    await vi.advanceTimersByTimeAsync(500);
    expect(tubeMap(frame)).toBe('0000');

    // Scrolled past the name mid-ignition: it pauses, and the frame goes ahead.
    intersection.set(name, false);
    await vi.advanceTimersByTimeAsync(4000);
    expect(tubeMap(frame)).toBe('1111');
    expect(litMap(name)).not.toBe('1'.repeat(12));

    // Back in view, the name finishes its ignition.
    intersection.set(name, true);
    await vi.advanceTimersByTimeAsync(10000);
    expect(litMap(name)).toBe('1'.repeat(12));
  });

  it('does not wait for an `after` target already known to be off-screen', async () => {
    document.body.insertAdjacentHTML('beforeend', '<nitor-text id="name" ignite no-faults>Paul McIntosh</nitor-text>');
    const name = document.querySelector('nitor-text')!;
    // The name's own effect hears it first, as when the page loads scrolled down.
    intersection.set(name, false);
    const frame = render(`<nitor-frame after="name" trace-on-view no-faults>${FRAME}</nitor-frame>`, 'nitor-frame');
    intersection.set(frame, 1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(tubeMap(frame)).toBe('1111');
    expect(litMap(name)).not.toBe('1'.repeat(12));
  });

  it('finds an `after` target that comes later in the page', async () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      `<nitor-frame after="name" trace-on-view no-faults>${FRAME}</nitor-frame>
       <nitor-text id="name" ignite no-faults>Paul McIntosh</nitor-text>`,
    );
    const frame = document.querySelector('nitor-frame')!;
    intersection.set(frame, 1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(tubeMap(frame)).toBe('0000');
    await vi.advanceTimersByTimeAsync(10000);
    expect(tubeMap(frame)).toBe('1111');
  });

  it('does not wait for a missing `after` target', async () => {
    const el = render(`<nitor-frame after="nobody" trace-on-view no-faults>${FRAME}</nitor-frame>`, 'nitor-frame');
    intersection.set(el, 1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(tubeMap(el)).toBe('1111');
  });

  it('waits for the document to finish parsing before looking up `after`', async () => {
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'loading' });
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const el = render(`<nitor-frame after="name" trace-on-view no-faults>${FRAME}</nitor-frame>`, 'nitor-frame');
    expect(add).toHaveBeenCalledWith('DOMContentLoaded', expect.any(Function), { once: true });
    el.remove();
    expect(remove).toHaveBeenCalledWith('DOMContentLoaded', expect.any(Function));
    delete (document as { readyState?: unknown }).readyState;
  });

  it('forwards ignite() and knock()', async () => {
    const el = render(`<nitor-frame no-faults>${FRAME}</nitor-frame>`, 'nitor-frame');
    const done = el.ignite();
    expect(tubeMap(el)).toBe('0000');
    await vi.advanceTimersByTimeAsync(4000);
    await expect(done).resolves.toBeUndefined();
    el.knock('top');
    vi.advanceTimersByTime(60);
    expect(tubeMap(el)).not.toBe('1111');
  });

  it('rebuilds when an option attribute changes', () => {
    const el = render(`<nitor-frame no-faults>${FRAME}</nitor-frame>`, 'nitor-frame');
    el.setAttribute('thickness', '5');
    expect(tubes(el)).toHaveLength(4);
    expect(el.querySelector<HTMLElement>('.nitor-core')?.style.borderTopWidth).toBe('5px');
  });

  it('holds the hover glow while `hot` is set, without rebuilding', () => {
    const el = render(`<nitor-frame no-faults>${FRAME}</nitor-frame>`, 'nitor-frame');
    const before = tubes(el);
    el.setAttribute('hot', '');
    expect(tubes(el)).toEqual(before);
    for (const t of tubes(el)) expect(t.style.boxShadow).toContain('80px');
    el.hot = false;
    expect(el.hasAttribute('hot')).toBe(false);
    expect(tubes(el)).toEqual(before);
    for (const t of tubes(el)) expect(t.style.boxShadow).not.toContain('80px');
  });

  it('starts hot with the attribute, and stays hot through a rebuild', () => {
    const el = render(`<nitor-frame hot no-faults>${FRAME}</nitor-frame>`, 'nitor-frame');
    expect(el.hot).toBe(true);
    for (const t of tubes(el)) expect(t.style.boxShadow).toContain('80px');
    el.setAttribute('thickness', '5');
    for (const t of tubes(el)) expect(t.style.boxShadow).toContain('80px');
  });

  it('removes its tubes and releases everything when disconnected', () => {
    const el = render(`<nitor-frame heading trace-on-view after="x">${FRAME}</nitor-frame>`, 'nitor-frame');
    el.remove();
    expect(tubes(el)).toHaveLength(0);
    expect(el.hasAttribute('data-nitor-frame')).toBe(false);
    expect(el.hasAttribute('style')).toBe(false);
    expect(el.querySelector('h2')?.hasAttribute('style')).toBe(false);
    expect(motion.listenerCount()).toBe(0);
    expect(intersection.observerCount()).toBe(0);
    expect(debug.taskCount()).toBe(0);
    expect(debug.users()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
