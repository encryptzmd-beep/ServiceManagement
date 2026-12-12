import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, finalize } from 'rxjs';
import {
  CatalogueFeature, DEFAULT_TIERS, FeatureTierApp, FeatureTiersPage, PlatformConsoleApi, SaveFeature, SaveSharedFeature, apiMessage, needsStepUp,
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
  /** The applications it is in; none = a platform feature. */
  moduleIds: number[];
  /** The applications it was in when the form opened (to warn about the ones it leaves). */
  wasIn: number[];
}

/** Features that are not part of any application are listed as application 0. */
export const PLATFORM_APP: FeatureTierApp = {
  moduleId: 0, moduleKey: 'PLATFORM', moduleName: 'Platform (no application)', isReleased: true, isActive: true, sortOrder: -1, featureCount: 0,
};

/**
 * Features (plans.manage): the features of each commercial application, ticked against the
 * four tiers, laid out like Menus. One key is one feature: it can be in several applications
 * (the same ticks in each) or in none (a platform feature, listed first as "Platform"). The feature key is the code the system will check the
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
  private loaded = false;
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
  formAppSearch = signal('');

  readonly tiers = computed(() => this.page()?.tiers?.length ? this.page()!.tiers : DEFAULT_TIERS);
  /** Platform first, then the applications. */
  readonly allApps = computed(() => {
    const p = this.page();
    if (!p) return [];
    return [{ ...PLATFORM_APP, featureCount: p.features.filter(f => f.moduleId === 0).length }, ...p.applications];
  });
  readonly apps = computed(() => {
    const q = this.appSearch().trim().toLowerCase();
    return this.allApps().filter(a => !q || a.moduleName.toLowerCase().includes(q) || a.moduleKey.toLowerCase().includes(q));
  });
  readonly app = computed(() => this.allApps().find(a => a.moduleId === this.moduleId()) ?? null);
  /** The applications in the form's list (no Platform entry: none ticked means platform). */
  readonly formApps = computed(() => {
    const q = this.formAppSearch().trim().toLowerCase();
    return (this.page()?.applications ?? []).filter(a => !q || a.moduleName.toLowerCase().includes(q));
  });
  /** "CRM will lose Customer portal." for the applications unticked in the form. */
  readonly formWarning = computed(() => {
    const f = this.form();
    if (!f || f.isNew) return '';
    const lost = f.wasIn.filter(id => !f.moduleIds.includes(id)).map(id => this.appName(id));
    const name = f.name.trim() || f.featureKey;
    if (!lost.length) return '';
    const who = lost.length === 1 ? lost[0] : lost.slice(0, -1).join(', ') + ' and ' + lost[lost.length - 1];
    return f.moduleIds.length === 0 ? `${who} will lose ${name}; it becomes a platform feature.` : `${who} will lose ${name}.`;
  });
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
  appName(moduleId: number): string { return this.allApps().find(a => a.moduleId === moduleId)?.moduleName ?? ''; }

  /** The applications a feature is in (0 = platform). */
  placesOf(featureKey: string): number[] {
    return (this.page()?.features ?? []).filter(f => f.featureKey === featureKey).map(f => f.moduleId);
  }

  /** "Also in CRM, Sales" under a feature that is in more applications than the one open. */
  alsoIn(featureKey: string): string {
    const others = this.placesOf(featureKey).filter(id => id !== this.moduleId() && id !== 0).map(id => this.appName(id));
    return others.length ? 'Also in ' + others.join(', ') : '';
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.featureTiers().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not load the features.'); return; }
        this.page.set(res.data);
        const apps = res.data.applications;
        const wanted = this.route?.snapshot?.queryParamMap?.get('app')?.toUpperCase();
        const byKey = [PLATFORM_APP, ...apps].find(a => a.moduleKey.toUpperCase() === wanted);
        if (!this.loaded) {
          this.loaded = true;
          this.moduleId.set(byKey?.moduleId ?? apps.find(a => a.isReleased)?.moduleId ?? apps[0]?.moduleId ?? 0);
        }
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
    this.formAppSearch.set('');
    const next = Math.max(0, ...this.allFeatures().map(f => f.sortOrder)) + 10;
    const here = this.moduleId() === 0 ? [] : [this.moduleId()];
    this.form.set({
      isNew: true, moduleId: this.moduleId(), featureKey: '', name: '', valueType: 'Flag', description: '',
      sortOrder: next, isActive: true, tierIds: [], moduleIds: here, wasIn: [],
    });
  }

  editFeature(f: CatalogueFeature): void {
    this.formError.set('');
    this.formAppSearch.set('');
    const apps = this.placesOf(f.featureKey).filter(id => id !== 0);
    this.form.set({ ...f, isNew: false, tierIds: [], moduleIds: apps, wasIn: apps });
  }

  toggleFormApp(moduleId: number): void {
    const f = this.form();
    if (!f) return;
    this.patch({ moduleIds: f.moduleIds.includes(moduleId) ? f.moduleIds.filter(m => m !== moduleId) : [...f.moduleIds, moduleId] });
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
    if (body.featureKey.toLowerCase() === 'maxbranches') { this.formError.set('MaxBranches is a branch license now; choose another key.'); return; }
    if (f.isNew && (this.page()?.features ?? []).some(x => x.featureKey.toLowerCase() === body.featureKey.toLowerCase())) {
      this.formError.set('This key is already used by a feature. Edit that one instead.');
      return;
    }
    const shared: SaveSharedFeature = {
      featureKey: body.featureKey, name: body.name, valueType: body.valueType, description: body.description,
      sortOrder: body.sortOrder, isActive: body.isActive, moduleIds: [...f.moduleIds],
      // a new on / off feature brings its ticked tiers; otherwise the values it has are kept
      tiers: f.isNew ? (f.valueType === 'Flag' ? f.tierIds.map(tierId => ({ tierId, value: 1 })) : []) : null,
    };
    this.submit(() => this.api.saveSharedFeature(shared), this.formError, () => this.form.set(null));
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
