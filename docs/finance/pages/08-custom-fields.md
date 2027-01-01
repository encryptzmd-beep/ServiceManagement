# Page 8: Custom fields (ledgers)

TODO: F1.14 Custom fields.
Mock: `docs/mockups/finance-custom-fields.html`.
Where:
- the fields are set up in Finance › Settings › Finance Settings › **Custom fields** (a new tab);
- they are filled in on the ledger form, in a **More details** card.

Decided with the user (2026-12-20): **ledgers only** for now. Items and voucher types get custom fields with their own pages, on the same tables.

## Features

### Settings › Custom fields (the owner, like the rest of Finance Settings)
- **The list:** label, type, which ledgers it is for, required, status. The order of the list is the order on the ledger form (↑ ↓ buttons move a field).
- **Add or change a field:**
  - **Label** (at most 40 characters, once per tenant), for example "Drug licence no".
  - **Type:**
    - Text (up to 200 characters);
    - Number;
    - Date;
    - List (one choice from the options typed in, one per line);
    - Yes / No.
  - **For:** all ledgers, or the ledgers under one group and its sub-groups (for example Sundry Debtors only).
  - **Required:** the ledger cannot be saved without it. Existing ledgers are asked only when they are next saved.
- **Limits and locks:**
  - up to 20 active fields;
  - a field is deactivated, never deleted; its values are kept and come back when it is activated;
  - the type cannot change once a ledger has a value;
  - a list option that a ledger uses cannot be removed.
- **History:** every change is in the field's History and in Finance › Audit › Audit Trail (master "Custom field").

### Ledger form: More details
- The card shows the active fields that are for the ledger's group, in the order of the list. When the group changes, the card follows it.
- Each field is shown in the way its type needs:
  - a text box;
  - a number box;
  - a date picker;
  - a drop-down;
  - a Yes / No switch.
- Values are saved with the ledger (Ctrl+A), with the same right as the ledger (Create or Edit on Finance Ledgers). Each changed value is in the ledger's History as label old → new.
- A ledger that comes from a customer can still fill in its custom fields (they are not taken from the customer).
- **Ledger list:** Find also searches the custom values, and Excel adds one column per field.
- 📱 The card fits a 390px phone: one field per line.

## Table design (ProjectDB 71, additive, safe to re-run)

- `fin.CustomField`: the fields a tenant has set up.
  - Columns:
    - CustomFieldId, CompanyId;
    - Entity VARCHAR(20) ('Ledger' now; 'Item' and 'Voucher' later);
    - Label NVARCHAR(40);
    - Kind TINYINT (1 Text, 2 Number, 3 Date, 4 List, 5 Yes/No);
    - Options NVARCHAR(1000) NULL (the list options, one per line);
    - GroupId NULL (FK fin.AccountGroup: the group and its sub-groups; NULL = all ledgers);
    - IsRequired, SortOrder, IsActive;
    - the audit columns and RowVer.
  - Unique (CompanyId, Entity, Label).
- `fin.CustomFieldValue`: one value per field per record.
  - Columns:
    - CompanyId, CustomFieldId (FK), RecordId (the LedgerId);
    - Value NVARCHAR(200) NULL (number with a dot, date yyyy-MM-dd, Yes/No 1/0; NULL = cleared);
    - ModifiedBy, ModifiedAt.
  - PK (CustomFieldId, RecordId); index (CompanyId, RecordId).
- Procedures:
  - `fin.sp_CustomField_List`;
  - `fin.sp_CustomField_Save`: label once, at most 20 active, type locked once used, used options kept, version check;
  - `fin.sp_CustomFieldValue_List`: one record, or every ledger for the list and Excel;
  - `fin.sp_CustomFieldValue_Save`: a record's values as JSON. It checks the type, the options, required and the group. The API checks the values before the ledger is saved and saves them right after it; if that second step fails, the ledger is kept and the message says its More details were not saved.
- No MainDB script: the Settings tab is Finance Settings (owner); values follow the Finance Ledgers rights.

## API

- `GET api/finance/custom-fields?entity=Ledger`:
  - the fields;
  - and, for the owner, the count of values per field (for the locks).
- `POST api/finance/custom-fields`: owner only, audited (entity CustomField).
- The ledger page and the ledger save carry `customValues` [{ customFieldId, value }]. The save checks them and audits them in the ledger's History.

## Tests

- Label once; the 21st active field is refused; the type is locked once a value exists; a used list option cannot be removed.
- A field for Sundry Debtors shows on a debtor (also in a sub-group) and not on a bank ledger.
- Required: a debtor without it is refused; a bank ledger is not asked.
- Values are checked:
  - a number must be a number;
  - a date must be a date;
  - a list value must be one of the options;
  - Yes / No must be 1 or 0.
- The ledger's History shows label old → new; the Audit Trail shows the field changes.
- Another tenant's fields and values never come back. A non-owner cannot save a field.
