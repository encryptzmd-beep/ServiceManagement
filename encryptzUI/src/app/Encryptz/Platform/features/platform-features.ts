import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, finalize } from 'rxjs';
import {
  CatalogueFeature, DEFAULT_TIERS, FeatureTiersPage, PlatformConsoleApi, SaveFeature, apiMessage, needsStepUp,
} from '../platform-api';
import { PlatformStepUpService } from '../platform-step-up';
import { ApiResult } from '../platform-session';
import { ToastService } from '../../Services/toast-service';
import { featureProblem } from '../plans/catalogue-helpers';
import { cellKey, describeChanges, normalise, pendingChanges, savedMap } from './feature-tiers';

type StatusFilter = 'active' | 'inactive' | 'all';

interface FeatureForm extends SaveFeature {
  isNew: boolean;
  /** New on / off feature: the tiers that get it. */
  tierIds: number[];
}

/**
 * Features (plans.manage): the features of each commercial application, ticked against the
 * four tiers, laid out like Menus. The feature key is the code the system will check the
 * feature by; it cannot change once saved. Changes to the ticks collect in a bar and are
 * saved together (one e-mailed code). Nothing reads the tier values yet: plans keep their
 * own feature values until they are switched over.
 */
@Component({
  selector: 'app-platform-features',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './platform-features.html',
  styleUrl: './platform-features.scss',
})
export class PlatformFeaturesComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);
  private router = inject(Router, { optional: true });
  private route = inject(ActivatedRoute, { optional: true });

  page = signal<FeatureTiersPage | null>(null);
  loading = signal(true);
  error = signal('');
  moduleId = signal(0);
  appSearch = signal('');
  featureSearch = signal('');
  status = signal<StatusFilter>('active');
  /** Edited cells of the chosen application: key "FeatureKey|TierId" → value (null = off / 0). */
  drafts = signal(new Map<string, number | null>());
  notice = signal('');
  saving = signal(false);
  saveError = signal('');

  form = signal<FeatureForm | null>(null);
  formError = signal('');

  readonly tiers = computed(() => this.page()?.tiers?.length ? this.page()!.tiers : DEFAULT_TIERS);
  readonly apps = computed(() => {
    const q = this.appSearch().trim().toLowerCase();
    return (this.page()?.applications ?? []).filter(a => !q || a.moduleName.toLowerCase().includes(q) || a.moduleKey.toLowerCase().includes(q));
  });
  readonly app = computed(() => (this.page()?.applications ?? []).find(a => a.moduleId === this.moduleId()) ?? null);
  readonly allFeatures = computed(() => (this.page()?.features ?? []).filter(f => f.moduleId === this.moduleId()));
  readonly features = computed(() => {
    const q = this.featureSearch().trim().toLowerCase(), s = this.status();
    return this.allFeatures().filter(f =>
      (s === 'all' || (s === 'active') === f.isActive) &&
      (!q || f.name.toLowerCase().includes(q) || f.featureKey.toLowerCase().includes(q)));
  });
  readonly saved = computed(() => savedMap(this.page()?.values ?? [], this.moduleId()));
  readonly changes = computed(() => pendingChanges(this.drafts(), this.saved()));
  readonly changeText = computed(() => describeChanges(this.changes(), this.allFeatures(), id => this.tierName(id)));

  ngOnInit(): void {
    this.load();
  }

  tierName(tierId: number): string { return this.tiers().find(t => t.tierId === tierId)?.tierName ?? ''; }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.featureTiers().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not load the features.'); return; }
        this.page.set(res.data);
        const apps = res.data.applications;
        const wanted = this.route?.snapshot?.queryParamMap?.get('app')?.toUpperCase();
        const byKey = apps.find(a => a.moduleKey.toUpperCase() === wanted);
        if (!apps.some(a => a.moduleId === this.moduleId()))
          this.moduleId.set(byKey?.moduleId ?? apps.find(a => a.isReleased)?.moduleId ?? apps[0]?.moduleId ?? 0);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the features.')),
    });
  }

  choose(moduleId: number): void {
    if (moduleId === this.moduleId()) return;
    if (this.changes().length) { this.notice.set('Save or undo the changes first.'); return; }
    this.notice.set('');
    this.drafts.set(new Map());
    this.moduleId.set(moduleId);
    const key = this.app()?.moduleKey;
    if (this.router && key) void this.router.navigate([], { relativeTo: this.route, queryParams: { app: key }, replaceUrl: true });
  }

  // ── cells ───────────────────────────────────────────────────────

  value(f: CatalogueFeature, tierId: number): number | null {
    const key = cellKey(f.featureKey, tierId), d = this.drafts();
    return d.has(key) ? d.get(key)! : this.saved().get(key) ?? null;
  }

  changed(f: CatalogueFeature, tierId: number): boolean {
    const key = cellKey(f.featureKey, tierId), d = this.drafts();
    return d.has(key) && d.get(key) !== (this.saved().get(key) ?? null);
  }

  set(f: CatalogueFeature, tierId: number, value: number | null): void {
    const next = new Map(this.drafts());
    next.set(cellKey(f.featureKey, tierId), normalise(f, value));
    this.drafts.set(next);
    this.notice.set('');
    this.saveError.set('');
  }

  toggle(f: CatalogueFeature, tierId: number): void {
    this.set(f, tierId, this.value(f, tierId) === 1 ? null : 1);
  }

  setNumber(f: CatalogueFeature, tierId: number, raw: string | number | null): void {
    const text = String(raw ?? '').trim();
    this.set(f, tierId, text === '' ? null : Number(text));
  }

  toggleNoLimit(f: CatalogueFeature, tierId: number): void {
    this.set(f, tierId, this.value(f, tierId) === -1 ? null : -1);
  }

  undo(): void {
    this.drafts.set(new Map());
    this.notice.set('');
    this.saveError.set('');
  }

  saveChanges(): void {
    const values = this.changes();
    if (!values.length || this.saving()) return;
    this.submit(() => this.api.saveFeatureTiers({ moduleId: this.moduleId(), values }), this.saveError, () => this.drafts.set(new Map()));
  }

  // ── feature form ────────────────────────────────────────────────

  addFeature(): void {
    if (!this.app()) return;
    this.formError.set('');
    const next = Math.max(0, ...this.allFeatures().map(f => f.sortOrder)) + 10;
    this.form.set({
      isNew: true, moduleId: this.moduleId(), featureKey: '', name: '', valueType: 'Flag', description: '',
      sortOrder: next, isActive: true, tierIds: [],
    });
  }

  editFeature(f: CatalogueFeature): void {
    this.formError.set('');
    this.form.set({ ...f, isNew: false, tierIds: [] });
  }

  patch(change: Partial<FeatureForm>): void {
    const f = this.form();
    if (f) this.form.set({ ...f, ...change });
  }

  toggleFormTier(tierId: number): void {
    const f = this.form();
    if (!f) return;
    this.patch({ tierIds: f.tierIds.includes(tierId) ? f.tierIds.filter(t => t !== tierId) : [...f.tierIds, tierId] });
  }

  closeForm(): void {
    if (!this.saving()) this.form.set(null);
  }

  saveFeature(): void {
    const f = this.form();
    if (!f || this.saving()) return;
    const body: SaveFeature = {
      moduleId: f.moduleId, featureKey: f.featureKey.trim(), name: f.name.trim(), valueType: f.valueType,
      description: (f.description ?? '').trim(), sortOrder: Number(f.sortOrder) || 0, isActive: f.isActive,
    };
    const problem = featureProblem(body);
    if (problem) { this.formError.set(problem); return; }
    if (f.isNew && this.allFeatures().some(x => x.featureKey.toLowerCase() === body.featureKey.toLowerCase())) {
      this.formError.set('This application already has a feature with this key.');
      return;
    }
    const ticks = f.isNew && f.valueType === 'Flag' ? f.tierIds : [];
    this.submit(() => this.api.saveFeature(body), this.formError, () => {
      this.form.set(null);
      if (ticks.length)
        this.send(() => this.api.saveFeatureTiers({ moduleId: body.moduleId, values: ticks.map(tierId => ({ featureKey: body.featureKey, tierId, value: 1 })) }),
                  this.saveError, () => undefined, true);
    });
  }

  // ── sending, with the e-mailed code ─────────────────────────────

  private async submit(call: () => Observable<ApiResult<unknown>>, err: { set(v: string): void }, done: () => void): Promise<void> {
    err.set('');
    if (!(await this.stepUp.ensure())) return;
    this.send(call, err, done, true);
  }

  private send(call: () => Observable<ApiResult<unknown>>, err: { set(v: string): void }, done: () => void, retryOnStepUp: boolean): void {
    this.saving.set(true);
    call().pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { err.set(res.message || 'Could not save.'); return; }
        this.toasts.flash(res.message || 'Saved.');
        done();
        this.load();
      },
      error: async e => {
        if (needsStepUp(e) && retryOnStepUp) {
          this.stepUp.expired();
          if (await this.stepUp.ensure()) this.send(call, err, done, false);
          return;
        }
        err.set(apiMessage(e, 'Could not save.'));
      },
    });
  }
}
