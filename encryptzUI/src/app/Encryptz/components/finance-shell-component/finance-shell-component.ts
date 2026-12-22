import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { FooterComponent } from '../footer-component/footer-component';
import { HeaderComponent } from '../header-component/header-component';
import { PlatformNoticesComponent } from '../platform-notices-component/platform-notices-component';
import { FinanceMe } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { FINANCE_MENU, FinanceMenuGroup, FinanceMenuItem, financeGroupOf, pageOwnsKey } from './finance-menu';

/** Remembered per browser: the full menu pinned open. */
export const FINANCE_PIN_KEY = 'ez.finance.menuPinned';

/**
 * The frame of the Finance pages: the main header and footer, and a side menu that is collapsed by default
 * (icons only). Clicking an icon opens its sub-menu beside it (the flyout); "»" pins the full menu open.
 * On a phone the menu is a drawer with every group open.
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

  readonly menu = FINANCE_MENU;
  /** The group whose sub-menu is open beside the icons (collapsed menu only). */
  readonly flyout = signal<FinanceMenuGroup | null>(null);
  readonly pinned = signal(this.readPinned());
  readonly drawerOpen = signal(false);
  readonly activeGroup = signal(financeGroupOf(this.router.url));
  /** The caller's Finance rights: a link with a right is shown only with View on it (the page and the API check again). */
  readonly me = signal<FinanceMe | null>(null);

  constructor() {
    inject(FinanceService).me().pipe(takeUntilDestroyed()).subscribe({ next: r => this.me.set(r.data ?? null), error: () => this.me.set(null) });
    this.router.events
      .pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => {
        this.activeGroup.set(financeGroupOf(this.router.url));
        this.flyout.set(null);
        this.drawerOpen.set(false);
      });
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

  closeFlyout(): void { this.flyout.set(null); }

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
    if (this.flyout()) this.flyout.set(null);
    else if (this.drawerOpen()) this.drawerOpen.set(false);
  }

  /** The key of a built menu entry opens it (Alt+L Ledgers). Keys the page itself uses (Alt+N, Alt+E …) are not menu keys. */
  @HostListener('document:keydown', ['$event'])
  onMenuKey(e: KeyboardEvent): void {
    if (this.onPrintKey(e)) return;   // one document keydown listener per component: Angular keeps only the last
    if (e.defaultPrevented) return;
    // F7 and the other voucher keys: open the page with a new voucher (on that page, the page itself handles the key)
    // (Ctrl+F8 Credit Note, Ctrl+F9 Debit Note: the same with Ctrl)
    if (/^F\d{1,2}$/.test(e.key) && !e.altKey && !e.shiftKey && !e.metaKey) {
      const name = (e.ctrlKey ? 'Ctrl+' : '') + e.key;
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
    if (!this.flyout()) return;
    const side = this.host.nativeElement.querySelector('.fin-side');
    if (side && !side.contains(e.target as Node)) this.flyout.set(null);
  }

  private flyItems(): HTMLElement[] {
    return Array.from(this.host.nativeElement.querySelectorAll('.fly a.fi')) as HTMLElement[];
  }

  private readPinned(): boolean {
    try { return localStorage.getItem(FINANCE_PIN_KEY) === '1'; } catch { return false; }
  }

  private isPhone(): boolean {
    return typeof window !== 'undefined' && window.innerWidth <= 768;
  }
}
