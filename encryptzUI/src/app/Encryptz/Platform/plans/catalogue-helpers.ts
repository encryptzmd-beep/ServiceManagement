import { DEFAULT_TIERS, BillingCycle, CatalogueFeature, PriceRow, SalesPartner, SaveFeature, SavePlan, SaveSalesPartner, SetPrice } from '../platform-api';

/** Features nobody reads any more (branches are licenses now): not shown, their stored value is kept as it is. */
const HIDDEN_FEATURES = ['MaxBranches'];
export function visibleFeatures<T extends { featureKey: string }>(list: T[]): T[] {
  return list.filter(f => !HIDDEN_FEATURES.includes(f.featureKey));
}

/** "Professional" for tier 3 (empty when unknown). */
export function tierLabel(tierId: number | undefined | null): string {
  return DEFAULT_TIERS.find(t => t.tierId === tierId)?.tierName ?? '';
}

/**
 * A plan in a plan list: "CRM Basic · Basic", "Free — no charge (Enterprise menus)".
 * The Free plans are on the Enterprise tier (MainDB 66 kept every older plan's menus), so the
 * tier of a free plan is said as the menus it gives, not as something it costs.
 */
export function planOptionLabel(p: { planName: string; tierId?: number | null; isFree?: boolean }): string {
  const tier = tierLabel(p.tierId);
  if (p.isFree) return `${p.planName} — no charge${tier ? ` (${tier} menus)` : ''}`;
  return tier ? `${p.planName} · ${tier}` : p.planName;
}

/** The application has plans, but only free ones: nothing can be sold as a trial or paid yet. */
export function onlyFreePlans(plans: { isFree?: boolean }[]): boolean {
  return plans.length > 0 && plans.every(p => !!p.isFree);
}

/** Today in India as yyyy-mm-dd (prices start today or later, India time). */
export function indiaToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** yyyy-mm-dd of an API date ("2026-12-07T00:00:00"). */
export function isoDate(value: string | null | undefined): string {
  return (value ?? '').slice(0, 10);
}

/** ₹1,23,456.50 (Indian grouping; no decimals when whole). */
export function rupees(amount: number): string {
  const whole = Math.round(amount * 100) % 100 === 0;
  return '₹' + amount.toLocaleString('en-IN', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
}

const PER: Record<BillingCycle, string> = { Monthly: 'month', Quarterly: 'quarter', HalfYearly: 'half-year', Yearly: 'year' };
export function perCycle(cycle: BillingCycle): string { return PER[cycle]; }

/** The price that applies on the day, or null. */
export function priceOn(prices: PriceRow[], cycle: BillingCycle, day: string): PriceRow | null {
  return prices.find(p => p.billingCycle === cycle && isoDate(p.effectiveFrom) <= day
    && (!p.effectiveTo || isoDate(p.effectiveTo) >= day)) ?? null;
}

/** The next price that starts after the day, or null. */
export function nextPrice(prices: PriceRow[], cycle: BillingCycle, day: string): PriceRow | null {
  return prices.filter(p => p.billingCycle === cycle && isoDate(p.effectiveFrom) > day)
    .sort((a, b) => isoDate(a.effectiveFrom).localeCompare(isoDate(b.effectiveFrom)))[0] ?? null;
}

/** "5", "No limit", "On" / "Off" for a feature value; a feature without a value is off / 0. */
export function featureValueLabel(feature: Pick<CatalogueFeature, 'valueType'>, value: number | undefined): string {
  if (feature.valueType === 'Flag') return value === 1 ? 'On' : 'Off';
  if (value === undefined) return '0';
  return value === -1 ? 'No limit' : String(value);
}

const CODE = /^[A-Z0-9_-]{2,40}$/;

/** The plan form's checks before the API's own. Null when it can be saved. */
export function planProblem(f: SavePlan): string | null {
  if (!CODE.test(f.planCode.trim().toUpperCase())) return 'The plan code needs 2 to 40 letters, digits, - or _.';
  if (!f.planName.trim()) return 'Give the plan a name.';
  if (![1, 2, 3, 4].includes(Number(f.tierId))) return 'Choose a tier from Basic to Enterprise.';
  if (!(f.trialDays >= 0 && f.trialDays <= 365) || !(f.graceDays >= 0 && f.graceDays <= 90)) return 'Trial days are 0 to 365 and grace days 0 to 90.';
  if (f.isDefaultTrial && f.isFree) return 'A Free plan cannot be the default trial.';
  if (f.isDefaultTrial && f.trialDays < 1) return 'The default trial plan needs at least 1 trial day.';
  if (f.features.some(x => !Number.isInteger(x.value) || x.value < -1)) return 'A limit is a whole number (or no limit).';
  return null;
}

/** The price form's checks (setting needs a price; ending does not). */
export function priceProblem(f: SetPrice, today: string): string | null {
  if (!f.effectiveFrom || f.effectiveFrom < today) return 'A price starts today or later.';
  if (f.price !== null) {
    if (!(f.price >= 0)) return 'Enter the price (0 or more).';
    if (Math.abs(Math.round(f.price * 100) - f.price * 100) > 1e-6) return 'The price has at most 2 decimals.';
    if (!(f.gstPercent >= 0 && f.gstPercent <= 28)) return 'GST is 0 to 28 %.';
  }
  return null;
}

export function featureProblem(f: SaveFeature): string | null {
  if (!/^[A-Za-z0-9_]{2,50}$/.test(f.featureKey.trim())) return 'The key needs 2 to 50 letters, digits or _ (for example MaxBranches).';
  if (!f.name.trim()) return 'Give the feature a name.';
  return null;
}

export function partnerProblem(f: SaveSalesPartner): string | null {
  if (!/^[A-Z0-9_-]{2,30}$/.test(f.partnerCode.trim().toUpperCase())) return 'The partner code needs 2 to 30 letters, digits, - or _.';
  if (!f.partnerName.trim()) return 'Enter the partner\'s name.';
  if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return 'Enter a valid e-mail.';
  if (f.gstin.trim() && !/^[A-Z0-9]{15}$/.test(f.gstin.trim().toUpperCase())) return 'A GSTIN has 15 letters and digits.';
  return null;
}

/** The sign-up link that sets this partner on a new company (read by self sign-up, Phase 3). */
export function referralLink(origin: string, partner: Pick<SalesPartner, 'referralCode'>): string {
  return `${origin.replace(/\/+$/, '')}/register?partner=${encodeURIComponent(partner.referralCode)}`;
}
