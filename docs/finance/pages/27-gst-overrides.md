# Page 27: GST overrides

Request (2026-12-22): "GST has some override rules ... Export, deemed export, supply to govt ... Also local supply to an interstate registered party."
Mock: `docs/mockups/finance-gst-overrides.html` (approved 2026-12-23).
Where: Finance › Masters › Ledgers (party: GST & tax), Finance › Settings › Branches & GST (LUT), the GST engine (no screen; used by Sales and Purchase).

## Features

- Party ledger: **Sales to this party** (supply type) and **GST TDS** tick; registrations **UIN holder** (6) and **Overseas** (7: unregistered with state 96 Outside India, country required).
  - Overseas: Export under LUT (default) or Export with IGST. SEZ: SEZ with IGST (default, as before) or SEZ under LUT. Regular: Normal, Deemed export, Merchant export. Others: Normal.
  - GST TDS only for a regular party.
- Branch LUT: ARN, valid from, valid to, one per period (at most a year, no overlap), kept by period; the list shows Valid · N days left / Expired / No LUT. Regular branches only.
- Engine (`GstEngine.Compute`):
  - Export / SEZ under LUT: no tax, rate shown; needs the branch LUT valid on the date, printed in the invoice note.
  - Export / SEZ with IGST: IGST always.
  - Deemed export: normal tax. Merchant export: 0.1% on goods (not verified).
  - GST TDS: 2% of taxable above Rs 2,50,000 shown, not in the total (not verified).
  - Ship-to: delivered to the buyer elsewhere → delivery state; to a third person on the buyer's direction → buyer's state; typed place of supply wins.
  - Result: SupplyType, InvoiceNote, Gstr1Table (B2B, B2C, 6A WOPAY/WPAY, 6B SEZWOP/SEZWP, 6C DE), LutArn, GstTds.
  - A supply type that does not fit the party or a non-regular branch is a problem; a purchase ignores it.

## Tables and procedures (ProjectDB 92)

- fin.Ledger: GstSupplyType, GstTds, Country (nullable). fin.BranchLut (new).
- fin.sp_Ledger_GstGet / GstSet, fin.sp_BranchLut_List / Save, fin.sp_Gst_Context again with @AsOn (optional) returning the branch LUT and the party's supply type, TDS and country.

## API

- POST api/finance/gst/preview: new optional SupplyType, ShipToState, ShipToThirdParty.
- Ledger save / read carry gstSupplyType, gstTds, country. Branch save / structure carry lutArn, lutFrom, lutTo.
