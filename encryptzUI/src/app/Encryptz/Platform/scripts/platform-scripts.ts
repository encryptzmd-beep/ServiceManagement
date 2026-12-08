import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { DbScriptRow, DbScriptTarget, PlatformConsoleApi, ShippedDbScript, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { sendWithCode } from '../tenants/tenant-helpers';
import { targetClass, when } from './script-helpers';

/**
 * Company scripts (scripts.view): every script of the company databases, the files shipped with
 * this version of the API (Import brings new ones in), and the test databases a script is tried on
 * before it is published.
 */
@Component({
  selector: 'app-platform-scripts',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './platform-scripts.html',
  styleUrls: ['../billing/billing.scss', './scripts.scss'],
})
export class PlatformScriptsComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private toasts = inject(ToastService);
  private stepUp = inject(PlatformStepUpService);
  readonly session = inject(PlatformSessionService);

  rows = signal<DbScriptRow[]>([]);
  files = signal<ShippedDbScript[]>([]);
  loading = signal(true);
  error = signal('');
  importing = signal(false);
  importMessages = signal<string[]>([]);

  testDbs = signal<DbScriptTarget[]>([]);
  search = signal('');
  found = signal<DbScriptTarget[] | null>(null);
  testBusy = signal(false);
  testError = signal('');

  readonly canEdit = computed(() => { this.session.me(); return this.session.has('scripts.edit'); });
  readonly canMarkTest = computed(() => { this.session.me(); return this.session.has('tenants.database'); });
  readonly waiting = computed(() => this.files().filter(f => f.state !== 'Imported'));
  readonly newFiles = computed(() => this.files().filter(f => f.state === 'New' && !f.problem).length);

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.dbScripts().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => res.success ? this.rows.set(res.data ?? []) : this.error.set(res.message || 'Could not load the scripts.'),
      error: err => this.error.set(apiMessage(err, 'Could not load the scripts.')),
    });
    this.api.dbScriptFiles().subscribe({ next: res => { if (res.success) this.files.set(res.data ?? []); } });
    this.loadTestDbs();
  }

  loadTestDbs(): void {
    this.api.dbScriptTargets(0, { onlyTest: true }).subscribe({ next: res => { if (res.success) this.testDbs.set(res.data ?? []); } });
  }

  importFiles(): void {
    if (this.importing()) return;
    this.importing.set(true);
    this.importMessages.set([]);
    this.api.importDbScripts().pipe(finalize(() => this.importing.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not import.'); return; }
        this.importMessages.set(res.data?.messages ?? []);
        this.toasts.flash(res.message || 'Imported.');
        this.load();
      },
      error: err => this.error.set(apiMessage(err, 'Could not import.')),
    });
  }

  findCompanies(): void {
    const q = this.search().trim();
    if (q.length < 2) { this.testError.set('Type at least two letters of the company name or code.'); return; }
    this.testError.set('');
    this.api.dbScriptTargets(0, { search: q }).subscribe({
      next: res => res.success ? this.found.set((res.data ?? []).slice(0, 20)) : this.testError.set(res.message || 'Could not search.'),
      error: err => this.testError.set(apiMessage(err, 'Could not search.')),
    });
  }

  setTest(c: DbScriptTarget, isTest: boolean): void {
    if (this.testBusy()) return;
    this.testError.set('');
    void sendWithCode(this.stepUp, () => this.api.setTestDatabase(c.companyId, isTest), {
      ok: res => {
        this.toasts.flash(res.message || 'Saved.');
        this.found.set(null);
        this.search.set('');
        this.loadTestDbs();
      },
      fail: message => this.testError.set(message),
      busy: b => this.testBusy.set(b),
    });
  }

  badge(status: string | null): string { return targetClass(status); }
  time(v: string | null): string { return when(v); }
}
