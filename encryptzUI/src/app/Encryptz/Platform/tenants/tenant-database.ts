import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PlatformConsoleApi, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import type { ConnectionTestResult, PlatformProject } from '../../Services/platform-service';
import { sendWithCode } from './tenant-helpers';

/** A blank database form for a company that has none yet. */
export function newDatabaseForm(companyId: number, companyCode: string): PlatformProject {
  return {
    projectId: 0, companyId, projectName: 'Service Management', projectKey: `${companyCode}-P001`, isActive: true,
    serverName: '', databaseName: '', dbUser: '', dbPassword: '', extraOptions: '',
  };
}

/** Why the form cannot be saved, or ''. */
export function databaseFormProblem(f: PlatformProject): string {
  if (!f.projectName.trim() || !f.projectKey.trim()) return 'Name and key are required.';
  if (!f.serverName.trim() || !f.databaseName.trim() || !f.dbUser.trim()) return 'Server, database and database login are required.';
  if (!f.projectId && !f.dbPassword) return 'The database password is required.';
  return '';
}

/**
 * The tenant's database, on the tenant's page (one company, one database): where it is, the login,
 * whether the password is stored, the users; Edit and Test connection with tenants.database
 * (saving asks for the e-mailed code). Replaces the separate Company databases page.
 */
@Component({
  selector: 'app-tenant-database',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './tenant-database.html',
  styleUrl: './tenant-backups.scss',
})
export class TenantDatabaseComponent {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  readonly session = inject(PlatformSessionService);

  readonly companyId = input.required<number>();
  readonly companyCode = input('');
  /** The database set-up state of the company (Ready, Pending, Failed…). */
  readonly provisionStatus = input('');
  /** The tenant was deleted: shown for history, never edited. */
  readonly closed = input(false);
  /** Told when the database was saved, so the page can read the tenant again. */
  readonly saved = output<void>();

  rows = signal<PlatformProject[]>([]);
  loaded = signal(false);
  error = signal('');
  form = signal<PlatformProject | null>(null);
  formError = signal('');
  test = signal<ConnectionTestResult | null>(null);
  testing = signal(false);
  saving = signal(false);

  readonly canEdit = computed(() => this.session.has('tenants.database') && !this.closed());

  constructor() {
    effect(() => { if (this.companyId() > 0) this.load(); });
  }

  load(): void {
    this.error.set('');
    this.api.tenantDatabases(this.companyId()).subscribe({
      next: res => {
        this.loaded.set(true);
        if (res.success) this.rows.set((res.data ?? []).filter(r => r.companyId === this.companyId()));
        else this.error.set(res.message || 'Could not be read.');
      },
      error: err => { this.loaded.set(true); this.error.set(apiMessage(err, 'Could not be read.')); },
    });
  }

  attach(): void { this.open(newDatabaseForm(this.companyId(), this.companyCode())); }
  edit(row: PlatformProject): void { this.open({ ...row, dbPassword: '', extraOptions: row.extraOptions ?? '' }); }
  cancel(): void { this.form.set(null); }

  private open(f: PlatformProject): void {
    this.formError.set('');
    this.test.set(null);
    this.form.set(f);
  }

  testConnection(): void {
    const f = this.form();
    if (!f) return;
    this.formError.set('');
    this.test.set(null);
    this.testing.set(true);
    this.api.testTenantDatabase(f).subscribe({
      next: res => { this.testing.set(false); if (res.success && res.data) this.test.set(res.data); else this.formError.set(res.message || 'The test failed.'); },
      error: err => { this.testing.set(false); this.formError.set(apiMessage(err, 'The test failed.')); },
    });
  }

  save(): void {
    const f = this.form();
    if (!f) return;
    const problem = databaseFormProblem(f);
    if (problem) { this.formError.set(problem); return; }
    this.formError.set('');
    void sendWithCode(this.stepUp, () => this.api.saveTenantDatabase(f), {
      ok: () => { this.form.set(null); this.load(); this.saved.emit(); },
      fail: message => this.formError.set(message),
      busy: b => this.saving.set(b),
    });
  }
}
