import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import {
  BILLING_CYCLES, BillingCycle, BillingState, PlatformConsoleApi, SetLicenses, SetSubscription, SubscriptionMode,
  BranchApplications, SupportQueueRow, TenantBranch, TenantDeleteInfo, TenantDetail, TenantOperations, TenantOptions, TenantProfile, TenantSubscription, UpgradeRequest, apiMessage,
} from '../platform-api';
import { SUPPORT_STATUSES, sinceText, supportStatusLabel } from '../support/support-helpers';
import { BranchForm, appsBody, appsChanged, branchApps, branchForm, branchProblem, branchesAllowed } from './tenant-branch-helpers';
import { TenantTab, contactsOf, filterMembers, filterTickets, initialsOf, isOpenTicket, tabFrom, tabsFor, whenText } from './tenant-profile-helpers';
import { MODE_LABEL, extendProblem } from '../billing/billing-helpers';
import { UpgradeIntent, readIntent } from '../billing/upgrade-helpers';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { indiaToday, isoDate, onlyFreePlans, planOptionLabel, tierLabel } from '../plans/catalogue-helpers';
import { addDays, backupSize, cycleEnd, daysLeft, deleteProblem, deleteStepLabel, endsOn, licensesProblem, sendWithCode, stateLabel, subscriptionProblem, usersLabel } from './tenant-helpers';
import { TenantUsageComponent } from '../health/tenant-usage';
import { TenantBackupsComponent } from './tenant-backups';
import { TenantSupportAccessComponent } from './tenant-support-access';
import { TenantOpenDialogComponent } from './tenant-open-dialog';
import { TenantDatabaseComponent } from './tenant-database';
import { BranchPlans, allowedUsers, andList, bareBranches, branchOfSub, headOfficeOf, missingAt, plansByBranch } from './tenant-branch-plans';

type PlanForm = SetSubscription & { kind: 'plan'; title: string; isNew: boolean; branchLocationId: number | null; branchName: string };
type Panel =
  | PlanForm
  | { kind: 'cancel'; sub: TenantSubscription; reason: string }
  | (SetLicenses & { kind: 'licenses' })
  | { kind: 'billing'; billingState: BillingState; reason: string }
  | { kind: 'partner'; partnerId: number; reason: string }
  | { kind: 'extend'; sub: TenantSubscription; newEndsOn: string; reason: string }
  | { kind: 'status'; suspend: boolean; reason: string }
  | { kind: 'delete'; confirmCode: string; reason: string }
  | { kind: 'remove'; confirmCode: string; reason: string }
  | { kind: 'undelete'; reason: string }
  | (BranchForm & { kind: 'branch' });

/**
 * One tenant (tenants.view): its applications and plans with their dates, users used and licensed,
 * billing state, partner with history, the owner's invitation and the timeline of every change.
 * Plans, users and the billing state need subscriptions.change and the e-mailed code; the partner
 * needs tenants.edit.
 */
@Component({
  selector: 'app-platform-tenant',
  standalone: true,
  imports: [FormsModule, RouterLink, TenantUsageComponent, TenantBackupsComponent, TenantSupportAccessComponent, TenantDatabaseComponent, TenantOpenDialogComponent],
  templateUrl: './platform-tenant.html',
  styleUrl: './platform-tenant.scss',
})
export class PlatformTenantComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);
  readonly session = inject(PlatformSessionService);

  detail = signal<TenantDetail | null>(null);
  options = signal<TenantOptions | null>(null);
  ops = signal<TenantOperations | null>(null);
  /** The delete check, step, error and backups (MainDB 50). */
  deletion = signal<TenantDeleteInfo | null>(null);
  loading = signal(true);
  error = signal('');
  panel = signal<Panel | null>(null);
  saving = signal(false);
  formError = signal('');

  readonly today = indiaToday();
  readonly cycles = BILLING_CYCLES;
  readonly tierLabel = tierLabel;
  readonly planLabel = planOptionLabel;
  readonly onlyFree = onlyFreePlans;
  /** Route parameter :id */
  readonly companyId = signal(0);
  /** Being deleted or deleted: history only, nothing of it is changed (the API refuses it too). */
  readonly gone = computed(() => ['Deleting', 'Deleted'].includes(this.detail()?.company.status ?? ''));
  readonly canChange = computed(() => { this.session.me(); return this.session.has('subscriptions.change') && !this.gone(); });
  readonly canEdit = computed(() => { this.session.me(); return this.session.has('tenants.edit') && !this.gone(); });
  /** Open tenant (support, MainDB 55/86): an active tenant, for tenants.support. */
  readonly canOpenTenant = computed(() => {
    this.session.me();
    const c = this.detail()?.company;
    return this.session.has('tenants.support') && !!c && c.isActive && (c.status || 'Active') === 'Active';
  });
  /** The Open tenant dialog is shown. */
  readonly opening = signal(false);
  readonly canInvite = computed(() => { this.session.me(); return this.session.has('tenants.create') && !this.gone(); });
  readonly canExtend = computed(() => { this.session.me(); return this.session.has('subscriptions.extend') && !this.gone(); });
  readonly canSuspend = computed(() => { this.session.me(); return this.session.has('tenants.suspend') && !this.gone(); });
  readonly canDelete = computed(() => { this.session.me(); return this.session.has('tenants.delete'); });
  readonly openRequests = computed(() => (this.ops()?.upgradeRequests ?? []).filter(r => r.status === 'Open'));

  readonly open = computed(() => (this.detail()?.subscriptions ?? []).filter(s => s.state !== 'Cancelled'));
  readonly closed = computed(() => (this.detail()?.subscriptions ?? []).filter(s => s.state === 'Cancelled'));
  /** Applications the tenant does not have yet. */
  readonly addable = computed(() => {
    const has = new Set(this.open().map(s => s.moduleId));
    return (this.options()?.products ?? []).filter(p => !has.has(p.moduleId));
  });
  // ── tabs, full details (MainDB 71) and tickets ────────────────────
  readonly canTickets = computed(() => { this.session.me(); return this.session.has('support.tickets'); });
  readonly tabs = computed(() => tabsFor(this.canTickets()));
  tab = signal<TenantTab>('overview');
  profile = signal<TenantProfile | null>(null);
  profileError = signal('');
  tickets = signal<SupportQueueRow[]>([]);
  ticketsError = signal('');
  ticketStatus = signal('');
  ticketSearch = signal('');
  memberSearch = signal('');
  readonly supportStatuses = SUPPORT_STATUSES;
  readonly contacts = computed(() => contactsOf(this.profile()?.members ?? []));
  readonly activeMembers = computed(() => (this.profile()?.members ?? []).filter(m => m.isActive).length);
  readonly filteredMembers = computed(() => filterMembers(this.profile()?.members ?? [], this.memberSearch()));
  readonly openTickets = computed(() => this.tickets().filter(isOpenTicket));
  readonly unreadTickets = computed(() => this.tickets().filter(t => t.platformUnread).length);
  readonly filteredTickets = computed(() => filterTickets(this.tickets(), this.ticketStatus(), this.ticketSearch()));
  readonly waitingInvites = computed(() => (this.detail()?.invites ?? []).filter(i => i.inviteState !== 'Accepted' && !i.usedAt));
  readonly activity = computed(() => { const at = this.profile()?.company.lastActivityAt ?? null; return at ? whenText(at, this.today) : 'none yet'; });

  // ── branches and their applications (MainDB 72) ───────────────────
  branches = signal<TenantBranch[] | null>(null);
  branchesError = signal('');
  branchAppsData = signal<BranchApplications | null>(null);
  readonly activeBranches = computed(() => (this.branches() ?? []).filter(b => b.isActive).length);
  readonly branchesAllowed = computed(() => { const c = this.detail()?.company; return c ? branchesAllowed(c) : null; });
  readonly companyApps = computed(() => this.branchAppsData()?.applications ?? []);
  appsOf(b: TenantBranch) { return branchApps(this.branchAppsData(), b.locationId); }

  // ── plans per branch (MainDB 75) ──────────────────────────────────
  readonly headOffice = computed(() => headOfficeOf(this.detail()?.company.headOfficeLocationId, this.branches()));
  readonly branchGroups = computed(() => plansByBranch(this.branches(), this.open(), this.headOffice()));
  /** More than one branch: plans are shown and given per branch. */
  readonly multiBranch = computed(() => this.branchGroups().length > 1 || (this.branches() ?? []).filter(b => b.isActive).length > 1);
  /** Active branches without any plan (the notice on Subscriptions). */
  readonly bare = computed(() => this.detail()?.company.billingState === 'Managed' ? bareBranches(this.branchGroups()) : []);
  readonly bareNames = computed(() => andList(this.bare().map(g => g.name)));
  readonly bareApps = computed(() => andList([...new Set(this.open().map(s => s.moduleName))]));
  /** Users given free for the branches: from the branches just read (the API writes the same count), else from MainDB. */
  readonly freeUsers = computed(() => this.branches() ? Math.max(this.activeBranches() - 1, 0) : this.detail()?.company.freeBranchUsers ?? 0);
  /** Users allowed: MainDB's figure with today's free branch users. */
  readonly allowed = computed(() => {
    const c = this.detail()?.company;
    if (!c) return 0;
    return c.licensedUsers === null ? allowedUsers(this.freeUsers(), c.purchasedUsers) : c.licensedUsers - (c.freeBranchUsers ?? 0) + this.freeUsers();
  });
  /** Applications a branch has no plan for yet. */
  addableAt(g: BranchPlans) {
    const has = new Set(g.subs.map(s => s.moduleId));
    return (this.options()?.products ?? []).filter(p => !has.has(p.moduleId));
  }
  readonly onPlans = computed(() => this.detail()?.company.billingState === 'Managed');
  /** The open plans of a branch (Branches tab). */
  plansAt(b: TenantBranch): TenantSubscription[] { return this.branchGroups().find(g => g.locationId === b.locationId)?.subs ?? []; }
  /** "Standard", "Basic trial", "free". */
  planChip(s: TenantSubscription): string {
    return s.state === 'Free' ? 'free' : s.state === 'Trial' ? `${s.planName} trial` : s.state === 'Grace' ? `${s.planName}, grace` : s.planName;
  }
  missing(g: BranchPlans): string { return andList(missingAt(g, this.branchGroups())); }
  branchName(s: TenantSubscription): string {
    const id = branchOfSub(s, this.headOffice());
    return (this.branches() ?? []).find(b => b.locationId === id)?.locationName ?? 'Head Office';
  }
  /** The applications the plan form can add: those its branch has no plan for. */
  planAddable() {
    const p = this.panel() as PlanForm | null;
    const g = this.branchGroups().find(x => x.locationId === (p?.branchLocationId ?? null)) ?? this.branchGroups()[0];
    return g ? this.addableAt(g) : this.addable();
  }

  readonly inviteWaiting = computed(() => {
    const i = this.detail()?.invites ?? [];
    return i.length > 0 && !i.some(x => x.inviteState === 'Accepted');
  });

  /** Opened from an upgrade request (2026-12-13): the form to open once the tenant and the catalogue are read. */
  private intent: UpgradeIntent | null = null;
  /** The upgrade request this page was opened for, until its change is saved (then: Mark it done). */
  forRequest = signal<{ id: number; saved: boolean } | null>(null);

  private openIntent = effect(() => {
    const d = this.detail(), o = this.options(), i = this.intent;
    if (!d || !o || !i || this.panel()) return;
    this.intent = null;
    if (!this.canChange()) return;
    const why = `Upgrade request ${i.request}`;
    if (i.kind === 'Users') {
      this.openLicenses();
      const p = this.panel() as Extract<Panel, { kind: 'licenses' }>;
      // extra users need a valid-until date: one year from today when none is set yet (it can be changed)
      if (!p.validUntil || p.validUntil < this.today) this.patch({ validUntil: addDays(this.today, 365) });
      this.patch({ purchasedUsers: d.company.purchasedUsers + i.users, reason: `${why}: ${i.users} more ${i.users === 1 ? 'user' : 'users'}` });
    } else {
      const sub = d.subscriptions.find(x => x.moduleId === i.moduleId && (x.locationId ?? null) === null)
        ?? d.subscriptions.find(x => x.moduleId === i.moduleId) ?? null;
      this.openPlan(sub, i.moduleId);
      if (i.planId && this.plansOf(i.moduleId).some(p => p.planId === i.planId)) this.patch({ planId: i.planId });
      this.patch({ reason: why });
    }
  });

  /** Opened from Delete in the tenant list. */
  private askDelete = false;
  /** Opened from the Tenants list: Back goes there. */
  fromTenants = false;

  ngOnInit(): void {
    this.companyId.set(Number(this.route.snapshot.paramMap.get('id')) || 0);
    this.askDelete = this.route.snapshot.queryParamMap.get('action') === 'delete';
    this.fromTenants = this.route.snapshot.queryParamMap.get('from') === 'tenants';
    this.intent = readIntent(k => this.route.snapshot.queryParamMap.get(k));
    if (this.intent) this.forRequest.set({ id: this.intent.request, saved: false });
    this.tab.set(this.askDelete ? 'overview' : tabFrom(this.route.snapshot.queryParamMap.get('tab'), this.canTickets()));
    this.load();
    this.api.tenantOptions().subscribe({ next: res => { if (res.success) this.options.set(res.data ?? null); } });
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.tenant(this.companyId()).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not load the tenant.'); return; }
        this.detail.set(res.data ?? null);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the tenant.')),
    });
    this.api.tenantOperations(this.companyId()).subscribe({ next: res => { if (res.success) this.ops.set(res.data ?? null); } });
    this.api.tenantDelete(this.companyId()).subscribe({ next: res => {
      if (!res.success) return;
      this.deletion.set(res.data ?? null);
      // Delete in the tenant list opens this page with ?action=delete: the same box, once
      if (this.askDelete && res.data && this.canDelete()) {
        if (res.data.canRemove) this.openRemove();
        else if (res.data.blocked) {
          // say why at once, and show the Delete card (it is low on the page)
          this.toasts.flash('This tenant cannot be deleted now: ' + res.data.blocked, 'warning', 8000);
          setTimeout(() => document.getElementById('td-delete')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        } else if (!['Deleting', 'Deleted'].includes(res.data.status)) this.openDelete();
      }
      this.askDelete = false;
    } });
    this.loadBranches();
    this.api.tenantProfile(this.companyId()).subscribe({
      next: res => { this.profileError.set(res.success ? '' : res.message || 'Could not load the details.'); if (res.success) this.profile.set(res.data ?? null); },
      error: err => this.profileError.set(apiMessage(err, 'Could not load the details.')),
    });
    if (this.canTickets()) {
      this.api.supportQueue({ status: 'All', assigned: 'All', search: '', companyId: this.companyId() }).subscribe({
        next: res => { this.ticketsError.set(res.success ? '' : res.message || 'Could not load the tickets.'); if (res.success) this.tickets.set(res.data?.rows ?? []); },
        error: err => this.ticketsError.set(apiMessage(err, 'Could not load the tickets.')),
      });
    }
  }

  /** The branches live in the company database: read them when it is ready. */
  loadBranches(): void {
    this.branchesError.set('');
    this.api.tenantBranches(this.companyId()).subscribe({
      next: res => { if (res.success) this.branches.set(res.data ?? []); else { this.branches.set(null); this.branchesError.set(res.message || 'Could not read the branches.'); } },
      error: err => { this.branches.set(null); this.branchesError.set(apiMessage(err, 'Could not read the branches.')); },
    });
    this.api.branchApplications(this.companyId()).subscribe({
      next: res => { if (res.success) this.branchAppsData.set(res.data ?? null); },
    });
  }

  openBranch(b: TenantBranch | null): void {
    this.formError.set('');
    this.panel.set({ kind: 'branch', ...branchForm(b, this.branchAppsData()) });
  }

  toggleBranchApp(moduleId: number, on: boolean): void {
    const p = this.panel() as Extract<Panel, { kind: 'branch' }>;
    this.patch({ moduleIds: on ? [...new Set([...p.moduleIds, moduleId])] : p.moduleIds.filter(id => id !== moduleId) });
  }

  branchAppsChanged(): boolean { const p = this.panel(); return p?.kind === 'branch' && appsChanged(p); }

  /** Saves the branch, then (when they changed) its applications with the e-mailed code. */
  saveBranch(): void {
    const p = this.panel() as Extract<Panel, { kind: 'branch' }>;
    const problem = branchProblem(p);
    if (problem) { this.formError.set(problem); return; }
    if (this.saving()) return;
    const body: TenantBranch = {
      locationId: p.locationId, locationName: p.locationName.trim(), locationCode: p.locationCode.trim(),
      address: p.address.trim(), city: p.city.trim(), isActive: p.isActive,
    };
    this.formError.set('');
    this.saving.set(true);
    this.api.saveTenantBranch(this.companyId(), body).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.formError.set(res.message || 'Could not save.'); return; }
        const locationId = p.locationId || Number(res.data) || 0;
        if (!appsChanged(p) || !locationId) { this.branchDone(res.message); return; }
        void sendWithCode(this.stepUp, () => this.api.setBranchApplications(this.companyId(), { locationId, moduleIds: appsBody(p), reason: p.reason.trim() }), {
          ok: r => this.branchDone(r.message),
          // the branch itself is saved: keep the box open for the applications
          fail: message => { this.patch({ locationId, startMode: p.startMode }); this.formError.set('The branch was saved, but not its applications: ' + message); this.loadBranches(); },
          busy: b => this.saving.set(b),
        });
      },
      error: err => this.formError.set(apiMessage(err, 'Could not save.')),
    });
  }

  private branchDone(message: string | undefined): void {
    this.toasts.flash(message || 'Saved.');
    this.panel.set(null);
    this.loadBranches();
  }

  /** Opens a tab and keeps it in the address (?tab=), so Back and a shared link land on it. */
  setTab(t: TenantTab): void {
    this.tab.set(t);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: t === 'overview' ? null : t, action: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  statusText(s: string): string { return supportStatusLabel(s); }
  ticketTone(s: string): 'ok' | 'warn' | 'plain' | 'navy' { return s === 'Open' ? 'navy' : s === 'WaitingOnCustomer' ? 'warn' : s === 'Resolved' ? 'ok' : 'plain'; }
  since(v: string | null): string { return sinceText(v); }
  when(v: string | null): string { return whenText(v, this.today); }
  initialsOf(name: string): string { return initialsOf(name); }

  // ── display ──────────────────────────────────────────────────────

  ends(s: TenantSubscription): string | null { return endsOn(s); }
  left(s: TenantSubscription): number | null { return daysLeft(endsOn(s), this.today); }
  label(s: TenantSubscription): string { return stateLabel(s.state); }
  date(v: string | null | undefined): string { return isoDate(v); }
  /** Two letters for the badge in the page header. */
  readonly initials = computed(() => (this.detail()?.company.companyName ?? '')
    .split(/\s+/).filter(w => /[A-Za-z0-9]/.test(w)).slice(0, 2).map(w => w.replace(/[^A-Za-z0-9]/g, '')[0]?.toUpperCase() ?? '').join('') || '?');
  /** Colour of the status pill: ok (Active), warn (Suspended), bad (being deleted, deleted, delete stopped). */
  statusTone(status: string): 'ok' | 'warn' | 'bad' { return status === 'Active' ? 'ok' : status === 'Suspended' ? 'warn' : 'bad'; }
  users(): string { const c = this.detail()?.company; return c ? usersLabel(c.usedUsers, c.licensedUsers) : ''; }
  over(): boolean { const c = this.detail()?.company; return !!c && c.licensedUsers !== null && c.usedUsers > c.licensedUsers; }
  plansOf(moduleId: number) { return (this.options()?.plans ?? []).filter(p => p.moduleId === moduleId); }
  cycleLabel(key: string): string { return this.cycles.find(c => c.key === key)?.label ?? key; }
  canExtendSub(s: TenantSubscription): boolean { return this.canExtend() && ['Trial', 'Active', 'Grace'].includes(s.state); }
  mode(m: string): string { return MODE_LABEL[m] ?? m; }
  step(s: string | null): string { return deleteStepLabel(s); }
  size(bytes: number | null): string { return backupSize(bytes); }
  /** The delete can be called off: it failed, or the worker has not taken it yet. */
  canCallOff(i: TenantDeleteInfo): boolean { return i.status === 'DeleteFailed' || (i.status === 'Deleting' && !i.deleteStarted); }
  wanted(r: UpgradeRequest): string {
    return r.kind === 'Users' ? `${r.wantedUsers} more ${r.wantedUsers === 1 ? 'user' : 'users'}` : `${r.moduleName}: ${r.wantedPlanName}`;
  }

  timelineText(t: TenantDetail['timeline'][number]): string {
    if (t.kind === 'License') return `Extra users ${t.oldUsers ?? 0} → ${t.newUsers}` + (t.newEndsOn ? `, valid until ${isoDate(t.newEndsOn)}` : '');
    const plan = t.oldPlanName && t.newPlanName && t.oldPlanName !== t.newPlanName ? `${t.oldPlanName} → ${t.newPlanName}` : (t.newPlanName || t.oldPlanName);
    const until = t.newEndsOn ? `, until ${isoDate(t.newEndsOn)}` : '';
    return `${t.moduleName}: ${t.eventType.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()} · ${plan}${until}`;
  }

  // ── panels ───────────────────────────────────────────────────────

  openPlan(s: TenantSubscription | null, moduleId = 0, g: BranchPlans | null = null): void {
    const group = g ?? this.branchGroups()[0] ?? null;
    const at = this.multiBranch() && group ? ` at ${group.name}` : '';
    const module = s?.moduleId ?? (moduleId || (group ? this.addableAt(group)[0]?.moduleId : this.addable()[0]?.moduleId) || 0);
    const plans = this.plansOf(module);
    const plan = s ? plans.find(p => p.planId === s.planId) ?? plans[0] : plans.find(p => p.isDefaultTrial) ?? plans.find(p => !p.isFree) ?? plans[0];
    const mode: SubscriptionMode = plan?.isFree ? 'Free' : s?.state === 'Active' ? 'Paid' : 'Trial';
    this.formError.set('');
    this.panel.set({
      kind: 'plan', isNew: !s, title: s ? `Plan of ${s.moduleName}${at}` : `Add an application${at}`,
      branchLocationId: group?.locationId ?? null, branchName: group?.name ?? '',
      moduleId: module, planId: plan?.planId ?? 0, mode,
      billingCycle: (s?.billingCycle as BillingCycle) || 'Yearly',
      endsOn: mode === 'Free' ? null : (endsOn(s ?? { state: 'Free', trialEndsOn: null, periodEndsOn: null, graceEndsOn: null }) ?? addDays(this.today, plan?.trialDays || 14)),
      reason: '', rowVer: s?.rowVer ?? null,
    });
  }

  patch(change: Partial<Record<string, unknown>>): void {
    const p = this.panel();
    if (p) this.panel.set({ ...p, ...change } as Panel);
  }

  onPlanModule(moduleId: number): void {
    const plans = this.plansOf(Number(moduleId));
    const plan = plans.find(p => p.isDefaultTrial) ?? plans.find(p => !p.isFree) ?? plans[0];
    this.patch({ moduleId: Number(moduleId), planId: plan?.planId ?? 0, mode: plan?.isFree ? 'Free' : 'Trial' });
  }

  onPlanChoice(planId: number): void {
    const plan = (this.options()?.plans ?? []).find(p => p.planId === Number(planId));
    const p = this.panel() as PlanForm;
    const mode: SubscriptionMode = plan?.isFree ? 'Free' : p.mode === 'Free' ? 'Trial' : p.mode;
    this.patch({ planId: Number(planId), mode, endsOn: mode === 'Free' ? null : p.endsOn ?? addDays(this.today, plan?.trialDays || 14) });
  }

  onMode(mode: SubscriptionMode): void {
    const p = this.panel() as PlanForm;
    const plan = (this.options()?.plans ?? []).find(x => x.planId === p.planId);
    const endsOn = mode === 'Free' ? null
      : mode === 'Paid' ? cycleEnd(this.today, p.billingCycle ?? 'Yearly')
      : addDays(this.today, plan?.trialDays || 14);
    this.patch({ mode, endsOn });
  }

  onCycle(cycle: BillingCycle): void { this.patch({ billingCycle: cycle, endsOn: cycleEnd(this.today, cycle) }); }

  isFreePlan(planId: number): boolean { return !!(this.options()?.plans ?? []).find(p => p.planId === Number(planId))?.isFree; }

  savePlan(): void {
    const p = this.panel() as PlanForm;
    const body: SetSubscription = {
      moduleId: Number(p.moduleId), planId: Number(p.planId), mode: p.mode,
      billingCycle: p.mode === 'Paid' ? p.billingCycle : null, endsOn: p.mode === 'Free' ? null : p.endsOn,
      reason: p.reason.trim(), rowVer: p.rowVer,
      // the branch the plan is for; the head office's goes as the Head Office plan (the API normalises it too)
      locationId: p.branchLocationId !== null && p.branchLocationId !== this.headOffice() ? p.branchLocationId : null,
    };
    const problem = subscriptionProblem(body, this.today);
    if (problem) { this.formError.set(problem); return; }
    this.send(() => this.api.setSubscription(this.companyId(), body));
  }

  openCancel(sub: TenantSubscription): void { this.formError.set(''); this.panel.set({ kind: 'cancel', sub, reason: '' }); }

  saveCancel(): void {
    const p = this.panel() as Extract<Panel, { kind: 'cancel' }>;
    if (!p.reason.trim()) { this.formError.set('Give the reason.'); return; }
    this.send(() => this.api.cancelSubscription(this.companyId(), { subscriptionId: p.sub.subscriptionId, reason: p.reason.trim(), rowVer: p.sub.rowVer }));
  }

  openLicenses(): void {
    const c = this.detail()!.company;
    this.formError.set('');
    this.panel.set({ kind: 'licenses', purchasedUsers: c.purchasedUsers, purchasedBranches: c.purchasedBranches ?? 0, validUntil: isoDate(c.licensesValidUntil) || null, reason: '', rowVer: c.licenseRowVer || null });
  }

  saveLicenses(): void {
    const p = this.panel() as Extract<Panel, { kind: 'licenses' }>;
    const body: SetLicenses = { purchasedUsers: Number(p.purchasedUsers), purchasedBranches: Number(p.purchasedBranches) || 0, validUntil: p.validUntil || null, reason: p.reason.trim(), rowVer: p.rowVer };
    const problem = licensesProblem(body, this.today);
    if (problem) { this.formError.set(problem); return; }
    this.send(() => this.api.setLicenses(this.companyId(), body));
  }

  openBilling(): void {
    const c = this.detail()!.company;
    this.formError.set('');
    this.panel.set({ kind: 'billing', billingState: c.billingState === 'Managed' ? 'Unassigned' : 'Managed', reason: '' });
  }

  saveBilling(): void {
    const p = this.panel() as Extract<Panel, { kind: 'billing' }>;
    if (!p.reason.trim()) { this.formError.set('Give the reason.'); return; }
    this.send(() => this.api.setBillingState(this.companyId(), { billingState: p.billingState, reason: p.reason.trim() }));
  }

  openPartner(): void {
    this.formError.set('');
    this.panel.set({ kind: 'partner', partnerId: this.detail()!.company.partnerId, reason: '' });
  }

  savePartner(): void {
    const p = this.panel() as Extract<Panel, { kind: 'partner' }>;
    if (!p.reason.trim()) { this.formError.set('Give the reason for the change.'); return; }
    if (this.saving()) return;
    this.saving.set(true);
    this.api.setTenantPartner(this.companyId(), { partnerId: Number(p.partnerId), reason: p.reason.trim() })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: res => res.success ? this.done(res.message) : this.formError.set(res.message || 'Could not save.'),
        error: err => this.formError.set(apiMessage(err, 'Could not save.')),
      });
  }

  resendInvite(): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.api.renewOwnerInvite(this.companyId()).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => { this.toasts.flash(res.message || (res.success ? 'Sent.' : 'Could not send.'), res.success ? 'success' : 'error'); if (res.success) this.load(); },
      error: err => this.toasts.flash(apiMessage(err, 'Could not send.'), 'error'),
    });
  }

  openExtend(sub: TenantSubscription): void {
    const current = endsOn(sub);
    const from = current && current >= this.today ? current : this.today;
    this.formError.set('');
    this.panel.set({ kind: 'extend', sub, newEndsOn: addDays(from, sub.state === 'Trial' ? 7 : 30), reason: '' });
  }

  extendBy(days: number): void {
    const p = this.panel() as Extract<Panel, { kind: 'extend' }>;
    const current = endsOn(p.sub);
    this.patch({ newEndsOn: addDays(current && current >= this.today ? current : this.today, days) });
  }

  saveExtend(): void {
    const p = this.panel() as Extract<Panel, { kind: 'extend' }>;
    const problem = extendProblem({ newEndsOn: p.newEndsOn, reason: p.reason }, endsOn(p.sub), p.sub.state === 'Grace', this.today);
    if (problem) { this.formError.set(problem); return; }
    this.send(() => this.api.extendSubscription(this.companyId(), {
      subscriptionId: p.sub.subscriptionId, newEndsOn: p.newEndsOn, reason: p.reason.trim(), rowVer: p.sub.rowVer,
    }));
  }

  openStatus(): void {
    this.formError.set('');
    this.panel.set({ kind: 'status', suspend: this.detail()!.company.status !== 'Suspended', reason: '' });
  }

  saveStatus(): void {
    const p = this.panel() as Extract<Panel, { kind: 'status' }>;
    if (!p.reason.trim()) { this.formError.set(p.suspend ? 'Give the reason: the users of the tenant see it.' : 'Give the reason.'); return; }
    this.send(() => this.api.setTenantStatus(this.companyId(), { suspend: p.suspend, reason: p.reason.trim() }));
  }

  openDelete(): void { this.formError.set(''); this.panel.set({ kind: 'delete', confirmCode: '', reason: '' }); }

  saveDelete(): void {
    const p = this.panel() as Extract<Panel, { kind: 'delete' }>;
    const problem = deleteProblem(p, this.detail()?.company.companyCode ?? '');
    if (problem) { this.formError.set(problem); return; }
    this.send(() => this.api.requestTenantDelete(this.companyId(), { confirmCode: p.confirmCode.trim(), reason: p.reason.trim() }), true);
  }

  openRemove(): void { this.formError.set(''); this.panel.set({ kind: 'remove', confirmCode: '', reason: '' }); }

  saveRemove(): void {
    const p = this.panel() as Extract<Panel, { kind: 'remove' }>;
    const problem = deleteProblem(p, this.detail()?.company.companyCode ?? this.deletion()?.companyCode ?? '');
    if (problem) { this.formError.set(problem); return; }
    this.send(() => this.api.removeTenant(this.companyId(), { confirmCode: p.confirmCode.trim(), reason: p.reason.trim() }), true);
  }

  openUndelete(): void { this.formError.set(''); this.panel.set({ kind: 'undelete', reason: '' }); }

  saveUndelete(): void {
    const p = this.panel() as Extract<Panel, { kind: 'undelete' }>;
    if (!p.reason.trim()) { this.formError.set('Give the reason.'); return; }
    this.send(() => this.api.cancelTenantDelete(this.companyId(), p.reason.trim()));
  }

  close(): void { if (!this.saving()) this.panel.set(null); }

  /** leave: after a delete or a remove, back to the list the tenant was opened from (its status shows there). */
  private send(call: () => ReturnType<PlatformConsoleApi['setLicenses']>, leave = false): void {
    if (this.saving()) return;
    this.formError.set('');
    void sendWithCode(this.stepUp, call, {
      ok: res => leave ? this.leave(res.message) : this.done(res.message),
      fail: message => this.formError.set(message),
      busy: b => this.saving.set(b),
    });
  }

  /** Back to Tenants (or Subscriptions) with the message. */
  private leave(message: string | undefined): void {
    this.toasts.flash(message || 'Saved.');
    this.panel.set(null);
    void (this.fromTenants
      ? this.router.navigate(['/platform/admin'], { queryParams: { section: 'companies' } })
      : this.router.navigate(['/platform/tenants']));
  }

  private done(message: string | undefined): void {
    this.toasts.flash(message || 'Saved.');
    const r = this.forRequest();
    if (r && !r.saved) this.forRequest.set({ ...r, saved: true });
    this.panel.set(null);
    this.load();
  }
}
