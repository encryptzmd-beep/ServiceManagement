import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subject, debounceTime, finalize } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PlatformConsoleApi, SalesPartner, SaveSalesPartner, apiMessage } from '../platform-api';
import { ToastService } from '../../Services/toast-service';
import { partnerProblem, referralLink } from '../plans/catalogue-helpers';

/**
 * Sales partners (partners.manage): who brings companies to the platform. Each partner has a
 * random referral link; a company that signs up with it gets that partner (Phase 3). Direct is
 * the partner of self sign-ups and cannot be switched off. No commission is kept.
 */
@Component({
  selector: 'app-platform-partners',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './platform-partners.html',
  styleUrl: './platform-partners.scss',
})
export class PlatformPartnersComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private toasts = inject(ToastService);

  partners = signal<SalesPartner[]>([]);
  loading = signal(true);
  error = signal('');
  search = signal('');
  includeInactive = signal(false);

  form = signal<(SaveSalesPartner & { isSystem: boolean }) | null>(null);
  saving = signal(false);
  formError = signal('');

  private searches = new Subject<void>();

  constructor() {
    this.searches.pipe(debounceTime(300), takeUntilDestroyed()).subscribe(() => this.load());
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.partners(this.search(), this.includeInactive()).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not load the partners.'); return; }
        this.partners.set(res.data ?? []);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the partners.')),
    });
  }

  onSearch(value: string): void {
    this.search.set(value);
    this.searches.next();
  }

  onInactive(on: boolean): void {
    this.includeInactive.set(on);
    this.load();
  }

  link(p: SalesPartner): string {
    return referralLink(window.location.origin, p);
  }

  async copyLink(p: SalesPartner): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.link(p));
      this.toasts.flash('Sign-up link copied.');
    } catch {
      this.toasts.flash('Could not copy. Select the link and copy it.', 'error');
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
