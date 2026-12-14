import { ChangeDetectionStrategy, Component, Injector, OnInit, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { concatMap, finalize, from, map, takeWhile } from 'rxjs';
import { PlatformConsoleApi, apiMessage } from '../../Platform/platform-api';
import { PLATFORM_ADMIN_CONTEXT } from '../../Services/platform-admin-context';
import { PlatformService, PlatformSetting } from '../../Services/platform-service';

type Key = 'RazorpayMode' | 'RazorpayKeyId' | 'RazorpayKeySecret' | 'RazorpayWebhookSecret';
export const RAZORPAY_KEYS: Key[] = ['RazorpayMode', 'RazorpayKeyId', 'RazorpayKeySecret', 'RazorpayWebhookSecret'];

/**
 * The Razorpay card of Platform settings (MainDB 85, mock razorpay-onboarding.html C2). One Save for
 * the four settings: switching off goes first, switching on goes last, so the API checks the new keys.
 * A secret is sent only when it was typed: the page never holds a saved one.
 */
@Component({
  selector: 'app-online-payment-settings',
  standalone: true,
  imports: [FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (mode() === 'Off') {
      <p class="op-note"><b>Off.</b> @if (seller()) { Customers start free and pay later, as before. } @else {
        Fill in the seller details (name, GSTIN, address) first: every payment makes a GST invoice.
        @if (console) { <a routerLink="/platform/invoices" [queryParams]="{ seller: 1 }">Seller details</a> } }</p>
    }
    <form (ngSubmit)="save()" novalidate>
      <label>Online payments
        <select name="mode" [(ngModel)]="draft().RazorpayMode">
          <option value="Off">Off</option><option value="Test">Test</option><option value="Live">Live</option>
        </select>
        <small>Test takes no real money. Sign-up shows Pay now only when this is Live.</small></label>
      <label>Key ID<input name="keyId" autocomplete="off" placeholder="rzp_test_…" [(ngModel)]="draft().RazorpayKeyId" /></label>
      <label>Key secret<input name="keySecret" type="password" autocomplete="new-password" [placeholder]="hint('RazorpayKeySecret')" [(ngModel)]="draft().RazorpayKeySecret" />
        <small>Saved encrypted. Never shown again.</small></label>
      <label>Webhook secret<input name="hookSecret" type="password" autocomplete="new-password" [placeholder]="hint('RazorpayWebhookSecret')" [(ngModel)]="draft().RazorpayWebhookSecret" />
        <small>The same text as in the Razorpay dashboard.</small></label>
      <div class="op-hook"><b>Webhook address for the Razorpay dashboard</b><p>{{ hook() }}</p>
        <button class="op-btn sm" type="button" (click)="copy()">{{ copied() ? 'Copied' : 'Copy' }}</button></div>
      @if (message(); as m) { <p class="op-msg" [class.bad]="!m.ok" role="status">{{ m.text }}</p> }
      <div class="op-foot">
        @if (console) { <button class="op-btn" type="button" (click)="check()" [disabled]="busy()">Check the connection</button> }
        <button class="op-btn red" type="submit" [disabled]="busy()">{{ busy() ? 'Please wait…' : 'Save' }}</button>
      </div>
    </form>
  `,
  styles: [`
    :host { display: block; padding: 14px 16px 16px; color: #0f1b3d; }
    .op-note { margin: 0 0 14px; padding: 11px 14px; border-radius: 8px; border: 1px solid #f3d19c; background: #fef6e7; color: #7a4a06; font-size: 13.5px; a { color: #1b4a7a; font-weight: 600; } }
    form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 16px; }
    label { font-size: 13px; font-weight: 600; min-width: 0; }
    input, select { display: block; width: 100%; height: 40px; margin-top: 5px; padding: 0 11px; border: 1px solid #cfd8e3; border-radius: 8px; background: #fff; color: inherit; font: inherit; font-size: 14px; font-weight: 400; }
    input:focus, select:focus { outline: 2px solid #1b4a7a; outline-offset: -1px; }
    small { display: block; margin-top: 4px; color: #5c6b82; font-size: 12.5px; font-weight: 400; }
    .op-hook { grid-column: 1 / -1; padding: 14px 16px; border: 1px solid #cfd8e3; border-radius: 8px; font-size: 13.5px; p { margin: 6px 0 10px; overflow-wrap: anywhere; } }
    .op-msg { grid-column: 1 / -1; margin: 0; font-size: 13.5px; font-weight: 600; color: #067647; } .op-msg.bad { color: #b42318; }
    .op-foot { grid-column: 1 / -1; display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .op-btn { height: 40px; padding: 0 18px; border: 1px solid #cfd8e3; border-radius: 8px; background: #fff; color: #1b4a7a; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
    .op-btn.sm { height: 32px; padding: 0 14px; font-size: 13px; }
    .op-btn.red { margin-left: auto; background: #d42b2b; border-color: #d42b2b; color: #fff; } .op-btn:disabled { opacity: .6; cursor: default; }
    .op-btn:focus-visible { outline: 2px solid #1b4a7a; outline-offset: 2px; }
    @media (max-width: 700px) { form { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class OnlinePaymentSettingsComponent implements OnInit {
  private api = inject(PlatformService);
  private injector = inject(Injector);
  readonly console = inject(PLATFORM_ADMIN_CONTEXT).console;
  readonly items = input.required<PlatformSetting[]>();
  readonly publicUrl = input('');
  /** Something was saved: the screen reads the settings again. */
  readonly saved = output<void>();

  private stored = (k: Key) => this.items().find(s => s.settingKey === k)?.settingValue ?? '';
  readonly mode = computed(() => this.stored('RazorpayMode') || 'Off');
  readonly draft = linkedSignal<Record<Key, string>>(() => ({ RazorpayMode: this.mode(), RazorpayKeyId: this.stored('RazorpayKeyId'), RazorpayKeySecret: '', RazorpayWebhookSecret: '' }));
  readonly hook = computed(() => `${(this.publicUrl() || location.origin).replace(/\/+$/, '')}/api/payments/razorpay/webhook`);
  seller = signal(true);
  busy = signal(false);
  copied = signal(false);
  message = signal<{ text: string; ok: boolean } | null>(null);

  ngOnInit(): void {
    if (this.console) this.injector.get(PlatformConsoleApi).paymentReady().subscribe({ next: r => this.seller.set(!!r.data?.seller), error: () => { /* the note stays short */ } });
  }

  hint(k: Key): string { return this.stored(k) ? 'Saved. Type a new one to change it' : 'Not set'; }

  save(): void {
    if (this.busy()) return;
    const d = this.draft();
    const changed = RAZORPAY_KEYS.filter(k => k.endsWith('Secret') ? d[k].trim() : d[k].trim() !== (k === 'RazorpayMode' ? this.mode() : this.stored(k)));
    if (changed.length === 0) { this.message.set({ text: 'Nothing changed.', ok: true }); return; }
    const order = d.RazorpayMode === 'Off' ? changed : [...changed.filter(k => k !== 'RazorpayMode'), ...changed.filter(k => k === 'RazorpayMode')];
    this.busy.set(true);
    let bad = '', done = 0;
    from(order).pipe(
      concatMap(k => this.api.saveSetting(k, d[k].trim()).pipe(map(r => ({ k, r })))),
      takeWhile(x => x.r.success, true),
      finalize(() => {
        this.busy.set(false);
        this.message.set(bad ? { text: bad, ok: false } : { text: 'Saved.', ok: true });
        if (done > 0) this.saved.emit();
      }),
    ).subscribe({ next: x => { if (x.r.success) done++; else bad = x.r.message || 'Could not save.'; }, error: err => { bad = apiMessage(err, 'Could not save.'); } });
  }

  check(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.injector.get(PlatformConsoleApi).checkRazorpay().pipe(finalize(() => this.busy.set(false))).subscribe({
      next: r => this.message.set({ text: r.message || 'Razorpay did not answer.', ok: r.success }),
      error: err => this.message.set({ text: apiMessage(err, 'Could not check.'), ok: false }),
    });
  }

  async copy(): Promise<void> {
    try { await navigator.clipboard.writeText(this.hook()); this.copied.set(true); } catch { /* the address can be selected */ }
  }
}
