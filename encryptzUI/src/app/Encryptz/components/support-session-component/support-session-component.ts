import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { apiErrorMessage } from '../../Auth/api-error';
import { tabSession } from '../../Auth/tab-session';
import { CompanySupportAccessApi } from '../../Services/company-support-service';

/**
 * The tab the platform console opens for support access (/support-session#<code>, MainDB 55). The
 * one-time code is read from the address fragment (never sent to a server log), exchanged once for a
 * company session that lives in this tab only, and the tab goes on to the company's applications.
 * ?ended=1 says the session is over.
 */
@Component({
  selector: 'app-support-session',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="ss">
      <section class="ss-card">
        <span class="material-icons" aria-hidden="true">support_agent</span>
        <h1>{{ ended() ? 'Support session ended' : 'Opening the company' }}</h1>
        @if (ended()) {
          <p>The company ended the access, or it ran out. Close this tab; open the company again from the platform console if it gave new access.</p>
        } @else if (error()) {
          <p class="ss-error" role="alert">{{ error() }}</p>
        } @else {
          <p>Starting a support session…</p>
        }
      </section>
    </main>
  `,
  styles: [`
    :host { display: block; min-height: 100vh; background: #f5f7fa; }
    .ss { display: grid; place-items: center; min-height: 100vh; padding: 16px; box-sizing: border-box; }
    .ss-card { max-width: 420px; width: 100%; padding: 24px; border: 1px solid #e6eaf0; border-radius: 10px; background: #fff; text-align: center; color: #1f2937; }
    .ss-card > .material-icons { font-size: 40px; color: #1b4a7a; }
    h1 { margin: 8px 0; font-size: 18px; color: #0f2d4a; }
    p { margin: 0; font-size: 14px; color: #5a6a7e; }
    .ss-error { color: #b42318; }
  `],
})
export class SupportSessionComponent implements OnInit {
  private api = inject(CompanySupportAccessApi);
  private route = inject(ActivatedRoute);

  ended = signal(false);
  error = signal('');

  ngOnInit(): void {
    if (this.route.snapshot.queryParamMap.get('ended')) { this.ended.set(true); return; }
    const code = (window.location.hash || '').replace(/^#/, '');
    history.replaceState(null, '', window.location.pathname);   // the code leaves the address at once
    if (!code) { this.error.set('This support link is not complete. Open the company again from the platform console.'); return; }

    tabSession.beginSupport();
    this.api.startSession(code).subscribe({
      next: res => {
        if (!res.success || !res.data) { tabSession.endSupport(); this.error.set(res.message || 'The support session could not start.'); return; }
        const data = res.data;
        tabSession.setItem('encryptz_token', data.token);
        tabSession.setItem('encryptz_user', JSON.stringify(data));
        tabSession.setItem('encryptz_menus', JSON.stringify(data.menus || []));
        tabSession.setItem('selected_company_id', String(data.companyId));
        tabSession.setItem('selected_company_role', data.role);
        window.location.replace('/select-company');
      },
      error: err => { tabSession.endSupport(); this.error.set(apiErrorMessage(err, 'The support session could not start.')); },
    });
  }
}
