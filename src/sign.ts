/**
 * The engine behind every effect: a set of parts (letters, frame sides) that
 * are each lit or off, driven by elapsed time on the shared scheduler.
 *
 * It owns ignition, knocks, idle faults, the flash guard, reduced motion and
 * pausing, so each effect only builds its markup and paints its parts.
 */

import { addFaultTarget } from './faults.js';
import { stepFor } from './flash.js';
import { prefersReducedMotion, watchReducedMotion } from './motion.js';
import { now, retain, schedule, unschedule } from './scheduler.js';
import { watchVisibility } from './visibility.js';

export interface SignConfig {
  /** Element measured for flash safety and watched for visibility. */
  host: HTMLElement;
  /** Number of parts. */
  count: number;
  /** Show part `i` lit or off. */
  paint(i: number, lit: boolean): void;
  /** Ignition stutter, one entry per step: 1 is lit, 0 is off. */
  pattern: readonly number[];
  /** Milliseconds after ignition at which part `i` starts its stutter. */
  startMs(i: number): number;
  /** How far to rotate the stutter for part `i`, so parts don't move in step. */
  offset(i: number): number;
  /** Take part in idle faults. */
  faults: boolean;
  /** How long a fault lasts, in milliseconds. */
  faultMs: number;
  /** Parts that also fault on their own timer, more often than the page-wide faults. */
  loose?: readonly number[] | undefined;
  /** Milliseconds between faults of loose parts, as `[min, max]`. */
  looseInterval?: readonly [number, number] | undefined;
}

/** One stretch of a part's ignition: a stutter that starts at a given time. */
export interface Segment {
  /** Milliseconds after `ignite()` at which the stutter starts. */
  startMs: number;
  /** One entry per step: 1 is lit, 0 is off. The part holds the last entry until its next segment. */
  pattern: readonly number[];
  /** How far to rotate the pattern. Default 0. */
  rotate?: number;
}

/** Each part's segments, in any order. A part with none stays dark until the ignition ends. */
export type IgnitePlan = readonly (readonly Segment[])[];

export interface Sign {
  /**
   * Turn every part off, then play the ignition: the default stutter, or `plan`.
   * After its last segment each part stays lit. Resolves once all parts are lit.
   */
  ignite(plan?: IgnitePlan): Promise<void>;
  /** Flicker part `i` for about `ms` milliseconds. */
  knock(i: number, ms: number): void;
  /** Turn every part off and hold it there until `ignite()`. */
  darken(): void;
  /** A random part index. */
  randomPart(): number;
  /** Whether reduced motion is on right now. */
  reducedMotion(): boolean;
  /** Stop everything and remove every listener, observer, timer and frame. */
  destroy(): void;
}

interface Knock {
  at: number;
  steps: number;
}

/** A segment on the step clock. */
interface Track {
  at: number;
  pattern: readonly number[];
  rotate: number;
}

export const LOOSE_MIN_MS = 1500;
export const LOOSE_MAX_MS = 4000;

export function createSign(config: SignConfig): Sign {
  const { host, count, paint, pattern, faultMs } = config;

  // Times are on this instance's clock, which stops while the host is off-screen.
  let reduce = prefersReducedMotion();
  let visible = true;
  let destroyed = false;
  let step = stepFor(host);
  let igniteAt: number | null = null;
  let dark = false;
  /** Each part's segments during an ignition, sorted by start step. */
  let tracks: Track[][] = [];
  let lastStep = 0;
  let pending = false;
  let lastChange = -Infinity;
  let pausedAt: number | null = null;
  let pausedTotal = 0;
  let settle: (() => void) | null = null;
  let igniting: Promise<void> | null = null;
  const knocks = new Map<number, Knock>();
  const shown: boolean[] = Array.from({ length: count }, () => true);
  const loose = (config.loose ?? []).filter((i) => Number.isInteger(i) && i >= 0 && i < count);
  const [looseMin, looseMax] = config.looseInterval ?? [LOOSE_MIN_MS, LOOSE_MAX_MS];

  const time = (): number => (pausedAt ?? now()) - pausedTotal;

  const show = (i: number, lit: boolean): void => {
    shown[i] = lit;
    paint(i, lit);
  };
  for (let i = 0; i < count; i++) show(i, true);

  const litAt = (i: number, t: number): boolean => {
    const k = igniteAt === null ? 0 : Math.floor((t - igniteAt) / step);
    // Once the whole ignition has played, every part falls through to lit.
    if (igniteAt !== null && k < lastStep) {
      const track = tracks[i] ?? [];
      // The latest segment that has started decides; before the first, the part is dark.
      let s = track.length - 1;
      while (s >= 0 && track[s]!.at > k) s--;
      if (s < 0) return false;
      const seg = track[s]!;
      const len = seg.pattern.length;
      const j = k - seg.at;
      if (j < len) return seg.pattern[(j + seg.rotate) % len] === 1;
      // Between segments, hold the last entry; after the last one, fall through to lit.
      if (s < track.length - 1) return seg.pattern[(len - 1 + seg.rotate) % len] === 1;
    } else if (igniteAt === null && dark) {
      return false;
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

  /** One frame: work out which parts should be lit and paint any changes. */
  const frame = (): boolean => {
    if (destroyed) return false;
    const t = time();
    const next = shown.map((_, i) => litAt(i, t));
    const changed = next.some((lit, i) => lit !== shown[i]);
    // Flash guard: hold any change that would come too soon after the last one.
    pending = changed && t - lastChange < step;
    if (changed && !pending) {
      next.forEach((lit, i) => {
        if (lit !== shown[i]) show(i, lit);
      });
      lastChange = t;
    }
    if (igniteAt !== null) {
      if (Math.floor((t - igniteAt) / step) >= lastStep && !pending) finishIgnite();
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

  /** Run one frame now, in the caller's task, then keep going if needed. */
  const run = (): void => {
    if (frame()) wake();
  };

  const showLit = (): void => {
    igniteAt = null;
    dark = false;
    knocks.clear();
    pending = false;
    unschedule(frame);
    for (let i = 0; i < count; i++) if (!shown[i]) show(i, true);
    finishIgnite();
  };

  const knock = (i: number, ms: number): void => {
    if (destroyed || reduce || dark || knocks.has(i) || i < 0 || i >= count) return;
    if (!busy()) step = stepFor(host);
    knocks.set(i, { at: time(), steps: Math.max(1, Math.round(ms / step)) });
    wake();
  };

  const randomPart = (): number => Math.floor(Math.random() * count);

  const canFault = (): boolean =>
    !destroyed && !reduce && !dark && visible && count > 0 && !busy() && shown.every(Boolean);

  // Loose parts: a timer of this instance's own, running only while motion is allowed.
  let looseTimer: ReturnType<typeof setTimeout> | null = null;
  const stopLoose = (): void => {
    if (looseTimer !== null) clearTimeout(looseTimer);
    looseTimer = null;
  };
  const armLoose = (): void => {
    if (destroyed || reduce || loose.length === 0 || looseTimer !== null) return;
    const delay = looseMin + Math.random() * (looseMax - looseMin);
    looseTimer = setTimeout(() => {
      looseTimer = null;
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      if (!hidden && canFault()) {
        knock(loose[Math.floor(Math.random() * loose.length)]!, faultMs);
      }
      armLoose();
    }, delay);
  };

  const release = retain();

  const stopWatchingMotion = watchReducedMotion((value) => {
    reduce = value;
    if (reduce) {
      showLit();
      stopLoose();
    } else {
      armLoose();
    }
  });

  const stopWatchingVisibility = watchVisibility(host, (value) => {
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

  const removeFaults = config.faults
    ? addFaultTarget({ canFault, fault: () => knock(randomPart(), faultMs) })
    : () => {};
  armLoose();

  /** The default ignition: every part plays the stutter once, from its own start. */
  const defaultPlan = (): IgnitePlan =>
    Array.from({ length: count }, (_, i) => [
      { startMs: config.startMs(i), pattern, rotate: config.offset(i) },
    ]);

  return {
    ignite(plan?: IgnitePlan) {
      if (destroyed || count === 0) return Promise.resolve();
      igniting ??= new Promise<void>((resolve) => {
        settle = resolve;
      });
      const promise = igniting;
      if (reduce) {
        showLit();
        return promise;
      }
      step = stepFor(host);
      dark = false;
      knocks.clear();
      igniteAt = time();
      const segments = plan ?? defaultPlan();
      // Every part spends at least the first step dark, then starts its first segment.
      tracks = Array.from({ length: count }, (_, i) =>
        (segments[i] ?? [])
          .filter((seg) => seg.pattern.length > 0)
          .map((seg) => ({
            at: 1 + Math.max(0, Math.round(seg.startMs / step)),
            pattern: seg.pattern,
            rotate: Math.max(0, Math.round(seg.rotate ?? 0)),
          }))
          .sort((a, b) => a.at - b.at),
      );
      lastStep = Math.max(1, ...tracks.flat().map((seg) => seg.at + seg.pattern.length));
      // Go dark now, in the same task, so the lit parts never show for a frame.
      run();
      return promise;
    },

    knock,

    darken() {
      if (destroyed || reduce || igniteAt !== null) return;
      dark = true;
      knocks.clear();
      run();
    },

    randomPart,

    reducedMotion: () => reduce,

    destroy() {
      if (destroyed) return;
      destroyed = true;
      unschedule(frame);
      stopLoose();
      removeFaults();
      stopWatchingVisibility();
      stopWatchingMotion();
      release();
      knocks.clear();
      finishIgnite();
    },
  };
}
