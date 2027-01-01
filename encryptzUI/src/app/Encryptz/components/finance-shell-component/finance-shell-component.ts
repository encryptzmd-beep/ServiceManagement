import { ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, HostListener, inject, NgZone, signal } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { FooterComponent } from '../footer-component/footer-component';
import { HeaderComponent } from '../header-component/header-component';
import { PlatformNoticesComponent } from '../platform-notices-component/platform-notices-component';
import { FinanceMe } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { FINANCE_THEME_ATTR, FINANCE_THEME_KEY, FINANCE_THEMES, FinanceTheme, financeTheme, nextTheme } from './finance-theme';
import { FinanceApprovalCount } from '../finance-approvals-component/finance-approval-count';
import { FINANCE_MENU, FinanceMenuGroup, FinanceMenuItem, financeGroupOf, pageOwnsKey } from './finance-menu';

const isNumberBox = (t: EventTarget | null): t is HTMLInputElement => t instanceof HTMLInputElement && t.type === 'number';

/** The mouse wheel over a number box scrolls the page and never changes the number: the browser leaves a read-only box alone. */
function holdNumber(e: Event): void {
  const box = e.target;
  if (!isNumberBox(box) || box.readOnly || box !== document.activeElement) return;
  box.readOnly = true;
  setTimeout(() => (box.readOnly = false));
}

/** Remembered per browser: the full menu pinned open. */
export const FINANCE_PIN_KEY = 'ez.finance.menuPinned';

/**
 * The frame of the Finance pages: the main header and footer, and a side menu that is collapsed by default
 * (icons only). Clicking an icon opens its sub-menu beside it (the flyout); "»" pins the full menu open.
 * On a phone the menu is a drawer. The open menu (pinned, Ctrl+K, the phone drawer) has Find a page, groups that open and close
 * (the one you are in is open) and the pages not built yet folded into one line (docs/mockups/finance-sidebar.html).
 */
@Component({
  selector: 'app-finance-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, HeaderComponent, FooterComponent, PlatformNoticesComponent],
  templateUrl: './finance-shell-component.html',
  styleUrl: './finance-shell-component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceShellComponent {
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);
  private doc = inject(DOCUMENT);
  private finance = inject(FinanceService);

  private approvals = inject(FinanceApprovalCount);
  private countPath = '';

  readonly menu = FINANCE_MENU;
  /** The group whose sub-menu is open beside the icons (collapsed menu only). */
  readonly flyout = signal<FinanceMenuGroup | null>(null);
  readonly pinned = signal(this.readPinned());
  readonly drawerOpen = signal(false);
  readonly activeGroup = signal(financeGroupOf(this.router.url));
  /** The caller's Finance rights: a link with a right is shown only with View on it (the page and the API check again). */
  readonly me = signal<FinanceMe | null>(null);
  readonly themes = FINANCE_THEMES;
  /** How Finance looks for this person: kept against the person (MainDB 121), shown at once from this device's copy. */
  readonly theme = signal<FinanceTheme>(this.readTheme());
  readonly themeOpen = signal(false);
  /** The open menu shown over the page for a moment (Ctrl+K while collapsed); closes on a page, Esc or a click outside. */
  readonly peek = signal(false);
  /** Find a page: the typed words. */
  readonly query = signal('');
  /** Groups opened in the open menu, for this visit; the group you are in is always added. */
  readonly openGroups = signal<ReadonlySet<string>>(new Set(this.activeGroup() ? [this.activeGroup()!] : []));
  /** Built pages whose name (or group) has every typed word, first the ones whose name starts with it. */
  readonly found = computed(() => {
    const words = this.query().trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const all = this.menu.flatMap(g => g.items.filter(i => !!i.path && this.visible(i)).map(item => ({ item, group: g.label })));
    const hit = all.filter(r => words.every(w => (r.item.label + ' ' + r.group).toLowerCase().includes(w)));
    const starts = (r: { item: FinanceMenuItem }) => r.item.label.toLowerCase().startsWith(words[0]) ? 0 : 1;
    return hit.sort((a, b) => starts(a) - starts(b));
  });

  constructor() {
    this.applyTheme(this.theme());
    // other modules keep their own look
    inject(DestroyRef).onDestroy(() => this.doc.documentElement?.removeAttribute(FINANCE_THEME_ATTR));
    // outside Angular: turning the wheel must not check the whole page each time
    inject(NgZone).runOutsideAngular(() => this.doc.addEventListener('wheel', holdNumber, { passive: true, capture: true }));
    inject(DestroyRef).onDestroy(() => this.doc.removeEventListener('wheel', holdNumber, { capture: true }));
    this.finance.me().pipe(takeUntilDestroyed()).subscribe({
      next: r => {
        this.me.set(r.data ?? null);
        if (r.data?.theme) this.useTheme(financeTheme(r.data.theme));   // the person's choice from another device wins
      },
      error: () => this.me.set(null),
    });
    this.countWaiting();
    this.router.events
      .pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => {
        this.countWaiting();
        this.activeGroup.set(financeGroupOf(this.router.url));
        const g = this.activeGroup();
        if (g && !this.openGroups().has(g)) this.openGroups.update(s => new Set([...s, g]));
        this.peek.set(false);
        this.query.set('');
        this.flyout.set(null);
        this.drawerOpen.set(false);
        this.themeOpen.set(false);
      });
  }

  toggleTheme(): void {
    this.flyout.set(null);
    this.themeOpen.update(v => !v);
    if (this.themeOpen()) setTimeout(() => this.focusChosen());
  }

  /** A click changes the look at once and keeps it against the person. */
  chooseTheme(t: FinanceTheme): void {
    if (t === this.theme()) return;
    this.useTheme(t);
    this.finance.saveTheme(t).subscribe({ error: () => { /* kept on this device; the next choice tries the server again */ } });
  }

  /** ← → ↑ ↓ choose the next theme, Enter closes (Esc too, in onEscape). */
  themeKey(e: KeyboardEvent): void {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (step) {
      e.preventDefault();
      this.chooseTheme(nextTheme(this.theme(), step));
      setTimeout(() => this.focusChosen());
    } else if (e.key === 'Enter') {
      e.preventDefault();
      this.themeOpen.set(false);
    }
  }

  /** The header's menu button: the drawer on a phone, pin / unpin on a computer. */
  toggleMenu(): void {
    if (this.isPhone()) this.drawerOpen.update(v => !v);
    else this.togglePin();
  }

  togglePin(): void {
    const next = !this.pinned();
    this.pinned.set(next);
    this.flyout.set(null);
    this.peek.set(false);
    try { localStorage.setItem(FINANCE_PIN_KEY, next ? '1' : '0'); } catch { /* private mode */ }
  }

  openGroup(group: FinanceMenuGroup): void {
    this.flyout.set(this.flyout()?.id === group.id ? null : group);
    if (this.flyout()) setTimeout(() => this.flyItems()[0]?.focus());
  }

  /** Built pages (links) and pages not built yet ("Coming soon" chips) of a sub-menu. */
  readyOf(g: FinanceMenuGroup): FinanceMenuItem[] { return g.items.filter(i => !!i.path && this.visible(i)); }
  /** Shown to everyone, unless the item needs a right the caller lacks. */
  visible(i: FinanceMenuItem): boolean { return !i.right || !!this.me()?.[i.right]?.view; }
  soonOf(g: FinanceMenuGroup): FinanceMenuItem[] { return g.items.filter(i => !i.path); }

  /** How many vouchers wait for the person, beside Approvals and on its group. */
  waitingOf(i: FinanceMenuItem): number { return i.count === 'approvals' ? this.approvals.count() : 0; }
  waitingIn(g: FinanceMenuGroup): number { return g.items.reduce((s, i) => s + this.waitingOf(i), 0); }
  /** Asked when a page opens, and when a voucher was just put to wait. */
  private countWaiting(): void {
    const path = this.router.url.split('?')[0] + (/[?&]approval=\d+/.exec(this.router.url)?.[0] ?? '');
    if (path === this.countPath) return;
    this.countPath = path;
    this.approvals.refresh();
  }

  closeFlyout(): void { this.flyout.set(null); }

  isOpen(g: FinanceMenuGroup): boolean { return this.openGroups().has(g.id); }

  /** A click on a group in the open menu opens or closes it. */
  toggleGroup(g: FinanceMenuGroup): void {
    this.openGroups.update(s => { const n = new Set(s); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; });
  }

  soonNames(g: FinanceMenuGroup): string { return this.soonOf(g).map(i => i.label).join(', '); }

  /** Find a page: Enter opens the first page found, Esc clears the words (then closes the menu shown by Ctrl+K). */
  findKey(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      const first = this.found()[0];
      if (!first) return;
      e.preventDefault();
      this.query.set('');
      this.router.navigateByUrl(first.item.path!);
    } else if (e.key === 'Escape' && this.query()) {
      e.preventDefault();
      e.stopPropagation();
      this.query.set('');
    }
  }

  /** Ctrl+K: the open menu with the cursor in Find a page (shown over the page when the menu is collapsed; the drawer on a phone). */
  openFind(): void {
    this.flyout.set(null);
    if (this.isPhone()) this.drawerOpen.set(true);
    else if (!this.pinned()) this.peek.set(true);
    setTimeout(() => (this.host.nativeElement.querySelector('.fm-find input') as HTMLInputElement | null)?.focus());
  }

  closeMenus(): void { this.drawerOpen.set(false); this.peek.set(false); }

  /** ↑ ↓ move between the sub-menu entries, Esc closes it. */
  flyKey(e: KeyboardEvent): void {
    const items = this.flyItems();
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
      items[next]?.focus();
    }
  }

  /** Ctrl+P prints like the toolbar's Print: the page's print document in the letterhead, never the screen. */
  onPrintKey(e: KeyboardEvent): boolean {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'p') return false;
    if (pageOwnsKey(this.router.url, 'Ctrl+P')) return false;   // the page prints something of its own (the Outstanding party statement)
    e.preventDefault();
    (this.host.nativeElement.querySelector('[data-tb="print"]:not([disabled])') as HTMLButtonElement | null)?.click();
    return true;
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.themeOpen()) this.themeOpen.set(false);
    else if (this.flyout()) this.flyout.set(null);
    else if (this.drawerOpen() || this.peek()) this.closeMenus();
  }

  /** The key of a built menu entry opens it (Alt+L Ledgers). Keys the page itself uses (Alt+N, Alt+E …) are not menu keys. */
  @HostListener('document:keydown', ['$event'])
  onMenuKey(e: KeyboardEvent): void {
    if (this.onPrintKey(e)) return;   // one document keydown listener per component: Angular keeps only the last
    if (e.defaultPrevented) return;
    // the browser would count an amount, quantity or rate up or down by a step
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && isNumberBox(e.target)) { e.preventDefault(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); this.openFind(); return; }
    // F7 and the other voucher keys: open the page with a new voucher (on that page, the page itself handles the key)
    // (Ctrl+F8 Credit Note, Ctrl+F9 Debit Note: the same with Ctrl; Alt+F7 Stock Journal: with Alt)
    if (/^F\d{1,2}$/.test(e.key) && !(e.altKey && e.ctrlKey) && !e.shiftKey && !e.metaKey) {
      const name = (e.ctrlKey ? 'Ctrl+' : e.altKey ? 'Alt+' : '') + e.key;
      const f = this.menu.flatMap(g => g.items).find(i => i.path && i.key === name && this.visible(i));
      if (!f || this.router.url.split(/[?#]/, 1)[0] === f.path || pageOwnsKey(this.router.url, name)) return;
      e.preventDefault();
      this.router.navigateByUrl(f.path + '?open=new');
      return;
    }
    // Ctrl+R Accounts (Tally's key), never the browser's reload
    if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.length === 1) {
      const item = this.menu.flatMap(g => g.items).find(i => i.path && i.key === `Ctrl+${e.key.toUpperCase()}` && this.visible(i));
      if (!item || pageOwnsKey(this.router.url, `Ctrl+${e.key.toUpperCase()}`)) return;
      e.preventDefault();
      this.router.navigateByUrl(item.path!);
      return;
    }
    if (!e.altKey || e.ctrlKey || e.key.length !== 1) return;
    const key = `Alt+${e.key.toUpperCase()}`;
    if (pageOwnsKey(this.router.url, key)) return;
    const item = this.menu.flatMap(g => g.items).find(i => i.path && i.key === key);
    if (!item) return;
    e.preventDefault();
    this.router.navigateByUrl(item.path!);
  }

  /** A click outside the menu closes the sub-menu. */
  @HostListener('document:click', ['$event'])
  onDocClick(e: MouseEvent): void {
    if (this.themeOpen() && !(e.target as HTMLElement | null)?.closest?.('.tp, .ri.theme, .fb2.theme')) this.themeOpen.set(false);
    if (!this.flyout() && !this.peek()) return;
    const side = this.host.nativeElement.querySelector('.fin-side');
    if (side && !side.contains(e.target as Node) && !(e.target as HTMLElement | null)?.closest?.('.tp')) { this.flyout.set(null); this.peek.set(false); }
  }

  private flyItems(): HTMLElement[] {
    return Array.from(this.host.nativeElement.querySelectorAll('.fly a.fi')) as HTMLElement[];
  }

  private focusChosen(): void {
    (this.host.nativeElement.querySelector('.tp-op.on') as HTMLElement | null)?.focus();
  }

  private useTheme(t: FinanceTheme): void {
    this.theme.set(t);
    this.applyTheme(t);
    try { localStorage.setItem(FINANCE_THEME_KEY, t); } catch { /* private mode */ }
  }

  private applyTheme(t: FinanceTheme): void {
    this.doc.documentElement?.setAttribute(FINANCE_THEME_ATTR, t);
  }

  private readTheme(): FinanceTheme {
    try { return financeTheme(localStorage.getItem(FINANCE_THEME_KEY)); } catch { return financeTheme(null); }
  }

  private readPinned(): boolean {
    try { return localStorage.getItem(FINANCE_PIN_KEY) === '1'; } catch { return false; }
  }

  private isPhone(): boolean {
    return typeof window !== 'undefined' && window.innerWidth <= 768;
  }
}
