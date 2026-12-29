import { AfterViewInit, Directive, ElementRef, NgZone, OnDestroy, inject } from '@angular/core';

/**
 * A picker list (.lp-list) inside a box that scrolls sideways (the item lines of the order, GRV and bill)
 * would be cut off by that box. This shows it fixed on the screen, under its input (above when there is
 * no room below), and keeps it there while the page or the lines scroll or the window is resized.
 */
@Directive({ selector: '[floatList]', standalone: true })
export class FloatListDirective implements AfterViewInit, OnDestroy {
  private readonly el: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;
  private readonly zone = inject(NgZone);
  private readonly place = () => placeList(this.el);

  ngAfterViewInit(): void {
    this.place();
    this.zone.runOutsideAngular(() => {
      window.addEventListener('scroll', this.place, true);
      window.addEventListener('resize', this.place);
    });
  }

  ngOnDestroy(): void {
    window.removeEventListener('scroll', this.place, true);
    window.removeEventListener('resize', this.place);
  }
}

/** Puts the list under (or above) the input next to it, inside the window. */
export function placeList(list: HTMLElement, vw = window.innerWidth, vh = window.innerHeight): void {
  const anchor = list.parentElement?.querySelector('input') ?? list.parentElement?.querySelector(':scope > button') ?? list.parentElement;
  if (!anchor) return;
  const r = anchor.getBoundingClientRect();
  const width = Math.min(Math.max(r.width, +(list.dataset['min'] ?? 460)), vw - 16);
  const left = Math.max(8, Math.min(r.left, vw - width - 8));
  const below = vh - r.bottom - 8, above = r.top - 8;
  const s = list.style;
  s.position = 'fixed'; s.zIndex = '1000'; s.right = 'auto';
  s.left = `${left}px`; s.width = `${width}px`;
  if (below < 160 && above > below) {
    s.top = 'auto'; s.bottom = `${vh - r.top + 4}px`; s.maxHeight = `${Math.min(300, above - 4)}px`;
  } else {
    s.bottom = 'auto'; s.top = `${r.bottom + 4}px`; s.maxHeight = `${Math.min(300, Math.max(below - 4, 120))}px`;
  }
}
