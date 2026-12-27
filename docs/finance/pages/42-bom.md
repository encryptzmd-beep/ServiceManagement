# Page 42: BOM

Approved: 2026-12-27 ("go" on the mock `docs/mockups/finance-bom.html`, with Fill from BOM in Stock Journal).
Where: Finance › Masters › BOM (`/finance/masters/bom`; `?open=new` or `?open=<bom>`, `&back=` returns). Fill from BOM: Alt+B on a new or changed Stock Journal; **Make this item** (Alt+M) on a BOM opens a new journal with it (`/finance/inventory/stock-journal?open=new&bom=<item>`).

## Decisions

- One BOM for an item, for all branches of the tenant. It changes no stock, cost or ledger. The item made is chosen once.
- Quantities are for a number made ("Quantities below are for"), in the base unit. A component has an optional Loss %, added to its quantity and rounded up to the unit's decimals.
- By-products and scrap have a typed cost of one (0 is allowed). Extra costs are an amount for the quantity made.
- Only active goods kept in stock. An item cannot be made from itself, also not through other BOMs (inactive ones count too). A component with a BOM of its own is made first, with its own journal: one level is filled.
- The cost shown is an estimate with today's stock cost of the branch; the Stock Journal works out the real one.
- Nothing is deleted: Deactivate / Activate (Alt+X, the Delete right). Stock Journal offers active BOMs only.
- Fill scales by the quantity made, takes the batch that expires first, leaves serial numbers to the person ("1 needed") and keeps what is short on the last batch line. It asks before replacing lines. Everything can be changed before the journal is saved. A saved journal keeps its own lines when the BOM changes.
- Costs only with Finance Stock Value. Someone without it can save a BOM (typed costs stay) and fill a journal: the server puts the by-product costs and extra costs of the BOM on it.
- The history and the Audit Trail say that a cost changed, never the amount: people without Finance Stock Value read them too.
- An item on a BOM keeps its base unit and Maintain stock. Prints have no cost.

## Tables and procedures (ProjectDB 107, MainDB 129)

- New: `fin.Bom`, `fin.BomLine`, `fin.BomExtra`; `fin.fn_BomQty`, `fin.fn_BomUses`; `fin.sp_Bom_Items / _Cost / _List / _Get / _Save / _SetActive / _UsedBy`.
- Again: `fin.sp_MasterAudit_Search` (names a BOM by its item).
- MainDB 129: menu right Finance BOM.
- API `api/finance/boms` (list, `/items`, `/cost/{itemId}`, `/{id}`, `/{id}/history`, save, `/{id}/active`); `api/finance/stock-journals/boms` and `/boms/{itemId}` for the fill, with the Stock Journal right.

## Tests

- `EncryptzTests/BomTests.cs` (rules, rights, scripts; on LocalDB: save, refusals, circles, stale copy, rights, tenant), `finance-bom-component.spec.ts`, Fill from BOM in `finance-stock-journal-component.spec.ts`.
