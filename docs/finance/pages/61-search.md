# Page 61: Search everything (Ctrl+K)

Approved: 2027-01-01 ("ok, mock approved, go" on `docs/mockups/finance-search.html`).
Where: a window over any Finance page: Ctrl+K, Find on the Gateway, Find a page in the phone menu.

## Decisions

- One request for all kinds, 250 ms after the typing stops; the pages are found in the browser. Five of each kind, Show more 20 at a time.
- Rights: no right of its own. Each kind is looked for only with View on a page that shows it; balance and stock only with their report (`FinanceSearchController.ScopeOf`).
- Vouchers, serial numbers, balances and stock: only the branch chosen at the top. Balance and stock are those of today.
- Vouchers are also found by the party, and a voucher without a party by its ledgers, but not by cash and bank ledgers (they are in almost every voucher).
- From each way of finding, the newest 1,001 vouchers at most are taken, so that a word that is in thousands answers quickly; the count is then "1000+".
- Mobile, GSTIN and barcode from 4 characters on. Pages only where a word begins ("mary" does not bring Stock Summary).
- Enter before the answer came opens the first thing found (barcode reader).
- The page that is open already is made new when something else is opened on it, because many pages read their address only when they open.
- Not saved: a page tells by `dirty()`; masters without it by a Save that can be pressed. Asked only when leaving through the search; leaving by the menu does not ask (as before).
- Opened lately: in the browser only, per person and tenant, without amounts.
- Before, Ctrl+K opened the menu with Find a page; that box stays in the full menu.

## Database

`ProjectDB/138_Finance_Search.sql`: `fin.sp_Search` (reads only), index `IX_fin_Voucher_Search` on `fin.Voucher`. No data is changed. Before the new API.
Measured on a copy with 200,000 vouchers and 5,000 ledgers: 0.35 to 0.8 seconds (1.3 the first time).

## Code

- API `GET api/finance/search?q=&only=&skip=`: `FinanceSearchController`, `FinanceSearchService`, `SearchRules`.
- UI `finance-search-component`, `search-rules.ts`; opened by `finance-shell-component` (`openSearch`, `goFound`).

## Tests

- `EncryptzTests/SearchTests.cs` (amounts, rights, and every kind on LocalDB), `finance-search-component.spec.ts`, shell spec.
