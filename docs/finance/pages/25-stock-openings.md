# Page 25: Stock openings

TODO: F3.4 Stock openings (item × godown × batch × serial, qty and rate; D15).
Mock: `docs/mockups/finance-stock-openings.html`.
Where: Finance › Masters › Opening Balances, tab **Stock** (Alt+3), today shown greyed "comes with Items".
Who: the same rights as the page (Finance Opening Balances: Create / Edit to type; View to look). No new menu row.

## What it is for

The goods the tenant had on the books start date, per branch and godown: how many and at what rate. Items that track batches or serial numbers bring each batch (with its expiry) and each serial number. The total value of a branch becomes the opening of the **Opening Stock** ledger (Stock-in-Hand) of that branch, so Total Dr, Total Cr and the Difference at the top of the page include the stock, as in Tally. Later these rows are the first stock moves when the stock engine comes (F3.6).

## Features

### Stock tab (Alt+3)
- Uses the branch picked in the header strip ("All branches" shows the totals of each branch, read only).
- One row per active goods item that keeps stock (services and "no stock" goods are not listed), sorted by group, then name.
- Columns: Item (code under the name), Group, Unit (the base unit), Godown, Qty, Rate, Value, a link column.
  - **Godown** is shown only when Finance Settings › Inventory › Multiple godowns is on; otherwise everything goes to the branch's default godown.
  - The **Rate** box shows the item's purchase rate in grey as a hint until a rate is typed.
  - **Value** = Qty × Rate, shown, not typed.
- Typing like the Ledgers tab: ↑ ↓ move, type Qty, Tab to Rate, Enter next row; Ctrl+A saves all changed rows; Esc drops changes (asked first).
- A row cannot be typed in the grid (it opens the panel with Enter) when the item tracks batches or serial numbers, or when it has stock in more than one godown. It then shows "2 batches ›", "6 serials ›" or "2 godowns ›".
- A plain item goes into the panel with the **Godowns ›** link (or Ctrl+Enter) when Multiple godowns is on, to spread its stock over more than one godown (phone: "Stock in more than one godown ›" in the sheet).
- Bar: search (Ctrl+F; name, code or barcode), group filter, chips **All · With stock · Without · Batch / serial**.
- Footer: items listed, items with stock, total value, unsaved changes.

### Panel (Enter on a row; a drawer on the right, full width on a phone): godowns, batches and serial numbers
- Rows: Godown (when multiple), Batch no, Mfg date, Expiry date (when the item tracks expiry), Qty, Rate, Value.
- A serial item: each row has its serial numbers (one per line, or pasted from Excel); the Qty is the count of serials and cannot be typed.
- Alt+N adds a row; Ctrl+D copies the row above (next batch number when it ends in a number).
- Footer: total qty and value of the item at this branch.

### Take from spare parts stock
- Bar button for users with Edit on Opening Balances (the preview changes nothing; Save needs Edit): for items linked to a spare part, the spare part's stock quantity at this branch is put in the default godown, at the item's purchase rate.
- Shows first what it will fill: "18 items ready · 3 need a rate · 2 track serials (type their serials)". Only rows with no opening yet are filled; the rows are marked changed, Save writes them. The spare part's own stock is not changed.

### Rules (refused with the reason)
- Qty above 0, with no more decimals than the unit allows (NOS 0, KGS 3). An empty or 0 qty removes the row.
- Rate 0 or more (0 is allowed for free samples, with a "No rate" tag).
- A batch item needs a batch number; the same batch twice in one godown is refused. An expiry item needs an expiry date; expiry before the mfg date is refused.
- A serial item: whole quantities only, the serial count must match; a serial number used twice for the same item (any branch) is refused.
- The godown must be an active godown of the branch, not "In transit".
- Someone else saved the same item in the meantime: "Someone else changed this item's opening stock. Open it again."

### What else changes
- **Opening Stock ledger** of the branch = the total value, Dr (written by the save, never typed; removed when 0). The Ledgers tab shows it read only with "from the Stock tab ›".
- **Items** list: the Stock column shows the opening quantity (all branches, or the user's branch) instead of "—", with "opening" under it until vouchers come.
- **Item form**: once an item has opening stock, Maintain stock, Track batch, Track serial and the base unit cannot be changed ("This item has opening stock at Koratty"). Track expiry can be turned on only if all its batches have an expiry.
- **Trial Balance, Balance Sheet, P&L**: Opening Stock now has a value (they already read the Stock-in-Hand ledgers).
- **History** (the item's History and the Audit trail): "Opening stock · Koratty · Main godown: 10 → 12 NOS @ 650.00", batches and serials added or removed.
- **Print** (Alt+P): the stock openings of the branch (group, item, godown, batch, qty, rate, value, totals) in the tenant letterhead. **Excel** export of the grid. Excel import comes with F7.4.
- 📱 390px: rows as cards (item, qty × rate, value; tags for batch / serial); tap opens a sheet with Qty and Rate, or the panel as a full-height sheet.

## Table design (ProjectDB 88, additive)

`fin.StockOpening`: one row per branch × godown × item × batch
| Column | Type | Note |
|---|---|---|
| StockOpeningId | INT IDENTITY PK | |
| CompanyId, ProjectId, LocationId | INT | tenancy and branch, as fin.OpeningBill |
| GodownId | INT FK fin.Godown | of the same branch, not In transit |
| ItemId | INT FK fin.Item | goods that keep stock |
| BatchNo | NVARCHAR(40) NULL | required when the item tracks batches |
| MfgDate, ExpiryDate | DATE NULL | expiry required when the item tracks expiry; expiry ≥ mfg |
| Qty | DECIMAL(18,4) > 0 | in the base unit |
| Rate | DECIMAL(18,4) ≥ 0 | per base unit |
| Amount | AS ROUND(Qty × Rate, 2) PERSISTED | |
| CreatedBy/At, ModifiedBy/At, RowVer | | |
| unique | (CompanyId, LocationId, GodownId, ItemId, BatchNo) | BatchNo NULL counts as one |
| index | (CompanyId, ItemId) INCLUDE (LocationId, Qty, Amount) | Items list stock column |

`fin.StockOpeningSerial`: the serial numbers of a serial item's opening row
| Column | Type | Note |
|---|---|---|
| StockOpeningSerialId | INT IDENTITY PK | |
| StockOpeningId | INT FK (delete with the row) | |
| CompanyId, ItemId | INT | for the uniqueness |
| SerialNo | NVARCHAR(60) | unique per (CompanyId, ItemId) |

### Procedures
- `fin.sp_StockOpening_List(@CompanyId, @LocationId, @GroupId, @Find, @Chip, @Skip, @Take)`: item rows with qty, value, godown / batch / serial counts and a version; branch total.
- `fin.sp_StockOpening_Detail(@CompanyId, @LocationId, @ItemId)`: the rows and serials of one item.
- `fin.sp_StockOpening_Save(@CompanyId, @LocationId, @Items JSON)`: per item, replaces its rows at the branch in one transaction; checks every rule above; rewrites the Opening Stock ledger opening of the branch; audit.
- `fin.sp_StockOpening_FromSpareParts(@CompanyId, @LocationId)`: the preview list (filled on the screen, written by Save).
- `fin.sp_Item_StockOpeningUse(@ItemId)`: used by the item save to refuse the changes listed above.
- `fin.sp_Item_List` (redefined): the Stock column from fin.StockOpening.

No MainDB script: the tab uses the Opening Balances menu rights.

## Not in this page
- Stock moves, negative stock checks and costing (F3.6, F4.1). Excel import (F7.4). Units other than the base unit for openings.
