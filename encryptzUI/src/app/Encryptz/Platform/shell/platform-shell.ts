import { Component, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpComponent } from '../step-up/platform-step-up';

interface NavItem {
  path: string;
  label: string;
  icon: string;
  /** null: every platform user */
  permission: string | null;
  exact?: boolean;
}

/** Sections of the console; later phases add tenants, plans, partners and the rest here. */
export const PLATFORM_NAV: NavItem[] = [
  { path: '/platform', label: 'Overview', icon: 'space_dashboard', permission: null, exact: true },
  { path: '/platform/users', label: 'Platform users', icon: 'manage_accounts', permission: 'platformusers.manage' },
  { path: '/platform/audit', label: 'Audit log', icon: 'history', permission: 'audit.view' },
  { path: '/platform/account', label: 'My account', icon: 'person', permission: null },
];

/**
 * The frame of the platform console: the sections the user may open, the signed-in user and
 * sign-out. On a phone the sections fold into a menu. Holds the step-up dialog.
 */
@Component({
  selector: 'app-platform-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, PlatformStepUpComponent],
  templateUrl: './platform-shell.html',
  styleUrl: './platform-shell.scss',
})
export class PlatformShellComponent {
  readonly session = inject(PlatformSessionService);
  private router = inject(Router);

  menuOpen = signal(false);
  signingOut = signal(false);

  readonly nav = computed(() => {
    this.session.me();   // re-evaluate when the user changes
    return PLATFORM_NAV.filter(n => n.permission === null || this.session.has(n.permission));
  });

  readonly initials = computed(() => (this.session.me()?.fullName ?? '')
    .split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join(''));

  constructor() {
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe(() => this.menuOpen.set(false));
  }

  signOut(): void {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    this.session.logout().subscribe({
      complete: () => {
        this.signingOut.set(false);
        this.router.navigate(['/platform/login']);
      },
    });
  }
}
