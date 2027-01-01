# Page 23: Items (stock items and services)

TODO: F3.1 Item master link + F3.2 Item create/alter + item list.
Mock: `docs/mockups/finance-items.html`.
Menu: Finance › Masters › Items (Alt+I on the Finance pages). Who can do what:
- Owner and Accountant: create, alter, deactivate.
- Everyone with Finance: view.

Proposed (to be approved with the mock):
- **One Finance item per product or spare part.** The ERP's Product master (`dbo.ProductMaster`) and Spare parts (`dbo.SpareParts`) stay where they are. Each can have one Finance item (`fin.Item`), linked to it. Items that exist only in Finance (services, consumables, raw material) need no product.
- **Bring in once, then new ones follow.** Finance Settings › Inventory › "Create items from products and spare parts" (owner) makes the items for all existing products and spare parts, the same way customers became ledgers (page 2). A product or spare part saved later gets its item on save when Finance is on.
- **One item, the same values everywhere** (decided with the user 2026-12-22: "all are items and all should follow the same values everywhere"). Shared fields are kept in step both ways, in one transaction: a change on the product or spare part screen changes the item, and a change here changes the product or spare part.
  - Shared: name, code / part number, HSN, MRP, sales rate, active / inactive, and group ↔ product category (sub-category).
  - Following Finance: the GST % on the product / spare part is written from the HSN rate of today, so the old screens and sales orders show the same rate as Finance; stock on the spare part follows `fin.StockMove` once stock exists (D13).
  - Finance only: units, taxability, input credit, stock flags, costing, reorder, purchase rate, barcode.
- **GST comes from the HSN master by date.** The item holds the HSN/SAC code; the rate is read from the tenant's HSN list (standard or own, page 22) for the voucher date. The item only says when GST does not apply: Taxable (default), Exempt, Nil rated, Non-GST.
- **Item groups** (a tree, like account groups) are picked on the item, with "+ New group" in the picker. Product categories become item groups when items are brought in. The full Item groups page, categories and price lists stay in F3.3.
- **Stock** is not entered here: stock openings are F3.4, stock moves come with the vouchers. The list shows stock as "—" until then.

## Features

### Items (list)
- **Chips:** All · Goods · Services. A second row: Any source · From products · From spare parts · Finance only.
- **Group filter** (with sub-groups), find on code, name, part number, barcode and HSN. "Show inactive" switch.
- **Columns:** code, name, group, unit, HSN/SAC, GST today (from HSN, CGST + SGST shown as on page 22), stock (— for now), sales rate, MRP, source (Product / Spare part / Finance), status.
- **Columns follow the width of the list card** (container query; mock `docs/mockups/finance-items-columns.html`), so the name keeps 200px or more: over 1130px all ten; up to 1130px the group under the name, no MRP; up to 840px also no HSN/SAC and Source; up to 650px also no Unit and Stock; up to 500px the phone cards. The panel has what the list leaves out.
- **Keyboard:** ↑ ↓ move, Enter opens the item in the side panel, Alt+N new, Ctrl+F find, PgUp / PgDn previous / next.
- **Export** to Excel (the shown columns, all pages).
- 📱 **Cards:** name, code, unit, GST, sales rate, source chip.
- Large lists: server paging (100 a page, OFFSET in name order; Show more adds the next 100).

### Item (create / alter), in a wide side panel (460 px) with four sections
1. **Basic**
   - Type: **Goods** · **Service**. A service has no stock fields.
   - Name: required, up to 150 characters, unique per tenant (case ignored).
   - Code: optional, up to 40, unique when given (part number for a spare part).
   - Barcode: optional, up to 40, unique when given.
   - Group: optional; no group = Primary (shown as "Primary", not a stored row). Description: up to 500 (printed under the item on vouchers when ticked).
2. **Units**
   - Base unit: required, from Units (page 4). Locked once the item is used on a voucher or has an opening.
   - Other units: any number, "1 BOX = 12 NOS", each with Purchase default / Sales default.
   - GST report unit: the unit whose UQC goes to GSTR-1 (default the base unit).
3. **Tax**
   - HSN/SAC: picker over the tenant's HSN list, shows the description and today's rate. Required for goods when the branch is GST registered (warning only otherwise). Goods take an HSN code, services a SAC (99…).
   - Taxability: Taxable (rate from HSN) · Exempt · Nil rated · Non-GST.
   - Shows "GST today: 18% (CGST 9 + SGST 9)" and a coming change, from the HSN master.
   - **GST rate for this item** (added 2026-12-22, ProjectDB 89): when the code has more than one rate today ("as described" in the notification, e.g. 8536 5% / 18%), a list of those rates with the notification text. Optional; until chosen every voucher line asks. A rate not in the list is refused; another HSN clears it. Kept in `fin.Item.GstRateChoice`; pushed to the product / spare part GST %. List tag "chosen" / "choose".
   - Type for input credit: Inputs (default) · Capital goods · Ineligible.
4. **Stock and rates** (goods only for the stock part)
   - Maintain stock: on for goods (can be turned off for non-stock goods such as packing material bought for use).
   - Costing: Average or FIFO; default from Finance Settings › Inventory (Stock.Costing).
   - Track batch, Track expiry (needs batch), Track serial numbers. Shown only when Finance Settings allows tracking (Stock.TrackingAllowed). Once stock exists they cannot be turned off.
   - Reorder level and minimum order quantity (in the base unit).
   - Purchase rate, sales rate, MRP; "Rates include GST" tick.
   - Allow negative stock: Use the tenant setting (default) · Allow · Warn · Block.
- **Side cards:**
  - **Linked to:** "Spare part SP-0042 · Compressor relay" or "Product …", with Open. A Finance-only item shows "Finance only".
  - **History:** audit, field old → new (fin.MasterAudit, entity Item).
- **Deactivate, never delete.** An inactive item is not offered on new vouchers. Deactivating a product or spare part deactivates its item, and the reverse.

### Product and Spare part screens (existing)
- When Finance is on, a **Finance** strip / tab shows: group, unit, HSN, GST today, taxability, stock (— for now), with "Open in Finance".
- The shared fields (name, code, HSN, MRP, sales rate) are saved to both.
- When Finance is off, nothing changes on these screens.

### Finance Settings › Inventory
- New card **Items from products and spare parts**: counts (products 120 · spare parts 340 · items made 0) and **Create items** (owner). Safe to press again: only rows without an item get one. Product categories become item groups (sub-category under category). Spare parts go under a group "Spare parts". Base unit NOS. HSN, MRP and sales rate copied; GST rate on the product is not copied (it comes from the HSN master) but a product whose own GST % differs from its HSN is listed for checking.

### Keys
Alt+N new · Alt+E edit · Ctrl+A save · Alt+D deactivate · Esc discard · PgUp / PgDn previous / next · Ctrl+F find · Alt+G new group (in the group picker).
A reusable **quick create item** dialog (Alt+C from item pickers on vouchers) is built with this page and used by the voucher pages later.

## Table design

Tenant database, schema `fin`. Scripts (additive, safe to re-run):
- `ProjectDB/86_Finance_Items.sql`: tables, procedures, triggers on dbo.ProductMaster and dbo.SpareParts, sync procedure (fin.sp_Item_FollowErp).
- `MainDB/111_Finance_Items_Menu.sql`: menu `/finance/masters/items`.

### fin.ItemGroup
| Column | Type | Note |
|---|---|---|
| ItemGroupId | INT IDENTITY PK | |
| CompanyId | INT | tenant |
| ParentId | INT NULL | FK fin.ItemGroup; NULL = top level |
| Name | NVARCHAR(100) | unique per tenant (case ignored); a product category maps to the group of the same name |
| IsActive | BIT | |
| CreatedBy, CreatedAt, ModifiedBy, ModifiedAt, RowVer | | |

### fin.Item
| Column | Type | Note |
|---|---|---|
| ItemId | INT IDENTITY PK | |
| CompanyId | INT | tenant (items are tenant wide, like ledgers; stock is per branch and godown) |
| Kind | TINYINT | 1 Goods, 2 Service (CHECK) |
| Name | NVARCHAR(150) | unique per tenant (UX_fin_Item_Name) |
| Code | NVARCHAR(40) NULL | unique when not NULL (filtered index) |
| Barcode | NVARCHAR(40) NULL | unique when not NULL (filtered index) |
| ItemGroupId | INT | FK fin.ItemGroup |
| Description | NVARCHAR(500) NULL | |
| BaseUnitId | INT | FK fin.Unit |
| ReportUnitId | INT | FK fin.Unit; unit for GSTR-1 (default base) |
| HsnCode | VARCHAR(8) NULL | the tenant's HSN list (standard or own) |
| Taxability | TINYINT | 1 Taxable, 2 Exempt, 3 Nil rated, 4 Non-GST |
| GstRateChoice | DECIMAL(5,3) NULL | rate chosen when the HSN code has more than one rate today (ProjectDB 89) |
| ItcType | TINYINT | 1 Inputs, 2 Capital goods, 3 Ineligible |
| MaintainStock | BIT | 0 for services (CHECK) |
| Costing | TINYINT NULL | NULL = tenant setting; 1 Average, 2 FIFO |
| TrackBatch, TrackExpiry, TrackSerial | BIT | TrackExpiry needs TrackBatch (CHECK) |
| NegativeStock | TINYINT NULL | NULL = tenant setting; 1 Allow, 2 Warn, 3 Block |
| ReorderLevel, MinOrderQty | DECIMAL(18,4) NULL | base unit |
| PurchaseRate, SalesRate, Mrp | DECIMAL(18,2) NULL | |
| RatesIncludeGst | BIT | |
| ProductMasterId | INT NULL | link to dbo.ProductMaster; unique when not NULL |
| SparePartId | INT NULL | link to dbo.SpareParts; unique when not NULL; never both (CHECK) |
| IsActive | BIT | |
| CreatedBy, CreatedAt, ModifiedBy, ModifiedAt, RowVer | | |

Indexes: (CompanyId, Name) unique; (CompanyId, Code) and (CompanyId, Barcode) filtered unique; (CompanyId, ItemGroupId, Name) INCLUDE (Kind, BaseUnitId, HsnCode, SalesRate, Mrp, IsActive) for the list; (CompanyId, HsnCode).

### fin.ItemUnit
| Column | Type | Note |
|---|---|---|
| ItemUnitId | INT IDENTITY PK | |
| CompanyId | INT | |
| ItemId | INT | FK fin.Item |
| UnitId | INT | FK fin.Unit; unique (ItemId, UnitId); never the base unit |
| Factor | DECIMAL(18,6) | 1 of this unit = Factor × base unit; more than 0 |
| IsPurchaseDefault, IsSalesDefault | BIT | at most one each per item (filtered indexes) |

### Procedures
- `fin.sp_Item_List(@CompanyId, @Kind, @Source, @GroupId, @Find, @ShowInactive, @Skip, @Take)`: OFFSET paging with a counts result set; joins the HSN rate for today (standard list from MainDB through the API, own list from fin.HsnSacRate).
- `fin.sp_Item_Get`, `fin.sp_Item_Save` (writes both the item and, when linked, the shared fields of the product / spare part, in one transaction; MasterAudit row), `fin.sp_Item_Deactivate`.
- `fin.sp_ItemGroup_List`, `fin.sp_ItemGroup_Save`.
- `fin.sp_Item_FromErp(@CompanyId, @UserId)`: the bring-in; only rows without an item; returns counts and the list of GST differences.
- `fin.sp_Item_SyncFromErp(@CompanyId, @ProductMasterId, @SparePartId)`: called by the product and spare part saves when Finance is on.

### Audit
`fin.MasterAudit` entities `Item` and `ItemGroup`; the audit name lookup gets the two entries.

## API
- `GET api/finance/items` (list, paging), `GET api/finance/items/{id}`, `POST api/finance/items` (save, with version), `POST api/finance/items/{id}/deactivate`.
- `GET/POST api/finance/item-groups`.
- `POST api/finance/items/from-erp` (owner only).
- `GET api/finance/items/gst-options?code=` (the rates of a code today, for the rate choice).
- Rights: menu `/finance/masters/items`; Create for new, Edit for alter and deactivate.
- Product and spare part saves call the sync when Finance is on (no change when off).

## Tests
- Name, code and barcode unique per tenant (case ignored); another tenant may use the same.
- Service: no stock fields (CHECK and rule). Expiry needs batch.
- Base unit locked once used (checked with vouchers / openings later; rule in place now).
- Other units: factor > 0, not the base unit, one purchase and one sales default.
- GST today comes from the HSN list for both modes (standard and own).
- Bring-in: run twice, no duplicates; categories → groups; spare parts → "Spare parts"; a product's own GST % that differs from the HSN is listed.
- Shared fields: a save on the item changes the product / spare part, and the product save changes the item.
- Deactivate both ways. Audit rows. A save on an older copy is refused. Other tenants never read or changed.
