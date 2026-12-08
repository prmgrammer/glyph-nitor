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
  /** Corner radius in pixels, so the tubes bend round the corners. Default 0 (square). */
  radius?: number;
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
  /**
   * Grow the glow while a mouse or pen is over the frame. Touch doesn't count,
   * since a finger only "hovers" while pressing. Default `true`.
   */
  hoverGlow?: boolean;
  /** Let this frame take part in random idle faults. Default `true`. */
  faults?: boolean;
  /** Scale for the glow around lit tubes and the heading: 0.5 halves every layer. Default 1. */
  glow?: number;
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
  /**
   * Grow the glow as hover does, from a script: for example to mark the section
   * in view on a touch screen. A steady change, never a flicker. It shows on lit
   * sides, and sides that light later come on with it. Combines with hover:
   * the glow grows while either is on.
   */
  setHot(on: boolean): void;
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
/** How far past the frame's edge a side's glow may reach before it is masked out, at a glow of 1. */
const MASK_OUT = 120;
/** How far inside the corner arc a side's inward glow reaches before it fades. */
const MASK_IN = 40;
/** Width of the soft edge where a side's glow hands over to the next: degrees round a corner, pixels inwards. */
const FEATHER = 30;

/** Where each corner's arc is centred, in the mask image, which overhangs the frame by MASK_OUT. */
type Corner = 'tl' | 'tr' | 'br' | 'bl';
/** The direction from each arc's centre out through its corner, in CSS degrees (0 is up). */
const CORNER_ANGLE: Record<Corner, number> = { tl: 315, tr: 45, br: 135, bl: 225 };
/** Each side runs clockwise from its first corner to its second. */
const SIDE_CORNERS: Record<FrameSide, [Corner, Corner]> = {
  top: ['tl', 'tr'],
  right: ['tr', 'br'],
  bottom: ['br', 'bl'],
  left: ['bl', 'tl'],
};
/** The direction that leads from a side into the frame. */
const INWARD: Record<FrameSide, string> = {
  top: 'to bottom',
  right: 'to left',
  bottom: 'to top',
  left: 'to right',
};

const instances = new WeakMap<Element, NeonFrameController>();

const shadow = (layers: number[], color: string, inset = false): string =>
  layers.map((size) => `${inset ? 'inset ' : ''}0 0 ${size}px ${color}`).join(', ');

const scaled = (layers: number[], scale: number): number[] =>
  layers.map((size) => Math.round(size * scale * 100) / 100);

/**
 * The mask for one side's glow. Two conic gradients, centred on the arcs at
 * either end of the side, keep the half of the frame on the side's side of
 * each corner's diagonal, with a soft edge across it; a linear gradient fades
 * the glow out towards the middle of the frame. Their intersection is the
 * side's share of the glow.
 */
function glowMask(side: FrameSide, radius: number, out: number): string {
  const p = out + radius;
  const centre: Record<Corner, string> = {
    tl: `${p}px ${p}px`,
    tr: `calc(100% - ${p}px) ${p}px`,
    br: `calc(100% - ${p}px) calc(100% - ${p}px)`,
    bl: `${p}px calc(100% - ${p}px)`,
  };
  // Opaque for the half turn that starts at `from`, feathered at both ends.
  const halfTurn = (corner: Corner, from: number): string =>
    `conic-gradient(from ${from - FEATHER / 2}deg at ${centre[corner]}, ` +
    `transparent 0deg, #000 ${FEATHER}deg, #000 180deg, transparent ${180 + FEATHER}deg)`;
  const [first, second] = SIDE_CORNERS[side];
  const depth = out + radius + MASK_IN;
  return [
    halfTurn(first, CORNER_ANGLE[first]),
    halfTurn(second, CORNER_ANGLE[second] + 180),
    `linear-gradient(${INWARD[side]}, #000 ${depth}px, transparent ${depth + FEATHER}px)`,
  ].join(', ');
}

/** A box over the whole frame, with the tube's border width and corner radius. */
const frameBox = (thickness: number, radius: number): Partial<CSSStyleDeclaration> => ({
  position: 'absolute',
  inset: '0',
  boxSizing: 'border-box',
  border: `${thickness}px solid transparent`,
  borderRadius: `${radius}px`,
});

/**
 * One side's glow: a box over the whole frame whose shadows are masked to the
 * side's share of the frame, fading softly into the next side's, so one side
 * can be dark while its neighbour is lit.
 */
function buildGlow(
  doc: Document,
  side: FrameSide,
  thickness: number,
  radius: number,
  out: number,
): HTMLElement {
  const glow = doc.createElement('span');
  glow.className = `nitor-tube nitor-tube-${side}`;
  glow.setAttribute('aria-hidden', 'true');
  Object.assign(glow.style, frameBox(thickness, radius), { pointerEvents: 'none' });
  const mask: Record<string, string> = {
    'mask-image': glowMask(side, radius, out),
    'mask-size': `calc(100% + ${out * 2}px) calc(100% + ${out * 2}px)`,
    'mask-position': `-${out}px -${out}px`,
    'mask-repeat': 'no-repeat',
    'mask-clip': 'no-clip',
    'mask-composite': 'intersect',
  };
  for (const [name, value] of Object.entries(mask)) glow.style.setProperty(name, value);
  return glow;
}

/**
 * The tubes themselves: one rounded box whose four borders are the four sides,
 * each coloured lit or unlit on its own. Drawing them as a single element lets
 * the browser join neighbouring sides on each corner's diagonal without a seam,
 * and it is never masked, so the tubes stay at full strength round the corners.
 */
function buildCore(doc: Document, thickness: number, radius: number): HTMLElement {
  const core = doc.createElement('span');
  core.className = 'nitor-core';
  core.setAttribute('aria-hidden', 'true');
  Object.assign(core.style, frameBox(thickness, radius), { pointerEvents: 'none' });
  return core;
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
  const radius = Math.max(0, options.radius ?? 0);
  const stagger = options.stagger ?? 220;
  const heading = options.heading ?? null;
  const headingColor = options.headingColor ?? '#E4FDFF';
  const headingOffColor = options.headingOffColor ?? '#2C3B55';
  const scale = Math.max(0, options.glow ?? 1);
  // A stronger glow reaches further, so the masks must too.
  const out = Math.ceil(MASK_OUT * Math.max(1, scale));
  // The tube glows outwards and, through inset shadows, inwards.
  const inner = shadow(scaled(GLOW_LAYERS, scale), color, true);
  const glow = `${shadow(scaled(GLOW_LAYERS, scale), color)}, ${inner}`;
  const hotGlow = `${shadow(scaled([...GLOW_LAYERS, ...HOVER_LAYERS], scale), color)}, ${inner}`;
  const headingGlow = shadow(scaled(HEADING_LAYERS, scale), color);

  // Markup.
  const doc = el.ownerDocument;
  const view = doc.defaultView;
  const originalStyle = el.getAttribute('style');
  const originalPosition = el.style.position;
  const position = view?.getComputedStyle(el).position;
  if (!position || position === 'static') el.style.position = 'relative';
  el.setAttribute('data-nitor-frame', '');

  const tubes = SIDES.map((side) => buildGlow(doc, side, thickness, radius, out));
  const core = buildCore(doc, thickness, radius);
  el.append(...tubes, core);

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
    core.style.setProperty(`border-${SIDES[i]}-color`, on ? coreColor : offColor);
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

  // Hover glow, and the same glow from setHot(): a steady change in glow size, never a flicker.
  let hovered = false;
  let forced = false;
  const updateHot = (): void => {
    const value = hovered || forced;
    if (value === hot) return;
    hot = value;
    tubes.forEach((tube, i) => {
      if (lit[i]) tube.style.boxShadow = hot ? hotGlow : glow;
    });
  };
  const onEnter = (event: Event): void => {
    if ((event as PointerEvent).pointerType === 'touch') return;
    hovered = true;
    updateHot();
  };
  const onLeave = (): void => {
    hovered = false;
    updateHot();
  };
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

    setHot(on: boolean) {
      if (destroyed) return;
      forced = on;
      updateHot();
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopWaiting();
      el.removeEventListener('pointerenter', onEnter);
      el.removeEventListener('pointerleave', onLeave);
      sign.destroy();
      for (const tube of tubes) tube.remove();
      core.remove();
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
