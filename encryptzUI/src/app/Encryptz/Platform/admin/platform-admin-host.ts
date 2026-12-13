import { Component, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { PlatformAdminComponent } from '../../components/platform-admin-component/platform-admin-component';
import { PlatformNavService } from '../../Services/platform-nav-service';
import { isSection } from './console-platform-admin';

/**
 * /platform/admin?section=…: the old Platform Admin screen inside the console. The console's
 * sidebar links set ?section=; this keeps the screen's open section in step with it. The
 * route's providers (CONSOLE_PLATFORM_ADMIN_PROVIDERS) point the screen at api/sa/admin.
 */
@Component({
  selector: 'app-platform-admin-host',
  standalone: true,
  imports: [PlatformAdminComponent],
  template: `<app-platform-admin-component />`,
  styles: [`:host { display: block; }`],
})
export class PlatformAdminHostComponent {
  constructor() {
    const nav = inject(PlatformNavService);
    const router = inject(Router);
    inject(ActivatedRoute).queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      const section = params.get('section');
      // Branches moved to the tenant page: an old link opens Tenants
      if (section === 'locations') {
        void router.navigate(['/platform/admin'], { queryParams: { section: 'companies' }, replaceUrl: true });
        return;
      }
      if (isSection(section) && section !== nav.tab()) nav.tab.set(section);
    });
  }
}
