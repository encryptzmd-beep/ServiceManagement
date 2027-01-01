/** Finance › Search everything (Ctrl+K, page 61). total: how many there are in all, the same on every row. */
export interface SearchLedger { ledgerId: number; name: string | null; groupName: string | null; alias: string | null; gstin: string | null; mobile: string | null; isActive: boolean; balance: number | null; total: number; }
export interface SearchItem { itemId: number; name: string | null; groupName: string | null; code: string | null; barcode: string | null; isActive: boolean; unit: string | null; stock: number | null; total: number; }
/** state: 1 in stock, 2 with the customer, 3 at a job worker, 0 gone. */
export interface SearchSerial { itemId: number; itemName: string | null; serialNo: string; state: number; whereName: string | null; total: number; }
export interface SearchVoucher {
  byAmount: boolean; voucherId: number; voucherTypeId: number; typeName: string | null; withItems: boolean; voucherNo: string | null; voucherDate: string; amount: number; status: number;
  name: string | null; partyRefNo: string | null; reference: string | null; chequeNo: string | null; total: number;
}
export interface SearchResult { amount: number | null; ledgers: SearchLedger[]; items: SearchItem[]; serials: SearchSerial[]; vouchers: SearchVoucher[]; }
/** What "Show more" asks for, one at a time; the pages are found in the browser. */
export type SearchKind = 'ledgers' | 'items' | 'serials' | 'vouchers' | 'amount';
