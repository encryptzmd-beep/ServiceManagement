import { DestroyRef, Signal, inject, signal } from '@angular/core';

/** True while the window is as narrow as a phone (600px or less): the voucher lines are a form then, not a table. Call it in a field of a component. */
export function phoneWidth(): Signal<boolean> {
  const at = signal(false);
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return at;
  const q = window.matchMedia('(max-width: 600px)');
  const set = () => at.set(q.matches);
  set();
  q.addEventListener('change', set);
  inject(DestroyRef).onDestroy(() => q.removeEventListener('change', set));
  return at;
}
