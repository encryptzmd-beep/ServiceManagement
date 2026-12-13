import { AfterViewInit, Component, ElementRef, HostListener, OnDestroy, OnInit, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';

/** One picture the viewer shows: an object URL (or any image URL) and its file name. */
export interface ViewerPicture { url: string; name: string; }

/** The next index when stepping through n pictures (wraps round). */
export function stepIndex(index: number, by: number, count: number): number {
  if (count <= 0) return 0;
  return ((index + by) % count + count) % count;
}

/**
 * Shows a screenshot large over the page (2026-12-13): Close or Esc, Open in new tab, and
 * Previous / Next (arrow keys) when there are more. Full screen on a phone.
 */
@Component({
  selector: 'app-picture-viewer',
  standalone: true,
  template: `
    <div class="pv" role="dialog" aria-modal="true" [attr.aria-label]="'Picture ' + current()?.name" (click)="closed.emit()">
      <div class="pv-top" (click)="$event.stopPropagation()">
        <b>{{ current()?.name }}@if (items().length > 1) { · {{ index() + 1 }} of {{ items().length }} }</b>
        <a class="pv-btn pv-hide-sm" [href]="current()?.url" target="_blank" rel="noopener">Open in new tab</a>
        <button #close type="button" class="pv-btn" (click)="closed.emit()"><span class="material-icons" aria-hidden="true">close</span> Close</button>
      </div>
      <div class="pv-pic">
        @if (current(); as p) { <img [src]="p.url" [alt]="p.name" (click)="$event.stopPropagation()" /> }
      </div>
      @if (items().length > 1) {
        <div class="pv-nav" (click)="$event.stopPropagation()">
          <button type="button" class="pv-btn" (click)="step(-1)" aria-label="Previous picture"><span class="material-icons" aria-hidden="true">chevron_left</span> Previous</button>
          <button type="button" class="pv-btn" (click)="step(1)" aria-label="Next picture">Next <span class="material-icons" aria-hidden="true">chevron_right</span></button>
        </div>
      }
    </div>
  `,
  styles: [`
    .pv { position: fixed; inset: 0; z-index: 2000; display: flex; flex-direction: column; background: rgba(15, 45, 74, 0.94); }
    .pv-top { display: flex; align-items: center; gap: 10px; padding: 12px 16px; color: #fff; }
    .pv-top b { flex: 1; min-width: 0; font-weight: 600; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pv-btn { display: inline-flex; align-items: center; gap: 4px; padding: 6px 10px; border: 1px solid rgba(255, 255, 255, 0.4); border-radius: 8px;
      background: transparent; color: #fff; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; text-decoration: none; white-space: nowrap; }
    .pv-btn:hover { background: rgba(255, 255, 255, 0.12); }
    .pv-btn .material-icons { font-size: 18px; }
    .pv-pic { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 0 16px; }
    .pv-pic img { max-width: 100%; max-height: 100%; object-fit: contain; background: #fff; border-radius: 6px; }
    .pv-nav { display: flex; justify-content: center; gap: 10px; padding: 12px; }
    @media (max-width: 560px) { .pv-hide-sm { display: none; } .pv-top { padding: 10px; } .pv-pic { padding: 0 6px; } }
  `],
})
export class PictureViewerComponent implements OnInit, AfterViewInit, OnDestroy {
  items = input<ViewerPicture[]>([]);
  start = input(0);
  closed = output<void>();

  index = signal(0);
  readonly current = computed(() => this.items()[this.index()] ?? null);
  private closeBtn = viewChild<ElementRef<HTMLButtonElement>>('close');
  private before: Element | null = null;
  private host = inject(ElementRef<HTMLElement>);

  ngOnInit(): void {
    // over the whole page, also when opened inside a dialog that has a transform
    document.body.appendChild(this.host.nativeElement);
    this.index.set(Math.min(Math.max(this.start(), 0), Math.max(this.items().length - 1, 0)));
    this.before = document.activeElement;
  }

  ngAfterViewInit(): void { this.closeBtn()?.nativeElement.focus(); }

  ngOnDestroy(): void { this.host.nativeElement.remove(); (this.before as HTMLElement | null)?.focus?.(); }

  step(by: number): void { this.index.set(stepIndex(this.index(), by, this.items().length)); }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') { e.preventDefault(); this.closed.emit(); }
    else if (e.key === 'ArrowLeft' && this.items().length > 1) this.step(-1);
    else if (e.key === 'ArrowRight' && this.items().length > 1) this.step(1);
  }
}

/**
 * The screenshots picked for a message, as small pictures with View and ×, before they are sent.
 * The object URLs are made here and freed when a file goes or the form closes.
 */
@Component({
  selector: 'app-picked-pictures',
  standalone: true,
  imports: [PictureViewerComponent],
  template: `
    @for (p of pictures(); track p.url; let i = $index) {
      <span class="pp">
        <button type="button" class="pp-view" (click)="viewing.set(i)" [attr.aria-label]="'View ' + p.name" [title]="p.name">
          <img [src]="p.url" alt="" /><span class="pp-eye">View</span>
        </button>
        <button type="button" class="pp-x" (click)="remove.emit(i)" [attr.aria-label]="'Remove ' + p.name">×</button>
        <span class="pp-name">{{ p.name }}</span>
      </span>
    }
    @if (viewing() !== null) {
      <app-picture-viewer [items]="pictures()" [start]="viewing()!" (closed)="viewing.set(null)" />
    }
  `,
  styles: [`
    :host { display: contents; }
    .pp { position: relative; display: inline-flex; flex-direction: column; width: 120px; border: 1px solid #dce3ec; border-radius: 8px; overflow: hidden; background: #fff; }
    .pp-view { position: relative; display: block; height: 80px; padding: 0; border: 0; background: #f1f4f7; cursor: zoom-in; }
    .pp-view img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .pp-eye { position: absolute; top: 4px; left: 4px; padding: 1px 7px; border-radius: 999px; background: rgba(15, 45, 74, 0.85); color: #fff; font-size: 11px; font-weight: 600; }
    .pp-x { position: absolute; top: 4px; right: 4px; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 50%; background: #0f2d4a; color: #fff; font-size: 14px; line-height: 22px; cursor: pointer; }
    .pp-name { padding: 4px 8px; font-size: 11.5px; color: #33415c; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  `],
})
export class PickedPicturesComponent implements OnDestroy {
  files = input<File[]>([]);
  remove = output<number>();
  viewing = signal<number | null>(null);
  pictures = signal<ViewerPicture[]>([]);
  private urls = new Map<File, string>();

  constructor() {
    effect(() => {
      const files = this.files();
      for (const [f, u] of this.urls) if (!files.includes(f)) { URL.revokeObjectURL(u); this.urls.delete(f); }
      this.pictures.set(files.map(f => {
        let u = this.urls.get(f);
        if (!u) { u = URL.createObjectURL(f); this.urls.set(f, u); }
        return { url: u, name: f.name };
      }));
      if (this.viewing() !== null && this.viewing()! >= files.length) this.viewing.set(null);
    });
  }

  ngOnDestroy(): void { for (const u of this.urls.values()) URL.revokeObjectURL(u); this.urls.clear(); }
}
