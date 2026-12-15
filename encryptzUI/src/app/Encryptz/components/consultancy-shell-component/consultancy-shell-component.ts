import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { DashboardStateService } from '../../Services/dashboard-state-service';
import { MessageAlertsService } from '../../Services/message-alerts-service';
import { FooterComponent } from '../footer-component/footer-component';
import { HeaderComponent } from '../header-component/header-component';
import { CONSULTANCY_REPORTS } from '../consultancy-reports-component/consultancy-insights';
import { CONSULTANCY_MENU } from '../personal-shell-component/consultancy-menu';
import { HR_MENU, HrMenuItem } from '../personal-shell-component/hr-menu';
import { hiringAppName, hiringAppOfRoute, hiringModuleKey } from '../shared/hiring-app';

/** "Our candidates" is opened from the Candidates page, so Candidates stays marked there. */
const ALSO_ACTIVE: Record<string, string> = { '/consultancy/candidates': '/consultancy/our-candidates' };

/**
 * The frame of the Job Consultancy pages (/consultancy) and of HR & Payroll (/hr): the header,
 * footer and side menu of the CRM module. The address says which application it is.
 */
import { PlatformNoticesComponent } from '../platform-notices-component/platform-notices-component';

@Component({
  selector: 'app-consultancy-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, HeaderComponent, FooterComponent, PlatformNoticesComponent],
  templateUrl: './consultancy-shell-component.html',
  styleUrls: ['../crm-shell-component/crm-shell-component.scss', './consultancy-shell-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConsultancyShellComponent {
  private router = inject(Router);
  private alerts = inject(MessageAlertsService);
  readonly dash = inject(DashboardStateService);

  private url = signal(this.path());

  /** Job Consultancy or HR & Payroll, from the route this frame was opened at (app.routes.ts). */
  readonly app = hiringAppOfRoute(inject(ActivatedRoute));
  readonly isHr = this.app === 'hr';
  readonly moduleKey = hiringModuleKey(this.app);
  readonly appName = hiringAppName(this.app);

  /** The menu, with the number of unread messages beside Messages. */
  readonly menu = computed<HrMenuItem[]>(() => (this.isHr ? HR_MENU : CONSULTANCY_MENU).map(item => ({
    ...item,
    badge: item.route?.endsWith('/messages') ? this.alerts.unread.company() : 0,
  })));

  /** The Reports group: one sub-menu per report. */
  readonly reports = CONSULTANCY_REPORTS;
  readonly reportsActive = computed(() => this.isActive('/consultancy/reports'));
  reportsOpen = signal(this.path().startsWith('/consultancy/reports'));

  constructor() {
    this.alerts.watch('company');

    // on a phone the menu is a drawer over the page: close it once a page is chosen
    this.router.events
      .pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => {
        this.url.set(this.path());
        if (this.reportsActive()) this.reportsOpen.set(true);
        if (typeof window !== 'undefined' && window.innerWidth <= 768) this.dash.closeSidebar();
      });
  }

  /** Header of the group; on the collapsed (icons only) menu it opens the menu and the group. */
  toggleReports(): void {
    if (!this.dash.sidebarOpen()) {
      this.dash.openSidebar();
      this.reportsOpen.set(true);
      return;
    }
    this.reportsOpen.update(v => !v);
  }

  isActive(route: string | undefined): boolean {
    if (!route) return false;
    const url = this.url();
    const under = (base: string) => url === base || url.startsWith(base + '/');
    return under(route) || (!!ALSO_ACTIVE[route] && under(ALSO_ACTIVE[route]));
  }

  private path(): string {
    return this.router.url.split(/[?#]/, 1)[0];
  }
}
