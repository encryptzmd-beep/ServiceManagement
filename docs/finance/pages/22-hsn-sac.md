# Page 22: HSN / SAC master (F1.11)

Platform console › Catalogue › HSN / SAC (`/platform/hsn`, permission `hsn.manage`) and Finance › Masters › HSN / SAC (`/finance/masters/hsn`); the list choice in Finance › Settings › Branches & GST. Mock: `docs/mockups/hsn-sac.html`.

## Standard list (platform console)

- One global list in MainDB (`dbo.HsnSac`, `dbo.HsnSacRate`, `dbo.HsnSacChange`), no CompanyId on purpose.
- Codes: GST portal HSN_SAC.xlsx (21,928 HSN + 681 SAC = 22,609).
- Rates: prepared by `tools/hsn-seed/build-hsn-seed.js` from CBIC 9/2025-CT(Rate) (goods schedules I–VII, residual 18%) and 10/2025-CT(Rate) (exempt), all from 22-09-2025 and **Not verified**. The tool writes `MainDB/110_Hsn_Sac_Seed.sql`.
- A rate is valid FromDate–ToDate, with a condition (always, sale value up to / above, as described), GST (full rate; CGST = SGST = half) and cess (%, per unit, both). A rate change closes the open rate with the same condition the day before; a later rate caps a back-dated one.
- Mark verified, Edit / New code, Import Excel (check first, then apply; refused rows downloadable), Excel export, history of changes.

## Tenant choice (Finance)

- `fin.Setting` **Gst.HsnList** = Standard (default, missing = Standard) or Own; owner only (`POST api/finance/hsn/mode`).
- Standard: read live from MainDB; read only.
- Own: the first switch copies the standard list into `fin.HsnSac` / `fin.HsnSacRate` (ProjectDB 85) and stores `Gst.HsnCopyChangeId` (the last standard change id). The tenant adds own codes (letters, up to 20) and rate changes (saved as verified: they are the tenant's own). Switching back keeps the own list.
- Standard changes: `dbo.HsnSacChange` Created / RateAdded after the copy, minus `fin.HsnStdDecision`; Take adds the code (IsOwn 0) or the rate (StdRateId kept); Ignore only records the decision.

## Tables, procedures, API

- MainDB 109: tables above; `sp_Hsn_Stats / _List / _Get / _Save / _RateAdd / _Verify / _Changes / _Export`; permission `hsn.manage`; menu Finance HSN / SAC. MainDB 110: the seed (inserts only; never adds rates to a code with a hand-made rate).
- ProjectDB 85: `fin.HsnSac`, `fin.HsnSacRate`, `fin.HsnStdDecision`; `fin.sp_Hsn_Copy / _List / _Get / _Save / _RateAdd / _Decide / _Decisions / _Mode`.
- API: `api/sa/hsn` (stats, list, get, save, rates, verify, import); `api/finance/hsn` (mode, list, get, save, rates, import, standard-changes).

## Built differently

- The seeded rates are a starting point, not checked: amendments after 9/2025 (19/2025 tobacco, 01/2026) are not applied; value-based entries (footwear, clothing) appear as two rates "as described in" the schedule instead of a value condition; every SAC code has the general 18%; no history before 22-09-2025.
- Picking the HSN on items and the rate on vouchers comes with the Items and voucher pages; vouchers will keep a snapshot of the code and rate.
- Standard changes list only new codes and rate changes; edits to a standard description are not offered.
