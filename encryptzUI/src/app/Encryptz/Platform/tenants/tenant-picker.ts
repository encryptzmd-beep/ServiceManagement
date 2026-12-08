import { Component, DestroyRef, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { Observable, map } from 'rxjs';
import { PlatformConsoleApi } from '../platform-api';

/** A tenant chosen in the picker. */
export interface TenantPick { companyId: number; companyName: string; companyCode?: string; city?: string; note?: string; }

/** The options whose name, code or city holds every word typed (case and spaces ignored), up to `max`. */
export function filterTenants(options: TenantPick[], text: string, max = 20): TenantPick[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = !words.length ? options
    : options.filter(o => { const hay = `${o.companyName} ${o.companyCode ?? ''} ${o.city ?? ''}`.toLowerCase(); return words.every(w => hay.includes(w)); });
  return hits.slice(0, max);
}

let nextId = 0;

/**
 * A searchable tenant box in place of a drop-down (there can be any number of tenants): type part of
 * the name, code or city, pick with the mouse or the arrow keys and Enter. Without `options` it asks
 * the server (tenants.view, 20 at a time); with `options` it filters that list in the browser.
 */
@Component({
  selector: 'app-tenant-picker',
  standalone: true,
  template: `
    <div class="tp" [class.tp-open]="open()">
      <span class="material-icons tp-icon" aria-hidden="true">search</span>
      <input #box type="text" role="combobox" autocomplete="off" [id]="inputId()" [attr.aria-label]="label() || null"
             [attr.aria-expanded]="open()" [attr.aria-controls]="listId" aria-autocomplete="list"
             [attr.aria-activedescendant]="open() && active() >= 0 ? listId + '-' + active() : null"
             [placeholder]="placeholder()" [value]="text()" [disabled]="disabled()"
             (input)="typed(box.value)" (focus)="opened()" (keydown)="key($event)" (blur)="closeSoon()" />
      @if (selected() && clearable() && !disabled()) {
        <button type="button" class="tp-clear" aria-label="Clear the tenant" (mousedown)="$event.preventDefault()" (click)="clear(box)">
          <span class="material-icons" aria-hidden="true">close</span>
        </button>
      }
      @if (open()) {
        <ul class="tp-list" role="listbox" [id]="listId" [style.top.px]="pos().top" [style.bottom.px]="pos().bottom" [style.left.px]="pos().left" [style.width.px]="pos().width"
            [style.max-height.px]="pos().maxHeight">
          @if (loading() && !items().length) { <li class="tp-note">Searching…</li> }
          @for (o of items(); track o.companyId; let i = $index) {
            <li role="option" [id]="listId + '-' + i" [attr.aria-selected]="i === active()" [class.tp-active]="i === active()"
                (mousedown)="$event.preventDefault(); choose(o)" (mouseenter)="active.set(i)">
              <strong>{{ o.companyName }}</strong>
              <span>{{ o.companyCode }}@if (o.city) { · {{ o.city }} }@if (o.note) { · {{ o.note }} }</span>
            </li>
          } @empty {
            @if (!loading()) { <li class="tp-note">No tenant matches "{{ text() }}".</li> }
          }
        </ul>
      }
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 220px; }
    .tp { position: relative; display: flex; align-items: center; }
    .tp-icon { position: absolute; left: 9px; font-size: 18px; color: #6b7a8c; pointer-events: none; }
    input { width: 100%; min-height: 38px; padding: 7px 32px 7px 32px; border: 1px solid #d5dde6; border-radius: 6px; background: #fff;
      font: inherit; font-size: 14px; color: #1f2d3d; box-sizing: border-box; }
    input:focus { outline: 2px solid #1b4a7a; outline-offset: -1px; border-color: #1b4a7a; }
    input:disabled { background: #f3f6f9; color: #6b7a8c; }
    .tp-clear { position: absolute; right: 4px; display: flex; padding: 4px; border: 0; background: none; color: #6b7a8c; cursor: pointer; border-radius: 4px;
      .material-icons { font-size: 18px; } }
    .tp-clear:hover { background: #eef3f8; color: #1b4a7a; }
    /* fixed, so a card or table that hides its overflow never cuts the list */
    .tp-list { position: fixed; z-index: 1000; overflow-y: auto; margin: 0; padding: 4px 0;
      list-style: none; background: #fff; border: 1px solid #d5dde6; border-radius: 6px; box-shadow: 0 6px 16px rgba(15, 45, 74, .12); }
    .tp-list li { display: flex; flex-direction: column; gap: 1px; padding: 7px 12px; cursor: pointer; font-size: 13.5px; color: #1f2d3d; }
    .tp-list li span { font-size: 12px; color: #6b7a8c; overflow-wrap: anywhere; }
    .tp-list li.tp-active { background: #eef3f8; }
    .tp-list li.tp-note { cursor: default; color: #6b7a8c; }
  `],
})
export class TenantPickerComponent {
  private api = inject(PlatformConsoleApi);
  private host = inject(ElementRef<HTMLElement>);

  /** The tenant chosen now (its name is shown), or null. */
  readonly selected = input<TenantPick | null>(null);
  /** When given, the server is asked with this instead of the tenant list (for example only the companies with a database). */
  readonly source = input<((text: string) => Observable<TenantPick[]>) | null>(null);
  /** When given, the choice is from this list (filtered in the browser), not from the server. */
  readonly options = input<TenantPick[] | null>(null);
  readonly placeholder = input('Type a tenant name, code or city');
  readonly label = input('');
  readonly inputId = input(`tp-${++nextId}`);
  readonly disabled = input(false);
  /** Shows a clear (×) button; clearing tells `picked` null (for example "all tenants"). */
  readonly clearable = input(false);
  /** Empties the box after a choice (for adding tenants to a list). */
  readonly resetAfterPick = input(false);
  readonly picked = output<TenantPick | null>();

  readonly listId = `tp-list-${++nextId}`;
  private typedText = signal<string | null>(null);
  readonly text = computed(() => this.typedText() ?? this.selected()?.companyName ?? '');
  readonly open = signal(false);
  readonly loading = signal(false);
  readonly items = signal<TenantPick[]>([]);
  readonly active = signal(-1);
  /** Where the list is drawn (fixed, under the box; above it when there is no room below). */
  readonly pos = signal<{ top: number | null; bottom: number | null; left: number; width: number; maxHeight: number }>({ top: 0, bottom: null, left: 0, width: 0, maxHeight: 300 });
  private readonly place = () => this.measure();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private blurTimer: ReturnType<typeof setTimeout> | null = null;
  private ask = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.stop(); if (this.blurTimer) clearTimeout(this.blurTimer); this.unlisten(); });
  }

  private measure(): void {
    const box = this.host.nativeElement.querySelector('input') as HTMLInputElement | null;
    if (!box) return;
    const r = box.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const up = below < 160 && above > below;
    const maxHeight = Math.max(120, Math.min(300, up ? above : below));
    this.pos.set({ top: up ? null : r.bottom + 4, bottom: up ? window.innerHeight - r.top + 4 : null, left: r.left, width: r.width, maxHeight });
  }

  private listen(): void {
    window.addEventListener('scroll', this.place, true);
    window.addEventListener('resize', this.place);
  }

  private unlisten(): void {
    window.removeEventListener('scroll', this.place, true);
    window.removeEventListener('resize', this.place);
  }

  private show(): void {
    if (!this.open()) this.listen();
    this.measure();
    this.open.set(true);
  }

  opened(): void {
    this.show();
    this.search(this.typedText() ?? '', 0);
  }

  typed(value: string): void {
    this.typedText.set(value);
    this.show();
    this.search(value, this.options() ? 0 : 250);
  }

  private stop(): void { if (this.timer) { clearTimeout(this.timer); this.timer = null; } }

  private search(text: string, wait: number): void {
    this.stop();
    const local = this.options();
    if (local) { this.items.set(filterTenants(local, text)); this.active.set(this.items().length ? 0 : -1); return; }
    const call = ++this.ask;
    this.loading.set(true);
    this.timer = setTimeout(() => {
      const ask: (q: string) => Observable<TenantPick[]> = this.source() ?? ((q: string) => this.api.tenants({ search: q, take: 20 }).pipe(
        map(res => (res.data ?? []).map(t => ({ companyId: t.companyId, companyName: t.companyName, companyCode: t.companyCode, city: t.city })))));
      ask(text.trim()).subscribe({
        next: list => {
          if (call !== this.ask) return;
          this.loading.set(false);
          this.items.set(list.slice(0, 20));
          this.active.set(this.items().length ? 0 : -1);
        },
        error: () => { if (call === this.ask) { this.loading.set(false); this.items.set([]); } },
      });
    }, wait);
  }

  key(e: KeyboardEvent): void {
    const n = this.items().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!this.open()) { this.opened(); return; } if (n) this.active.set((this.active() + 1) % n); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (n) this.active.set((this.active() - 1 + n) % n); }
    else if (e.key === 'Enter') { if (this.open() && this.active() >= 0 && this.items()[this.active()]) { e.preventDefault(); this.choose(this.items()[this.active()]); } }
    else if (e.key === 'Escape') { if (this.open()) { e.preventDefault(); e.stopPropagation(); this.close(); } }
  }

  choose(o: TenantPick): void {
    this.typedText.set(this.resetAfterPick() ? '' : null);
    this.close();
    this.picked.emit(o);
    if (this.resetAfterPick()) this.typedText.set(null);
  }

  clear(box: HTMLInputElement): void {
    this.typedText.set(null);
    this.close();
    this.picked.emit(null);
    box.focus();
  }

  closeSoon(): void {
    if (this.blurTimer) clearTimeout(this.blurTimer);
    this.blurTimer = setTimeout(() => { if (!this.host.nativeElement.contains(document.activeElement)) this.close(); }, 120);
  }

  private close(): void {
    this.stop();
    this.ask++;
    this.loading.set(false);
    if (this.open()) this.unlisten();
    this.open.set(false);
    this.active.set(-1);
    // typing without choosing goes back to the tenant chosen before
    this.typedText.set(null);
  }
}
