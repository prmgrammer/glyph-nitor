/**
 * Custom elements that wrap the core effects, so they work in plain HTML.
 *
 * Importing this module registers `<nitor-text>` and `<nitor-frame>`. Each
 * element builds its effect when it is connected, tears it down when it is
 * disconnected, and rebuilds it when an option attribute changes.
 */

import { neonFrame, type FrameSide, type NeonFrameController, type NeonFrameOptions } from './frame.js';
import { neonText, type IgniteStep, type NeonTextController, type NeonTextOptions } from './text.js';
import { watchVisibility } from './visibility.js';

// Lets the module load where the DOM is missing, such as during server rendering.
const Base = (typeof HTMLElement === 'undefined' ? class {} : HTMLElement) as typeof HTMLElement;

const TAGS = ['nitor-text', 'nitor-frame'];
const ANY_HEADING = 'h1, h2, h3, h4, h5, h6';

function readNumber(el: Element, name: string): number | undefined {
  const value = el.getAttribute(name);
  if (value === null || value.trim() === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

/** A list of numbers separated by spaces or commas, or undefined if any entry is not a number. */
function readNumbers(el: Element, name: string): number[] | undefined {
  const value = el.getAttribute(name);
  if (value === null) return undefined;
  const parts = value.split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return undefined;
  const numbers = parts.map(Number);
  return numbers.every(Number.isFinite) ? numbers : undefined;
}

/** A `[min, max]` pair from two numbers, with min no more than max. */
function readRange(el: Element, name: string): [number, number] | undefined {
  const numbers = readNumbers(el, name);
  if (numbers?.length !== 2) return undefined;
  const [min, max] = numbers as [number, number];
  return min >= 0 && max >= min ? [min, max] : undefined;
}

/** Copy the attributes that are set onto an options object, leaving the rest at their defaults. */
function assign<T extends object>(options: T, values: { [K in keyof T]?: T[K] | null | undefined }): T {
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined) (options as Record<string, unknown>)[key] = value;
  }
  return options;
}

/**
 * Resolve once the element with id `id` has finished igniting, or as soon as
 * it is off-screen: Nitor pauses an effect that's off-screen, so it might never
 * finish, and nobody can see the order anyway. (It plays when it's back in
 * view.) Waits for the document to finish parsing first, so the target may
 * come later in the page. A missing target, or one with nothing to wait for,
 * resolves at once.
 */
function waitForLit(host: Element, id: string): { promise: Promise<void>; cancel(): void } {
  const doc = host.ownerDocument;
  let cancelled = false;
  let onReady = (): void => {};
  let stopWatching = (): void => {};
  const parsed = new Promise<void>((resolve) => {
    if (doc.readyState !== 'loading') return resolve();
    onReady = () => resolve();
    doc.addEventListener('DOMContentLoaded', onReady, { once: true });
  });
  const promise = parsed.then(async () => {
    const root = host.getRootNode();
    const lookup = root instanceof Document || root instanceof ShadowRoot ? root : doc;
    const target = lookup.getElementById(id);
    if (!target) return;
    // A Nitor element may not be upgraded yet when this one connects.
    if (TAGS.includes(target.localName)) await customElements.whenDefined(target.localName);
    const whenLit = (target as Partial<NitorText>).whenLit;
    if (typeof whenLit !== 'function' || cancelled) return;
    await new Promise<void>((resolve) => {
      let finished = false;
      const finish = (): void => {
        if (finished) return;
        finished = true;
        stopWatching();
        resolve();
      };
      // The listener may run at once, before the unsubscribe is returned.
      const unwatch = watchVisibility(target, (visible) => {
        if (!visible) finish();
      });
      stopWatching = unwatch;
      if (finished) unwatch();
      whenLit.call(target).then(finish, finish);
    });
  });
  return {
    promise,
    cancel: () => {
      cancelled = true;
      doc.removeEventListener('DOMContentLoaded', onReady);
      stopWatching();
    },
  };
}

/**
 * `<nitor-text>`: neon letters. Wrap the text, style the element so it already
 * looks lit, and Nitor takes over once the script runs.
 *
 * Attributes: `color`, `lit-color`, `off-color`, `delay`, `stagger`, `glow`,
 * `loose` (letter indices), `loose-interval` (min and max ms), `no-knock`,
 * `no-faults`, and `ignite` to play the ignition when the element first connects.
 */
export class NitorText extends Base {
  static readonly observedAttributes = [
    'color',
    'lit-color',
    'off-color',
    'delay',
    'stagger',
    'glow',
    'loose',
    'loose-interval',
    'no-knock',
    'no-faults',
  ];

  #controller: NeonTextController | null = null;
  #igniting: Promise<void> | null = null;
  #ignited = false;
  #firstLit: { promise: Promise<void>; resolve(): void } | null = null;

  /** The options built from the current attributes. */
  get options(): NeonTextOptions {
    return assign<NeonTextOptions>(
      {},
      {
        color: this.getAttribute('color'),
        litColor: this.getAttribute('lit-color'),
        offColor: this.getAttribute('off-color'),
        delay: readNumber(this, 'delay'),
        stagger: readNumber(this, 'stagger'),
        glow: readNumber(this, 'glow'),
        loose: readNumbers(this, 'loose'),
        looseInterval: readRange(this, 'loose-interval'),
        knockOnHover: this.hasAttribute('no-knock') ? false : undefined,
        faults: this.hasAttribute('no-faults') ? false : undefined,
      },
    );
  }

  connectedCallback(): void {
    this.#build();
    if (this.#ignited || !this.hasAttribute('ignite')) return;
    this.#ignited = true;
    const first = this.#firstLit;
    void this.ignite().then(() => first?.resolve());
  }

  disconnectedCallback(): void {
    this.#controller?.destroy();
    this.#controller = null;
  }

  attributeChangedCallback(_name: string, previous: string | null, value: string | null): void {
    if (this.#controller && previous !== value) this.#build();
  }

  /**
   * Play the ignition, or the scripted one given by `steps` (see `neonText`).
   * Resolves when every letter is lit, or at once while disconnected.
   */
  ignite(steps?: readonly IgniteStep[]): Promise<void> {
    if (!this.#controller) return Promise.resolve();
    const tracked: Promise<void> = this.#controller.ignite(steps).then(() => {
      if (this.#igniting === tracked) this.#igniting = null;
    });
    this.#igniting = tracked;
    return tracked;
  }

  /** Flicker one letter, or a random one when `index` is omitted. */
  knock(index?: number): void {
    this.#controller?.knock(index);
  }

  /**
   * Resolves once the element is lit: at the end of the ignition in progress,
   * of the first ignition when the element has `ignite` and has not connected
   * yet, or at once otherwise.
   */
  whenLit(): Promise<void> {
    if (this.#igniting) return this.#igniting;
    if (!this.#ignited && this.hasAttribute('ignite')) {
      if (!this.#firstLit) {
        let resolve = (): void => {};
        const promise = new Promise<void>((r) => {
          resolve = r;
        });
        this.#firstLit = { promise, resolve };
      }
      return this.#firstLit.promise;
    }
    return Promise.resolve();
  }

  #build(): void {
    this.#controller?.destroy();
    this.#controller = neonText(this, this.options);
  }
}

/**
 * `<nitor-frame>`: neon tubes around its content. Give it `display: block`
 * (or any non-inline display) and a fallback border in your own CSS.
 *
 * Attributes: `color`, `core-color`, `off-color`, `thickness`, `radius`, `stagger`,
 * `glow`, `heading` (a selector inside the frame, or empty for its first heading),
 * `heading-color`, `heading-off-color`, `trace-on-view`, `after` (the id of an
 * element to wait for, such as a `<nitor-text ignite>`), `no-hover-glow`,
 * `no-faults` and `hot` (the hover glow, held on; see the `hot` property).
 */
export class NitorFrame extends Base {
  static readonly observedAttributes = [
    'color',
    'core-color',
    'off-color',
    'thickness',
    'radius',
    'stagger',
    'glow',
    'heading',
    'heading-color',
    'heading-off-color',
    'trace-on-view',
    'after',
    'no-hover-glow',
    'no-faults',
    'hot',
  ];

  #controller: NeonFrameController | null = null;
  #cancelWait = (): void => {};

  /** The options built from the current attributes, apart from `after`. */
  get options(): NeonFrameOptions {
    const selector = this.getAttribute('heading');
    return assign<NeonFrameOptions>(
      {},
      {
        color: this.getAttribute('color'),
        coreColor: this.getAttribute('core-color'),
        offColor: this.getAttribute('off-color'),
        thickness: readNumber(this, 'thickness'),
        radius: readNumber(this, 'radius'),
        stagger: readNumber(this, 'stagger'),
        glow: readNumber(this, 'glow'),
        heading: selector === null ? null : this.querySelector<HTMLElement>(selector.trim() || ANY_HEADING),
        headingColor: this.getAttribute('heading-color'),
        headingOffColor: this.getAttribute('heading-off-color'),
        traceOnView: this.hasAttribute('trace-on-view') ? true : undefined,
        hoverGlow: this.hasAttribute('no-hover-glow') ? false : undefined,
        faults: this.hasAttribute('no-faults') ? false : undefined,
      },
    );
  }

  connectedCallback(): void {
    this.#build();
  }

  disconnectedCallback(): void {
    this.#teardown();
  }

  attributeChangedCallback(name: string, previous: string | null, value: string | null): void {
    if (!this.#controller || previous === value) return;
    // Hot only changes the glow, so the frame isn't rebuilt (which would trace it again).
    if (name === 'hot') this.#controller.setHot(value !== null);
    else this.#build();
  }

  /** The hover glow, held on from a script, as with the `hot` attribute (which this reflects). */
  get hot(): boolean {
    return this.hasAttribute('hot');
  }

  set hot(value: boolean) {
    this.toggleAttribute('hot', Boolean(value));
  }

  /** Trace the frame on. Resolves when all four sides are lit, or at once while disconnected. */
  ignite(): Promise<void> {
    return this.#controller?.ignite() ?? Promise.resolve();
  }

  /** Flicker one side, or a random one when `side` is omitted. */
  knock(side?: FrameSide): void {
    this.#controller?.knock(side);
  }

  #build(): void {
    this.#teardown();
    const options = this.options;
    const after = this.getAttribute('after')?.trim();
    if (after && options.traceOnView) {
      const wait = waitForLit(this, after);
      this.#cancelWait = wait.cancel;
      options.after = wait.promise;
    }
    this.#controller = neonFrame(this, options);
    if (this.hot) this.#controller.setHot(true);
  }

  #teardown(): void {
    this.#cancelWait();
    this.#cancelWait = () => {};
    this.#controller?.destroy();
    this.#controller = null;
  }
}

/** Register both elements. Safe to call more than once. */
export function defineNitorElements(registry: CustomElementRegistry | undefined = globalThis.customElements): void {
  if (!registry) return;
  if (!registry.get('nitor-text')) registry.define('nitor-text', NitorText);
  if (!registry.get('nitor-frame')) registry.define('nitor-frame', NitorFrame);
}

defineNitorElements();

declare global {
  interface HTMLElementTagNameMap {
    'nitor-text': NitorText;
    'nitor-frame': NitorFrame;
  }
}
