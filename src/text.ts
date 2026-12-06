import { addFaultTarget } from './faults.js';
import { stepFor } from './flash.js';
import { prefersReducedMotion, watchReducedMotion } from './motion.js';
import { now, retain, schedule, unschedule } from './scheduler.js';
import { watchVisibility } from './visibility.js';

export interface NeonTextOptions {
  /** Glow colour of the tube. Default `#FF3EA5`. */
  color?: string;
  /** Letter colour when lit. Default `#FFE9F4`. */
  litColor?: string;
  /** Letter colour when unlit. Default `#3D2A52`. */
  offColor?: string;
  /** Milliseconds from `ignite()` until the first letter starts. Default 440. */
  delay?: number;
  /** Milliseconds between the starts of neighbouring characters. Default 110. */
  stagger?: number;
  /** Knock a letter loose when the pointer enters it. Default `true`. */
  knockOnHover?: boolean;
  /** Let this element take part in random idle faults. Default `true`. */
  faults?: boolean;
}

export interface NeonTextController {
  /**
   * Turn every letter off, then light them one by one with a stutter.
   * Resolves once every letter is lit (at once under reduced motion, or when
   * the controller is destroyed).
   */
  ignite(): Promise<void>;
  /** Flicker one letter for about half a second. Picks a random letter when `index` is omitted. */
  knock(index?: number): void;
  /** Stop every effect, remove all listeners and restore the original content. */
  destroy(): void;
}

/** Ignition stutter, one entry per step: 1 is lit, 0 is off. Rotated per letter. */
const IGNITE_PATTERN = [1, 0, 0, 1, 0, 1, 1, 0, 1, 1] as const;
const KNOCK_MS = 500;
const FAULT_MS = 450;
const GLOW_LAYERS = [4, 12, 28, 60];

const VISUALLY_HIDDEN: Partial<CSSStyleDeclaration> = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  margin: '-1px',
  padding: '0',
  border: '0',
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  userSelect: 'none',
};

const instances = new WeakMap<Element, NeonTextController>();

function graphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(segmenter.segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

interface Letter {
  el: HTMLSpanElement;
  /** Character position in the text, counting spaces, so words pause between them. */
  pos: number;
}

interface Knock {
  at: number;
  steps: number;
}

/**
 * Turn the text of `el` into a neon sign.
 *
 * The text moves into a visually hidden span that screen readers read, and an
 * `aria-hidden` copy is split into letters that carry the effect. The letters
 * start lit, so content stays readable if `ignite()` is never called.
 */
export function neonText(el: HTMLElement, options: NeonTextOptions = {}): NeonTextController {
  instances.get(el)?.destroy();

  const color = options.color ?? '#FF3EA5';
  const litColor = options.litColor ?? '#FFE9F4';
  const offColor = options.offColor ?? '#3D2A52';
  const delay = options.delay ?? 440;
  const stagger = options.stagger ?? 110;
  const glow = GLOW_LAYERS.map((size) => `0 0 ${size}px ${color}`).join(', ');

  // Build the split copy.
  const doc = el.ownerDocument;
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const original = doc.createDocumentFragment();
  while (el.firstChild) original.append(el.firstChild);

  const label = doc.createElement('span');
  label.className = 'nitor-sr';
  label.textContent = text;
  Object.assign(label.style, VISUALLY_HIDDEN);

  const art = doc.createElement('span');
  art.className = 'nitor-letters';
  art.setAttribute('aria-hidden', 'true');

  const letters: Letter[] = [];
  const index = new Map<Element, number>();
  let pos = 0;
  text.split(' ').forEach((word, w) => {
    if (w > 0) {
      art.append(' ');
      pos++;
    }
    const wordEl = doc.createElement('span');
    wordEl.className = 'nitor-word';
    wordEl.style.whiteSpace = 'nowrap';
    for (const ch of graphemes(word)) {
      const letterEl = doc.createElement('span');
      letterEl.className = 'nitor-letter';
      letterEl.textContent = ch;
      index.set(letterEl, letters.length);
      letters.push({ el: letterEl, pos: pos++ });
      wordEl.append(letterEl);
    }
    art.append(wordEl);
  });
  el.append(label, art);

  // State. Times are on this instance's clock, which stops while off-screen.
  let reduce = prefersReducedMotion();
  let visible = true;
  let destroyed = false;
  let step = stepFor(el);
  let igniteAt: number | null = null;
  let starts: number[] = [];
  let pending = false;
  let lastChange = -Infinity;
  let pausedAt: number | null = null;
  let pausedTotal = 0;
  let settle: (() => void) | null = null;
  let igniting: Promise<void> | null = null;
  const knocks = new Map<number, Knock>();
  const shown: boolean[] = letters.map(() => true);

  const time = (): number => (pausedAt ?? now()) - pausedTotal;

  const paint = (i: number, lit: boolean): void => {
    const letter = letters[i];
    if (!letter) return;
    shown[i] = lit;
    letter.el.style.color = lit ? litColor : offColor;
    letter.el.style.textShadow = lit ? glow : 'none';
  };
  letters.forEach((_, i) => paint(i, true));

  const litAt = (i: number, t: number): boolean => {
    if (igniteAt !== null) {
      const k = Math.floor((t - igniteAt) / step) - (starts[i] ?? 0);
      if (k < 0) return false;
      if (k < IGNITE_PATTERN.length) return IGNITE_PATTERN[(k + i) % IGNITE_PATTERN.length] === 1;
    }
    const knock = knocks.get(i);
    if (knock) {
      const k = Math.floor((t - knock.at) / step);
      if (k < knock.steps) return (k + i) % 3 !== 0;
    }
    return true;
  };

  const finishIgnite = (): void => {
    igniteAt = null;
    const done = settle;
    settle = null;
    igniting = null;
    done?.();
  };

  const busy = (): boolean => igniteAt !== null || knocks.size > 0 || pending;

  /** One frame: work out which letters should be lit and paint any changes. */
  const frame = (): boolean => {
    if (destroyed) return false;
    const t = time();
    const next = letters.map((_, i) => litAt(i, t));
    const changed = next.some((lit, i) => lit !== shown[i]);
    // Flash guard: hold any change that would come too soon after the last one.
    pending = changed && t - lastChange < step;
    if (changed && !pending) {
      next.forEach((lit, i) => {
        if (lit !== shown[i]) paint(i, lit);
      });
      lastChange = t;
    }
    if (igniteAt !== null) {
      const last = Math.max(0, ...starts) + IGNITE_PATTERN.length;
      if (Math.floor((t - igniteAt) / step) >= last && !pending) finishIgnite();
    }
    for (const [i, knock] of knocks) {
      if (Math.floor((t - knock.at) / step) >= knock.steps) knocks.delete(i);
    }
    return busy();
  };

  const wake = (): void => {
    if (destroyed || reduce || !visible) return;
    schedule(frame);
  };

  const showLit = (): void => {
    igniteAt = null;
    knocks.clear();
    pending = false;
    unschedule(frame);
    letters.forEach((_, i) => paint(i, true));
    finishIgnite();
  };

  const knockFor = (i: number, ms: number): void => {
    if (destroyed || reduce || knocks.has(i) || i < 0 || i >= letters.length) return;
    if (!busy()) step = stepFor(el);
    knocks.set(i, { at: time(), steps: Math.max(1, Math.round(ms / step)) });
    wake();
  };

  const randomLetter = (): number => Math.floor(Math.random() * letters.length);

  // Listeners.
  const onPointerOver = (event: Event): void => {
    const target = event.target instanceof Element ? event.target.closest('.nitor-letter') : null;
    const i = target ? index.get(target) : undefined;
    if (i !== undefined) knockFor(i, KNOCK_MS);
  };
  if (options.knockOnHover !== false) art.addEventListener('pointerover', onPointerOver);

  const release = retain();

  const stopWatchingMotion = watchReducedMotion((value) => {
    reduce = value;
    if (reduce) showLit();
  });

  const stopWatchingVisibility = watchVisibility(el, (value) => {
    if (value === visible) return;
    visible = value;
    if (!visible) {
      pausedAt ??= now();
      unschedule(frame);
    } else {
      if (pausedAt !== null) {
        pausedTotal += now() - pausedAt;
        pausedAt = null;
      }
      if (busy()) wake();
    }
  });

  const removeFaults =
    options.faults === false
      ? () => {}
      : addFaultTarget({
          canFault: () => !destroyed && !reduce && visible && letters.length > 0 && !busy(),
          fault: () => knockFor(randomLetter(), FAULT_MS),
        });

  const controller: NeonTextController = {
    ignite() {
      if (destroyed || letters.length === 0) return Promise.resolve();
      igniting ??= new Promise<void>((resolve) => {
        settle = resolve;
      });
      const promise = igniting;
      if (reduce) {
        showLit();
        return promise;
      }
      step = stepFor(el);
      knocks.clear();
      igniteAt = time();
      starts = letters.map(({ pos }) => Math.round((delay + pos * stagger) / step));
      // Go dark now, in the same task, so the lit letters never show for a frame.
      if (frame()) wake();
      return promise;
    },

    knock(i?: number) {
      if (letters.length === 0) return;
      knockFor(i ?? randomLetter(), KNOCK_MS);
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      unschedule(frame);
      art.removeEventListener('pointerover', onPointerOver);
      removeFaults();
      stopWatchingVisibility();
      stopWatchingMotion();
      release();
      knocks.clear();
      el.replaceChildren(original);
      if (instances.get(el) === controller) instances.delete(el);
      finishIgnite();
    },
  };

  instances.set(el, controller);
  return controller;
}
