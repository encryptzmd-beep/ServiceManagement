import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PlatformSessionService } from '../platform-session';
import { PLATFORM_NAV, groupNav } from '../shell/platform-shell';

/** The first page of the console. Tenants, plans and the dashboard arrive in the next phases. */
@Component({
  selector: 'app-platform-home',
  standalone: true,
  imports: [RouterLink],
  template: `
    <section class="ph">
      <header class="ph-head">
        <h1>Hello, {{ firstName() }}</h1>
        <p>Tenants, their databases, the catalogue and the platform settings. Plans and the subscription dashboard come next.</p>
      </header>

      @for (g of groups(); track g.name) {
      <h2 class="ph-group">{{ g.name }}</h2>
      <div class="ph-grid">
        @for (item of g.items; track item.key) {
          <a class="ph-card" [routerLink]="item.path" [queryParams]="item.section ? { section: item.section } : null">
            <span class="ph-icon"><span class="material-icons" aria-hidden="true">{{ item.icon }}</span></span>
            <span class="ph-text">
              <strong>{{ item.label }}</strong>
              <span>{{ item.about }}</span>
            </span>
            <span class="material-icons ph-go" aria-hidden="true">chevron_right</span>
          </a>
        }
      </div>
      }
    </section>
  `,
  styles: [`
    @use '../console' as c;
    :host { display: block; }
    .ph { max-width: 1000px; color: c.$ink; }
    .ph-head { @include c.page-head; display: block; p { max-width: 640px; } }
    .ph-group { margin: 22px 0 10px; font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: c.$faint; }
    .ph-head + .ph-group { margin-top: 4px; }
    .ph-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 14px; }
    .ph-card {
      @include c.card;
      display: flex; align-items: center; gap: 14px; padding: 16px 16px 16px 18px;
      color: c.$ink;
      transition: border-color 0.15s, box-shadow 0.15s;
      &:hover { border-color: #c7d4e3; box-shadow: 0 4px 14px rgba(15, 40, 90, 0.07); .ph-go { color: c.$navy; } }
      &:focus-visible { outline: 2px solid c.$navy; outline-offset: 2px; }
    }
    .ph-icon {
      flex: none; width: 42px; height: 42px; display: grid; place-items: center;
      border-radius: 10px; background: c.$tint; color: c.$navy;
      .material-icons { font-size: 22px; }
    }
    .ph-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px;
      strong { font-size: 14.5px; font-weight: 600; }
      span { font-size: 12.5px; color: c.$muted; line-height: 1.45; }
    }
    .ph-go { flex: none; font-size: 20px; color: c.$faint; transition: color 0.15s; }
  `],
})
export class PlatformHomeComponent {
  private session = inject(PlatformSessionService);

  readonly firstName = computed(() => (this.session.me()?.fullName ?? '').split(/\s+/)[0] || 'there');
  /** What the user may open, under the sidebar's headings. */
  readonly groups = computed(() => {
    this.session.me();
    return groupNav(PLATFORM_NAV.filter(n => !n.exact && (n.permission === null || this.session.has(n.permission))));
  });
}
