# Page 4: Units

TODO: F1.9 Units seed (UQC) + screen.
Mock: `docs/mockups/finance-units.html`.
Menu: Finance › Masters › Units. Who: Owner and Accountant (create / alter / deactivate); everyone with Finance can view.

Decided with the user (2026-12-19):
- Common units are seeded for every tenant.
- Every unit maps to a GST UQC (Unique Quantity Code) **with a conversion value**: 1 unit = n UQC (PKT → 1 PAC, BAG50 → 50 KGS, GRAM → 0.001 KGS).
- **No compound units** (no "Box = 12 Nos" for every item). Conversions between units belong to the item.
- Item units come with the Items page (see "Later: item units" below); this page is the Units master only.

## Features

### Units (list)
- One list: symbol, formal name, UQC (code and name), conversion ("1 BAG50 = 50 KGS"), decimal places, status.
- Chips: All · Standard · Own. Search on symbol, name and UQC. "Show inactive" switch.
- Keyboard: ↑ ↓ move, Enter opens in the side panel, Alt+N new, Ctrl+F find.
- 📱 Cards: symbol, name, "= 50 KGS".

### Unit (create / alter), in the side panel
- **Symbol** (required, up to 15 characters, unique per tenant, case ignored; e.g. BAG50).
- **Formal name** (required, up to 60; e.g. Bag of 50 kg).
- **GST UQC** (required): picker over the 45 legal codes ("KGS · Kilograms").
- **Conversion**: 1 [symbol] = [value] [UQC]. Value greater than 0, up to 6 decimals. When the symbol is a UQC itself the value is 1.
- **Decimal places** for quantities in this unit: 0 to 4 (Nos 0, Kg 3).
- Live line under the form: "In GST returns, 10 BAG50 are reported as 500 KGS."
- Standard (seeded) units: symbol, UQC and conversion are locked; formal name and decimal places can change; they can be deactivated (a tenant that never uses Pairs).
- A unit is deactivated, never deleted. When items exist: a unit used by an item cannot be deactivated, and its UQC and conversion cannot change (checked with the Items page).
- Side card: Used by 0 items (until Items), History (audit, field old → new).

### Keys
Alt+N new · Alt+E edit · Ctrl+A save · Alt+D deactivate · Esc discard · PgUp / PgDn previous / next unit · Ctrl+F find.

## Table design

Tenant database, schema `fin`. Script `ProjectDB/67_Finance_Units.sql` (additive, re-runnable); menu `MainDB/91_Finance_Units_Menu.sql`. Built 2026-12-19.

### fin.Uqc (reference list, the same for every tenant)

| Column | Type | Note |
|---|---|---|
| Code | CHAR(3) PK | BAG, BOX, KGS, NOS, OTH … (45 codes of the GST portal) |
| Name | NVARCHAR(40) | Bags, Box, Kilograms … |
| Kind | TINYINT | 1 Measure, 2 Quantity (as listed by GSTN) |
| SortOrder | SMALLINT | |

No CompanyId: a legal list, not business data. Seeded with MERGE (re-runnable).

### fin.Unit

| Column | Type | Note |
|---|---|---|
| UnitId | INT IDENTITY PK | |
| CompanyId | INT | tenant |
| Symbol | NVARCHAR(15) | unique per tenant (UX_fin_Unit_Symbol) |
| Name | NVARCHAR(60) | formal name |
| UqcCode | CHAR(3) | FK fin.Uqc |
| UqcFactor | DECIMAL(18,6) | 1 unit = UqcFactor × UQC; > 0 (CHECK) |
| Decimals | TINYINT | 0–4 (CHECK) |
| IsSystem | BIT | seeded standard unit |
| IsActive | BIT | |
| CreatedBy, CreatedAt, ModifiedBy, ModifiedAt | | |
| RowVer | ROWVERSION | a save on an older copy is refused |

### Seeded (per tenant, by `fin.sp_EnsureDefaults`; existing units untouched)

| Symbol | Name | UQC | 1 unit = | Decimals |
|---|---|---|---|---|
| NOS | Numbers | NOS | 1 NOS | 0 |
| PCS | Pieces | PCS | 1 PCS | 0 |
| KG | Kilogram | KGS | 1 KGS | 3 |
| G | Gram | GMS | 1 GMS | 0 |
| LTR | Litre | LTR | 1 LTR | 3 |
| ML | Millilitre | MLT | 1 MLT | 0 |
| MTR | Metre | MTR | 1 MTR | 2 |
| SQFT | Square feet | SQF | 1 SQF | 2 |
| BOX | Box | BOX | 1 BOX | 0 |
| PKT | Packet | PAC | 1 PAC | 0 |
| SET | Set | SET | 1 SET | 0 |
| PAIR | Pair | PRS | 1 PRS | 0 |
| DOZ | Dozen | DOZ | 1 DOZ | 0 |
| BAG | Bag | BAG | 1 BAG | 0 |
| ROLL | Roll | ROL | 1 ROL | 0 |
| HRS | Hours | OTH | 1 OTH | 2 |
| DAY | Days | OTH | 1 OTH | 0 |
| JOB | Job (service) | OTH | 1 OTH | 0 |

All audit through `fin.MasterAudit` (entity Unit).

## API

`GET api/finance/units` (every unit with the UQC name; the page filters inactive ones), `GET api/finance/uqc`, `POST api/finance/units` (create, alter or deactivate, with `version`). History: `GET api/finance/audit/Unit?id=`. Rights: menu `/finance/masters/units` (MainDB 91): Create for new, Edit for alter and deactivate.

## Later: item units (with the Items page, M3)

Recorded now so the design does not change:
- `fin.Item.BaseUnitId` (required) and `fin.Item.ReportUnitId` (the unit used in GST returns; default the base unit).
- `fin.ItemUnit`: ItemId, UnitId, Factor (1 of this unit = Factor × base unit, e.g. BOX = 12 NOS), IsPurchaseDefault, IsSalesDefault; any number per item; unique (ItemId, UnitId).
- Voucher lines keep the unit typed and the quantity in base units.
- GSTR-1 HSN summary: quantity in base units → report unit (item factor) → UQC (the report unit's UqcFactor), shown with the report unit's UQC.

## Tests

- Seed twice: the same 18 units; a renamed or deactivated seeded unit stays as the tenant left it.
- Symbol unique per tenant, case ignored; refused when empty or too long.
- UQC must be one of the 45; conversion > 0 with at most 6 decimals; decimals 0–4.
- A seeded unit's symbol, UQC and conversion cannot change; its name and decimals can.
- Every save writes a MasterAudit row; a save on an older copy (RowVer) is refused.
- Another tenant's unit is never read or changed.
