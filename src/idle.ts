import { isPressed } from './canvas';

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
    if (ric) ric(fn, { timeout: 1500 }); else fn();
  }, delay));
}
export function cancelIdle(key: string) { clearTimeout(timers.get(key)); timers.delete(key); }
