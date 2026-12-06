import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { PlatformAuditRow, PlatformConsoleApi, apiMessage } from '../platform-api';

const PAGE = 50;

/** Readable names of the recorded actions; an unknown one is shown as it is. */
export const AUDIT_ACTIONS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.login.failed': 'Wrong password',
  'auth.logout': 'Signed out',
  'auth.refresh.reuse': 'Old session token used again (all sessions ended)',
  'auth.stepup': 'Confirmed with a code',
  'auth.password.link': 'Password link sent',
  'auth.password.set': 'Password set from a link',
  'auth.password.change': 'Password changed',
  'platformuser.bootstrap': 'First administrator created',
  'platformuser.create': 'Platform user added',
  'platformuser.update': 'Platform user changed',
};

/** Prefixes offered in the filter. */
export const AUDIT_FILTERS = [
  { value: '', label: 'All actions' },
  { value: 'auth', label: 'Sign-in and passwords' },
  { value: 'platformuser', label: 'Platform users' },
];

/** Pretty JSON of a before / after value, or the text as it is. */
export function prettyJson(value: string | null): string {
  if (!value) return '';
  try { return JSON.stringify(JSON.parse(value), null, 2); } catch { return value; }
}

/** The audit log: newest first, 50 at a time ("Load more" asks for older rows by id). */
@Component({
  selector: 'app-platform-audit',
  standalone: true,
  imports: [FormsModule, DatePipe],
  templateUrl: './platform-audit.html',
  styleUrl: './platform-audit.scss',
})
export class PlatformAuditComponent implements OnInit {
  private api = inject(PlatformConsoleApi);

  readonly filters = AUDIT_FILTERS;
  rows = signal<PlatformAuditRow[]>([]);
  loading = signal(false);
  error = signal('');
  hasMore = signal(false);
  open = signal<number | null>(null);

  action = '';
  from = '';
  to = '';

  ngOnInit(): void {
    this.reload();
  }

  reload(): void {
    this.rows.set([]);
    this.open.set(null);
    this.fetch(null);
  }

  more(): void {
    const last = this.rows().at(-1);
    if (last) this.fetch(last.auditId);
  }

  private fetch(beforeId: number | null): void {
    if (this.from && this.to && this.from > this.to) { this.error.set('The "from" date is after the "to" date.'); return; }

    this.loading.set(true);
    this.error.set('');
    this.api.audit({ beforeId, take: PAGE, action: this.action || null, from: this.from || null, to: this.to || null })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: res => {
          if (!res.success) { this.error.set(res.message || 'Could not load the audit log.'); return; }
          const page = res.data ?? [];
          this.rows.update(r => [...r, ...page]);
          this.hasMore.set(page.length === PAGE);
        },
        error: err => this.error.set(apiMessage(err, 'Could not load the audit log.')),
      });
  }

  label(action: string): string {
    return AUDIT_ACTIONS[action] ?? action;
  }

  toggle(id: number): void {
    this.open.set(this.open() === id ? null : id);
  }

  pretty(value: string | null): string {
    return prettyJson(value);
  }
}
