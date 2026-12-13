import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { PlatformSessionService } from '../platform-session';
import { PlatformConsoleApi, SalesPartner, SaveSalesPartner, apiMessage } from '../platform-api';
import { ToastService } from '../../Services/toast-service';
import { partnerProblem, referralLink } from '../plans/catalogue-helpers';

/**
 * Sales partners (partners.manage): who brings companies to the platform. Each partner has a
 * random referral link; a company that signs up with it gets that partner (Phase 3). Direct is
 * the partner of self sign-ups and cannot be switched off. No commission is kept.
 * All partners are loaded once (they are few); search and the status filter work on that list,
 * so the totals at the top always count every partner.
 */
export type PartnerStatus = 'active' | 'inactive' | 'all';

export function partnerMatches(p: SalesPartner, search: string, status: PartnerStatus): boolean {
  if (status === 'active' && !p.isActive) return false;
  if (status === 'inactive' && p.isActive) return false;
  const q = search.trim().toLowerCase();
  if (!q) return true;
  return [p.partnerName, p.partnerCode, p.mobile, p.email, p.city, p.contactPerson]
    .some(v => (v ?? '').toLowerCase().includes(q));
}

@Component({
  selector: 'app-platform-partners',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './platform-partners.html',
  styleUrl: './platform-partners.scss',
})
export class PlatformPartnersComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private toasts = inject(ToastService);
  private session = inject(PlatformSessionService);

  partners = signal<SalesPartner[]>([]);
  loading = signal(true);
  error = signal('');
  search = signal('');
  status = signal<PartnerStatus>('active');

  /** The rows shown: Direct first, then by name (the API order), filtered here. */
  readonly shown = computed(() => this.partners().filter(p => partnerMatches(p, this.search(), this.status())));
  readonly activePartners = computed(() => this.partners().filter(p => !p.isSystem && p.isActive).length);
  readonly partnerCompanies = computed(() => this.partners().filter(p => !p.isSystem).reduce((n, p) => n + p.companyCount, 0));
  readonly directCompanies = computed(() => this.partners().filter(p => p.isSystem).reduce((n, p) => n + p.companyCount, 0));
  /** Only Direct exists: say what a partner is for. */
  readonly onlyDirect = computed(() => !this.loading() && !this.error() && this.partners().length > 0 && this.partners().every(p => p.isSystem));
  /** The company count opens Subscriptions only for someone who may see it. */
  readonly canSeeTenants = computed(() => { this.session.me(); return this.session.has('tenants.view'); });

  form = signal<(SaveSalesPartner & { isSystem: boolean }) | null>(null);
  saving = signal(false);
  formError = signal('');

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.partners('', true).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not load the partners.'); return; }
        this.partners.set(res.data ?? []);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the partners.')),
    });
  }

  tenantsQuery(p: SalesPartner): Record<string, string | number> {
    return { partnerId: p.partnerId, partner: p.partnerName };
  }

  link(p: SalesPartner): string {
    return referralLink(window.location.origin, p);
  }

  async copyLink(p: SalesPartner): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.link(p));
      this.toasts.flash(`Sign-up link of ${p.partnerName} copied.`);
    } catch {
      this.toasts.flash(`Could not copy. The link is ${this.link(p)}`, 'error');
    }
  }

  add(): void {
    this.formError.set('');
    this.form.set({ partnerId: 0, partnerCode: '', partnerName: '', contactPerson: '', mobile: '', email: '', gstin: '',
                    address: '', city: '', state: '', isActive: true, rowVer: null, isSystem: false });
  }

  edit(p: SalesPartner): void {
    this.formError.set('');
    this.form.set({ ...p, rowVer: p.rowVer });
  }

  close(): void {
    if (!this.saving()) this.form.set(null);
  }

  patch(change: Partial<SaveSalesPartner>): void {
    const f = this.form();
    if (f) this.form.set({ ...f, ...change });
  }

  save(): void {
    const f = this.form();
    if (!f || this.saving()) return;
    const body: SaveSalesPartner = {
      partnerId: f.partnerId, partnerCode: f.partnerCode.trim().toUpperCase(), partnerName: f.partnerName.trim(),
      contactPerson: f.contactPerson.trim(), mobile: f.mobile.trim(), email: f.email.trim(), gstin: f.gstin.trim().toUpperCase(),
      address: f.address.trim(), city: f.city.trim(), state: f.state.trim(), isActive: f.isSystem ? true : f.isActive, rowVer: f.rowVer,
    };
    const problem = partnerProblem(body);
    if (problem) { this.formError.set(problem); return; }

    this.saving.set(true);
    this.formError.set('');
    this.api.savePartner(body).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.formError.set(res.message || 'Could not save.'); return; }
        this.toasts.flash(res.message || 'Saved.');
        this.form.set(null);
        this.load();
      },
      error: err => this.formError.set(apiMessage(err, 'Could not save.')),
    });
  }
}
