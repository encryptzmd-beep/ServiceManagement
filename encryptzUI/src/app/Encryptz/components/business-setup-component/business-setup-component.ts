import { Component, DestroyRef, ElementRef, OnInit, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { timeout } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { NewCompanyForm, emptyCompanyForm, requestErrorMessage, suggestCompanyCode } from '../../Auth/company-creation';
import {
  BillingCycle, SignupApplication, SignupPlan, SignupProduct, afterTrialText, canChoose, cycleOf, cyclesOf, dayText,
  fromText, inBusinessWords, onlyPlan, priceOf, rupees, validateBusiness,
} from '../../Auth/signup-plans';
import { UppercaseInputDirective } from '../shared/uppercase-input';

/**
 * Set up your business (MainDB 84, SignupChoosePlans; mock docs/mockups/create-business-plans.html): the
 * applications, a plan for each, the business details, then check and create. Nothing is chosen for the
 * customer. A paid plan starts with its trial and nothing is paid here; the server checks every plan and
 * price again and writes the business with its plans in one go.
 */
@Component({
  selector: 'app-business-setup',
  standalone: true,
  imports: [FormsModule, UppercaseInputDirective],
  templateUrl: './business-setup-component.html',
  styleUrl: './business-setup-component.scss',
})
export class BusinessSetupComponent implements OnInit {
  private auth = inject(AuthService);
  private destroyRef = inject(DestroyRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly cancelled = output<void>();
  /** The new business; its database is being set up. */
  readonly created = output<number>();
  /** The answer was lost: the business may have been made after all. */
  readonly unsure = output<void>();

  readonly steps = ['Applications', 'Plans', 'Business details', 'Check and create'];
  step = signal(1);
  apps = signal<SignupApplication[]>([]);
  loading = signal(true);
  loadError = signal('');
  error = signal('');
  creating = signal(false);

  /** The chosen applications, in the order of the list. */
  private picked = signal<ReadonlySet<number>>(new Set());
  readonly chosen = computed(() => this.apps().filter(a => this.picked().has(a.moduleId)));
  private plans = signal<Readonly<Record<number, number>>>({});

  private wantedCycle = signal<BillingCycle>('Monthly');
  readonly cycles = computed(() => cyclesOf(this.chosen()));
  /** The cycle asked for, or the first one sold when none of the chosen plans has it. */
  readonly cycle = computed<BillingCycle>(() =>
    this.cycles().some(c => c.key === this.wantedCycle()) ? this.wantedCycle() : this.cycles()[0]?.key ?? 'Monthly');
  readonly per = computed(() => cycleOf(this.cycle()).per);

  form: NewCompanyForm = { ...emptyCompanyForm(), firstBranchName: 'Head Office' };
  private codeTyped = false;

  /** Sales uses the product list and despatch of Supply Chain. */
  readonly supplyTip = computed(() => {
    const has = (key: string) => this.chosen().some(a => a.moduleKey === key);
    return has('SALES') && !has('SUPPLYCHAIN') ? this.apps().find(a => a.moduleKey === 'SUPPLYCHAIN') ?? null : null;
  });

  /** Each chosen application with the plan chosen for it (null = not chosen yet, or not sold in this cycle). */
  readonly lines = computed(() => this.chosen().map(app => {
    const plan = app.plans.find(p => p.planId === this.plans()[app.moduleId]) ?? onlyPlan(app);
    const open = plan && canChoose(plan, this.cycle()) ? plan : null;
    return { app, plan: open, price: open && !open.isFree ? priceOf(open, this.cycle()) : null };
  }));
  readonly paid = computed(() => this.lines().filter(l => l.price).map(l => ({ app: l.app, plan: l.plan!, price: l.price! })));
  readonly total = computed(() => this.paid().reduce((sum, l) => sum + l.price.price, 0));
  readonly afterTrial = computed(() => afterTrialText(this.paid()));
  readonly anyPaid = computed(() => this.chosen().some(a => a.plans.some(p => !p.isFree)));
  /** "14" when every paid plan on the page has the same trial, else ''. */
  readonly trialDays = computed(() => {
    const days = new Set(this.chosen().flatMap(a => a.plans.filter(p => !p.isFree).map(p => p.trialDays)));
    return days.size === 1 ? String([...days][0]) : '';
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.loadError.set('');
    this.auth.getSignupCatalogue().pipe(timeout(20000), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success) { this.loadError.set(res.message || 'Could not load the applications.'); return; }
        this.apps.set(res.data ?? []);
      },
      error: err => {
        this.loading.set(false);
        this.loadError.set(requestErrorMessage(err, 'Could not load the applications.'));
      },
    });
  }

  // ── what the page shows ──────────────────────────────────────────
  readonly fromText = fromText;
  readonly rupees = rupees;
  readonly day = dayText;
  isPicked(app: SignupApplication): boolean { return this.picked().has(app.moduleId); }
  price(plan: SignupPlan) { return priceOf(plan, this.cycle()); }
  open(plan: SignupPlan): boolean { return canChoose(plan, this.cycle()); }
  cycleLabel(): string { return cycleOf(this.cycle()).label; }

  // ── choosing ─────────────────────────────────────────────────────
  toggle(app: SignupApplication): void {
    const next = new Set(this.picked());
    if (!next.delete(app.moduleId)) next.add(app.moduleId);
    this.picked.set(next);
    this.error.set('');
  }

  setCycle(c: BillingCycle): void { this.wantedCycle.set(c); this.error.set(''); }

  choose(app: SignupApplication, plan: SignupPlan): void {
    if (!this.open(plan)) return;
    this.plans.update(p => ({ ...p, [app.moduleId]: plan.planId }));
    this.error.set('');
  }

  onNameTyped(): void { if (!this.codeTyped) this.form.companyCode = suggestCompanyCode(this.form.companyName); }
  onCodeTyped(): void { this.codeTyped = true; }

  // ── steps ────────────────────────────────────────────────────────
  /** Why this step is not finished; '' when it is. */
  private problem(step: number): string {
    if (step === 1) return this.chosen().length === 0 ? 'Choose at least one application' : '';
    if (step === 2) {
      const open = this.lines().find(l => !l.plan);
      return open ? `Choose a plan for ${open.app.moduleName}` : '';
    }
    return step === 3 ? validateBusiness(this.form) : '';
  }

  next(): void {
    const problem = this.problem(this.step());
    if (problem) { this.error.set(problem); return; }
    this.go(this.step() + 1);
  }

  back(): void { if (this.step() === 1) this.cancelled.emit(); else this.go(this.step() - 1); }

  go(step: number): void {
    if (this.creating()) return;
    this.error.set('');
    this.step.set(step);
    // a new step starts at its top, and a screen reader hears its heading
    setTimeout(() => {
      this.host.nativeElement.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
      this.host.nativeElement.scrollIntoView?.({ block: 'start' });
    });
  }

  products(): SignupProduct[] {
    return this.lines().filter(l => l.plan).map(l => ({
      moduleId: l.app.moduleId, planId: l.plan!.planId,
      billingCycle: l.price ? this.cycle() : null, price: l.price?.price ?? null,
    }));
  }

  create(): void {
    if (this.creating()) return;
    for (const s of [1, 2, 3]) {
      const problem = this.problem(s);
      if (problem) { this.go(s); this.error.set(problem); return; }
    }
    this.error.set('');
    this.creating.set(true);
    this.auth.createCompany(this.form, this.products()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.creating.set(false);
        if (res.success && res.data) { this.created.emit(res.data.companyId); return; }
        this.refused(inBusinessWords(res.message || 'Your business could not be created. Please try again.'));
      },
      error: err => {
        this.creating.set(false);
        this.error.set(inBusinessWords(requestErrorMessage(err, 'Your business could not be created. Please try again.')));
        this.unsure.emit();
      },
    });
  }

  /** A refusal shows on the step where it is put right; plans that changed are read again. */
  private refused(message: string): void {
    if (/ code /i.test(message)) this.go(3);
    else if (/\bplans?\b/i.test(message)) { this.go(2); this.load(); }
    this.error.set(message);
  }
}
