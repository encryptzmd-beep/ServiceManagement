import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PlatformSessionService } from '../platform-session';
import { PlatformAlert, PlatformConsoleApi, PlatformNotification } from '../platform-api';
import { alertIcon, alertLink, bellAlerts } from '../health/health-helpers';
import { notifyIcon, timeAgo } from './notify-helpers';
import { PlatformStepUpComponent } from '../step-up/platform-step-up';
import { PlatformTab } from '../../Services/platform-nav-service';
import { SECTION_PERMISSION } from '../admin/console-platform-admin';

export interface NavItem {
  /** Unique: the path, plus the section of the old Platform Admin screen */
  key: string;
  path: string;
  /** ?section= of /platform/admin (the old Platform Admin screen) */
  section?: string;
  label: string;
  icon: string;
  /** null: every platform user */
  permission: string | null;
  /** Heading the item is listed under; empty = at the top */
  group: string;
  /** One line about it, on the overview */
  about?: string;
  exact?: boolean;
}

const admin = (section: PlatformTab, label: string, icon: string, group: string, about: string): NavItem => ({
  key: '/platform/admin?' + section, path: '/platform/admin', section, label, icon,
  permission: SECTION_PERMISSION[section], group, about,
});

/** Sections of the console, in the order of the sidebar. Later phases add the rest here. */
export const PLATFORM_NAV: NavItem[] = [
  { key: '/platform', path: '/platform', label: 'Overview', icon: 'space_dashboard', permission: null, group: '', exact: true },

  admin('companies', 'Tenants', 'apartment', 'Tenants', 'Every company on the platform and its database set-up.'),
  // Branch access and Module access (admin sections branchAccess, access) are off the menu since
  // 2026-12-13: the tenant page covers the company. The screens still open from their address.
  { key: '/platform/tenants', path: '/platform/tenants', label: 'Subscriptions', icon: 'card_membership', permission: 'tenants.view', group: 'Tenants',
    about: "Each tenant's plans, users and partner; create a tenant." },
  { key: '/platform/tenant-health', path: '/platform/tenant-health', label: 'Tenant health', icon: 'health_and_safety', permission: 'tenants.view', group: 'Tenants',
    about: 'Last activity and use of each tenant, and the tenants at risk of leaving.' },
  { key: '/platform/support', path: '/platform/support', label: 'Support tickets', icon: 'support_agent', permission: 'support.tickets', group: 'Tenants',
    about: 'Help requests of the companies: reply, add notes, assign and resolve.' },

  // 2026-12-13: Dashboard and Payments and invoices are off the sidebar; the screens still open at
  // /platform/dashboard and /platform/invoices (the payment page links to the seller details there).
  { key: '/platform/upgrade-requests', path: '/platform/upgrade-requests', label: 'Upgrade requests', icon: 'upgrade', permission: 'tenants.view', group: 'Billing',
    about: 'Tenant administrators asking for another plan or more users.' },
  { key: '/platform/online-payments', path: '/platform/online-payments', label: 'Online payments', icon: 'payments', permission: 'invoices.view', group: 'Billing',
    about: 'Every Razorpay payment, matched with its tenant and invoice.' },

  { key: '/platform/reports/tickets', path: '/platform/reports/tickets', label: 'Ticket report', icon: 'assessment', permission: 'support.tickets', group: 'Reports',
    about: 'Support tickets by tenant, agent, application, status or sales partner; Excel, PDF and print.' },
  { key: '/platform/reports/onboarding', path: '/platform/reports/onboarding', label: 'Onboarding report', icon: 'trending_up', permission: 'tenants.view', group: 'Reports',
    about: 'New tenants by sales partner, day, month, quarter or year, with their state today.' },
  { key: '/platform/reports/sms', path: '/platform/reports/sms', label: 'SMS log', icon: 'sms', permission: 'settings.manage', group: 'Reports',
    about: 'Every SMS code the platform sends, by tenant, type, day or month.' },

  admin('applications', 'Applications', 'widgets', 'Catalogue', 'The catalogue of applications companies can use.'),
  admin('menus', 'Menus', 'menu_book', 'Catalogue', 'The menu tree of the company application.'),
  { key: '/platform/features', path: '/platform/features', label: 'Features', icon: 'toggle_on', permission: 'plans.manage', group: 'Catalogue',
    about: 'The features of each application, ticked against the tiers.' },
  { key: '/platform/plans', path: '/platform/plans', label: 'Plans and prices', icon: 'sell', permission: 'plans.manage', group: 'Catalogue',
    about: 'The plans of each application, their features and prices, and the price of an extra user.' },
  { key: '/platform/hsn', path: '/platform/hsn', label: 'HSN / SAC', icon: 'qr_code_2', permission: 'hsn.manage', group: 'Catalogue',
    about: 'GST codes and rates every tenant on the standard list uses; rate changes by date; verify the seeded rates.' },
  { key: '/platform/partners', path: '/platform/partners', label: 'Sales partners', icon: 'handshake', permission: 'partners.manage', group: 'Catalogue',
    about: 'Partners who bring companies, and their sign-up links.' },

  admin('verification', 'Verification', 'verified', 'Content', 'Certificates, job postings and people waiting to be checked.'),
  admin('loginAds', 'Login ads', 'view_carousel', 'Content', 'The slides of the sign-in and register pages.'),

  { key: '/platform/scripts', path: '/platform/scripts', label: 'Database scripts', icon: 'integration_instructions', permission: 'scripts.view', group: 'Databases',
    about: 'Changes to the company databases: test on a test database, publish, run on the companies.' },
  { key: '/platform/db-maintenance', path: '/platform/db-maintenance', label: 'DB maintenance', icon: 'dns', permission: 'scripts.run', group: 'Databases',
    about: 'Bring every company database up to date in one go, the log of every script run, and tools for one database.' },
  { key: '/platform/maintenance', path: '/platform/maintenance', label: 'Maintenance mode', icon: 'engineering', permission: 'settings.manage', group: 'Databases',
    about: 'Pause saving for every tenant, or chosen ones, while the system is worked on.' },
  { key: '/platform/backups', path: '/platform/backups', label: 'Backups', icon: 'backup', permission: 'settings.manage', group: 'Databases',
    about: 'Daily backups of every company database, the backups of deleted tenants, and where backups go.' },

  { key: '/platform/broadcasts', path: '/platform/broadcasts', label: 'Broadcasts', icon: 'campaign', permission: 'broadcasts.send', group: 'Notices',
    about: 'Messages to many users at once: in their bell, and as a banner on the company pages.' },
  { key: '/platform/ads', path: '/platform/ads', label: 'Ads', icon: 'ad_units', permission: 'ads.manage', group: 'Notices',
    about: 'The ads page shown to tenants on a free plan with ads.' },

  admin('servers', 'Database servers', 'dns', 'Platform', 'The SQL servers new company databases are created on.'),
  admin('settings', 'Settings', 'tune', 'Platform', 'Mail, links, limits and credits of the whole platform.'),
  // 2026-12-13: Feature flags is off the sidebar (no feature uses a flag yet); the page still opens at /platform/flags.
  { key: '/platform/health', path: '/platform/health', label: 'Errors and alerts', icon: 'monitor_heart', permission: 'health.view', group: 'Platform',
    about: 'Failing and slow requests by tenant and endpoint, and the alerts that need attention.' },
  { key: '/platform/users', path: '/platform/users', label: 'Platform users', icon: 'manage_accounts', permission: 'platformusers.manage', group: 'Platform',
    about: 'Add platform staff, choose what each one may do, and send invitations.' },
  { key: '/platform/audit', path: '/platform/audit', label: 'Audit log', icon: 'history', permission: 'audit.view', group: 'Platform',
    about: 'Every change made on the platform: who, what and when.' },

  { key: '/platform/docs', path: '/platform/docs', label: 'Documentation', icon: 'menu_book', permission: null, group: 'Help',
    about: 'How the system works, step by step, and every table of the databases.' },

  { key: '/platform/account', path: '/platform/account', label: 'My account', icon: 'person', permission: null, group: 'Account',
    about: 'Your details and your password.' },
];

/** Items under their headings, in order (consecutive items of one group form one heading). */
export function groupNav(items: NavItem[]): { name: string; items: NavItem[] }[] {
  const out: { name: string; items: NavItem[] }[] = [];
  for (const item of items) {
    const last = out[out.length - 1];
    if (last && last.name === item.group) last.items.push(item);
    else out.push({ name: item.group, items: [item] });
  }
  return out;
}

/** A tenant's page opened from the Tenants list (/platform/tenants/5?from=tenants): it belongs to Tenants. */
export function openedFromTenants(url: string): boolean {
  return /^\/platform\/tenants\/\d+(\/|\?|$)/.test(url) && /[?&]from=tenants(&|#|$)/.test(url);
}

/** Exact match for a section link (its ?section= counts); a plain page also matches its sub-pages. */
const SECTION_ACTIVE = { paths: 'exact', queryParams: 'exact', matrixParams: 'ignored', fragment: 'ignored' } as const;
const PAGE_ACTIVE = { paths: 'subset', queryParams: 'ignored', matrixParams: 'ignored', fragment: 'ignored' } as const;
const PAGE_EXACT = { paths: 'exact', queryParams: 'ignored', matrixParams: 'ignored', fragment: 'ignored' } as const;

/**
 * The frame of the platform console: the sections the user may open, the signed-in user and
 * sign-out. On a phone the sections fold into a menu. Holds the step-up dialog.
 */
@Component({
  selector: 'app-platform-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, PlatformStepUpComponent],
  templateUrl: './platform-shell.html',
  styleUrl: './platform-shell.scss',
})
export class PlatformShellComponent {
  readonly session = inject(PlatformSessionService);
  private router = inject(Router);

  menuOpen = signal(false);
  signingOut = signal(false);
  private api = inject(PlatformConsoleApi);
  /** Open alerts the user has not seen (health.view only); read on every page and every minute. */
  readonly alerts = signal<{ unread: number; critical: number }>({ unread: 0, critical: 0 });
  readonly canSeeAlerts = computed(() => { this.session.me(); return this.session.has('health.view'); });
  /** Support tickets with a customer message nobody has read (support.tickets only); read with the alerts. */
  readonly supportUnread = signal(0);
  readonly canSeeSupport = computed(() => { this.session.me(); return this.session.has('support.tickets'); });
  /** The headset list: this user's latest support notifications (MainDB 77), and whether it is open. */
  readonly notes = signal<PlatformNotification[]>([]);
  readonly notesUnread = signal(0);
  readonly notesOpen = signal(false);
  /** The bell list (2026-12-13): the open alerts, critical first, and whether it is open. */
  readonly bellOpen = signal(false);
  readonly bellList = signal<PlatformAlert[]>([]);
  readonly alertIcon = alertIcon;
  readonly notifyIcon = notifyIcon;
  readonly timeAgo = timeAgo;

  readonly nav = computed(() => {
    this.session.me();   // re-evaluate when the user changes
    return PLATFORM_NAV.filter(n => n.permission === null || this.session.has(n.permission));
  });

  /** The items the user may open, under their headings. */
  readonly groups = computed(() => groupNav(this.nav()));

  activeOptions(item: NavItem) {
    return item.section ? SECTION_ACTIVE : item.exact ? PAGE_EXACT : PAGE_ACTIVE;
  }

  /** The page shown now; read on every navigation so the highlighted item follows it. */
  readonly url = signal(this.router.url);

  /**
   * Whether the item is the page shown now. A tenant opened from the Tenants list
   * (/platform/tenants/5?from=tenants) belongs to Tenants, not to Subscriptions.
   */
  isOn(item: NavItem): boolean {
    const url = this.url();
    if (openedFromTenants(url)) return item.section === 'companies';
    const tree = this.router.createUrlTree([item.path], item.section ? { queryParams: { section: item.section } } : {});
    return this.router.isActive(tree, this.activeOptions(item));
  }

  readonly initials = computed(() => (this.session.me()?.fullName ?? '')
    .split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join(''));

  constructor() {
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe(() => { this.url.set(this.router.url); this.menuOpen.set(false); this.notesOpen.set(false); this.bellOpen.set(false); this.readAlerts(); });
    const timer = setInterval(() => this.readAlerts(), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    effect(() => { if (this.canSeeAlerts() || this.canSeeSupport()) this.readAlerts(); });
  }

  readAlerts(): void {
    if (this.canSeeSupport()) {
      this.api.supportUnread().subscribe({
        next: res => { if (res.success && res.data) this.supportUnread.set(res.data.unread); },
        error: () => { /* the badge just stays as it is */ },
      });
      this.readNotes();
    }
    if (!this.canSeeAlerts()) return;
    this.api.unreadAlerts().subscribe({
      next: res => { if (res.success && res.data) this.alerts.set({ unread: res.data.unread, critical: res.data.critical ?? 0 }); },
      error: () => { /* the badge just stays as it is */ },
    });
  }

  readNotes(): void {
    this.api.notifications().subscribe({
      next: res => { if (res.success && res.data) { this.notes.set(res.data.items ?? []); this.notesUnread.set(res.data.unread); } },
      error: () => { /* the list just stays as it is */ },
    });
  }

  toggleBell(): void {
    const open = !this.bellOpen();
    this.bellOpen.set(open);
    if (!open) return;
    this.notesOpen.set(false);
    this.api.alerts(false).subscribe({
      next: res => { if (res.success) this.bellList.set(bellAlerts(res.data ?? [])); },
      error: () => { /* the list just stays as it is */ },
    });
  }

  /** Marks the alert seen and opens its page (or Errors and alerts). */
  openAlert(a: PlatformAlert): void {
    if (!a.isRead) {
      this.bellList.update(l => l.map(x => x.alertId === a.alertId ? { ...x, isRead: true } : x));
      this.api.markAlertsRead(a.alertId).subscribe({ next: () => this.readAlerts(), error: () => { /* read again on the next minute */ } });
    }
    this.bellOpen.set(false);
    this.router.navigateByUrl(alertLink(a.link) ?? '/platform/health');
  }

  seeAllAlerts(): void {
    this.bellList.update(l => l.map(x => ({ ...x, isRead: true })));
    this.alerts.update(a => ({ ...a, unread: 0 }));
    this.api.markAlertsRead(null).subscribe({ next: () => this.readAlerts(), error: () => { /* read again on the next minute */ } });
  }

  toggleNotes(): void {
    const open = !this.notesOpen();
    this.notesOpen.set(open);
    if (open) this.bellOpen.set(false);
    if (open) this.readNotes();
  }

  /** Marks one notification read (or all, without one) and keeps the list in step at once. */
  markRead(n?: PlatformNotification): void {
    if (n && n.isRead) return;
    this.notes.update(list => list.map(x => (!n || x.notificationId === n.notificationId) ? { ...x, isRead: true } : x));
    this.notesUnread.set(n ? Math.max(0, this.notesUnread() - 1) : 0);
    this.api.notificationsRead(n?.notificationId).subscribe({
      next: res => { if (res.success && typeof res.data === 'number') this.notesUnread.set(res.data); },
      error: () => { /* read again on the next minute */ },
    });
  }

  openNote(n: PlatformNotification): void {
    this.markRead(n);
    this.notesOpen.set(false);
    this.router.navigateByUrl(n.link || '/platform/support');
  }

  /** The badge on the headset: the support notifications this user has not read. */
  readonly headsetCount = computed(() => this.notesUnread());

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
