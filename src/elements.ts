/**
 * Custom elements that wrap the core effects, so they work in plain HTML.
 *
 * Importing this module registers `<nitor-text>` and `<nitor-frame>`. Each
 * element builds its effect when it is connected, tears it down when it is
 * disconnected, and rebuilds it when an option attribute changes.
 */

import { neonFrame, type FrameSide, type NeonFrameController, type NeonFrameOptions } from './frame.js';
import { neonText, type NeonTextController, type NeonTextOptions } from './text.js';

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

/** Copy the attributes that are set onto an options object, leaving the rest at their defaults. */
function assign<T extends object>(options: T, values: { [K in keyof T]?: T[K] | null | undefined }): T {
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined) (options as Record<string, unknown>)[key] = value;
  }
  return options;
}

/**
 * Resolve once the element with id `id` has finished igniting. Waits for the
 * document to finish parsing first, so the target may come later in the page.
 * A missing target, or one with nothing to wait for, resolves at once.
 */
function waitForLit(host: Element, id: string): { promise: Promise<void>; cancel(): void } {
  const doc = host.ownerDocument;
  let onReady = (): void => {};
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
    if (typeof whenLit === 'function') await whenLit.call(target);
  });
  return {
    promise,
    cancel: () => doc.removeEventListener('DOMContentLoaded', onReady),
  };
}

/**
 * `<nitor-text>`: neon letters. Wrap the text, style the element so it already
 * looks lit, and Nitor takes over once the script runs.
 *
 * Attributes: `color`, `lit-color`, `off-color`, `delay`, `stagger`, `no-knock`,
 * `no-faults`, and `ignite` to play the ignition when the element first connects.
 */
export class NitorText extends Base {
  static readonly observedAttributes = [
    'color',
    'lit-color',
    'off-color',
    'delay',
    'stagger',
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

  /** Play the ignition. Resolves when every letter is lit, or at once while disconnected. */
  ignite(): Promise<void> {
    if (!this.#controller) return Promise.resolve();
    const tracked: Promise<void> = this.#controller.ignite().then(() => {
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
 * `heading` (a selector inside the frame, or empty for its first heading),
 * `heading-color`, `heading-off-color`, `trace-on-view`, `after` (the id of an
 * element to wait for, such as a `<nitor-text ignite>`), `no-hover-glow` and
 * `no-faults`.
 */
export class NitorFrame extends Base {
  static readonly observedAttributes = [
    'color',
    'core-color',
    'off-color',
    'thickness',
    'radius',
    'stagger',
    'heading',
    'heading-color',
    'heading-off-color',
    'trace-on-view',
    'after',
    'no-hover-glow',
    'no-faults',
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

  attributeChangedCallback(_name: string, previous: string | null, value: string | null): void {
    if (this.#controller && previous !== value) this.#build();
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
