/**
 * One requestAnimationFrame loop shared by every effect instance.
 *
 * Effects are driven by elapsed time, not frame counts, so a slow device skips
 * frames instead of slowing down. The clock stops while the tab is hidden, so
 * an animation resumes where it left off instead of jumping to the end.
 */

/** Called once per frame with the scheduler clock. Return `true` to keep running. */
export type Task = (now: number) => boolean;

const tasks = new Set<Task>();
let frame: number | null = null;
let users = 0;
let hiddenSince: number | null = null;
let hiddenTotal = 0;

const raw = (): number => performance.now();
const pageHidden = (): boolean =>
  typeof document !== 'undefined' && document.visibilityState === 'hidden';

/** Milliseconds of visible time, excluding any time the tab spent hidden. */
export function now(): number {
  return (hiddenSince ?? raw()) - hiddenTotal;
}

function start(): void {
  if (frame === null && tasks.size > 0 && hiddenSince === null) {
    frame = requestAnimationFrame(tick);
  }
}

function stop(): void {
  if (frame !== null) {
    cancelAnimationFrame(frame);
    frame = null;
  }
}

function tick(): void {
  frame = null;
  const t = now();
  for (const task of [...tasks]) {
    if (!task(t)) tasks.delete(task);
  }
  start();
}

function onVisibilityChange(): void {
  if (pageHidden()) {
    if (hiddenSince === null) hiddenSince = raw();
    stop();
  } else {
    if (hiddenSince !== null) {
      hiddenTotal += raw() - hiddenSince;
      hiddenSince = null;
    }
    start();
  }
}

/** Run `task` every frame until it returns `false` or is unscheduled. */
export function schedule(task: Task): void {
  tasks.add(task);
  start();
}

export function unschedule(task: Task): void {
  tasks.delete(task);
  if (tasks.size === 0) stop();
}

/**
 * Register a user of the scheduler. The page-visibility listener exists only
 * while there is at least one user. Returns a release function.
 */
export function retain(): () => void {
  if (users++ === 0 && typeof document !== 'undefined') {
    if (pageHidden()) hiddenSince = raw();
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--users === 0 && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (hiddenSince !== null) {
        hiddenTotal += raw() - hiddenSince;
        hiddenSince = null;
      }
      stop();
    }
  };
}

/** @internal For tests. */
export const debug = {
  taskCount: (): number => tasks.size,
  running: (): boolean => frame !== null,
  users: (): number => users,
};
