// A "working on it" cover for long operations that run in the background (e.g. merging big shapes in
// workers): the app keeps drawing and stays responsive, but edits wait until the result is in.
let el: HTMLElement | null = null;
const block = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
export function busy(label: string): { set: (f: number) => void; done: () => void } {
  const cover = document.createElement('div');
  cover.className = 'busy-cover';
  cover.innerHTML = `<div class="busy-box"><div class="busy-label"></div><div class="busy-bar"><i></i></div></div>`;
  (cover.querySelector('.busy-label') as HTMLElement).textContent = label;
  const bar = cover.querySelector('.busy-bar > i') as HTMLElement;
  // shown only if it takes a moment (a quick result shouldn't flash a dialog)
  const t = window.setTimeout(() => cover.classList.add('show'), 250);
  document.body.appendChild(cover); el = cover;
  for (const ev of ['keydown', 'keyup', 'wheel', 'pointerdown', 'contextmenu'] as const) window.addEventListener(ev, block, { capture: true, passive: false } as any);
  return {
    set: f => { bar.style.width = Math.round(Math.max(0, Math.min(1, f)) * 100) + '%'; },
    done: () => {
      clearTimeout(t); cover.remove(); if (el === cover) el = null;
      for (const ev of ['keydown', 'keyup', 'wheel', 'pointerdown', 'contextmenu'] as const) window.removeEventListener(ev, block, { capture: true } as any);
    },
  };
}
export const isBusy = () => !!el;
