# Page 24: Item groups and Price lists

TODO: F3.3 Item groups / categories, price lists.
Mock: `docs/mockups/finance-item-groups-price-lists.html`.
Menu: Finance › Masters › Item Groups, Finance › Masters › Price Lists. Who can do what:
- Rights "Finance Item Groups" and "Finance Price Lists" (View, Create, Edit), set in Settings › Roles. The owner always may.
- Everyone with Finance: view.

## Item groups

Groups already exist (page 23: fin.ItemGroup, a tree; "+ New group" on the item form). This page manages them.

### Same values everywhere (the page 23 rule, carried on)
- A product category is an item group of the same name; a product sub-category is a group under it. Spare parts sit under "Spare parts".
- **Rename a group** that is a product category (or sub-category): the category is renamed in Supply Chain › Products › Categories and on every product, in the same transaction.
- **Rename a category** on the Product Categories screen: the group is renamed too.
- **Move a group** under another group: Finance only (product categories keep their own two levels). A category group moved under another group stays the category's group.
- A group that is not a product category (made in Finance) never appears in Supply Chain.

### List (tree)
- Each row: name (indented under its parent), items in it, items with its sub-groups, "Category" / "Sub-category" tag when it is one, status.
- Find on name; Show inactive. Primary (no group) is shown at the top as a fixed row with its count.
- Keys: ↑ ↓, Enter opens, Alt+N new, Alt+E edit, Alt+D deactivate, Ctrl+F find, Alt+P print.
- Enter / "Open items" opens Finance › Masters › Items filtered on the group.
- 📱 Cards with the indent shown by a left line; the form above the list.

### Create / alter (side panel)
- Name: required, up to 100, unique per tenant (case ignored).
- Under: Primary or another group; a group cannot go under itself or its own sub-group.
- Deactivate: refused while the group or its sub-groups still have active items ("Move the 4 items to another group first"). Inactive groups are not offered on the item form.
- History: who changed what, old → new (fin.MasterAudit, entity ItemGroup).

## Price lists

A price list is a named set of sales rates (Retail, Wholesale, Dealer…). A party ledger can carry one; sales vouchers (F3.12) then take the rate from it. Without a list the item's own sales rate is used.

### Lists
- Name (unique), Branches: all branches or one branch, Rates include GST yes / no, Active.
- **Default list** (optional, one per tenant): used for parties without a list. Without a default: the item's sales rate.

### Layout (changed 2026-12-22, mock `docs/mockups/finance-price-lists-v2.html`, ProjectDB 90)
- The lists are cards on top (name, branch / Default tag, rates count, branches, with or without GST, "+ New list"); the grid takes the full width below. New / Edit list and History open as a right-side panel.
- Grid columns: code, item, unit, sales rate, list rate, disc %, net, **vs sales** (net against the sales rate, %), from, **slabs** ("+ Add" or "N slabs ▾"; the slab rows open under the item, each with its own rate, discount and ✕).
- **Only items with a list rate** tick: `fin.sp_PriceListRate_Grid @WithRate = 1` (ProjectDB 90; the API sends it only when ticked).
- A save bar under the grid appears with changes: count, **New rates count from** (defaults to the Rates on date when that is later than today, else today), Discard, Save.

### Rates (the grid)
- Opens on one list, **as on a date** (today by default). Columns: code, item, group, unit, item's sales rate, **list rate**, discount %, net rate, from date.
- Filter by group (with sub-groups) and find; only goods and services that are active.
- Type the rate in the grid (Tab / Enter to the next row). Rows changed are marked; **Save** (Ctrl+A) writes them with the **From date** chosen at the top (today by default). An older rate is kept: the rate that counts is the latest one on or before the voucher date.
- **Quantity slabs** (optional per item, "+ Slab"): from qty 10 → rate 780. The voucher takes the slab of its quantity.
- **Fill rates** (Alt+F): for the filtered items, list rate = item sales rate (or another list) ± x %, rounded to 1 / 5 / 10 / none. Fill and Import only mark the rows; Save writes them.
- **Clear rate**: the item falls back to the item's sales rate (a row with no rate from that date).
- Excel export and Excel import (code, rate, discount %, from qty) with a check page before saving.
- 📱 Cards: item, current rate, new rate box; Fill rates as a sheet.

### On the ledger form (Finance › Masters › Ledgers)
- Sundry Debtors / Creditors ledgers get **Price list** (under Credit). Empty = the default list, or the item's rate.

## Table design (ProjectDB 87, additive)

### fin.PriceList
| Column | Type | Note |
|---|---|---|
| PriceListId | INT IDENTITY PK | |
| CompanyId | INT | tenant |
| LocationId | INT NULL | NULL = all branches; else one branch (dbo.Locations) |
| Name | NVARCHAR(60) | unique per tenant |
| RatesIncludeGst | BIT | |
| IsDefault | BIT | at most one per tenant (filtered unique) |
| IsActive | BIT | |
| CreatedBy, CreatedAt, ModifiedBy, ModifiedAt, RowVer | | |

### fin.PriceListRate
| Column | Type | Note |
|---|---|---|
| PriceListRateId | INT IDENTITY PK | |
| CompanyId | INT | |
| PriceListId | INT | FK fin.PriceList |
| ItemId | INT | FK fin.Item |
| FromDate | DATE | rate counts from this date |
| FromQty | DECIMAL(18,4) | 0 = any quantity; a slab starts here |
| Rate | DECIMAL(18,2) NULL | NULL = no list rate from this date (back to the item's rate) |
| DiscountPct | DECIMAL(5,2) NULL | 0–100 |
| CreatedBy, CreatedAt | | rows are never changed: a new rate is a new row |
Unique (PriceListId, ItemId, FromDate, FromQty). Index (CompanyId, ItemId, PriceListId, FromDate DESC).

### fin.Ledger (one column added)
| PriceListId | INT NULL | FK fin.PriceList; parties only |

### Procedures
- `fin.sp_ItemGroup_Tree`, `fin.sp_ItemGroup_Save` (redefined: rename / move; renames the product category and the products' Category / SubCategory text when the group is one, with the item write-back skip); deactivating goes through the same save and is refused while the group has active items.
- Product Categories screen: the trigger `dbo.trg_ProductCategories_FinanceGroup` (after update) renames the item group and writes its History; it never stops the category save, and skips the item write-back (`fin.ItemPush`).
- `fin.sp_PriceList_List`, `fin.sp_PriceList_Save`.
- `fin.sp_PriceListRate_Grid(@PriceListId, @AsOn, @GroupId, @Find, @Skip, @Take)`, `fin.sp_PriceListRate_Save(@PriceListId, @FromDate, @Rows json)`.
- `fin.sp_Price_For(@CompanyId, @ItemId, @LedgerId, @LocationId, @Date, @Qty)` (API `GET api/finance/price`): party list → default list → item sales rate; the slab of the quantity; for the sales voucher later.

### Audit
- fin.MasterAudit: ItemGroup (exists), PriceList (created / changed), PriceListRate per save ("12 rates from 01-01-2027").

## API
- `api/finance/item-groups`: GET tree, POST save, POST {id}/active.
- `api/finance/price-lists`: GET lists, POST save; GET {id}/rates?asOn=&groupId=&find=&skip=; POST {id}/rates; POST {id}/fill (preview only); POST {id}/import (check), then rates.
- `GET api/finance/price?itemId=&ledgerId=&date=&qty=` (for vouchers; tested now, used from F3.12).

## Tests
- Group rename renames the category and the products; category rename renames the group; moving under its own sub-group refused; deactivate with active items refused.
- Price: party list beats default beats item rate; latest FromDate on or before the date; slab by quantity; a cleared rate falls back; branch-only list ignored at another branch; other tenant's list refused.
- Fill rates: +10 % rounded to 10; from another list.
- UI specs for both pages and the ledger field; 390px.
