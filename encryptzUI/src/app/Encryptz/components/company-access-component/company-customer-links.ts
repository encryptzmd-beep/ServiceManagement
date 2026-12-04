import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { apiErrorMessage } from '../../Auth/api-error';
import { DialogService } from '../../Services/dialog-service';
import { CompanyAccessApi } from './company-access';

/** The two links a company hands its customers, both carrying the company's random code. */
export function customerLinks(origin: string, code: string) {
  const c = encodeURIComponent(code);
  return [
    { key: 'complaint', label: 'Quick complaint', hint: 'A customer reports a fault without signing in.', url: `${origin}/customer/public-complaint?c=${c}` },
    { key: 'portal', label: 'Customer portal', hint: 'A customer signs in or registers to follow their complaints.', url: `${origin}/customer/login?c=${c}` },
  ];
}

/**
 * Admin > Customer Links: the company's quick complaint and customer portal links. They carry a random
 * code, so no link can be changed into another company's. A new code stops the old links at once.
 */
@Component({
  selector: 'app-company-customer-links',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ps-card">
      <header>
        <h2>Customer links</h2>
        <p>Send these to your customers by SMS, WhatsApp or e-mail. They open for this company only.</p>
      </header>

      @if (loading()) {
        <div class="ps-state">Loading the links...</div>
      } @else if (error()) {
        <div class="ps-state" role="alert">{{ error() }}</div>
      } @else {
        <div class="cl-list">
          @for (link of links(); track link.key) {
            <div class="cl-row">
              <div class="cl-text">
                <span class="ps-label">{{ link.label }}</span>
                <small>{{ link.hint }}</small>
              </div>
              <div class="cl-copy">
                <input class="ps-input cl-url" [value]="link.url" readonly [attr.aria-label]="link.label + ' link'" (focus)="select($event)" />
                <div class="cl-actions">
                  <button type="button" class="ps-btn" (click)="copy(link.key, link.url)">
                    <span class="material-icons" aria-hidden="true">{{ copied() === link.key ? 'check' : 'content_copy' }}</span>
                    {{ copied() === link.key ? 'Copied' : 'Copy' }}
                  </button>
                  <a class="ps-btn cl-open" [href]="link.url" target="_blank" rel="noopener">
                    <span class="material-icons" aria-hidden="true">open_in_new</span> Open
                  </a>
                </div>
              </div>
            </div>
          }
        </div>

        @if (manage()) {
          <div class="cl-renew">
            <p>A link sent to the wrong person? Make new links: the old ones stop working at once.</p>
            <button type="button" class="ps-btn danger" [disabled]="busy()" (click)="renew()">Make new links</button>
          </div>
        }
      }
    </section>
  `,
  styleUrl: './company-print-settings.scss',
  styles: [`
    .cl-list { display: flex; flex-direction: column; gap: 16px; }
    .cl-row { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .cl-text { display: flex; flex-direction: column; gap: 2px; min-width: 0;
      small { font-size: 11.5px; color: var(--fx-text-secondary, #5a6a7e); } }
    .cl-copy { display: flex; gap: 8px; min-width: 0; }
    .cl-url { flex: 1; min-width: 0; font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; background: #f8fafc; }
    .cl-actions { display: flex; gap: 8px; flex: none; }
    .cl-actions .ps-btn { min-height: 38px; flex: none; }
    .cl-open { text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
    .cl-renew { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; margin-top: 18px; padding-top: 14px;
      border-top: 1px solid var(--fx-border, #e2e8f0);
      p { flex: 1 1 240px; margin: 0; font-size: 12.5px; color: var(--fx-text-secondary, #5a6a7e); } }
    @media (max-width: 640px) {
      .cl-copy { flex-direction: column; }
      .cl-actions .ps-btn { flex: 1; justify-content: center; min-height: 44px; }
      .cl-renew .ps-btn { width: 100%; min-height: 44px; }
    }
  `],
})
export class CompanyCustomerLinksComponent implements OnInit {
  private api = inject(CompanyAccessApi);
  private dialog = inject(DialogService);
  private destroyRef = inject(DestroyRef);

  /** Admin > Customer Links (true) may make new links; the header's view for every user (false) only shows them. */
  manage = input(true);
  loading = signal(true);
  busy = signal(false);
  error = signal('');
  copied = signal('');
  private code = signal('');
  readonly links = computed(() => this.code() ? customerLinks(window.location.origin, this.code()) : []);
  private copiedTimer?: ReturnType<typeof setTimeout>;

  ngOnInit(): void {
    this.api.customerLinks().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.loading.set(false);
        if (res.success && res.data?.code) this.code.set(res.data.code);
        else this.error.set(res.message || 'The links could not be read');
      },
      error: err => { this.loading.set(false); this.error.set(apiErrorMessage(err, 'The links could not be read')); },
    });
  }

  select(event: FocusEvent): void { (event.target as HTMLInputElement).select(); }

  async copy(key: string, url: string): Promise<void> {
    try { await navigator.clipboard.writeText(url); }
    catch { this.dialog.alert('Copy did not work here. Select the link and copy it.'); return; }
    this.copied.set(key);
    clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.copied.set(''), 2000);
  }

  async renew(): Promise<void> {
    const ok = await this.dialog.confirm({
      message: 'Make new links? The links you have sent to customers stop working, and you will need to send the new ones.',
      kind: 'danger', okText: 'Make new links',
    });
    if (!ok) return;
    this.busy.set(true);
    this.api.renewCustomerLinks().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.busy.set(false);
        if (res.success && res.data?.code) { this.code.set(res.data.code); this.dialog.alert(res.message || 'New links made.'); }
        else this.dialog.alert({ message: res.message || 'The links could not be made', kind: 'danger' });
      },
      error: err => { this.busy.set(false); this.dialog.alert({ message: apiErrorMessage(err, 'The links could not be made'), kind: 'danger' }); },
    });
  }
}
