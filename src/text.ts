import { createSign, type Segment } from './sign.js';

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
  /** Scale for the glow around lit letters: 0.5 halves every layer. Default 1. */
  glow?: number;
  /**
   * Letters (by index, counting letters only, not spaces) that are loose: they
   * fault on their own timer, more often than the page-wide faults. Default none.
   */
  loose?: readonly number[];
  /** Milliseconds between faults of loose letters, as `[min, max]`. Default `[1500, 4000]`. */
  looseInterval?: readonly [number, number];
}

/** One step of a scripted ignition. See `NeonTextController.ignite()`. */
export interface IgniteStep {
  /** Letters this step plays on, by index (counting letters only, not spaces). Default every letter. */
  letters?: readonly number[];
  /** Milliseconds after `ignite()` at which the step starts. Default 0. */
  at?: number;
  /**
   * The stutter, one entry per step of the flicker rhythm: 1 is lit, 0 is off.
   * A letter holds the last entry until its next step. Default the ignition stutter.
   */
  pattern?: readonly number[];
  /** Milliseconds between the starts of neighbouring letters in this step. Default the `stagger` option. */
  stagger?: number;
}

export interface NeonTextController {
  /**
   * Turn every letter off, then light them one by one with a stutter.
   * Resolves once every letter is lit (at once under reduced motion, or when
   * the controller is destroyed).
   *
   * Pass `steps` to script the ignition instead. Letters no step names stay
   * dark until the script ends, and every letter is lit once its last step
   * finishes, so the script always ends with the whole sign lit.
   */
  ignite(steps?: readonly IgniteStep[]): Promise<void>;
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

const round = (n: number): number => Math.round(n * 100) / 100;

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
  const scale = Math.max(0, options.glow ?? 1);
  const glow = GLOW_LAYERS.map((size) => `0 0 ${round(size * scale)}px ${color}`).join(', ');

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

  const paint = (i: number, lit: boolean): void => {
    const letter = letters[i];
    if (!letter) return;
    letter.el.style.color = lit ? litColor : offColor;
    letter.el.style.textShadow = lit ? glow : 'none';
  };

  const sign = createSign({
    host: el,
    count: letters.length,
    paint,
    pattern: IGNITE_PATTERN,
    startMs: (i) => delay + (letters[i]?.pos ?? 0) * stagger,
    offset: (i) => i,
    faults: options.faults !== false,
    faultMs: FAULT_MS,
    loose: options.loose,
    looseInterval: options.looseInterval,
  });

  /** Turn a script into each letter's segments. */
  const plan = (steps: readonly IgniteStep[]): Segment[][] => {
    const tracks: Segment[][] = letters.map(() => []);
    for (const step of steps) {
      const targets = step.letters ?? letters.map((_, i) => i);
      const pattern = step.pattern ?? IGNITE_PATTERN;
      const at = step.at ?? 0;
      const gap = step.stagger ?? stagger;
      targets.forEach((i, n) => {
        tracks[i]?.push({ startMs: at + n * gap, pattern });
      });
    }
    return tracks;
  };

  const onPointerOver = (event: Event): void => {
    const target = event.target instanceof Element ? event.target.closest('.nitor-letter') : null;
    const i = target ? index.get(target) : undefined;
    if (i !== undefined) sign.knock(i, KNOCK_MS);
  };
  if (options.knockOnHover !== false) art.addEventListener('pointerover', onPointerOver);

  let destroyed = false;
  const controller: NeonTextController = {
    ignite: (steps?: readonly IgniteStep[]) =>
      sign.ignite(steps && steps.length > 0 ? plan(steps) : undefined),

    knock(i?: number) {
      if (letters.length === 0) return;
      sign.knock(i ?? sign.randomPart(), KNOCK_MS);
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      art.removeEventListener('pointerover', onPointerOver);
      sign.destroy();
      el.replaceChildren(original);
      if (instances.get(el) === controller) instances.delete(el);
    },
  };

  instances.set(el, controller);
  return controller;
}
