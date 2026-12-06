import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { debug, now, retain, schedule, unschedule } from '../src/scheduler.js';
import { setPageHidden, useFakeClock } from './helpers.js';

let releases: Array<() => void> = [];
const use = () => releases.push(retain());

beforeEach(() => {
  useFakeClock();
  setPageHidden(false);
});

afterEach(() => {
  for (const release of releases) release();
  releases = [];
  vi.useRealTimers();
});

describe('scheduler', () => {
  it('runs every task from one animation frame loop', () => {
    use();
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame');
    const a = vi.fn(() => true);
    const b = vi.fn(() => true);
    schedule(a);
    schedule(b);
    expect(raf).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(a.mock.calls.length).toBeGreaterThan(3);
    expect(a.mock.calls.length).toBe(b.mock.calls.length);
    unschedule(a);
    unschedule(b);
  });

  it('drops a task that returns false and stops when none are left', () => {
    use();
    let frames = 0;
    schedule(() => ++frames < 3);
    vi.advanceTimersByTime(500);
    expect(frames).toBe(3);
    expect(debug.taskCount()).toBe(0);
    expect(debug.running()).toBe(false);
  });

  it('passes elapsed time, not a frame count', () => {
    use();
    const times: number[] = [];
    schedule((t) => times.push(t) < 3);
    vi.advanceTimersByTime(100);
    expect(times[1]! - times[0]!).toBeGreaterThan(10);
  });

  it('pauses while the tab is hidden, and its clock stops', () => {
    use();
    const task = vi.fn(() => true);
    schedule(task);
    vi.advanceTimersByTime(50);
    setPageHidden(true);
    const calls = task.mock.calls.length;
    const frozen = now();
    vi.advanceTimersByTime(5000);
    expect(task.mock.calls.length).toBe(calls);
    expect(now()).toBe(frozen);
    expect(debug.running()).toBe(false);

    setPageHidden(false);
    expect(now()).toBe(frozen);
    vi.advanceTimersByTime(50);
    expect(task.mock.calls.length).toBeGreaterThan(calls);
    expect(now() - frozen).toBeLessThan(100);
    unschedule(task);
  });

  it('listens for visibility only while it has users', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const first = retain();
    const second = retain();
    expect(add).toHaveBeenCalledTimes(1);
    first();
    first();
    expect(remove).not.toHaveBeenCalled();
    second();
    expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(debug.users()).toBe(0);
  });
});
