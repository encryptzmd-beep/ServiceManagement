import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { FeatureFlag, FeatureFlagsPage, PlatformConsoleApi, SaveFeatureFlag, TenantRow, apiMessage } from '../platform-api';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { flagProblem, sendWithCode } from '../tenants/tenant-helpers';

type CompanyForm = { flag: FeatureFlag; search: string; found: TenantRow[]; companyId: number; isOn: boolean | null };

/**
 * Feature flags (settings.manage): a new feature ships with its flag off, is turned on for a test
 * tenant, then a few tenants, then for everyone (On by default). A tenant can also be kept off.
 * Every change asks for the e-mailed code and is written to the audit log.
 */
@Component({
  selector: 'app-platform-flags',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './platform-flags.html',
  styleUrl: './platform-flags.scss',
})
export class PlatformFlagsComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);

  page = signal<FeatureFlagsPage | null>(null);
  loading = signal(true);
  error = signal('');
  form = signal<SaveFeatureFlag | null>(null);
  company = signal<CompanyForm | null>(null);
  saving = signal(false);
  formError = signal('');

  readonly flags = computed(() => this.page()?.flags ?? []);

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.flags().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => res.success ? this.page.set(res.data ?? null) : this.error.set(res.message || 'Could not load the flags.'),
      error: err => this.error.set(apiMessage(err, 'Could not load the flags.')),
    });
  }

  companiesOf(flagKey: string) { return (this.page()?.companies ?? []).filter(c => c.flagKey === flagKey); }

  add(): void {
    this.formError.set('');
    this.form.set({ flagKey: '', name: '', description: '', defaultOn: false, isActive: true, isNew: true, rowVer: null });
  }

  edit(f: FeatureFlag): void {
    this.formError.set('');
    this.form.set({ flagKey: f.flagKey, name: f.name, description: f.description, defaultOn: f.defaultOn, isActive: f.isActive, isNew: false, rowVer: f.rowVer });
  }

  patch(change: Partial<SaveFeatureFlag>): void { const f = this.form(); if (f) this.form.set({ ...f, ...change }); }

  save(): void {
    const f = this.form();
    if (!f || this.saving()) return;
    const body = { ...f, flagKey: f.flagKey.trim(), name: f.name.trim(), description: f.description.trim() };
    const problem = flagProblem(body);
    if (problem) { this.formError.set(problem); return; }
    this.send(() => this.api.saveFlag(body));
  }

  openCompany(flag: FeatureFlag): void {
    this.formError.set('');
    this.company.set({ flag, search: '', found: [], companyId: 0, isOn: true });
  }

  patchCompany(change: Partial<CompanyForm>): void { const c = this.company(); if (c) this.company.set({ ...c, ...change }); }

  findCompany(): void {
    const c = this.company();
    if (!c || c.search.trim().length < 2) return;
    this.api.tenants({ search: c.search.trim(), take: 20 }).subscribe({
      next: res => this.patchCompany({ found: res.data ?? [], companyId: res.data?.[0]?.companyId ?? 0 }),
    });
  }

  saveCompany(): void {
    const c = this.company();
    if (!c || this.saving()) return;
    if (!c.companyId) { this.formError.set('Find and choose the tenant.'); return; }
    this.send(() => this.api.setCompanyFlag({ companyId: Number(c.companyId), flagKey: c.flag.flagKey, isOn: c.isOn }));
  }

  /** The tenant follows the default again. */
  clear(flagKey: string, companyId: number): void {
    this.send(() => this.api.setCompanyFlag({ companyId, flagKey, isOn: null }));
  }

  close(): void { if (!this.saving()) { this.form.set(null); this.company.set(null); } }

  private send(call: () => ReturnType<PlatformConsoleApi['saveFlag']>): void {
    if (this.saving()) return;
    this.formError.set('');
    void sendWithCode(this.stepUp, call, {
      ok: res => { this.toasts.flash(res.message || 'Saved.'); this.form.set(null); this.company.set(null); this.load(); },
      fail: message => { if (this.form() || this.company()) this.formError.set(message); else this.toasts.flash(message, 'error'); },
      busy: b => this.saving.set(b),
    });
  }
}
