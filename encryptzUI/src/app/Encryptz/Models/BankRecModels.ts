/** Bank Reconciliation (page 56, ProjectDB 131): a bank account in the books beside the statement of the bank. */
export interface BankAccount { ledgerId: number; name: string; accountNo: string | null; templateId: number | null; }
export interface BankEntry {
  /** The voucher and its figures; a voucher changed later has another key. */ key: string; voucherId: number; /** An entry from before the books. */ oldEntryId: number; voucherTypeId: number | null; voucherNo: string | null; date: string;
  locationId: number | null; branchName: string | null; party: string | null; refType: number | null; refNo: string | null; paid: number; received: number; /** Cleared after the chosen day, or null. */ clearDate: string | null;
}
export interface BankLine { lineId: number; date: string; text: string; refNo: string | null; withdrawn: number; deposited: number; perhaps: BankEntry | null; others: number; }
export interface BankRec {
  banks: BankAccount[]; ledgerId: number; locationId: number; to: string; booksStart: string | null; /** Plus = Dr. */ bookBalance: number; paidCount: number; paid: number; receivedCount: number; received: number;
  /** At the bank already, the voucher is dated later. */ ahead: number; shouldBe: number; bankBalance: number | null; bankDate: string | null; lastLine: string | null; difference: number | null; linesNet: number; notExplained: number | null;
  /** Lines and entries with the same number and amount, not put together yet. */ sure: number; entries: BankEntry[]; entryCount: number; aheadEntries: BankEntry[]; lines: BankLine[]; lineCount: number;
}
export interface BankCleared extends BankEntry { matchId: number; /** 1 date typed, 2 by number, 3 said to be the same, 4 chosen by hand, 5 older entries together. */ how: number; byName: string | null; madeAt: string; lineText: string | null; }
export interface BankClearedPage { total: number; rows: BankCleared[]; }
export interface BankImportLine { date: string; text: string; refNo: string | null; withdrawn: number; deposited: number; balance: number | null; }
export interface BankImport { ledgerId: number; templateId: number; fileName: string; lines: BankImportLine[]; }
export interface BankPreview { from: string; to: string; lines: number; before: number; }
export interface BankImported { lines: number; matched: number; to: string; }
export interface BankStatement { statementId: number; fileName: string; fromDate: string; toDate: string; lines: number; skipped: number; importedAt: string; byName: string | null; matched: number; }
export interface BankTemplate {
  templateId: number; name: string; /** 1 day-month-year, 2 month-day-year, 3 year-month-day. */ dateOrder: number; /** 1 withdrawn and deposited apart, 2 one amount with Dr / Cr, 3 one amount, minus is withdrawn. */ amountKind: number;
  colDate: string | null; colText: string | null; colRef: string | null; colOut: string | null; colIn: string | null; colAmount: string | null; colSide: string | null; colBalance: string | null; accounts: number[];
}
export interface BankTemplates { banks: BankAccount[]; templates: BankTemplate[]; }
export interface BankOldEntry { ledgerId: number; date: string; received: boolean; party: string; refNo: string | null; amount: number; }
