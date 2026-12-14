import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize, forkJoin } from 'rxjs';
import { PlatformConsoleApi, TenantDetail, TenantSummary, UpgradeRequest, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { ToastService } from '../../Services/toast-service';
import { indiaToday } from '../plans/catalogue-helpers';
import { tenantInitials } from '../tenants/subscriptions-helpers';
import { UPGRADE_TABS, UpgradeTab, askedText, closedText, compare, intentParams, matchesUpgrade, priceText, trialText, waiting, wantedText } from './upgrade-helpers';

/**
 * Upgrade requests (tenants.view): what tenant administrators asked for from their Subscription
 * tab (another plan, or more users). A request is closed by hand as Done or Declined with a note the
 * tenant sees (subscriptions.change). Redesigned 2026-12-13: full width, status tabs with counts,
 * search, one table; the Record payment button is no longer on this page (the user's decision).
 * A click on a request opens a panel with only what is needed: now against asked for, who asked,
 * the steps, a button that opens the right form on the tenant page filled in, Mark done and Decline.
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
  private route = inject(ActivatedRoute);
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
  /** The request open in the panel, and its tenant as it is now. */
  selected = signal<UpgradeRequest | null>(null);
  tenant = signal<TenantDetail | null>(null);
  /** ?open= from the tenant page: the request to open once the lists are read. */
  private openId = Number(this.route.snapshot.queryParamMap.get('open')) || 0;

  readonly tabs = UPGRADE_TABS;
  readonly today = indiaToday();
  readonly cmp = computed(() => { const r = this.selected(); return r ? compare(r, this.tenant()) : null; });
  readonly company = computed<TenantSummary | null>(() => this.tenant()?.company ?? null);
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
    // a sign-up is on its trial: the end of it matters, not how long the request waits
    waiting: trialText(r, this.today) ?? waiting(r, this.today), closed: closedText(r), price: priceText(r),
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
          const id = this.openId || this.selected()?.upgradeRequestId || 0;
          this.openId = 0;
          const again = id ? [...this.open(), ...this.all()].find(r => r.upgradeRequestId === id) : null;
          if (again) this.select(again); else this.selected.set(null);
        },
        error: err => this.error.set(apiMessage(err, 'Could not load the requests.')),
      });
  }

  setTab(t: UpgradeTab): void { this.tab.set(t); }

  /** Opens the panel of a request and reads its tenant for the "now" side. */
  select(r: UpgradeRequest): void {
    const same = this.selected()?.companyId === r.companyId;
    this.selected.set(r);
    this.closing.set(null);
    if (same && this.tenant()) return;
    this.tenant.set(null);
    this.api.tenant(r.companyId).subscribe({ next: res => { if (res.success && this.selected()?.companyId === r.companyId) this.tenant.set(res.data ?? null); } });
  }

  unselect(): void { if (!this.saving()) { this.selected.set(null); this.closing.set(null); } }

  /** The address of the form on the tenant page, filled in for this request. */
  fixParams(r: UpgradeRequest): Record<string, string | number> { return intentParams(r); }

  openClose(row: UpgradeRequest, status: 'Done' | 'Declined'): void {
    if (this.selected()?.upgradeRequestId !== row.upgradeRequestId) this.select(row);
    this.formError.set('');
    this.closing.set({ row, status, note: '' });
  }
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
          this.selected.set(null);
          this.load();
        },
        error: err => this.formError.set(apiMessage(err, 'Could not save.')),
      });
  }

  /** Back from the note form to the request. */
  close(): void { if (!this.saving()) this.closing.set(null); }

  readonly closedText = closedText;
  askedOf(r: UpgradeRequest): string { return askedText(r, this.today); }
  wantedOf(r: UpgradeRequest): string { return wantedText(r); }
  priceOf(r: UpgradeRequest): string { return priceText(r); }
  trialOf(r: UpgradeRequest): string { return trialText(r, this.today)?.text ?? ''; }
}
