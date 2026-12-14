import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subject, debounceTime, finalize } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BillingProfile, InvoiceRow, PlatformConsoleApi, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { isoDate } from '../plans/catalogue-helpers';
import { sendWithCode } from '../tenants/tenant-helpers';
import { GST_STATES, MODE_LABEL, profileProblem } from './billing-helpers';

const PAGE = 50;

/**
 * Payments and invoices (invoices.view): every GST invoice, newest first, by tenant name, number,
 * reference or dates. The seller details printed on every invoice (name, GSTIN, state, address,
 * SAC code, invoice prefix) are kept here; changing them needs settings.manage and the e-mailed code.
 */
@Component({
  selector: 'app-platform-invoices',
  standalone: true,
  imports: [FormsModule, RouterLink, DecimalPipe],
  templateUrl: './platform-invoices.html',
  styleUrl: './billing.scss',
})
export class PlatformInvoicesComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private route = inject(ActivatedRoute);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);
  readonly session = inject(PlatformSessionService);

  readonly states = GST_STATES;
  rows = signal<InvoiceRow[]>([]);
  loading = signal(true);
  more = signal(false);
  error = signal('');
  search = signal('');
  from = signal('');
  to = signal('');

  profile = signal<BillingProfile | null>(null);
  form = signal<BillingProfile | null>(null);
  saving = signal(false);
  formError = signal('');

  readonly canSettings = computed(() => { this.session.me(); return this.session.has('settings.manage'); });
  readonly profileMissing = computed(() => { const p = this.profile(); return !!p && (!p.sellerName || !p.sellerGstin || !p.sellerAddress); });

  private searches = new Subject<void>();

  constructor() {
    this.searches.pipe(debounceTime(300), takeUntilDestroyed()).subscribe(() => this.load());
  }

  ngOnInit(): void { this.load(); this.loadProfile(this.route.snapshot.queryParamMap.has('seller')); }

  load(append = false): void {
    this.loading.set(true);
    this.error.set('');
    const last = append ? this.rows()[this.rows().length - 1]?.invoiceId : null;
    this.api.invoices({ search: this.search().trim() || null, from: this.from() || null, to: this.to() || null, afterId: last, take: PAGE })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: res => {
          if (!res.success) { this.error.set(res.message || 'Could not load the invoices.'); return; }
          const page = res.data ?? [];
          this.rows.set(append ? [...this.rows(), ...page] : page);
          this.more.set(page.length === PAGE);
        },
        error: err => this.error.set(apiMessage(err, 'Could not load the invoices.')),
      });
  }

  loadProfile(openIt = false): void {
    this.api.billingProfile().subscribe({ next: res => {
      if (!res.success) return;
      this.profile.set(res.data ?? null);
      if (openIt && this.canSettings()) this.openProfile();   // from Settings › Online payments
    } });
  }

  onSearch(value: string): void { this.search.set(value); this.searches.next(); }
  onDates(from: string, to: string): void { this.from.set(from); this.to.set(to); this.load(); }

  date(v: string | null | undefined): string { return isoDate(v); }
  mode(m: string): string { return MODE_LABEL[m] ?? m; }

  openProfile(): void {
    const p = this.profile();
    if (!p) return;
    this.formError.set('');
    this.form.set({ ...p, sellerEmail: p.sellerEmail ?? '', sellerPhone: p.sellerPhone ?? '' });
  }

  patch(change: Partial<BillingProfile>): void { const f = this.form(); if (f) this.form.set({ ...f, ...change }); }

  saveProfile(): void {
    const f = this.form();
    if (!f || this.saving()) return;
    const body: BillingProfile = {
      ...f, sellerName: f.sellerName.trim(), sellerGstin: f.sellerGstin.trim().toUpperCase(), sellerAddress: f.sellerAddress.trim(),
      sellerEmail: (f.sellerEmail ?? '').trim(), sellerPhone: (f.sellerPhone ?? '').trim(), sacCode: f.sacCode.trim(),
      invoicePrefix: f.invoicePrefix.trim().toUpperCase(),
    };
    const problem = profileProblem(body);
    if (problem) { this.formError.set(problem); return; }
    this.formError.set('');
    void sendWithCode(this.stepUp, () => this.api.saveBillingProfile(body), {
      ok: res => { this.toasts.flash(res.message || 'Saved.'); this.form.set(null); this.loadProfile(); },
      fail: message => this.formError.set(message),
      busy: b => this.saving.set(b),
    });
  }

  close(): void { if (!this.saving()) this.form.set(null); }
}
