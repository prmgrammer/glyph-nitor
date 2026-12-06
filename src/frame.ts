import { createSign } from './sign.js';
import { watchVisibility } from './visibility.js';

export type FrameSide = 'top' | 'right' | 'bottom' | 'left';

export interface NeonFrameOptions {
  /** Glow colour of the tubes. Default `#36F1FF`. */
  color?: string;
  /** Tube colour when lit. Default `#C9FCFF`. */
  coreColor?: string;
  /** Tube colour when unlit. Default `#2A2148`. */
  offColor?: string;
  /** Tube thickness in pixels. Default 3. */
  thickness?: number;
  /** Milliseconds between the starts of neighbouring sides. Default 220. */
  stagger?: number;
  /** An element, usually the section heading, that lights with the top side. */
  heading?: HTMLElement | null;
  /** Heading colour when lit. Default `#E4FDFF`. */
  headingColor?: string;
  /** Heading colour when unlit. Default `#2C3B55`. */
  headingOffColor?: string;
  /**
   * Start dark and trace the frame on once a quarter of it is on screen.
   * Default `false`: the frame starts lit and traces only when `ignite()` is called.
   */
  traceOnView?: boolean;
  /** With `traceOnView`, wait for this as well, for example another effect's `ignite()`. */
  after?: PromiseLike<unknown>;
  /** Grow the glow while the pointer is over the frame. Default `true`. */
  hoverGlow?: boolean;
  /** Let this frame take part in random idle faults. Default `true`. */
  faults?: boolean;
}

export interface NeonFrameController {
  /**
   * Turn every side off, then trace them on in order: top, right, bottom, left.
   * Resolves once all four are lit (at once under reduced motion, or when the
   * controller is destroyed).
   */
  ignite(): Promise<void>;
  /** Flicker one side for about half a second. Picks a random side when `side` is omitted. */
  knock(side?: FrameSide): void;
  /** Stop every effect, remove the tubes and all listeners, and restore the element. */
  destroy(): void;
}

const SIDES: readonly FrameSide[] = ['top', 'right', 'bottom', 'left'];
/** Trace stutter, one entry per step: 1 is lit, 0 is off. */
const TRACE_PATTERN = [1, 0, 1, 0, 0, 1, 1, 0, 1, 1] as const;
const KNOCK_MS = 450;
const FAULT_MS = 450;
const GLOW_LAYERS = [4, 12, 26];
const HOVER_LAYERS = [48, 80];
const HEADING_LAYERS = [6, 18];
const VIEW_THRESHOLD = 0.25;

const instances = new WeakMap<Element, NeonFrameController>();

const shadow = (layers: number[], color: string): string =>
  layers.map((size) => `0 0 ${size}px ${color}`).join(', ');

function placeTube(tube: HTMLElement, side: FrameSide, thickness: number): void {
  const t = `${thickness}px`;
  const across = side === 'top' || side === 'bottom';
  Object.assign(tube.style, {
    position: 'absolute',
    pointerEvents: 'none',
    borderRadius: t,
    [side]: '0',
    ...(across ? { left: '0', right: '0', height: t } : { top: '0', bottom: '0', width: t }),
  });
}

/**
 * Draw neon tubes along the four edges of `el`.
 *
 * The tubes are decorative spans (`aria-hidden`, no pointer events) added
 * inside `el`, which becomes `position: relative` if it was static. While the
 * effect is active `el` carries a `data-nitor-frame` attribute, so a CSS
 * fallback border can be dropped with `:not([data-nitor-frame])`.
 */
export function neonFrame(el: HTMLElement, options: NeonFrameOptions = {}): NeonFrameController {
  instances.get(el)?.destroy();

  const color = options.color ?? '#36F1FF';
  const coreColor = options.coreColor ?? '#C9FCFF';
  const offColor = options.offColor ?? '#2A2148';
  const thickness = options.thickness ?? 3;
  const stagger = options.stagger ?? 220;
  const heading = options.heading ?? null;
  const headingColor = options.headingColor ?? '#E4FDFF';
  const headingOffColor = options.headingOffColor ?? '#2C3B55';
  const glow = shadow(GLOW_LAYERS, color);
  const hotGlow = shadow([...GLOW_LAYERS, ...HOVER_LAYERS], color);
  const headingGlow = shadow(HEADING_LAYERS, color);

  // Markup.
  const doc = el.ownerDocument;
  const view = doc.defaultView;
  const originalStyle = el.getAttribute('style');
  const originalPosition = el.style.position;
  const position = view?.getComputedStyle(el).position;
  if (!position || position === 'static') el.style.position = 'relative';
  el.setAttribute('data-nitor-frame', '');

  const tubes = SIDES.map((side) => {
    const tube = doc.createElement('span');
    tube.className = `nitor-tube nitor-tube-${side}`;
    tube.setAttribute('aria-hidden', 'true');
    placeTube(tube, side, thickness);
    el.append(tube);
    return tube;
  });

  const originalHeading = heading
    ? {
        style: heading.getAttribute('style'),
        color: heading.style.color,
        textShadow: heading.style.textShadow,
      }
    : null;

  // Painting.
  let hot = false;
  const lit = SIDES.map(() => true);

  const paint = (i: number, on: boolean): void => {
    const tube = tubes[i];
    if (!tube) return;
    lit[i] = on;
    tube.style.background = on ? coreColor : offColor;
    tube.style.boxShadow = on ? (hot ? hotGlow : glow) : 'none';
    if (i === 0 && heading) {
      heading.style.color = on ? headingColor : headingOffColor;
      heading.style.textShadow = on ? headingGlow : 'none';
    }
  };

  const sign = createSign({
    host: el,
    count: SIDES.length,
    paint,
    pattern: TRACE_PATTERN,
    startMs: (i) => i * stagger,
    // Every side starts its stutter lit, so they always light in order.
    offset: () => 0,
    faults: options.faults !== false,
    faultMs: FAULT_MS,
  });

  // Hover glow: a steady change in glow size, never a flicker.
  const setHot = (value: boolean): void => {
    hot = value;
    tubes.forEach((tube, i) => {
      if (lit[i]) tube.style.boxShadow = hot ? hotGlow : glow;
    });
  };
  const onEnter = (): void => setHot(true);
  const onLeave = (): void => setHot(false);
  if (options.hoverGlow !== false) {
    el.addEventListener('pointerenter', onEnter);
    el.addEventListener('pointerleave', onLeave);
  }

  // Trace on view.
  let destroyed = false;
  let started = false;
  let stopWaiting = (): void => {};
  const start = (): Promise<void> => {
    started = true;
    stopWaiting();
    return sign.ignite();
  };
  if (options.traceOnView) {
    sign.darken();
    let ready = !options.after;
    let inView = false;
    const go = (): void => {
      if (!destroyed && !started && ready && inView) void start();
    };
    options.after?.then(
      () => {
        ready = true;
        go();
      },
      () => {
        ready = true;
        go();
      },
    );
    stopWaiting = watchVisibility(
      el,
      (value) => {
        inView = value;
        go();
      },
      VIEW_THRESHOLD,
    );
    if (started) stopWaiting();
  }

  const controller: NeonFrameController = {
    ignite: () => (destroyed ? Promise.resolve() : start()),

    knock(side?: FrameSide) {
      const i = side === undefined ? sign.randomPart() : SIDES.indexOf(side);
      sign.knock(i, KNOCK_MS);
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopWaiting();
      el.removeEventListener('pointerenter', onEnter);
      el.removeEventListener('pointerleave', onLeave);
      sign.destroy();
      for (const tube of tubes) tube.remove();
      el.style.position = originalPosition;
      if (originalStyle === null && el.style.length === 0) el.removeAttribute('style');
      el.removeAttribute('data-nitor-frame');
      if (heading && originalHeading) {
        heading.style.color = originalHeading.color;
        heading.style.textShadow = originalHeading.textShadow;
        if (originalHeading.style === null && heading.style.length === 0) {
          heading.removeAttribute('style');
        }
      }
      if (instances.get(el) === controller) instances.delete(el);
    },
  };

  instances.set(el, controller);
  return controller;
}
