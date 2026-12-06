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
}

export interface Sign {
  /** Turn every part off, then play the ignition. Resolves once all parts are lit. */
  ignite(): Promise<void>;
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

export function createSign(config: SignConfig): Sign {
  const { host, count, paint, pattern, faultMs } = config;

  // Times are on this instance's clock, which stops while the host is off-screen.
  let reduce = prefersReducedMotion();
  let visible = true;
  let destroyed = false;
  let step = stepFor(host);
  let igniteAt: number | null = null;
  let dark = false;
  let starts: number[] = [];
  let pending = false;
  let lastChange = -Infinity;
  let pausedAt: number | null = null;
  let pausedTotal = 0;
  let settle: (() => void) | null = null;
  let igniting: Promise<void> | null = null;
  const knocks = new Map<number, Knock>();
  const shown: boolean[] = Array.from({ length: count }, () => true);
  const offsets = Array.from({ length: count }, (_, i) => config.offset(i));

  const time = (): number => (pausedAt ?? now()) - pausedTotal;

  const show = (i: number, lit: boolean): void => {
    shown[i] = lit;
    paint(i, lit);
  };
  for (let i = 0; i < count; i++) show(i, true);

  const litAt = (i: number, t: number): boolean => {
    if (igniteAt !== null) {
      const k = Math.floor((t - igniteAt) / step) - (starts[i] ?? 0);
      if (k < 0) return false;
      if (k < pattern.length) return pattern[(k + (offsets[i] ?? 0)) % pattern.length] === 1;
    } else if (dark) {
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
      const last = Math.max(0, ...starts) + pattern.length;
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

  const release = retain();

  const stopWatchingMotion = watchReducedMotion((value) => {
    reduce = value;
    if (reduce) showLit();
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
    ? addFaultTarget({
        canFault: () =>
          !destroyed && !reduce && !dark && visible && count > 0 && !busy() && shown.every(Boolean),
        fault: () => knock(randomPart(), faultMs),
      })
    : () => {};

  return {
    ignite() {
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
      // Every part spends at least the first step dark, then starts its stutter.
      starts = Array.from({ length: count }, (_, i) => 1 + Math.round(config.startMs(i) / step));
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
      removeFaults();
      stopWatchingVisibility();
      stopWatchingMotion();
      release();
      knocks.clear();
      finishIgnite();
    },
  };
}
