import { AfterViewInit, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { Subscription } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { FinanceMe } from '../../Models/FinanceModels';
import { SearchKind, SearchResult } from '../../Models/SearchModels';
import { FinanceService } from '../../Services/finance-service';
import { mayView } from '../finance-gateway-component/gateway-rules';
import { FINANCE_MENU } from '../finance-shell-component/finance-menu';
import { cleanWords, findPages, GroupId, groupsOf, keepLately, marked, MIN_WORDS, readLately, SearchGroup, SearchRow, SearchTarget, shownOf, withMore } from './search-rules';

/** One line to stand on with ↑ ↓: something found, or Show more of a group. */
interface Stop { id: string; row?: SearchRow; more?: GroupId; }
const WAIT = 250;
/** Keys with Ctrl that belong to a text box; the others (Ctrl+A is one too) never reach the page behind. */
const TEXT_KEYS = ['a', 'c', 'v', 'x', 'z', 'y', 'arrowleft', 'arrowright', 'backspace', 'delete', 'home', 'end'];

/**
 * Finance › Search everything (page 61, docs/mockups/finance-search.html): one box over any Finance page for a ledger, an item, a serial number,
 * a voucher or a page. The shell opens it (Ctrl+K) and goes to what is chosen; nothing is saved here.
 * Every key pressed in the window stops here and never reaches the page behind.
 */
@Component({
  selector: 'app-finance-search',
  standalone: true,
  templateUrl: './finance-search-component.html',
  styleUrl: './finance-search-component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'onKey($event)' },
})
export class FinanceSearchComponent implements AfterViewInit {
  private finance = inject(FinanceService);
  private auth = inject(AuthService);
  private host = inject(ElementRef<HTMLElement>);
  private box = viewChild.required<ElementRef<HTMLInputElement>>('box');

  readonly me = input<FinanceMe | null>(null);
  readonly go = output<SearchTarget>();
  readonly closed = output<void>();

  readonly typed = signal('');
  readonly words = computed(() => cleanWords(this.typed()));
  readonly branch = computed(() => this.auth.selectedLocationName() ?? 'this branch');
  readonly result = signal<SearchResult | null>(null);
  readonly loading = signal(false);
  readonly moreBusy = signal<GroupId | null>(null);
  readonly error = signal('');
  readonly allPages = signal(false);
  readonly at = signal(0);
  readonly enough = computed(() => this.words().length >= MIN_WORDS);

  private pages = computed(() => this.enough() ? findPages(FINANCE_MENU, this.words(), i => mayView(this.me(), i.right ?? null), true) : []);
  readonly lately = computed(() => readLately(this.auth.selectedCompanyId(), this.me()?.userId ?? 0, this.auth.selectedLocationId()));
  readonly groups = computed<SearchGroup[]>(() => {
    if (this.enough()) return groupsOf(this.result(), this.pages(), this.allPages(), this.me(), this.words());
    const rows = this.words() ? [] : this.lately();
    return rows.length ? [{ id: 'pages', label: 'Opened lately', count: '', rows, more: false }] : [];
  });
  readonly stops = computed<Stop[]>(() => this.groups().flatMap(g => [...g.rows.map(row => ({ id: 'fs-' + row.key, row } as Stop)), ...(g.more ? [{ id: 'fs-more-' + g.id, more: g.id } as Stop] : [])]));
  readonly current = computed(() => this.stops()[Math.min(this.at(), this.stops().length - 1)] ?? null);

  private timer: ReturnType<typeof setTimeout> | undefined;
  private asked: Subscription | undefined;
  /** Enter pressed before the answer came (a barcode reader does that): the first thing found opens. */
  private enterWaits = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => { clearTimeout(this.timer); this.asked?.unsubscribe(); });
    effect(() => { const c = this.current(); untracked(() => setTimeout(() => c && this.host.nativeElement.querySelector('.o.on')?.scrollIntoView?.({ block: 'nearest' }))); });
  }

  ngAfterViewInit(): void { this.focus(); }
  focus(): void { setTimeout(() => this.box().nativeElement.focus()); }

  onType(text: string): void {
    const before = this.words();
    this.typed.set(text);
    if (this.words() === before) return;
    this.enterWaits = false;
    clearTimeout(this.timer); this.asked?.unsubscribe();
    this.result.set(null); this.error.set(''); this.allPages.set(false); this.moreBusy.set(null); this.at.set(0);
    this.loading.set(this.enough());
    if (this.enough()) this.timer = setTimeout(() => this.ask(), WAIT);
  }

  private ask(): void {
    this.asked = this.finance.search(this.words()).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.success || !r.data) { this.error.set(r.message || 'Could not search.'); return; }
        // someone who moved down in the pages stays on that line
        this.result.set(r.data);
        if (this.enterWaits) { this.enterWaits = false; this.openAt(this.current(), false); }
      },
      error: () => { this.loading.set(false); this.error.set('Could not search. Check the connection and type again.'); },
    });
  }

  more(id: GroupId): void {
    const now = this.result();
    if (id === 'pages') { this.allPages.set(true); return; }
    if (!now || this.moreBusy()) return;
    const kind: SearchKind = id;
    this.moreBusy.set(id);
    this.asked = this.finance.search(this.words(), kind, shownOf(now, kind)).subscribe({
      next: r => {
        this.moreBusy.set(null);
        if (r.success && r.data) this.result.set(withMore(now, r.data)); else this.error.set(r.message || 'Could not search.');
      },
      error: () => { this.moreBusy.set(null); this.error.set('Could not search. Check the connection and try again.'); },
    });
  }

  openAt(s: Stop | null, edit: boolean): void {
    if (!s) return;
    if (s.more) { this.more(s.more); return; }
    const row = s.row!;
    keepLately(row, this.auth.selectedCompanyId(), this.me()?.userId ?? 0, this.auth.selectedLocationId());
    this.go.emit(edit && row.edit ? row.edit : row.to);
  }

  onClick(e: MouseEvent, id: string): void {
    const i = this.stops().findIndex(s => s.id === id);
    this.at.set(i);
    this.openAt(this.stops()[i], e.ctrlKey || e.metaKey);
  }

  onKey(e: KeyboardEvent): void {
    e.stopPropagation();
    const n = this.stops().length, on = Math.min(this.at(), n - 1);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (n) this.at.set((on + (e.key === 'ArrowDown' ? 1 : -1) + n) % n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      if (n) this.openAt(this.current(), e.ctrlKey || e.metaKey);
      else if (this.loading()) this.enterWaits = true;
    } else if (e.key === 'Escape') { e.preventDefault(); this.closed.emit(); }
    else if (e.key === 'Tab') e.preventDefault();                       // the cursor stays in the box
    else if (/^F\d{1,2}$/.test(e.key) || e.key === 'PageUp' || e.key === 'PageDown') e.preventDefault();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); this.box().nativeElement.select(); }
    else if ((e.ctrlKey || e.metaKey || e.altKey) && !e.getModifierState?.('AltGraph') && !TEXT_KEYS.includes(e.key.toLowerCase())) e.preventDefault();
  }

  /** A click beside the box keeps the cursor in it, so the keys go on working. */
  hold(e: MouseEvent): void { if (e.target !== this.box().nativeElement) e.preventDefault(); }

  parts(text: string): { t: string; hit: boolean }[] { return this.enough() ? marked(text, this.words()) : [{ t: text, hit: false }]; }
}
