/** The HSN / SAC list (MainDB 109 standard list, ProjectDB 85 a tenant's own list). */

export interface HsnStats { codes: number; goods: number; services: number; verified: number; notVerified: number; noRate: number; coming: number; }

export interface HsnListQuery { search?: string; kind?: '' | 'G' | 'S'; status?: string; asOn?: string; skip?: number; take?: number; }

export interface HsnListRow {
  hsnSacId: number; code: string; kind: 'G' | 'S'; description: string; uqc: string | null; isActive: boolean; isOwn: boolean;
  minRate: number | null; maxRate: number | null; rateCount: number; hasCess: boolean; allVerified: boolean | null;
  sinceDate: string | null; comingFrom: string | null; total: number; rateText: string; differsFromStandard: boolean;
}
export interface HsnList { rows: HsnListRow[]; total: number; }

export interface HsnHead { hsnSacId: number; code: string; kind: 'G' | 'S'; description: string; uqc: string | null; isActive: boolean; isOwn: boolean; createdAt: string; modifiedAt: string | null; version: number; }

export interface HsnRate {
  hsnSacRateId: number; hsnSacId: number; fromDate: string; toDate: string | null;
  /** 0 always, 1 sale value up to, 2 above, 3 description contains. */
  condType: number; condValue: number | null; condText: string | null; gstRate: number;
  /** 0 none, 1 %, 2 per unit, 3 % + per unit. */
  cessType: number; cessPercent: number | null; cessPerUnit: number | null;
  source: string | null; note: string | null; isVerified: boolean; verifiedAt: string | null; verifiedByName: string | null;
  stdRateId: number | null; createdAt: string; createdByName: string | null;
}
export interface HsnChange { hsnSacChangeId: number; hsnSacRateId: number | null; action: string; detail: string | null; changedAt: string; changedByName: string | null; }
export interface HsnDetail { head: HsnHead; rates: HsnRate[]; changes: HsnChange[]; standardRates: HsnRate[] | null; }

export interface HsnSave { hsnSacId: number; code: string; kind: string; description: string; uqc: string | null; isActive: boolean; version: number | null; }
export interface HsnRateAdd {
  hsnSacId: number; fromDate: string; condType: number; condValue: number | null; condText: string | null; gstRate: number | null;
  cessType: number; cessPercent: number | null; cessPerUnit: number | null; source: string | null; note: string | null; isVerified: boolean;
}

export interface HsnImportRow {
  rowNumber: number; code: string | null; kind: string | null; description: string | null; uqc: string | null; fromDate: string | null;
  gstRate: number | null; cessPercent: number | null; cessPerUnit: number | null; source: string | null; verified: boolean;
  result?: string | null; ready?: boolean;
}
export interface HsnImportResult { rows: HsnImportRow[]; ready: number; refused: number; applied: number; }

export interface HsnMode { mode: 'Standard' | 'Own'; copyChangeId: number | null; ownCount: number; ownCodes: number; pendingChanges: number; }

export interface HsnStdChange {
  hsnSacChangeId: number; action: 'Created' | 'RateAdded'; changedAt: string; code: string; kind: 'G' | 'S'; description: string; uqc: string | null;
  hsnSacRateId: number | null; fromDate: string | null; toDate: string | null; condType: number | null; condValue: number | null; condText: string | null;
  gstRate: number | null; cessType: number | null; cessPercent: number | null; cessPerUnit: number | null; source: string | null; isVerified: boolean | null;
  total: number; yourRate: string | null; inYourList: boolean;
}
