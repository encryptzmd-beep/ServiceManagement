import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { FooterComponent } from '../footer-component/footer-component';
import { HeaderComponent } from '../header-component/header-component';
import { PlatformNoticesComponent } from '../platform-notices-component/platform-notices-component';
import { FINANCE_MENU, FinanceMenuGroup, financeGroupOf } from './finance-menu';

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

  constructor() {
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

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.flyout()) this.flyout.set(null);
    else if (this.drawerOpen()) this.drawerOpen.set(false);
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
