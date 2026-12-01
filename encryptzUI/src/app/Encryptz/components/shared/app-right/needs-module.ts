import { Directive, ElementRef, effect, inject, input } from '@angular/core';
import { RightsService } from '../../../Services/rights-service';

/** Hides a link into a module the signed-in person cannot open: <button appNeedsModule="SALES">. */
@Directive({ selector: '[appNeedsModule]', standalone: true })
export class NeedsModuleDirective {
  appNeedsModule = input.required<string>();

  constructor() {
    const rights = inject(RightsService);
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    effect(() => { el.style.display = rights.canOpenModule(this.appNeedsModule()) ? '' : 'none'; });
  }
}
