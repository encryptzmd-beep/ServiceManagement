# Munim (app.themunim.com) study: raw notes

Test company: **Malabar Test Traders** (Unregistered, without GST), FY 2026-27, created 2026-12-16. Trial: 7 days.

## 1. Onboarding

### 1.1 Sign-up
- Done by user before this study (account "Leo"). Activity log shows "You have sign up successfully" 11:26.

### 1.2 Create Company (`/company/create`)
- Two cards: **Company with GST Number** (enter 15-digit GSTIN, auto-fill from GST portal) / **Company without GST Number** ("Proceed Manually").
- GSTIN live validation checklist: 15 characters, valid state code (first 2 digits), valid PAN/TAN format. If portal down: banner "GST Portal is down. Please enter company details manually" and the manual form opens below with GSTIN kept.
- Manual form "Basic Information":
  - Company Name* ; Registration Type (with GST: Regular (With GST) etc.; without GST: Unregistered (Without GST) / Unknown (Without GST))
  - Business Type (multi-select chips): Retail, Wholesale, Distribution, Trader, Service, Manufacture, Other
  - Company Established From* (date, default today)  -> becomes books start
  - Address Line 1*, Pincode*, City* (searchable combobox, filtered by state), State (searchable)
  - Mobile No.* , Email (pre-filled from user account)
  - Reset / Create Company (button also in top bar)
- Help block under form: Book Demo, Live Chat, WhatsApp Chat, Documentation.
- UX: one short page, ~9 fields, company is live in one click. Fiscal year picked automatically (2026-27).
- UX issue seen: city/state comboboxes are type-to-search; text typed into them by mistake goes in silently.

### 1.3 After create -> Dashboard
- Lands on Dashboard directly. Two marketing popups (offer banner, WhatsApp community QR).
- Top bar: sidebar toggle, icons, **FY selector "2026-27"**, **company switcher "Malabar Test Traders"**, "Trial remaining days 7", Buy Now, search, Need help? menu, icons, profile.

### 1.4 Post-create prompts
- 3 popups in a row: offer banner, WhatsApp community (QR), "Complete Your Profile, 75% completed" (Remind Later / Update Now).
- My Profile (`/user-account`): tabs Account (First/Last name, Email + Change, Mobile +91 + Change) and Security (Change Password: Mobile + Get OTP, New / Confirm password with eye icon). Password change needs OTP to mobile.

## 2. Navigation (left sidebar, grouped, flyout sub-menus; "+" = quick create)
- Dashboard
- MASTER
  - Account Master > Charts Of Account, Account (+), Bank (+), Transporter (+)
  - Party Master > Customer (+), Vendor (+)
  - Item Master > Item (+), Item Group (+), Item Category (+), Unit (+)
- TRANSACTIONS
  - Sales > Sales Invoice, Quotation, Proforma Invoice, Sales Order, Delivery Challan, Sales Return (all +)
  - Purchase > Purchase Bill, Purchase Order, Purchase Return (all +)
  - Expenses (+)
- CORE ACCOUNTING
  - Receipt (+), Payment (+), Contra Entry (+), Bank Reconciliation, Journal Voucher (+)
- BUSINESS REVIEW
  - Reports
- INVENTORY
  - Stock Adjustment (+), Stock Journal (+), Job Work > DC Out (+), DC In (+)
- Footer box: Live chat (Online), Whatsapp, Try GST Filing, Settings
- UX: each menu item has a "+" that jumps straight to the create form; the item name opens the list. Labels are plain business words (Customer/Vendor, not Sundry Debtor/Creditor).

## 3. Settings (`/setting`): one tile page, 14 tiles in 2 columns (icon + title + one-line description)
General Settings, Company, Printing Templates, Series Configuration, Barcode Settings, Statutory Information, Email Preferences, User Activities, Notifications, Users & Permissions, Imported Data, Missing a feature? (suggestion box), WhatsApp Integration, Custom Fields.
- Each settings page has a back arrow + star (add to favourites) next to the title.

### 3.1 General Settings (`/setting/general-setting`), 3 tabs, Cancel/Save at bottom
**Inventory tab** (feature switches, each with a (?) tooltip):
- Manage Normal: Show MRP Y/N, Required MRP Y/N
- Manage Batch wise: Show zero-stock batch in sales invoice; Show Mfg Date; Show Exp Date; Required Exp Date; Exp Date format DD-MM-YYYY / MM-YYYY; Show MRP; Required MRP
- Manage Lot wise: same set as batch
- Manage Product Serial / IMEI No.
- Manage Mfg. Company Y/N
- Warehouse Management & Stock Transfer Y/N
- Manage Job Work Y/N
- Consumption Y/N
- Sale Price Calculate Using MRP & Discount Y/N
- Enable Wholesale Price Y/N
- Display Purchase Price in Item Selection Popup Y/N
- Set Secondary Unit for Item (link "Click here for help")
**Transactions tab**: Sales Invoice: Show Price history in Sales Invoice; Set Party Wise Item Rate. Sales/Purchase Return: allow return against previous FY. Display Party Detail in voucher: Show Outstanding Balance, Show Mobile, Show Address.
**Number Format & Decimal**: Decimal places for Quantity (default 2), for Rate (default 2), Amount format (12,34,567.89 Indian / others).
- Design point: inventory tracking mode (normal / batch / lot / serial) is a company-level switch, so screens show only the fields a business needs.
- Amount format options: 1234567.89 or 12,34,567.89 (Indian).

### 3.2 Company (`/company/edit`), one long form, sticky header with Discard / Save, footer "SHORTCUTS: ALT+S Save, ALT+C Cancel"
- Registration Type: Regular (With GST), Composition (With GST), Tax Deductor/Tax Collector (With GST), Unregistered (Without GST), Unknown (Without GST)
- GSTIN (disabled when unregistered), Party Type (Not Applicable / ...), GST Applicable From (date)
- Company Name*, Alias Name, PAN/IT/TAN No., Legal Name (?)
- Type Of Organization: Foreign Company, Foreign LLP, Government Department, HUF, LLP, Local Authority, Others, (Partnership, Proprietorship, Pvt Ltd, Public Ltd, Trust, ... further down)
- Business Type* (multi chips), Industries Type* (~80 options: Agriculture ... Pharmacy/Medical, mix of sectors and trades like Salon & Spa, Liquor Store, Chartered Accountant)
- Company Logo upload (jpeg/jpg/png/bmp, 2 MB, 65x65 px)
- Primary Details: Address 1*, Address 2, Country (India, fixed), Pincode*, City*, State (derived from city, read-only)
- Contact: Phone, Mobile*, Fax, Email (read-only here, link "Email Preferences"), Website, Company Established From*
- Custom Field: Label + Value rows, "+ Add Custom Field" (printed on documents)
- Signature upload (100 KB, 125x55 px) for invoices
- Save -> toast "Company information has been updated successfully." and back to Settings.

### 3.3 Printing Templates (`/setting/printing-templates`): split screen, settings left, live preview right
- Top-right dropdown picks the document: Sales Invoice, Sales Order, Proforma Invoice, Delivery Challan, Stock Transfer, JW DC Out, JW DC In, (Quotation, Purchase docs, Receipt...) - one template per document type.
- Paper tabs: Portrait / Landscape / Thermal. Layout gallery with thumbnails: Full page 1-4, Half page.
- Font size; Background and Text colour (hex); Duplicate copy + caption (1/2/3 copies, caption text "Original"...); Pre-printed stationery margins (inches); Show Logo; Show Watermark; Show E-invoice details (IRN, Ack No, Ack date + QR); Fit to page; Save & Preview; Show transaction-wise rate.
- Drawers (slide in from right, Cancel / Done):
  - Header labels: each label has on/off toggle + rename box (Tax Invoice, Address, Email, Mobile, Invoice Number, Invoice Date, Due Date, Bill To, Ship To, Contact Person, Place of Supply, Country)
  - Detail labels (item table columns): toggle + rename + drag handle to reorder (#, SKU/Item code, Goods/Service, Batch/Lot, Mfg date, Exp date, MRP, MFG code, Qty, Free Qty, Rate, Discount, Taxable Amount, CESS, Total, Sub Total); "Item custom field - horizontal view"; Additional labels section
  - Payment: Show bank detail + default bank; Show UPI ID (prints UPI for payment)
  - Footer labels: Sub Total, Authorized Signatory, Terms & Conditions, Special Notes, Previous Balance, Outstanding Amt, Total Amount, Received Amount, Amount in Words (toggle + rename)
- Terms & Conditions per document type.
- Preview shows: company block with logo, invoice no/date/due date/challan no, Buyer (Bill to) + Consignee (Ship to) + Place of Supply, item table, previous balance, outstanding, received, balance, amount in words, e-invoice block, signature.
- Good UX: WYSIWYG preview updates as options change; no template designer needed.

### 3.4 Series Configuration (`/setting/series-configuration`)
- Grid: Series Name, Voucher Type, Prefix, Suffix, Auto Roundoff, Actions (Edit, ... > View). "Create Series" button (ALT+N).
- Default series, one per voucher type (prefix): JW DC Out JWO, Stock Transfer ST, JW DC In JWI, Sales Order SO, Proforma PI, Contra CTR, Purchase Bill PB, Stock Adjust ADJ, GST Journal Voucher GJV, Stock Journal SJ, Journal Voucher JV, Expense EXP, Payment P, Purchase Order PO, Purchase Return DN (debit note), Receipt R, Sales Quotation Q, Sales Return CN (credit note), Delivery Challan DC, Sales Invoice INV.
- Edit/Create Series ("Auto Numbering Info"): Series Name*, Voucher type (fixed), Prefix, Suffix, Starting No*, Length of zero (padding, default 3 -> INV001), Auto Roundoff on/off per series.
- More than one series per voucher type is allowed (e.g. a second invoice series for another counter/branch).
- Standard grid used across the app: column drag handles (reorder), sort icon per column, column menu (...), toolbar icons top-right (export, column chooser, density, full screen).
- Keyboard shortcuts shown in a footer bar on every page (ALT+S save, ALT+D discard, ALT+C cancel, ALT+N new).

### 3.5 Barcode Settings (`/setting/barcode-settings`)
- Off by default ("Enable Barcode System" toggle). When on: Label Paper (A4 sticker sheet / roll...), sticker width/height, gaps, page margins, columns x rows, font size (all mm), Label Setting lines 1..n (pick field: Company Name, Barcode, MRP + Price, Product Name; "Add Row"), company name text; live "Barcode Design Layout" diagram + "Label Preview".
- On save asks "Quick Barcoding: assign a barcode to your products now?" (Yes/No).

### 3.6 Statutory Information (`/setting/statutory-info`): three cards GST / TDS / TCS, each Yes/No badge + Edit + View
- Text: "If this option is marked Yes then only you can see your GST related reports".
- GST: Enable GST? -> State, Registration Type (from company, read-only for unregistered). (For Regular: GSTIN, e-invoice / e-way bill set-up expected.)
- TDS: Enable TDS? -> TAN Registration Number, TAN*, Deductee Type (Unknown, Artificial Juridical Person, AOP, BOI, Company Resident / Non Resident, Co-operative Society ...), Deductor Branch/Division*, Apply TDS on section 194Q on (Sub Total / Total Taxable Amount).
- TCS: same TAN fields + Apply TCS On (Total Amount ...) + dual-list picker "TCS Section List" -> "Selected TCS Section List" (> < << >> buttons), sections like 394(1) 6CA alcoholic liquor, 6CB timber, 6CE scrap, 6CJ minerals, 6CL motor vehicle ...
- Leaving a form with changes: "Unsaved changes! Leaving this page will delete all unsaved changes" (Cancel / Leave Page).
- Our test: GST = Yes saved; TDS/TCS left off (need TAN).

### 3.7 Email Preferences (`/setting/email-preference`)
- Info banner: set the primary e-mail for communication; it becomes the company's default email.
- Grid: Person Name, Email, Status (Unverified/Verified), Action "Send Verification link". "Add Email" button. Emails must be verified before use as sender.

### 3.8 User Activities (`/setting/user-activity`) = audit log
- FY selector top-right. Grid: Activity (sentence), Module, Operation (Create/Update/...), User (+ "Own" badge), Date & Time.
- "View More" expands field-level change detail, e.g. "New Industry : Fmcg was added."
- "More Filter" drawer: query builder rows (Field, Condition e.g. Contains, Value), AND / OR groups, Remove All, Save Custom List (saved filter), Apply Filter. Same filter drawer is used on all list grids.

### 3.9 Users & Permissions (`/setting/user-permission`)
- Card "Company Owner" (name, last login) + "Transfer Ownership".
- Card "Staff (0/1)" = plan limit on staff users; "Add Staff".
- Add Staff (`/user-permission/add`): Search existing staff (reuse a user across companies) or First*, Last*, Mobile*, Email. Button "Send Invitation" (invite flow, staff logs in with own account).
- **No roles**: permissions are a per-user tree of checkboxes, module > document > action. Actions seen:
  - Dashboard: Analytical Information
  - Masters: Account (Create/Edit/View/Delete/Download), Item (+ Assign Barcode, Barcode Printing, Manage Location), Item Group, Item Category, Unit, Transporter, Charts of Account (Create/Edit/View/Delete Sub Group), Mfg Company
  - Settings: Company (Edit/View), Statutory (Edit/View), User Permission, Import Data, Transactions, Inventory Setting, Email Preference, Series Configuration, Custom Settings (Item/Customer/Vendor/Document custom fields CRUD)
  - Purchase: PO (Create, Edit, View, Cancel, Export Excel, Close, Print, Approved, Rejected, Delete, Whatsapp), Purchase Bill (+ Op. Purchase, Bill History, File Attachment), Purchase Return
  - Sales: Quotation, Proforma, Sales Order, Delivery Challan (+ Generate Eway Bill), Sales Invoice (+ Op. Sales, Price History, Invoice History, File Attachment, Generate E-Invoice, Generate E-Way Bill), Sales Return (+ E-Invoice/E-Way), Bulk Invoice Update
  - Expenses, Receipt (+ **Is Allow Past Date**), Payment, Journal Voucher, Stock Journal, Stock Adjustment
  - Reports by family: General, Financial, Receivable, Payable, Item, Statutory - each View / Download Excel / Email Excel / Download PDF / Email PDF
  - Bank Reconciliation, Contra Entry, Stock Transfer, Warehouse (Create/Edit/View/Bulk Action), Job Work DC Out / DC In
- Ideas worth taking: action-level rights incl. Print, Export, WhatsApp, Cancel, Close, Approve/Reject, "allow past date" (back-dating control).

### 3.10 Notifications: product news list (date, delete icon, "Remove All").
### 3.11 Imported Data (`/setting/imported-data-log`): "Import File Log" grid of past imports (empty).
### 3.12 WhatsApp Setup (`/setting/whatsapp-sharing`): checkboxes "Send transaction message on WhatsApp for": Sales Invoice, Quotation, Proforma, Sales Order, Delivery Challan, Job Work DC Out/In, Sales Return, Purchase Bill, Purchase Order, Purchase Return, Receipt, Payment, GST Journal Voucher, Stock Transfer.
### 3.13 Custom Fields (`/setting/custom-fields`)
- Left tabs: Item, Customer, Vendor, Document/Transaction.
- "User Defined Fields" grid: Name, Active, Compulsory, Show In Print, (Module), Actions. Drag-and-drop "Drop here to add as custom fields".
- "Recommended Fields" chips to add with "+" (Item: Additional Remark, Height, Length, Product Short Name, Weight, Size).
- Document/Transaction: "Predefined Fields" list with Active toggle, Module, Show in Print, edit (PO Date / PO No. on Sales Invoice & Delivery Challan, Quotation No on Sales Invoice, Quotation Ref on PO, Reference Date/No on Purchase Return...). Filter by Module.
- New Custom Field dialog: Field Name*, Field Type* (Text, Number, Date, Option List), Module*, Default value.
- Limit: "Maximum 7 Custom Fields Allowed" per entity. Note: "Only Active Fields Will Be Visible in Item & Print".

## 4. Masters

### 4.1 Charts Of Account (`/charts-of-account`): tree-grid of GROUPS only (ledgers live in Account list)
- Columns: expand, Group Name (child count), Under Group, Item (BALANCE SHEET / PROFIT AND LOSS), Nature Of Group (ASSETS / LIABILITIES / INCOME / EXPENSES), Actions "Add subgroup". Expand all / Collapse all button.
- Seeded groups (15 primary, Tally-like):
  - LIABILITIES (BS): Partners / Members fund > Capital Account, Reserves & Surplus; Loans (Liability) > Secured Loans > Bank OD/CC A/c, Unsecured Loans; Advances (Liability); Current Liabilities > Sundry Creditors, GST payable, Other Duties & Taxes, Provisions, Other Payable
  - ASSETS (BS): Fixed Assets; Investments > Long-term, Short-term; Loans & Advances (Asset) > Deposits (Asset); Current Assets > Stock-in-Hand (BS / P&L, Assets / Income), Sundry Debtors, Bank Accounts, Cash-in-Hand, GST Receivable, Other Current Assets, Misc. Expenses (Asset); Suspense A/c
  - INCOME (P&L): Sales Accounts, Direct Incomes, Indirect Incomes
  - EXPENSES (P&L): Purchase Accounts, Direct Expenses, Indirect Expenses
- Primary groups are fixed; user can only add sub-groups (drawer "Add sub group - <parent>": Sub Group Name* only; nature/BS-PL inherited from parent). Toast "Account's subgroup has been created successfully."
- Test: created "Staff Payables" under Other Payable.

### 4.2 Account (ledger) list (`/account`)
- Two tabs: **General** (user-created ledgers) and **Default** (system ledgers).
- Empty state: embedded YouTube how-to video (Hindi), "Manage bookkeeping entries! Create account master for bookkeeping.", buttons Create Account / Import, help tiles (Book Demo, Live Chat, Video Tutorial, Email Us, WhatsApp, Documentation). Shortcut ALT+N.
- Grid columns: Account, Under Group, Opening Balance (Dr/Cr), Balance (live), Actions (Edit + ... menu / View only for locked system ledgers). Footer "1-33 of 33 Records". More Filter.
- **33 default ledgers**: Profit & Loss (A/C) [Reserves & Surplus]; Cash Purchase [Sundry Creditors]; SGST/CGST/IGST Payable [GST payable]; TCS Payable, Tds Payable, CESS Payable, Other tax payable [Other Duties & Taxes]; Income Tax [Other Payable]; Opening Stock, Closing Stock [Stock-in-Hand]; Cash Sales [Sundry Debtors]; Cash-in-Hand; IGST/CGST/SGST Receivable, Reverse charge Tax input but not due [GST Receivable]; TDS Receivable [Other Current Assets]; Job Work Adjustment [Current Assets]; Sales Taxable, Export Sales [Sales Accounts]; Discount received [Indirect Incomes]; Purchase Taxable, Import Purchase [Purchase Accounts]; Job Work Loss, Direct Expenses [Direct Expenses]; Adjustment value, Discount allowed, Wastage value, Round Off (A/C), Consumption value, Indirect Expenses [Indirect Expenses].
- Some system ledgers are view-only (Cash Purchase, Cash Sales, Opening/Closing Stock, Sales/Purchase accounts, Round Off...); tax ledgers and Cash-in-Hand are editable (opening balance).
- Design point: "Cash Sales" / "Cash Purchase" are walk-in party ledgers, so a cash bill needs no customer master.

### 4.3 Create Account (`/account/create`): ONE form that changes with "Under group"
- Under group (searchable, shows "Sundry Debtors (Customer)" default) + checkbox "Vendor / Job Worker".
- **Party groups (Sundry Debtors/Creditors)** show: Registration Type (Regular/Composition/Unregistered/Consumer/...), Party Type (Not Applicable, Deemed Export, Embassy/UN Body, SEZ), Legal Name, Account display name*, Short/Alias, Email, Contact person, Mobile (country flag +91), PAN/IT/TAN, Default Credit Period (days), Default Payment Mode (Cash, Cheque, ..., Demand Draft, EMI, Finance, Online Payment Gateway, Adjustment, Other, N/A)
  - "Set / alter statutory information?" Yes -> TCS block "Is TCS applicable?" (TDS block when TDS on)
  - Mailing Details: Address 1*, Address 2, Country, Pincode, City, State*
  - "Provide bank details?" Yes -> Account Holder*, Account Number*, IFSC*, Bank Name
  - "Enable credit limit?" Yes -> limit by No. of due invoices and/or by outstanding amount; Allow with warning / Restrict with warning
  - Opening Balance (₹, Dr/Cr), Status Active/Inactive; Custom Field button top-right.
- **Expense/Income groups** (e.g. Indirect Expenses) show a short form: Under group, Nature Of Transaction (Not Applicable, Branch Transfer Inward, Non GST Supply, Imports Exempt, Imports Nil Rated, Imports Taxable, Interstate Purchase Exempt, ... for GST return mapping), Account display name*, Short/Alias, Description, Item Type (Goods / Service / Additional Service), Status.
- Save -> toast "Account has been created successfully." -> lands on list (General tab).
- List (General tab) columns: Account, GSTIN/UIN, Mobile, Under Group, City, State, Opening Balance, Closing Balance, Status, Actions (Edit; ... View, Delete). Toolbar: Import, More Report (Account, Accounts with GSTIN, Accounts without GSTIN, Inactive Accounts), + Create Account.
- Import dialog (same pattern on every master): download Sample File (xlsx with help sheet), Choose File, max 5 MB, XLSX/XLS, page tips, Upload. Imports logged in Settings > Imported Data.
- Test: created ledger "Office Rent" under Indirect Expenses (Service).
- Design point worth copying: one ledger form whose fields depend on the group's nature (party vs bank vs expense), instead of separate screens.

### 4.4 Bank (Account Master > Bank +), same `/account/create` with group fixed to Bank Accounts, title "Create Bank"
- Under group (Bank Accounts), Account display name*, Short/Alias, Email, Mobile; Bank Details: Account Holder's Name* (defaults to company name), Account Number*, IFSC*, Bank Name*; Opening Balance Dr/Cr; Status.
- NOT created in this study (I do not type bank account numbers into a third-party site). User to add one sample bank so Bank receipt, Contra and BRS can be tested.

### 4.5 Transporter (`/transporter`)
- Create in a right-side drawer "New Transporter": Transporter Id (GST number), Transporter Name*, Vehicle No., Mode (Road, Rail, Air, Ship, inTransit), Vehicle Type (Regular / Over Dimensional Cargo), Status. Shortcut CTRL+ALT+S in drawers.
- List: Transporter Name, Transporter Id, Vehicle No., Mode, Vehicle Type, Status, Actions; More Report. Used on e-way bill and delivery challan.
- Test: "Kerala Road Carriers", KL07AB1234, Road.
- UX bug: pressing Escape on a dropdown inside the drawer closes the whole drawer and loses typed data.

### 4.6 Party Master > Customer (`/customer`, create = `/account/create` titled "Create Customer")
- Same ledger form with group Sundry Debtors (Customer). Ticking "Vendor / Job Worker" makes one party both customer and vendor.
- Registration Type options: Regular (With GST), Composition (With GST), Tax Deductor/Tax Collector (With GST), Unregistered (Without GST), Unknown (Without GST). Regular shows GSTIN with GST-portal fetch.
- Pincode auto-fills City; City is searchable.
- Credit limit: by number of due invoices and/or outstanding amount, Allow with warning / Restrict with warning.
- Edit Customer: header buttons Delete, Custom Field, **Add ship Address** (drawer "Shipping addresses": Main Address marked Default, "+ Add Address", row menu) -> multiple ship-to addresses per party for invoices / e-way bill.
- Opening Balance is locked after save; "Change" button unlocks it (guard against accidental edits).
- Custom Fields section with "Add Custom Fields".
- Customer list: checkbox column (bulk actions), Account, GSTIN/UIN, Mobile, Under Group, City, State, Opening Bal, Closing Bal, Status, Actions (Edit; ... View, Delete, Download). Toolbar: **Balance Confirmation Report**, Import, More Report (Customer), + Create Customer. "Cash Sales" appears as a built-in customer.
- Test: "Thomas Varghese Stores", Ernakulam, 30 days credit, limit 50,000 (warn), opening 5,000 Dr.
- Balance Confirmation Report: tick one or more parties in the list -> button enabled (tooltip "Please select at least one customer") -> dialog "Party Balance Confirmation As On <date>" -> Print (letter to party to confirm balance).

### 4.7 Party Master > Vendor (`/vendor`)
- Same form, group Sundry Creditors (Vendor), checkbox "Customer" to make it both. Opening balance defaults to Cr.
- List same as customer; built-in "Cash Purchase" vendor. Balance Confirmation Report also here.
- Test: "Lakshmi Wholesale Distributors", Thrissur (pincode 680001 auto-filled city), 15 days, opening 12,000 Cr.

### 4.8 Item Master > Unit (`/unit`)
- Tabs Custom / Default. Default = 45 GST UQC units (BAG, BAL, BDL, BKL, BOU, BOX, BTL, BUN, CAN, CBM, CCM, CMS, CTN, DOZ, DRM, GGK, GMS, GRS, GYD, KGS, KLR, KME, LTR, MLT, MTR, MTS, NOS, PAC, ...). Custom pre-seeded: YR, MTH, WK, HRS, DAY, D/N (mapped to OTH).
- Create unit (drawer): Short Name* + Unit Name (pick the GST UQC it maps to). Grid shows Short Name, GST Short Name, Unit Name. Test: PKT -> PAC/PACKS.
- Design point: every custom unit maps to a GST UQC so GSTR/e-invoice get the legal code.

### 4.9 Item Group / Item Category: identical tiny masters (drawer: Name*, Description). Empty state has a how-to video. Test: Group "Groceries", Category "Spices". Group and Category are two independent classifications.

### 4.10 Item (`/item`), create in a wide right drawer "New Item" with 4 collapsible sections
1. **Basic Information**: type tiles Goods / Services / Additional Services; Name*; Description (3000 char counter); Primary Unit* (searchable, pencil to add); "Multi Unit Config" link (secondary unit with conversion, enabled in settings).
2. **Inventory & Pricing**: Manage stock Normal / Batch wise / Lot wise (+ Config link); New MRP, Old MRP, Purchase Price, Sales Price; "Manage Item Location" (rack/bin); Opening Stock Qty*, Rate*, Value* (auto = qty x rate).
3. **Product Classification & Identification**: Group, Category (both with inline add pencil), Barcode (scan / type / "Auto Generate", e.g. 201901040911), SKU / Goods Code, Item Type (Input / Capital, for GST ITC).
4. **Tax & Availability**: GST Rate % (0, 0.1, 0.25, 1, 1.5, 3, 5, 12, 18, 28 ...), Cess Enable Y/N, Negative Qty Allowed Y/N, Show Item In Purchase / Show Item In Sales, Status. (HSN/SAC field appears only for GST-registered companies; list shows HSN 0 for us.)
- Info banners to switch on optional features: Manufacturer details, Serial/IMEI, Warehouse & Stock Transfer ("Click here for setting").
- "Add Custom Field" button at top. Shortcut CTRL+ALT+S.
- Item list: checkbox, Name, Current Stock, Type, HSN/SAC, Unit, Group, Category, Manage stock, MRP, ... Actions (Edit; View, Delete). Toolbar: Import, More Report (Item, Additional Services, Batch Items, Goods, Inactive Items, Services), **Assign Barcode**, + Create Item.
- Item Master menu also shows "Barcode Printing" once barcode is on.
- Test: "Kerala Black Pepper 100g", PKT, MRP 120, purchase 80, sale 110, opening 50 @ 80 = 4,000, Groceries / Spices, barcode auto, GST 5%.
- **Service item** form is shorter: Basic (Name, Description, Unit*), Pricing (Purchase Price, Sales Price, GST Rate), Availability (Status, Show in Purchase / Sales). No stock fields. Test: "Delivery Charges", NOS, 100.

## 5. Transactions: Sales

### 5.1 Quotation (Sales → Quotation)
- **Create form** (`/quotation/create`), title "Create Quotation (Q0001)" with a star icon (favourite / pin to quick access).
  - Customer* dropdown (with + create). After you pick one, Mobile, Email, Billing Address and Shipping Address fill in automatically. The shipping address has an edit pencil for a one-off change.
  - Quotation No.: prefix "Q" / running number 0001 / Suffix. Quotation Date* defaults to today. Valid Till is optional.
  - Item grid: # / Goods-Service / Qty / Unit (read-only, from item) / Rate / Amount / delete.
    - The item dropdown shows stock in hand and sale rate, plus "+ Create new item".
    - Each row has a pencil to edit the item master inline.
    - After you pick an item, the cursor jumps to Qty.
    - There is always one empty row at the end.
    - A Subtotal row shows the total qty (mixing units, e.g. 20 PKT + 1 NOS = 21: a small flaw).
  - Show/Hide columns (icon at the right of the grid header): MRP, Description, Cess(%), DISC.(%/₹), Qty/Unit, Taxable Amt. The choice is remembered per document type.
  - Special Notes: 1000 characters, with a live counter.
  - Right panel, in order:
    - Discount (% or ₹, applied to all lines).
    - "Amount + Add service charge".
    - Sub Total.
    - Charges rows: pick a charge ledger, +/−, ₹/%. The list shows "+ Create new" only; there are no default charges.
    - "+ Add Another Charge".
    - Discount on Sub Total (%/₹).
    - Auto Round Off checkbox (on by default) with the round-off amount.
    - Total Amt.
  - Footer: Cancel, Save & Next, Save with a dropdown ("Save & Send"). Top bar: Custom Field, Discard, Save.
  - Shortcut bar fixed at the bottom: ALT+S Save, ALT+N Save & Next, ALT+P Save & Print, ALT+D Discard, ALT+A Add Row, ALT+R Remove Row, ALT+C Cancel.
- After saving: a toast "Quotation has been created successfully" and a return to the **list**.
- **List** (`/quotation`):
  - Header buttons: Export, Print, More Report, + Create Quotation (ALT+N).
  - Columns: Date, Quotation No., Customer, GSTIN/UIN, Valid Till, Taxable Amt, Subtotal, Other Charges (+), Other Charges (−), Total Amount, Status, Actions.
  - The primary row action is "Create Invoice". The ⋮ menu has: Create Proforma, Create Sales Order, Create Challan, Edit, View, Print, Download PDF, Cancel, Copy Quotation, Delete, Whatsapp.
  - **More Report** menu: Quotation / Partially Done Quotation / Pending Quotation. Status-based list views are offered as "reports".
- **Common grid toolbar**, the same on every list. It looks like Material React Table:
  - Show/hide column search, which adds a filter row under the headers (text, date, number filters).
  - Column chooser: toggles, a search box, Hide all / Reset order / Show all, and drag to reorder. Hidden columns include Mobile No., Email, Billing Address 1, etc.
  - Toggle density.
  - Full screen.
  - More Filter drawer.
  - Each column header has a sort control, a ⋮ menu, and a drag handle.
- **View** (`/quotation/view`): a read-only copy of the form with a status badge ("Pending"). Top buttons: "Create Invoice" and "More actions" (Create Proforma, Create Sales Order, Create Challan, Custom Field, Edit, Print, Download PDF, Cancel, Copy Quotation, Whatsapp, Delete).
- Screens: img/70–85.

### 5.2 Convert: Quotation → Sales Order (partial)
- "Create Sales Order" from a quotation opens `/sales-order/create` (SO0001) prefilled. The grid gains **REF.(DOC. NO.)** (Q0001) and **NEW MRP** columns.
- SO form extras compared with the quotation:
  - **Attach Document** (JPEG, PDF, DOC, DOCX, PNG; up to 2 MB).
  - "Want to add Additional Details" checkbox → **Terms (Days)** + **Due Date**. The due date is worked out from the terms: 30 → 15-01-2027.
  - Terms were NOT filled in from the customer's 30-day credit setting, which is a gap.
  - Shortcuts add CTRL+SHIFT+L "Save & Download Order".
- Qty was changed from 20 to 15 (a partial conversion) and saved. The quotation status became **"Partially done"**, so line-level balance tracking is in place.
- After the SO was saved, the app went back to the **source list** (Quotation), not to the SO.

### 5.3 Sales menu
- Sales ▸ flyout: Sales Invoice, Quotation, Proforma Invoice, Sales Order, Delivery Challan, Sales Return. Each has a "+" for quick create (img/86).

### 5.4 Sales Order list
- Header buttons: Export, Print, **Import**, + Create Sales Order.
- Columns: Date, Sales Order No., Customer, GSTIN/UIN, Due Date, Status (Open / Partially done), Actions.
- The primary action is "Create Invoice". Once partly delivered, it changes to "Create Challan".
- ⋮ menu: Create Challan, Edit, View, Print Sales Order, Download Sales Order, Delete, Cancel Sales Order, **Close Sales Order** (short-close the balance), File Attachment, Whatsapp (img/87).

### 5.5 Delivery Challan (from SO)
- `/delivery-challan/sales-order-challan-create`, DC0001. No rates and no money columns.
- Grid: REF.(DOC.NO.), Goods, DESCRIPTION, BATCH/LOT NO., EXP. DATE, NEW MRP, OLD MRP, QTY, UNIT.
- **Flaw**: REF showed Q0001 (the original quotation), not SO0001.
- "Add Quotation Item" button: pull more pending lines.
- Custom Fields section.
- **Transporter Details** checkbox expands into:
  - Transporter Name (dropdown with "+ Create new transporter", which opens a drawer).
  - Transporter Id (from the master).
  - Vehicle Type, Vehicle No., Mode (all filled from the transporter master).
  - Distance (Kms) with a "Check distance" link.
  - Transporter Doc No./Date.
  - E-way Bill No. and E-way Bill Date (img/89).
- Delivered 10 of 15 → SO status "Partially done" (img/90).
- DC list: Date, Challan No., Customer, GSTIN, Qty, **Status Unbilled/Billed**; primary action "Create Invoice"; ⋮ Edit, View, Print, Download PDF, Delete, File Attachment, Whatsapp.

### 5.6 Sales Invoice (from DC)
- Title "Create New Sales Invoice (INV0001)" with a **Credit ⟷ Cash toggle** in the header.
- Header fields:
  - Customer, with the **running balance in the label** ("Customer (₹5,000.00 Dr)").
  - **Series Name** (dropdown, "+ Create series", and a pencil to edit). Several invoice series are possible.
  - Invoice Number (prefix / number / suffix).
  - Invoice Date.
  - **Book Name** ("Sales Taxable", "+ Create new book"). This is the sales ledger the invoice posts to.
- "Billing & Shipping Address" is collapsed by default. Expanded, it shows Billing, a **Place Of Supply** checkbox (?), and Shipping with a pencil.
- Custom Fields: shows "Quotation No" as a field.
- Transporter Details, the same as on the DC.
- Grid: REF (DC0001), Goods, New MRP, Qty, Unit, Rate, Amount.
- "Add Row" plus **"Add Sales Order Item"**, to pull pending SO lines straight in.
- **"Is Payment Received?"** (ticked by default), with Payment Mode, Ref. No., **Deposit to** (Cash-in-Hand / bank), Amount, a "Pay full" toggle, and "+ Add More Payment" for split payments.
  - Payment modes: Cheque, Net banking, Cash, UPI, IMPS, NEFT, RTGS, Debit card, Credit card, POS, Wallet, Wire Transfer, SWIFT Transfer, Demand Draft, EMI, Finance, Online Payment Gateway, Adjustment, Other, N/A.
  - Ref. No. is disabled for Cash.
- Attach Document. "Want to add Additional Details" → Terms (Days) **pre-filled 30 from the customer master** (unlike the SO) and Due Date.
- Summary: Discount, Amount (+service charge), Sub Total, charges, Discount on Sub Total, Auto Round Off, Total Amount, **Amount Received, Balance Amount**.
- Save dropdown: Save & Send, Save & Print.
- The keyboard icon at the bottom left opens a **Keyboard Shortcuts drawer** (Save ALT+S, Save & Print ALT+P, Save & Download CTRL+SHIFT+L, Discard ALT+D, Add Row ALT+A, Remove Row ALT+R).
- Result:
  - The payment of 500 at invoice time **created Receipt R0001 automatically**, linked to the invoice.
  - The DC became "Billed".
  - The customer balance became 5,700 Dr.
- Sales Invoice list:
  - Tabs **General | Opening**. Opening is disabled with the tooltip "Opening invoice creation is not applicable for the company establishment year". Bill-wise opening invoices exist for later years.
  - Buttons: Export, Import, Print, More Report, + Create Invoice.
  - Columns: Invoice Date, No., Customer, GSTIN, Due Date, Taxable Amt, Total Amount, Status (Partially received / Outstanding / ...) with an (i) hover showing Receive amt / Return amt / Outstanding amt, Quotation No (the custom field as a column), Actions.
  - Primary action "Create Receipt". ⋮ menu: Create Sales Return, Edit, View, Print Invoice, Download Invoice, Delete, Copy Invoice, **Invoice History**, File Attachment, Whatsapp.
  - **More Report**: Sales Invoice, Current Month Sales Invoices, Einvoice Generated, E-way Bill Generated, Last Month Sales Invoices, Outstanding Invoices, Overdue Invoices, Partial Received Invoices.
  - **Invoice History** drawer: a mini ledger of the invoice (Invoice, Receipt, Credit Note rows; Total; Balance).
  - View: status badges "Partially received" and "Credit"; More actions as in the list plus Custom Field.

### 5.7 Sales Return (Credit Note) from invoice
- `/sales-return/invoice-return-create`, CN0001. Header: Customer (with pencil), Credit Note No., Date, **Reason***, and Balance shown at the top right.
  - Reasons are GST note reasons: Sales Return (Item wise), Post Sale Discount, Deficiency in Service, Correction in Invoice, Change in POS, Finalization of Provisional Assessment, Others.
- Grid: Goods, Batch/Lot, Exp. Date, MRP, **Invoice No., Invoice Date, Invoice Qty**, Qty (default 0 for goods, but 1 for the service: inconsistent), Unit, Rate, **GST Rate (%)**, Cess, Amount. "Add Invoice Item".
- Removing a row asks "Are you sure to remove 2nd row?" (Cancel / Remove).
- **BUG seen**: the business is unregistered and the invoice had no tax, yet the return defaulted to 5% GST (from the item master), giving 231 instead of 220. Changing it to 0% raised a "GST Rate Difference Alert" ("GST rate has been changed on this invoice. You can create a Journal Voucher for the difference amount": Cancel / Accept & Continue).
- After saving: the list shows Date, Credit Note No., Customer, GSTIN, Taxable Amt, Total, Status "Completed", Edit.
- **BUG / design flaw seen**: after CN0001 was made, the invoice **lost the link to Receipt R0001**.
  - The invoice showed Receive 0 / Return 220 / Outstanding 980, status "Outstanding".
  - R0001 went back to "Open" with a 500 balance (on account).
  - We had to edit the receipt and allocate it again.
  - Lesson for us: a return against an invoice must never undo existing receipt allocations; recalculate the outstanding amount from all links.

### 5.8 Receipt (edit view)
- Header:
  - Voucher No.
  - Account* (party search), with the **Balance** shown under it (5,480 Dr = 5,000 + 1,200 − 500 − 220).
  - Email.
  - Big "Amount Received ₹500" at the top right.
  - Receipt Date*, Mode*, Reference No., Deposit to*.
  - Amount Received*, "Amount received in full" checkbox, **"Enable GST On Advance Receipt"**.
- **Outstanding Transactions**: filters (Find Invoice No., From/To date, Search, Reset, Overdue Status).
  - Grid: Description (INV #INV0001, a link), Invoice Date, Due Date, Original Amount, Due Amount, Payment (editable, with a "Pay in full" link), Discount Amount, **TDS**.
  - Footer: **Amount To Apply** / **Amount To Credit** (the unallocated part goes on account).
- Custom Fields ("Add Custom Fields"), Narration (1000), Attach Document.
- More Actions: Print, Download PDF, Delete, File Attachment, Whatsapp.
- List: Date, Voucher No., Customer, Mode, Deposit To, Received Amt, Balance, Status Open/Close.

### 5.9 Empty states (every list)
- A first visit to a list with no records shows:
  - An illustration, a one-line purpose ("Record your proforma invoices! Create proforma invoices and convert them to sales invoice or delivery challan."), and a primary CTA.
  - A **help strip**: Book Demo, Live Chat, Video Tutorial, Email Us, Whatsapp Chat, Documentation (img/113).
- Good pattern to copy.

### 5.10 Proforma Invoice
- PI0001. Fields: Customer*, Proforma Number, Proforma Date, Mobile, Email; item grid; Attach; **Validity Upto**; the total is labelled **"Estimated Payable Amount"**.
- The customer dropdown shows name, address and **balance in red/green**, plus default parties "Cash Sales" (sales) and "Cash Purchase" (purchase side) (img/114).

## 6. Transactions: Purchase & Expenses
- Purchase ▸ flyout: Purchase Bill, Purchase Order, Purchase Return, each with "+" (img/115).

### 6.1 Purchase Order
- PO0001.
  - Vendor*, Mobile, Email. After the vendor is picked: Vendor Address, and **Shipping Address = our own business address** (pencil to change).
  - PO No., PO Date, **Terms (Days) pre-filled 15 from the vendor**, Due Date.
- Default Custom Fields: **Quotation No., Quotation Ref.** (the vendor's quotation).
- Grid: Goods, Description, MRP, Qty, Unit, Rate, Disc (%/₹), Taxable Amt, Cess, Amount. The item search shows **Stock | Sales Rate | Purchase Rate** and pulls the purchase rate.
- The summary adds "Total Amount" under Amount.
- **Approval workflow**:
  - A new PO is pending, with menu View, **Approved, Rejected**, Print, Download PDF, Cancel, Delete, Copy PO, Whatsapp, and no Create Bill yet.
  - Approve shows a confirm ("Are you sure, you want to approve this (PO0001) order?").
  - Status becomes Approved and the primary action becomes **"Create Bill"**.
- List columns: Date, PO No, Vendor, GSTIN, Due Date, Taxable Amt, Total GST, Total Amount, Status.

### 6.2 Purchase Bill (from PO)
- Header:
  - Vendor, with the balance in the label (₹12,000.00 Cr).
  - Billing Address, Place Of Supply.
  - **Bill No.*** (the vendor's own number, e.g. LWD/481; this becomes the page title) **and Bill Series No.*** (our internal PB0001).
  - Bill Date, Terms (15), Due Date, **Book Name "Purchase Taxable"**.
  - Custom field **PO No.** filled automatically (PO0001).
- "Payment Detail" checkbox (ticked by default): Mode, Ref No., **Paid from**, Amount, Pay full, + Add Payment. Summary ends with **Amount Paid / Balance Amount**.
- Received 90 of 100 (partial).
- List:
  - Tabs **General | Opening | Review AI Bills**.
  - Buttons: Export, Import, More Report, Print, **Create Bill with AI**, (?), + Create Bill.
  - Columns: Date, Bill No., Bill Series No., Vendor, GSTIN, Due Date, Taxable, Total GST, Total, Status (Unpaid...), PO No., Actions.
  - Primary "Create Payment". ⋮ menu: Create Purchase Return, Edit, View, Print, Download PDF, Delete, Whatsapp, **Bill History**, File Attachment.
  - More Report: Purchase Bill, Current Month, Last Month, Overdue Bills, Partial Paid Bills, Unpaid Bills.
- **Create Bill with AI** (AI-Powered OCR):
  - An "Important Notes" modal that must be scrolled to the end before Continue is enabled. Rules listed: Bill No/Date required; Vendor name or GSTIN; vendor state for unregistered vendors; amount > 0; GSTIN must be active; AI items always treated as tax-exclusive; TDS/TCS not applied; item name and qty required; Serial/IMEI needs the setting turned on.
  - Then an upload box (PDF, PNG, JPG, JPEG; drag & drop) → "Scan With AI".
  - Results go to the **"Review AI Bills"** tab for checking before the bills are created (img/124–128).
  - Not used here (no real bill to upload).

### 6.3 Payment
- Same layout as Receipt: Voucher No. P0001, Account*, Balance (₹19,200 Cr), Payment Date, Mode*, Reference No., **Paid From***, Amount Paid*, "Amount paid in full".
- Outstanding Transactions grid: Bill #, Bill date, Due date, Original, Due, Payment, Discount.
  - The vendor's **opening balance (12,000) is NOT listed as a bill** (no bill-wise opening for the establishment year).
- Typing a payment line greater than the header amount shows **"Attention! You've entered a payment amount that exceeds the paid amount. Do you want to change the paid amount same as the payment amount?" (No / Yes)**. This is a friendly two-way sync (img/130).

### 6.4 Purchase Return (Debit Note) from bill
- DN0001.
  - Reasons mirror the sales side: Purchase Return (Item wise), Post Purchase Discount, Deficiency in Service, Correction in Bill, Change in POS, Finalization of Provisional Assessment, Others.
  - "Transport Labels and E-way Data" checkbox.
  - Custom fields Reference No./Reference Date.
  - Grid: Bill No., Bill Date, Bill Qty, Qty (default 0), Rate, Taxable, Cess, Amount.
  - The summary shows SGST/CGST rows even though the business is unregistered (0.00).
- Returned 5 → 400. Status Completed.
- **Confirmed design flaw (both sides)**: after the debit note, Payment P0001 went back to "Open" (balance 3,000, Amount To Credit 3,000) and the bill showed due 6,800 with no payment. **Any return against a document drops its existing receipt/payment allocations.** We had to edit the payment and allocate it again.

### 6.5 Expenses
- EXP0001. Header: Vendor* (lists **all parties**: "Cash Purchase", vendors **and customers**), Voucher No., Date, GSTIN, Mobile, Email, **Bill No., Bill Date**, Payment Method (hidden once "Cash Purchase" is picked).
- Grid: **Nature of Expense** (ledgers under the expense groups: Office Rent, Discount allowed, Wastage value, Consumption value, Direct Expenses, Adjustment value, Indirect Expenses ... and "+ Add New Expense"), Description, Taxable Amt, Amount.
- **The ledger's own description is copied into Description automatically** when the ledger is picked; typing then mixes into it (a small UX trap).
- The list shows Payment Mode "Cash" and Status "Paid".

## 7. Core Accounting

### 7.1 Contra Entry
- CTR0001. Fields: Contra Entry Date*, **Mode*** (default Cheque), Reference No.
- Grid: Account (radio dot) / Description / Debit / Credit, with 2 rows. Special Notes. Total Amt Dr/Cr.
- The account list shows **only cash and bank ledgers** (only Cash-in-Hand here, as no bank is created). Not saved, because it needs a bank (the user must create one) (img/140–141).

### 7.2 Journal Voucher
- JV0001. Fields: JV Date*, Reference No.
- Grid: # / Account / Description / Debit / Credit / delete.
  - The account search shows each ledger with "cur bal".
  - After you pick one, **"Current balance: x Dr" is shown under the row and updates live** as the amount is typed (Thomas went 5,480 → 5,400 before saving).
  - The dot at the left fills in for a debit line.
  - A new row is added automatically after an amount.
- The footer shows Total Dr / Total Cr and a red **Difference** line while the entry is out of balance.
- Saved: Dr Discount allowed 80 / Cr Thomas Varghese Stores 80, narration "Rate difference allowed to customer".
- List: Date, Journal No., Account (the first line only), Total Amount, Edit.
- **No GST JV type** is visible on this unregistered business.

### 7.3 Bank Reconciliation
- `/bank-reconciliation-list`. With no bank ledger, it shows the empty state "Manage bookkeeping entries! Create account master for bookkeeping." with a **+ Create Bank Account** CTA. A bank is needed (user action).

## 8. Inventory

### 8.1 Stock Adjustment
- ADJ0001, Entry Date, and a **Search item** box at the top right. **Every stock item is listed at once** in a single grid (a physical stock-take sheet).
- Columns:
  - Item, Unit, **Compu. Stk.** (computed by the system: 127 = 50 opening − 10 DC + 2 sales return + 90 purchase − 5 purchase return).
  - Batch/Lot, **Physical Stk.**, **Variation** (= physical − computed).
  - **Adj. Qty (+/−)** + Adjust Comment, **Wastage Qty** + Wastage Comment, **Consumed Qty** + Consume Comment.
  - A reset icon per row.
- Tooltips:
  - "Variation fields helpful for how much quantity need to adjust or wastage or consume. Variation = Physical stk − Computer stk."
  - "Wastage / Consumed qty ... always negative on report."
- Saved: physical 125, wastage 2 "Packets torn".
- List: Doc No., Date/Time, Entry Date, **Entry By**, Item Count.
- Notes:
  - The unit showed "PAC" here (the UQC code) but "PKT" elsewhere.
  - Wastage is valued nowhere: no ledger posting is visible.

### 8.2 Stock Journal (manufacture / conversion)
- SJ0001, SJ Date.
- Two grids: **Source/Consumption** (Item, Qty, Unit, Rate, Amount) and **Destination/Production** (the same). Special Notes.
- Not saved: it needs a second item.

### 8.3 Job Work
- The menu has DC Out and DC In.
- **DC Out** (JWO0001):
  - Job Worker* (party list, "+ Create new job worker").
  - DC Out No., DC Out Date.
  - **Process Type*** (Dyeing, Job Work, Repair, or type a new one).
  - Delivery Date, Transporter Details.
  - **Expected Finish Goods** (Item, Qty, Unit, Instruction).
  - **Raw Material sent out** (Item, Batch, Mfg date, Exp date, Qty, Unit, Rate, Amount).
  - Special Notes, Attach Document.
- DC In receives the finished goods back. Not saved.

## 9. Dashboard (with data)
- A "Current month" filter on every widget. Widgets:
  - **Business operations**: Total Sale ₹980 (net of the return), Total Purchase ₹6,800 (net), Total Expenses ₹21,800.
    - **Wrong/confusing**: expenses include purchases (15,000 + 6,800).
  - **Revenue Projections** (vs last month %): Total Receivable ₹480, Total Payable ₹(3,800).
    - These count only bills and invoices, **not opening balances**. The real receivable is 5,400, the real payable 15,400.
  - **Quick Access** (+ View More): Create Account, Item, Sales Invoice, Purchase Bill, Receipt, Payment.
  - **Total Available Income** 980 and **Total Available Stock on Hand** 10,160.
  - **Revenue Inflow**: Total Cash Collected ₹500, **Total Cash Balance ₹(17,500)** (negative: there is no opening cash and no warning), Collection in Bank, Bank Balance.
  - **Revenue Management**: count of invoices receivable / expected receivable; bills payable / expected payable.
  - **Sale Analytics** (Item: Product filter): Top Sales Item / Top Sold Quantity, with a bar.
  - **Low Stock Items** and **Item Expiry Details** (expiring in 30 days).
- Right rail:
  - A promo banner.
  - **Setup Guide** (6 tasks with a progress bar: Update statutory information, Import opening data, Account creation, Item creation, Configure invoice, Set invoice templates; 3 of 6 done).
  - Help tiles, a feedback star rating, social links.
  - **Recent Activity** (user, time, message, e.g. "Payment 'P0002' was auto created from Expense 'EXP0001'") with View All.
- Observed: an expense paid in cash **auto-creates a Payment voucher** (P0002).

## 10. Reports
- `/report`, with tabs **Default Reports | Custom Reports** and a "Search reports" box. There are 7 cards, each a scrolling list:
  - **General**: Sales Summary - Invoice wise, Sales Register, Sales Summary - Order wise, Sales Order Item Wise, Sales Order Conversion Report, Sales Return Summary, Sales Return Item Wise, Purchase Summary, Purchase Register, Purchase Return Summary, Purchase Return Item Wise, Expense Summary, UnBilled Challan, Item Rate Card, Pending Purchase Orders, Journal Register, Serial No Report, Jobwork Register, Jobwork Summary Report.
  - **Financial**: Trial Balance, Balance Sheet, Trading and Profit & Loss, Ledger Report, All Party Report, Daybook, Invoice Wise Profit Loss.
  - **Receivable**: Invoice Wise, Customer Wise Receivable, Customer And Invoice Wise, Customer Outstanding, Account Receivable Aging Detail, Payment Received, Customer Wise Pending Invoice.
  - **Payable**: Bill Wise, Vendor Wise, Vendor Wise Payable, Bill And Vendor Wise, Vendor Outstanding, Purchase Payment Report.
  - **Item**: Stock Summary (Inventory), Stock Valuation, Item Sales Summary, Low Stock Summary, Stock Register, Item Report Customers Wise, Item Report Vendors Wise, Batch/Lot Wise Stock, Item Expiry Details, Item Costing Analyze, Adjusted Costing, Item Report Date and Customer Wise, Item Report Date and Vendor Wise, Pending FG Register, Pending RM Register.
  - **Statutory**: TDS Report, TCS Report. (GST reports are not shown here because the business is unregistered.)
- Common report chrome:
  - Back arrow, title, star (favourite).
  - Period picker: presets Current Financial Year, Today, Yesterday, Last 7/30/90 days, Last Month, Week/Month/Quarter/Year to Date, plus a custom From/To calendar with Apply.
  - Export.
  - A **grid icon opens a "switch report" drawer** listing all reports with search.
- **Trial Balance**:
  - Columns: Particulars / Transactions Debit / Credit / Closing Balance.
  - Options: "Show opening balance" checkbox; view selector (Default view, Group with sub group, Account without zero balance, All account).
  - Groups expand inline: Current Assets › Stock-in-Hand / Sundry Debtors / Cash-in-Hand › ledger. Clicking a ledger opens the **Ledger Report** for it.
  - It shows a red line **"Difference in opening balance 3,000"**: the opening balances do not balance and Munim does not block that.
  - Stock-in-Hand in the TB = opening stock only (4,000).
- **Ledger Report**:
  - "Group by Account(s)" chip. Columns: Account, Date, Particulars (the contra ledger), Transaction Type, Doc. No. (a link), Ref. (Doc. No.), Dr, Cr, **running Closing**. Opening Balance is the first row; group subtotal; Grand Total.
  - More Filter = a **query builder** (Field, Condition, Value, AND), with **"Save Custom Report"** and Apply Filter.
- **Balance Sheet** (T-format):
  - Liabilities | Assets, with expandable groups.
  - Closing stock is valued here at 10,000 (125 × 80).
  - Odd: Current Assets (net 2,100) appeared on the Liabilities side, and Partners/Members fund (Reserves & Surplus −14,900 = the loss) appeared on the Assets side.
  - The opening-balance difference shows as a line.
- **Trading and P&L** (T-format):
  - Opening Stock 4,000 + Purchases 6,800 + Direct Exp | Sales 980 + Direct Income + Closing Stock 10,000.
  - Gross Profit 180, Indirect Expenses 15,080, **Net Loss 14,900**.
- **Daybook**:
  - One line per document per party (Date, Account, Transaction Type, Doc No., Debit, Credit).
  - Not a full double-entry daybook: the totals do not tie (19,680 vs 23,000).
- **AR Aging Detail**:
  - Controls: As Of, Aging By (Invoice Due Date / ...), Interval Of (15 days), Apply.
  - Columns: Ledger, **Opening Balance** (a separate column, not aged), Current, 1-15, 16-30, 31-45, 46-60, 61-75, >75, Total.
- **Stock Summary**:
  - An AG-Grid-like grid with "Drag here to set row groups".
  - Columns: Name, Group, Unit, Category, Opening Qty, Inward, Outward, JW Inward/Outward/Consumption, **Reserved Qty (5 = SO balance)**, Pur. Avg. Rate, Sales Avg. Rate, **Saleable Qty (120)**, Closing Qty (125).
  - This explains why the item dropdown showed "Stock 37" earlier: it shows saleable stock net of reserved.
- **Custom Reports**: empty state; "+ Create Custom Report ▾" lists the base reports. A custom report = a base report + saved columns/filters.

## 11. Top bar, account and help
- Left: sidebar collapse; **Quick Draft** (a sticky note: Title*, Content 1000, Save Draft).
- **Business + FY switcher**:
  - One pill "2026-27 | Malabar Test Traders".
  - The popover has an FY dropdown with **"+ Create Year"**, a business search, and business cards (name + "Unregistered").
  - F1 = Switch Company.
- Trial pill "Trial remaining days 7" + **Buy Now**.
- Right:
  - **Global search** "Explore Munim": finds Modules and Reports by name, not records.
  - Download Desktop App.
  - **Need help?** (Schedule meeting, Send email, Whatsapp, Live chat, Contact Us, support and sales phone numbers).
  - **Missing feature** (bulb: suggest a feature).
  - **Keyboard Shortcuts** drawer.
  - Notifications.
  - Profile.
- **Keyboard Shortcuts** drawer:
  - "Navigate to module": Switch Company F1, **Set entry date F2** (a session default date for new entries).
  - Dashboard Alt+Shift+H, Company Alt+Shift+M, Chart of accounts Alt+Shift+Y, Account Alt+Shift+L, Item Group Alt+Shift+X, Item Category Alt+Shift+N, Unit Alt+Shift+U, Item Alt+Shift+I, Transporter Alt+Shift+T, Barcode Printing Alt+Ctrl+L.
  - Quotation Alt+Shift+Q, Proforma Alt+Ctrl+Shift+P, Sales Order Alt+Ctrl+Shift+S, Delivery Challan Alt+Ctrl+D, DC Out Alt+Ctrl+O, DC In Alt+Ctrl+I, Sales Invoice Alt+Shift+S, Sales Return Alt+Shift+C, **Bulk Invoice Update** Alt+Ctrl+B.
  - Purchase Order Alt+Ctrl+P, Purchase Bill Alt+Shift+B, Purchase Return Alt+Shift+D, Expenses Alt+Shift+E, Receipt Alt+Shift+R, Payment Alt+Shift+P, Contra Alt+Ctrl+T, Journal Alt+Shift+V, Stock Journal Alt+Shift+J, GST ... (the list continues).
- **Profile menu**: name + role (Owner), **Support PIN** (with a copy button, used to identify the account to support), My Companies, Billing & Plans, Settings, Sign out.
- **My Companies** (`/company`):
  - Tabs **All | Own | Managed**. A CA/accountant can manage client businesses.
  - Columns: Company Name, GSTIN, Mobile, Organization, City, State, Establish Date, **Subscription Status (Active)**.
  - + Create Company.
- **Billing & Plans** (`/setting/billing-plan`):
  - A plan card (Trial Plan, Buy Now).
  - Description: No. of Companies 3, No. of Users 1 Admin + 1 User, Plan Duration, Start & End Date (16-12-2026 to 22-12-2026, 7 days remaining), **Job Work Add-on**, **AI Credits 0/10**.
  - Billing Details (Add Address).
  - Subscription invoices grid (Invoice No., Date, Description, Qty, Exp. Date, Amount, Payment Status) with Plan Type, Status and date filters.
- **Try GST Filing** (sidebar) opens a **separate product, Munim GST (gst.themunim.com)**, with the same login.
  - It is a CA-style client GST return tool: Dashboard (Import Clients / Add Clients Manually), My Clients, Notice & Orders, Client Settings, Import History, User Activity, AI Call History, Govt circulars, Announcements, **Due Dates** (GSTR-3B, GSTR-1, IFF, CMP08), and "Switch to A/c. & Billing".
  - Not explored further (separate product).

## 12. Not covered / blocked (user action needed)
- **Bank ledger** not created (we do not type bank account numbers or IFSC). So Contra, Bank Reconciliation and bank receipts were not exercised.
- **GST-registered business** not created (no GSTIN typed). So GST tax on invoices, HSN, e-invoice, e-way bill generation, GST JV and GSTR reports were not seen.
- Not saved: Stock Journal (needs a 2nd item), Job Work DC Out/In.
- Not opened: Print/Download PDF (they would trigger a print dialog or a download), WhatsApp sending, Barcode Printing, Bulk Invoice Update.

## 13. Remaining reports (second pass, 2026-12-16)
All 50 default reports were opened. Each opens as a grid: Export, period (Current Financial Year), "Drag here to set row groups", More Filter, column chooser, full screen, Grand Total row, "1-n of n Records". Some open a parameter modal first.

### 13.1 General reports
- **Sales Register**: "Include Item Details" toggle; invoice no, date, customer, book, subtotal, total, quotation no.
- **Sales Summary Invoice-wise**: date, invoice, customer, GSTIN, taxable, other charges ±, discount, status, total, quotation no.
- **Sales Summary Order-wise**: SO, customer, taxable, discount, status, total.
- **Sales Order Item Wise**: source, item, batch, ordered / delivered / reserved qty.
- **Sales Order Conversion**: ordered qty, converted doc date/no/type, converted qty, balance. (img 173)
- **Sales Return Summary / Item Wise**: return doc, linked invoice no/qty/rate, return qty, free qty, taxable, total, created by.
- **Purchase Summary / Register / Return Summary / Return Item Wise**: same as sales, plus SGST/CGST/IGST columns, PO no, reference no/date; status "Partially paid".
- **Expense Summary**: voucher, vendor, GSTIN, expense account, group, taxable, tax, total.
- **Unbilled Challan**: challan date/no, customer, total qty (delivery challans not yet invoiced).
- **Item Rate Card**: item, unit, group, category, old MRP, purchase price, sales price, GST.
- **Pending Purchase Orders**: ref, date, item, vendor, total / billed / pending qty, due date.
- **Journal Register**: date, doc, particulars "By … / To …", narration, Dr / Cr.
- **Serial No Report**: inward date, item, serial/IMEI, doc, outward date, warranty type/period, status.
- **Jobwork Register / Summary**: job worker, warehouse, DC Out ref, qty issued/received/rejected/loss; summary has **statutory limit, statutory due date, days remaining** (GST job-work time limit: 1 year inputs, 3 years capital goods).

### 13.2 Financial
- **All Party Report**: party, type, city, state, contact, mobile, e-mail, GSTIN, PAN, credit limit, closing Dr/Cr, status.
- **Invoice Wise P&L**: revenue 1,200, cost 800, GP 400, 33.33 %; ignores the sales return.

### 13.3 Receivable
- **Invoice Wise**: net, received, receipt discount, TDS, return, payment, balance 480 (JV0001 80 not counted against the invoice).
- **Customer Wise Receivable**: party balance 5,400 Dr. **Customer And Invoice Wise**: classic table, "Row 25" paging, 480.
- **Customer Outstanding**: ledger style with running balance.
- **Account Receivable Aging Detail**: As Of, Aging By (Invoice Due Date / Invoice Date), Interval Of (15) days → buckets Current, 1-15 … >75. Opening 5,000 Dr is not aged into a bucket; 700 shows in 16-30 days although the invoice is due in 30 days (questionable); credit note + JV appear as "Current 300 Cr". (img 178)
- **Payment Received**: voucher, date, reference (invoice no), customer, mode, note, created by, amount.
- **Customer Wise Pending Invoice**: modal (From/To + Customer → Generate Report); the customer list also shows vendors. Result: INV0001 Partially received, net 1,200, received 500, **outstanding 700**, i.e. ignores the 220 return. Invoice Wise says 480. (img 175, 181)

### 13.4 Payable
- **Bill Wise**: net, paid, discount, return, balance 3,800.
- **Vendor Wise / Bill And Vendor Wise**: outstanding **4,200**, ignoring the 400 purchase return.
- **Vendor Wise Payable** 15,800 Cr (includes rent expense). **Vendor Outstanding** ledger style. **Purchase Payment Report**: voucher, bill no/date, mode, paid from, bill amount, paid, discount.

### 13.5 Item reports
- **Stock Valuation (Average Cost)**: opening 50@80 = 4,000; inward 83@80 = 6,640; **outward 8 valued @110 = 880 (sales rate, not cost)**; closing 125@80 = 10,000.
- **Stock Register**: modal (dates + item). Doc no, date, type, description, batch, qty, unit, value, purchase rate, rate with GST, balance. **Qty has no in/out sign; "Grand Total 159" adds inward and outward together.** (img 176-177)
- **Item Sales Summary**, **Low Stock Summary** (stock vs low-stock level), **Batch/Lot Wise Stock** (batch, reserved, saleable, mfg/exp, MRP, value), **Item Expiry Details** (manage stock, batch, qty, mfg/exp).
- **Item Report Customers Wise / Vendors Wise**: party × item, primary/secondary qty, amount. Vendors Wise shows 90 purchased (return not netted).
- **Item Report Date and Customer / Vendor Wise**: date, party, item, primary/sec/free qty, discount, rate, total.
- **Item Costing Analyze**: "Cost Calculation Method" button (default purchase price); columns op stock, purchase, purchase return, production, sale, sale return, delivery challan, adjustment, wastage, consume, mfg consume, closing, costing.
- **Adjusted Costing**: adjustment / wastage / consume qty and value (wastage 2 = 160).
- **Pending FG Register** (job worker, expected/received/rejected/pending qty) and **Pending RM Register** (DC Out, statutory limit, compliance date, qty sent/accounted/pending, days remaining, alert status).

### 13.6 Statutory
- **TDS Report** and **TCS Report (Form 27EQ)**: grouped by section; account, PAN, date, rate %, amount, tax. Empty (no TDS/TCS set).

### 13.7 Custom reports
- Tab "Custom Reports" → "+ Create Custom Report" lists the default reports → opens the report with a Filters drawer (Field, Condition such as Contains, Value; AND / OR groups) → "Save Custom Report". It is a saved filter over a built-in report, not a report designer. (img 179-180)

### 13.8 Report consistency findings
Reports disagree on the same invoice/bill because returns and JVs are applied in some and not in others:
| Figure | Report | Value |
|---|---|---|
| INV0001 outstanding | Invoice Wise receivable | 480 |
| INV0001 outstanding | Customer Wise Pending Invoice | 700 |
| INV0001 profit | Invoice Wise P&L | 400 (return ignored) |
| PB0001 outstanding | Bill Wise | 3,800 |
| PB0001 outstanding | Vendor Wise, Bill And Vendor Wise | 4,200 |
| Outward stock value | Stock Valuation | at sales rate 110, not cost 80 |
Lesson for Encryptz: one outstanding engine (bill-wise allocations) used by every report.

## 14. Behaviour tests (second pass, 2026-12-16)

### 14.1 Invoice life cycle (img 182-196)
- Row ⋮ menu of a settled invoice: Edit, View, Print, Download, Delete, Copy Invoice, Invoice History, File Attachment, WhatsApp. An **unsettled** invoice also shows **Create Sales Return** and **Cancel Invoice**.
- **Invoice History** = settlement history drawer (Invoice 1,200 → Credit Note CN0001 220 → Receipt R0001 500 → Balance 480). Not an audit log.
- **Copy Invoice** opens a new invoice (next number) with customer, items, rates copied; date = today.
- **Credit ⟷ Cash toggle** in the header: Cash makes Customer "(Optional)" (walk-in sale), sets Payment Mode Cash, ticks "Pay full" and fills the amount. Saved INV0002 → status Received, no due date.
- **Credit limit**: an invoice of 55,100 to Thomas (limit crossed) shows "Credit limit is crossed for this customer, you can inform customer about it" with Cancel / **Continue**. Warning only, not a block. The audit log records "created with a warning".
- **Negative stock**: 500 sold with ~110 in stock, no warning, saved.
- **Cancel Invoice**: confirm "If receipt against this invoice was created, it will be auto unadjusted" → status **Cancelled**, number kept; menu then shows only View, Delete, **Recover Invoice**.
- **Delete**: same warning → row removed and **the number is reused** (next new invoice got INV0003 again). The audit log keeps a header snapshot of the deleted invoice (View More).
- **Edit**: banner "If receipt against this invoice was created, then it will be auto unadjusted…"; customer, series and number locked; date, items, payment editable; "More actions" (print, download, delete, copy, history, attachment, WhatsApp); ◀ ▶ to move between invoices.
- **Proforma**: list empty state "Create proforma invoices and convert them to sales invoice or delivery challan". Form: customer, PI number, date, mobile, e-mail, addresses, items, notes, attachment, **Validity Upto**. Saved PI0001 (Open; list has no amount column). Menu: Create Invoice, Create Sales Order, Create Challan, Edit, View, Print, Download, Delete, Cancel, File Attachment. Create Invoice → INV0003 with "REF.(DOC.NO.) PI0001" column; PI becomes **Converted**. **Due date = invoice date: the customer's 30-day terms are not applied on conversion.**
- Sales invoice list "More Report" = saved views: Current Month, E-invoice Generated, E-way Bill Generated, Last Month, Outstanding, Overdue, Partial Received.

### 14.2 Inventory (img 197-206)
- New item with only Name + Primary Unit (the unit list has both "PKT - PACKS" and "PAC - PACKS": duplicate meaning).
- **Stock Journal** SJ0001: two grids, Source/Consumption and Destination/Production (item, qty, unit, rate, amount). Source shows "Available qty: 105" (stock 110 − 5 reserved on SO) and takes the rate at cost (80). **Destination rate stays 0: the consumed cost is not carried to the produced item**; typed 80 by hand. List shows only the produced item. (First open hung on a spinner; reload fixed it.)
- **Job Work** (paid add-on: "7 Days left in free trial – Contact Us for Deal"):
  - **DC Out** JWO0001: Job Worker (picked from vendors, with balance), DC Out no, date, **Process Type** (Dyeing / Job Work / Repair or typed), Delivery Date, addresses, Transporter; **Expected Finish Goods** (item, qty, instruction) + **Raw Material sent out** (item, batch, mfg/exp, qty, rate, amount). Garam Masala 20 expected, Pepper 20 sent (1,600). List: dispatch from warehouse, status Open.
  - **DC In** JWI0001: Job Worker → "Add DC Out" drawer lists pending DC Outs (pending qty, material value) → Apply. Finished Goods Received (type, item, batch, qty, **Cost of goods**) + Raw Material Consumed/Return (rate, consumed qty/amount, returned qty/amount, wastage qty, loss amount). Consumed 19 + wastage 1.
  - **Cost of Goods Calculation** modal (calculator icon): consumption 1,520 + loss 80 = 1,600 → Apply. **Bug: Apply puts the total 1,600 into the per-unit cost, so the DC In is valued 20 × 1,600 = 32,000** (should be 1,600, i.e. 80 a unit). Dashboard "Total Available Stock on Hand" jumped to 39,200.

### 14.3 Audit log (img 207-208)
- Settings > User Activities lists every action: activity text, module, operation (Create / Update / Delete / Cancel / Print), user (with "Own" tag), date-time. Delete and Update rows have "View More" with a field snapshot (customer, e-mail, addresses, terms, number, dates, amounts, taxes, book).
- A "Print" row appeared for INV0003 that we never printed.

### 14.4 Settings switched on (img 209-222)
Turned on: Serial/IMEI, Warehouse & Stock Transfer, Consumption, Wholesale Price, Secondary Unit (Batch and Lot were already on). Effects:
- Item form: **Secondary Unit*** (required) next to Primary Unit; Manage stock **Normal / Batch wise / Lot wise / Serial wise**; buttons **Manage Item Location**, **Manage Wholesale Price** (slabs: qty from, qty to, discount on MRP % or ₹), **Manage Consumption** (one-level BOM: raw material, qty per unit; "create the item before adding it as a raw material").
- Sidebar: **Inventory > Warehouse** (Warehouse, Stock Transfer). Reports gain "Stock Transfer Register".
- **Warehouse** master: default "Main Location" = business address. Form: name, **GSTIN/UIN** (own GST number per location), address, city, state, pincode, country, contact, mobile, **Warehouse Type** (Main Location / Warehouse / Retail Outlets / Production Units / Reseller …), status. Created "Kakkanad Godown".
- **Stock Transfer** ST0001: one entry bar (date, from, to, item, batch, qty → Add) that fills a grid (item, batch, serial, qty, unit, rate at cost); one step, no in-transit or receive step. List: from, to, total products, total qty, transfer by.
- Sales invoice: **warehouse selector** in the header (one warehouse per invoice) and a Unit dropdown per line.
- Item list: ticking rows opens a **bulk GST rate change** (GST rate, GST Applied From date) with a note that the old MRP is kept in history (GST 2.0).

### 14.5 Other pages (img 223-230)
- **Barcode Printing** (`/barcode-print`): product + label qty → Add Item → grid (name, unit, category, group, serial, batch, **barcode auto-generated 201001040011**, label qty) → Preview. Not printed.
- **Assign Barcode** (`/item/barcode`): tabs Pending / Assigned; "Scan or type barcode here" per item; **Auto Barcode** button.
- **Bulk Invoice Update** (`/bulk-salesinvoice-update`, Alt+Ctrl+B): only export invoices not yet in GSTR-1; fill Port no, Shipping bill no and date in bulk.
- **Missing a feature?** (`/setting/feature-request`): public board. Form (title, content 300, New Feature / Report Bug, file 2 MB) + list with votes, comments, status, filters; **Roadmap** tab (Pipeline / In Development / Done). Top pipeline votes: WhatsApp payment-due reminder 43, Salesman on invoice 32, WhatsApp notification 25, UPI QR code on bill 24, RCM 23, Bill-by-bill outstanding 17. The bulb icon in the top bar opens the same form as a popup.
- **Notifications** (top bar): product news only (new features, how-to). No business alerts (due invoices, low stock, expiring batches).

### 14.6 Phone width 390 px (img 231-233)
- Viewed in a 390 px frame (the browser window is maximized). The app is responsive: hamburger menu, top bar with search, a fixed **bottom bar (date, Sales, Purchase)**, dashboard cards stacked, invoice form in one column, the item grid replaced by an "Invoiced Items" summary + **Add Item** that opens a "Product Details" card (item, MRP, qty, unit, rate, amount → Add Item Detail), sticky Cancel / Save & Next / Save.

### 14.7 Test data left in the account
INV0002 (cash), INV0003 (from PI0001), PI0001, item Garam Masala 100g, SJ0001, JWO0001, JWI0001 (32,000 bug), warehouse Kakkanad Godown, ST0001. The settings above stay on.

## 15. Bank, Contra, BRS (after the user created a bank ledger, 2026-12-16)
- **Bank ledger form** (Account Master › Bank +): Under group (Bank Accounts), display name, alias, e-mail, mobile; Bank Details: account holder's name (prefilled with the business name), account number, IFSC, bank name (typed by hand, not looked up from the IFSC); opening balance Dr/Cr; status. No account type, OD/CC limit, branch or cheque-book fields. (img 234)
- **Once a bank exists, "Deposit to" / "Paid from" on receipts and payments default to the bank** instead of cash.
- **Contra** CTR0001: Dr bank 10,000 / Cr Cash-in-Hand 10,000, mode Cash. The account list offers only cash and bank ledgers; an account already used is hidden from the next row. The subtotal row showed 10,000 on both sides before the second line was filled. No warning that cash goes negative. (img 236-237)
- **Bank receipt** R0003: Thomas, NEFT, reference "NEFT-TEST-01", against INV0003 550. "Pay in full" on a line puts 0 until the header Amount Received is filled. Mode resets to N/A when the party is picked. Receipts auto-created from a cash invoice can only be viewed, not edited. (img 238)
- **Cheque payment** P0003: Lakshmi, 1,000 against bill LWD/481, Paid from bank. **Cheque mode has no cheque number / cheque date fields**: only "Reference No.". (img 239)
- **Bank Reconciliation**:
  - List: bank name, account name, balance (9,550 Dr = 10,000 + 550 − 1,000), Import, ⋮ View / Import History. (img 235, 240)
  - View (per bank): tabs **All / Mapped / Matched / Suggested Matched / Not in Book / Not in Bank**; month filter; **Resync Book**; columns Txn date, **Clear date (pre-filled with the txn date even when not reconciled)**, description, chq/ref no, Dr, Cr (bank-statement side: the deposit shows under Cr), status ("Not in Bank" for all three), account name. The contra row names the bank itself instead of Cash. (img 241-242)
  - **Import statement**: bank, Input Type **Munim Template / Custom Mapping**, sample file, XLSX/XLS/CSV up to 5 MB, Submit. Not uploaded. (img 243-244)
  - The top "Reconciliation" button shows a combined view of **all** cash and bank transactions (cash rows included, with "Bank name = Cash-in-Hand"). (img 245)
  - **Manual reconciliation is not possible**: the clear date cannot be edited and rows cannot be ticked. BRS depends entirely on importing a statement and the matching engine.
