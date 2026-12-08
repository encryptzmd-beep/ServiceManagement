import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable, finalize } from 'rxjs';
import {
  BroadcastCompany, BroadcastDetail, BroadcastRow, PlatformConsoleApi, SaveBroadcast, TenantOptions, TenantRow, apiMessage,
} from '../platform-api';
import { ApiResult } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { sendWithCode } from '../tenants/tenant-helpers';
import { SEVERITIES, TARGETS, addHours, broadcastProblem, indiaNowLocal, when } from './notice-helpers';

type Editor = SaveBroadcast & { companies: BroadcastCompany[]; search: string; found: TenantRow[]; dirty: boolean };

/**
 * Broadcasts (broadcasts.send): one message from the platform to many users, stored once. It shows
 * in their bell, and as a banner at the top of the company pages when chosen. A draft can change;
 * publishing asks for the e-mailed code; a published one can only be withdrawn.
 */
@Component({
  selector: 'app-platform-broadcasts',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './platform-broadcasts.html',
  styleUrl: './notices.scss',
})
export class PlatformBroadcastsComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);

  rows = signal<BroadcastRow[]>([]);
  options = signal<TenantOptions | null>(null);
  loading = signal(true);
  error = signal('');
  editor = signal<Editor | null>(null);
  /** A published or withdrawn one, read only. */
  viewing = signal<BroadcastDetail | null>(null);
  saving = signal(false);
  formError = signal('');

  readonly severities = SEVERITIES;
  readonly targets = TARGETS;
  readonly when = when;
  readonly choices = computed(() => {
    const o = this.options();
    const e = this.editor();
    if (!o || !e) return [];
    if (e.target === 'Product') return o.products.map(p => ({ id: p.moduleId, label: p.moduleName }));
    if (e.target === 'Plan') return o.plans.map(p => ({ id: p.planId, label: `${o.products.find(x => x.moduleId === p.moduleId)?.moduleName ?? ''}: ${p.planName}` }));
    if (e.target === 'Partner') return o.partners.map(p => ({ id: p.partnerId, label: p.partnerName }));
    return [];
  });

  ngOnInit(): void {
    this.load();
    this.api.tenantOptions().subscribe({ next: res => { if (res.success) this.options.set(res.data ?? null); } });
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.broadcasts().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => res.success ? this.rows.set(res.data ?? []) : this.error.set(res.message || 'Could not load the broadcasts.'),
      error: err => this.error.set(apiMessage(err, 'Could not load the broadcasts.')),
    });
  }

  audience(r: { target: string; targetId: number | null; adminsOnly: boolean }): string {
    const o = this.options();
    let who = TARGETS.find(t => t.key === r.target)?.label ?? r.target;
    if (r.target === 'Product') who = 'Application: ' + (o?.products.find(p => p.moduleId === r.targetId)?.moduleName ?? r.targetId);
    if (r.target === 'Plan') who = 'Plan: ' + (o?.plans.find(p => p.planId === r.targetId)?.planName ?? r.targetId);
    if (r.target === 'Partner') who = 'Partner: ' + (o?.partners.find(p => p.partnerId === r.targetId)?.partnerName ?? r.targetId);
    return r.adminsOnly ? who + ' (administrators)' : who;
  }

  add(): void {
    const start = indiaNowLocal();
    this.formError.set('');
    this.editor.set({
      broadcastId: 0, title: '', body: '', link: '', severity: 'Info', target: 'All', targetId: null, adminsOnly: false,
      showAsBanner: false, startsAt: start, expiresAt: addHours(start, 24), companyIds: null, rowVer: null,
      companies: [], search: '', found: [], dirty: false,
    });
  }

  open(r: BroadcastRow): void {
    this.formError.set('');
    this.api.broadcast(r.broadcastId).subscribe({
      next: res => {
        if (!res.success || !res.data) { this.toasts.flash(res.message || 'Could not open it.', 'error'); return; }
        const d = res.data;
        if (d.status !== 'Draft') { this.viewing.set(d); return; }
        this.editor.set({
          broadcastId: d.broadcastId, title: d.title, body: d.body, link: d.link, severity: d.severity, target: d.target, targetId: d.targetId,
          adminsOnly: d.adminsOnly, showAsBanner: d.showAsBanner, startsAt: when(d.startsAt).replace(' ', 'T'),
          expiresAt: d.expiresAt ? when(d.expiresAt).replace(' ', 'T') : null, companyIds: null, rowVer: d.rowVer,
          companies: d.companies, search: '', found: [], dirty: false,
        });
      },
      error: err => this.toasts.flash(apiMessage(err, 'Could not open it.'), 'error'),
    });
  }

  patch(change: Partial<Editor>): void {
    const e = this.editor();
    if (e) this.editor.set({ ...e, ...change, dirty: true });
  }

  onTarget(target: SaveBroadcast['target']): void { this.patch({ target, targetId: null }); }

  find(): void {
    const e = this.editor();
    if (!e || e.search.trim().length < 2) return;
    this.api.tenants({ search: e.search.trim(), take: 20 }).subscribe({
      next: res => { const cur = this.editor(); if (cur) this.editor.set({ ...cur, found: res.data ?? [] }); },
    });
  }

  addCompany(t: TenantRow): void {
    const e = this.editor();
    if (!e || e.companies.some(c => c.companyId === t.companyId)) return;
    this.patch({ companies: [...e.companies, { companyId: t.companyId, companyName: t.companyName, companyCode: t.companyCode }] });
  }

  removeCompany(id: number): void {
    const e = this.editor();
    if (e) this.patch({ companies: e.companies.filter(c => c.companyId !== id) });
  }

  private body(e: Editor): SaveBroadcast {
    return {
      broadcastId: e.broadcastId, title: e.title.trim(), body: e.body.trim(), link: e.link.trim(), severity: e.severity, target: e.target,
      targetId: e.targetId ? Number(e.targetId) : null, adminsOnly: e.adminsOnly, showAsBanner: e.showAsBanner,
      startsAt: e.startsAt, expiresAt: e.expiresAt || null,
      companyIds: e.target === 'Companies' ? e.companies.map(c => c.companyId) : null, rowVer: e.rowVer,
    };
  }

  save(): void {
    const e = this.editor();
    if (!e || this.saving()) return;
    const body = this.body(e);
    const problem = broadcastProblem(body);
    if (problem) { this.formError.set(problem); return; }
    this.formError.set('');
    this.saving.set(true);
    this.api.saveBroadcast(body).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.formError.set(res.message || 'Could not save.'); return; }
        // the draft stays open, saved, so it can be published next
        this.toasts.flash(res.message || 'Draft saved.');
        this.load();
        this.open({ broadcastId: res.data || body.broadcastId } as BroadcastRow);
      },
      error: err => this.formError.set(apiMessage(err, 'Could not save.')),
    });
  }

  publish(): void {
    const e = this.editor();
    if (!e || !e.rowVer || this.saving()) return;
    if (e.dirty) { this.formError.set('Save the changes first, then publish.'); return; }
    this.formError.set('');
    void sendWithCode(this.stepUp, () => this.api.publishBroadcast(e.broadcastId, e.rowVer!), {
      ok: res => this.done(res.message || 'Published.'),
      fail: message => this.formError.set(message),
      busy: b => this.saving.set(b),
    });
  }

  remove(): void {
    const e = this.editor();
    if (!e || !e.broadcastId) return;
    this.call(() => this.api.deleteBroadcast(e.broadcastId), 'Draft deleted.');
  }

  withdraw(): void {
    const v = this.viewing();
    if (!v) return;
    this.call(() => this.api.withdrawBroadcast(v.broadcastId), 'Withdrawn: users no longer see it.');
  }

  close(): void { if (!this.saving()) { this.editor.set(null); this.viewing.set(null); } }

  private call(send: () => Observable<ApiResult<number>>, okText: string): void {
    if (this.saving()) return;
    this.formError.set('');
    this.saving.set(true);
    send().pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => res.success ? this.done(res.message || okText) : this.formError.set(res.message || 'Could not save.'),
      error: err => this.formError.set(apiMessage(err, 'Could not save.')),
    });
  }

  private done(message: string): void {
    this.toasts.flash(message);
    this.editor.set(null);
    this.viewing.set(null);
    this.load();
  }
}
