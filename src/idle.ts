import { isPressed } from './canvas';
import { noteBackgroundWork } from './perfmodel';

/**
 * Runs `fn` once things have been quiet for `delay` ms (no new calls with the same key, no pointer held),
 * then in the browser's idle time. Used for expensive previews like thumbnails and the navigator.
 */
const timers = new Map<string, number>();
export function whenIdle(key: string, fn: () => void, delay = 1000) {
  clearTimeout(timers.get(key));
  timers.set(key, window.setTimeout(() => {
    timers.delete(key);
    if (isPressed()) { whenIdle(key, fn, delay); return; }
    const ric = (window as any).requestIdleCallback as ((cb: () => void, o?: { timeout: number }) => number) | undefined;
    const run = () => { noteBackgroundWork(); fn(); };
    if (ric) ric(run, { timeout: 1500 }); else run();
  }, delay));
}
export function cancelIdle(key: string) { clearTimeout(timers.get(key)); timers.delete(key); }

/**
 * Calls `fn` once `key` has been quiet (not re-armed) for at least `ms` AND `frames` animation frames.
 * Unlike a plain timeout this can't fire in the middle of a gesture just because one frame was slow
 * (which would trigger heavy work, making the next frame slow too, and so on).
 */
const settles = new Map<string, { t: number; n: number; fn: () => void }>();
export function settleAfter(key: string, fn: () => void, ms = 150, frames = 6) {
  const had = settles.has(key);
  settles.set(key, { t: performance.now(), n: 0, fn });
  if (had) return;
  const tick = () => {
    const s = settles.get(key); if (!s) return;
    s.n++;
    if (s.n >= frames && performance.now() - s.t >= ms) { settles.delete(key); s.fn(); return; }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
export function cancelSettle(key: string) { settles.delete(key); }
