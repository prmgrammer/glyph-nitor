/**
 * Idle faults: every 2.5 to 6.5 seconds (or the interval set with
 * `setFaultInterval`) one registered effect, chosen at random from those that
 * are ready, flickers briefly. A single timer serves the whole page, so adding
 * effects does not add faults.
 */

export interface FaultTarget {
  /** Lit, on screen, idle and motion allowed. */
  canFault(): boolean;
  fault(): void;
}

export const FAULT_MIN_MS = 2500;
export const FAULT_MAX_MS = 6500;

const targets = new Set<FaultTarget>();
let timer: ReturnType<typeof setTimeout> | null = null;
let minMs = FAULT_MIN_MS;
let maxMs = FAULT_MAX_MS;

function arm(): void {
  if (timer !== null || targets.size === 0) return;
  const delay = minMs + Math.random() * (maxMs - minMs);
  timer = setTimeout(fire, delay);
}

/**
 * Set how long the page waits between idle faults: a random time from `min`
 * to `max` milliseconds (exactly `min` when `max` is omitted). Applies to every
 * effect on the page, and takes effect at once.
 */
export function setFaultInterval(min: number, max: number = min): void {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < min) {
    throw new RangeError(`Invalid fault interval: ${min} to ${max} ms`);
  }
  minMs = min;
  maxMs = max;
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
    arm();
  }
}

function fire(): void {
  timer = null;
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  if (!hidden) {
    const ready = [...targets].filter((target) => target.canFault());
    ready[Math.floor(Math.random() * ready.length)]?.fault();
  }
  arm();
}

/** Add `target` to the pool. Returns a function that removes it. */
export function addFaultTarget(target: FaultTarget): () => void {
  targets.add(target);
  arm();
  return () => {
    if (targets.delete(target) && targets.size === 0 && timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
}
