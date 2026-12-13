import { Directive, ElementRef, OnDestroy, OnInit, inject, output } from '@angular/core';

/**
 * Tells the width of its element, now and whenever it changes (ResizeObserver), so a chart can be
 * drawn at the width it has instead of being stretched: the text keeps its size on every screen.
 */
@Directive({ selector: '[ovWidth]', standalone: true })
export class OverviewWidthDirective implements OnInit, OnDestroy {
  private el = inject(ElementRef<HTMLElement>);
  private observer?: ResizeObserver;
  readonly ovWidth = output<number>();

  ngOnInit(): void {
    const tell = (w: number) => { if (w > 0) this.ovWidth.emit(Math.floor(w)); };
    tell(this.el.nativeElement.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    this.observer = new ResizeObserver(entries => tell(entries[0]?.contentRect.width ?? 0));
    this.observer.observe(this.el.nativeElement);
  }

  ngOnDestroy(): void { this.observer?.disconnect(); }
}
