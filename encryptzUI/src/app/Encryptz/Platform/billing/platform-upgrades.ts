import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { finalize, forkJoin } from 'rxjs';
import { PlatformConsoleApi, UpgradeRequest, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { ToastService } from '../../Services/toast-service';
import { indiaToday } from '../plans/catalogue-helpers';
import { tenantInitials } from '../tenants/subscriptions-helpers';
import { UPGRADE_TABS, UpgradeTab, askedText, closedText, matchesUpgrade, waiting, wantedText } from './upgrade-helpers';

/**
 * Upgrade requests (tenants.view): what tenant administrators asked for from their Subscription
 * tab (another plan, or more users). A request is closed by hand as Done or Declined with a note the
 * tenant sees (subscriptions.change). Redesigned 2026-12-13: full width, status tabs with counts,
 * search, one table; the Record payment button is no longer on this page (the user's decision).
 * The open requests are read on their own (the API gives the latest 100 of a status), and the
 * latest 100 of every status for the other tabs and the counts.
 */
@Component({
  selector: 'app-platform-upgrades',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './platform-upgrades.html',
  styleUrls: ['./billing.scss', './platform-upgrades.scss'],
})
export class PlatformUpgradesComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private toasts = inject(ToastService);
  private router = inject(Router);
  readonly session = inject(PlatformSessionService);

  open = signal<UpgradeRequest[]>([]);
  all = signal<UpgradeRequest[]>([]);
  tab = signal<UpgradeTab>('Open');
  search = signal('');
  loading = signal(true);
  error = signal('');
  closing = signal<{ row: UpgradeRequest; status: 'Done' | 'Declined'; note: string } | null>(null);
  saving = signal(false);
  formError = signal('');

  readonly tabs = UPGRADE_TABS;
  readonly today = indiaToday();
  readonly canClose = computed(() => { this.session.me(); return this.session.has('subscriptions.change'); });

  /** The rows of a tab before the search. */
  private rowsOf(t: UpgradeTab): UpgradeRequest[] {
    return t === 'Open' ? this.open() : t === 'All' ? this.all() : this.all().filter(r => r.status === t);
  }

  readonly counts = computed(() => {
    const s = this.search();
    const n = (t: UpgradeTab) => this.rowsOf(t).filter(r => matchesUpgrade(r, s)).length;
    return { Open: n('Open'), Done: n('Done'), Declined: n('Declined'), All: n('All') } as Record<UpgradeTab, number>;
  });

  readonly view = computed(() => this.rowsOf(this.tab()).filter(r => matchesUpgrade(r, this.search())).map(r => ({
    row: r, initials: tenantInitials(r.companyName), wanted: wantedText(r), asked: askedText(r, this.today),
    waiting: waiting(r, this.today), closed: closedText(r),
  })));

  /** The latest 100 of every status were read: older closed requests are not counted. */
  readonly capped = computed(() => this.all().length >= 100);

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    forkJoin([this.api.upgradeRequests('Open'), this.api.upgradeRequests('')])
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ([o, a]) => {
          if (!o.success || !a.success) { this.error.set(o.message || a.message || 'Could not load the requests.'); return; }
          this.open.set(o.data ?? []);
          this.all.set(a.data ?? []);
        },
        error: err => this.error.set(apiMessage(err, 'Could not load the requests.')),
      });
  }

  setTab(t: UpgradeTab): void { this.tab.set(t); }

  openTenant(r: UpgradeRequest): void { this.router.navigate(['/platform/tenants', r.companyId]); }

  openClose(row: UpgradeRequest, status: 'Done' | 'Declined'): void { this.formError.set(''); this.closing.set({ row, status, note: '' }); }
  setNote(note: string): void { const c = this.closing(); if (c) this.closing.set({ ...c, note }); }

  saveClose(): void {
    const c = this.closing();
    if (!c || this.saving()) return;
    if (!c.note.trim()) { this.formError.set('Give a note: it is shown to the tenant.'); return; }
    this.saving.set(true);
    this.api.closeUpgradeRequest(c.row.upgradeRequestId, { status: c.status, note: c.note.trim() })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: res => {
          if (!res.success) { this.formError.set(res.message || 'Could not save.'); return; }
          this.toasts.flash(res.message || 'Saved.');
          this.closing.set(null);
          this.load();
        },
        error: err => this.formError.set(apiMessage(err, 'Could not save.')),
      });
  }

  close(): void { if (!this.saving()) this.closing.set(null); }

  askedOf(r: UpgradeRequest): string { return askedText(r, this.today); }
  wantedOf(r: UpgradeRequest): string { return wantedText(r); }
}
