import { DialogService } from '../../Services/dialog-service';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceLedgersComponent } from './finance-ledgers-component';
import { balanceText, groupAndBelow, groupTree, initials, ledgerTone, ledgerType, panOfGstin, sortRows } from './finance-masters';

const g = (groupId: number, name: string, parentGroupId: number | null, nature: number, ledgerKind = 0, systemNo: number | null = null, sortOrder = 0) =>
  ({ groupId, name, parentGroupId, nature, ledgerKind, systemNo, isSystem: systemNo != null, sortOrder, isActive: true, affectsGrossProfit: false, ledgerCount: 0 });

const GROUPS = [
  g(3, 'Current Assets', null, 1, 0, 3, 80), g(4, 'Current Liabilities', null, 2, 0, 4, 30), g(8, 'Indirect Expenses', null, 4, 0, 8, 150),
  g(27, 'Sundry Debtors', 3, 1, 1, 27, 86), g(16, 'Bank Accounts', 3, 1, 2, 16, 81), g(26, 'Sundry Creditors', 4, 2, 1, 26, 33),
  g(20, 'Duties & Taxes', 4, 2, 4, 20, 31), g(40, 'Staff Payables', 26, 2, 1, null, 33),
];

const row = (o: Record<string, unknown> = {}) => ({
  ledgerId: 1, name: 'ABC Hospital, Kochi', groupId: 27, groupName: 'Sundry Debtors', ledgerKind: 1, nature: 1, partyRole: 1,
  gstin: '32AABCA1234F1Z5', mobile: '9847012345', isSystem: false, isActive: true, balance: 124500, ...o,
});

describe('finance masters rules', () => {
  it('orders groups like the Balance Sheet with each group followed by its sub-groups', () => {
    const t = groupTree(GROUPS as any);
    expect(t.map(n => n.group.name)).toEqual([
      'Current Liabilities', 'Duties & Taxes', 'Sundry Creditors', 'Staff Payables', 'Current Assets', 'Bank Accounts', 'Sundry Debtors', 'Indirect Expenses',
    ]);
    expect(t.find(n => n.group.groupId === 40)!.path).toBe('Current Liabilities › Sundry Creditors › Staff Payables');
    expect(t.find(n => n.group.groupId === 40)!.level).toBe(2);
  });

  it('knows a group and everything below it', () => {
    expect([...groupAndBelow(GROUPS as any, 4)].sort((a, b) => a - b)).toEqual([4, 20, 26, 40]);
  });

  it('writes balances in Indian style with Dr and Cr', () => {
    expect(balanceText(124500)).toBe('1,24,500.00 Dr');
    expect(balanceText(-86300)).toBe('86,300.00 Cr');
    expect(balanceText(0)).toBe('0.00');
  });

  it('names the type of a ledger and takes the PAN from a GSTIN', () => {
    expect(ledgerType(row({ partyRole: 3 }) as any)).toBe('Party · Both');
    expect(ledgerType({ ledgerKind: 4, nature: 2, taxType: 1 })).toBe('Tax · CGST');
    expect(ledgerType({ ledgerKind: 0, nature: 4 })).toBe('Expense');
    expect(panOfGstin('32AAFCK5678M1Z2')).toBe('AAFCK5678M');
  });

  it('gives each ledger a colour by type and two initials', () => {
    expect(ledgerTone({ ledgerKind: 1, nature: 1 })).toBe('p');
    expect(ledgerTone({ ledgerKind: 3, nature: 1 })).toBe('b');
    expect(ledgerTone({ ledgerKind: 4, nature: 2 })).toBe('t');
    expect(ledgerTone({ ledgerKind: 0, nature: 3 })).toBe('i');
    expect(ledgerTone({ ledgerKind: 0, nature: 4 })).toBe('e');
    expect(ledgerTone({ ledgerKind: 7, nature: 1 })).toBe('o');
    expect(initials('Anand Hardware Stores')).toBe('AH');
    expect(initials('Cash')).toBe('CA');
    expect(initials('ABC Hospital, Kochi')).toBe('AH');
    expect(initials('')).toBe('?');
  });

  it('sorts the loaded rows on a column', () => {
    const rows = [row({ ledgerId: 1, name: 'B', balance: 10 }), row({ ledgerId: 2, name: 'A', balance: -5 }), row({ ledgerId: 3, name: 'C', balance: 50 })] as any;
    expect(sortRows(rows, 'name', 1).map((r: any) => r.name)).toEqual(['A', 'B', 'C']);
    expect(sortRows(rows, 'balance', -1).map((r: any) => r.name)).toEqual(['C', 'B', 'A']);
  });
});

describe('FinanceLedgersComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;

  const party = (o: Record<string, unknown> = {}) => ({
    ledgerId: 7, version: 99, groupId: 26, ledgerKind: 1, nature: 2, name: 'Kerala Electricals Supply', partyRole: 3, gstin: null, isBillWise: true,
    creditDays: 30, isSystem: false, isActive: true, openings: [{ locationId: 5, locationName: 'Koratty', amount: 45000, drCr: 'C' }], addresses: [], ...o,
  });

  const create = async (rights: boolean | { create: boolean; edit: boolean } = true, query = '') => {
    const r = typeof rights === 'boolean' ? { create: rights, edit: rights } : rights;
    api.me = () => ok({ userId: 1, isOwner: false, enabled: false, ledgers: r });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceLedgersComponent],
      providers: [provideRouter([{ path: 'finance/masters/ledgers', component: FinanceLedgersComponent }]), { provide: FinanceService, useValue: api }],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/finance/masters/ledgers' + query);
    const fixture = TestBed.createComponent(FinanceLedgersComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const btn = (f: any, name: string) => el(f).querySelector(`[data-tb="${name}"]`) as HTMLButtonElement | null;

  beforeEach(() => {
    api = {
      getGroups: () => ok(GROUPS),
      getStructure: () => ok({ branches: [{ locationId: 5, locationName: 'Koratty', isActive: true }], costCentres: [], projects: [] }),
      getSettings: () => ok({ values: { 'Party.DefaultCreditDays': '45', 'Party.CreditLimitMode': 'Warn' }, years: [] }),
      listLedgers: vi.fn(() => ok({ rows: [row(), row({ ledgerId: 7, name: 'Kerala Electricals Supply', groupId: 26, groupName: 'Sundry Creditors', partyRole: 3, balance: -45000 })], hasMore: false })),
      getLedger: vi.fn((id: number) => ok(party({ ledgerId: id }))),
      saveLedger: vi.fn(() => ok(7)),
      getAudit: () => ok([]),
      getCustomFields: () => ok([]),
      getCustomValues: () => ok([]),
      priceListPage: () => ok({ lists: [{ priceListId: 1, name: 'Retail', locationId: null, isDefault: true, isActive: true, ratesIncludeGst: false },
        { priceListId: 2, name: 'Dealer', locationId: 5, locationName: 'Koratty', isDefault: false, isActive: true, ratesIncludeGst: false },
        { priceListId: 3, name: 'Festival 2026', locationId: null, isDefault: false, isActive: false, ratesIncludeGst: false }], branches: [], groups: [] }),
    };
  });

  const cf = (o: Record<string, unknown>) => ({ customFieldId: 1, entity: 'Ledger', label: 'Drug licence no', kind: 1, options: null, groupId: null,
    isRequired: false, sortOrder: 1, isActive: true, usedBy: 0, version: 1, ...o });

  it('shows More details by group, refuses an empty required field and saves the values', async () => {
    api.getCustomFields = () => ok([
      cf({ customFieldId: 1, label: 'Drug licence no', groupId: 26, isRequired: true, sortOrder: 1 }),
      cf({ customFieldId: 2, label: 'Route', kind: 4, options: 'Koratty town\nChalakudy', sortOrder: 2 }),
      cf({ customFieldId: 3, label: 'KYC verified', kind: 5, groupId: 27, sortOrder: 3 }),
    ]);
    api.getLedger = vi.fn((id: number) => ok(party({ ledgerId: id, customValues: [{ customFieldId: 2, recordId: id, value: 'Chalakudy' }] })));
    const f = await create(true, '?open=7');
    const c = f.componentInstance;
    // a creditor (group 26): its own field and the field of all ledgers, not the debtors' field
    expect(c.moreFields().map((x: any) => x.label)).toEqual(['Drug licence no', 'Route']);
    expect(el(f).textContent).toContain('More details');
    expect((el(f).querySelector('select[name="cf2"]') as HTMLSelectElement).value).toBe('Chalakudy');
    c.onEdit();
    c.onSave();
    expect(api.saveLedger).not.toHaveBeenCalled();
    c.setCustomValue(1, ' KL-TSR-20B-11872 ');
    c.onSave();
    expect(api.saveLedger).toHaveBeenCalledWith(expect.objectContaining({ ledgerId: 7, customValues: [
      { customFieldId: 1, recordId: 7, value: 'KL-TSR-20B-11872' }, { customFieldId: 2, recordId: 7, value: 'Chalakudy' }] }));
  });

  it('leaves the More details alone when a ledger is deactivated', async () => {
    api.getCustomFields = () => ok([cf({ isRequired: true })]);
    const f = await create(true, '?open=7');
    api.ledgerInUse = () => ok('It still has a balance: 500.00 Dr in Aluva.');
    const asked = vi.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValue(true);
    await f.componentInstance.onCancelDoc();
    await vi.waitFor(() => expect(api.saveLedger).toHaveBeenCalledWith(expect.objectContaining({ isActive: false, customValues: null })));
    expect(asked.mock.calls[0][0]).toContain('It still has a balance: 500.00 Dr in Aluva.');
  });

  it('lists the ledgers with type, GSTIN and balance', async () => {
    const f = await create();
    const text = el(f).textContent!;
    expect(text).toContain('ABC Hospital, Kochi');
    expect(text).toContain('Party · Customer');
    const amts = [...el(f).querySelectorAll('table.list .amt')];
    expect(amts.map(a => a.textContent!.trim())).toEqual(['1,24,500.00Dr', '45,000.00Cr']);
    expect(amts[1].classList).toContain('cr');
    expect(el(f).querySelector('table.list .av')!.textContent).toBe('AH');
    expect(text).toContain('2 ledgers');
  });

  it('asks the API again with the type chip', async () => {
    const f = await create();
    const chip = [...el(f).querySelectorAll('.chips button')].find(b => b.textContent!.trim() === 'Parties') as HTMLButtonElement;
    chip.click();
    expect(api.listLedgers).toHaveBeenLastCalledWith(expect.objectContaining({ filter: 'party' }));
  });

  it('opens a party with the party sections and moves with Next', async () => {
    const f = await create(true, '?open=1');
    expect(api.getLedger).toHaveBeenCalledWith(1);
    const text = el(f).textContent!;
    expect(text).toContain('GST registered');
    expect(text).not.toContain('GST & tax');
    expect(text).toContain('Credit & bills');
    expect(text).not.toContain('Account number');
    expect(btn(f, 'next')!.disabled).toBe(false);
  });

  it('a party offers the active price lists, the default named on the empty choice', async () => {
    const f = await create(true, '?open=1');
    const opts = [...el(f).querySelectorAll('#lg-pl option')].map(o => o.textContent!.trim());
    expect(opts).toEqual(['None: the default list (Retail)', 'Retail', 'Dealer · Koratty']);
  });

  it('a new party gets the role from its group and the default credit days', async () => {
    const f = await create(true, '?open=new');
    const c = f.componentInstance;
    c.changeGroup(26);
    expect(c.form()!.partyRole).toBe(2);
    expect(c.form()!.creditDays).toBe(45);
    expect(c.form()!.isBillWise).toBe(true);
    expect(c.form()!.openings[0].drCr).toBe('C');
    c.changeGroup(16);
    f.detectChanges();
    expect(el(f).textContent).toContain('Account number');
  });

  it('the GSTIN fills the state and the PAN', async () => {
    const f = await create(true, '?open=new');
    const c = f.componentInstance;
    c.changeGroup(27);
    c.gstinTyped('27aapfu0939f1zx');
    expect(c.gstinCheck()!.ok).toBe(false);
    expect(c.form()!.pan ?? null).toBeNull();
    c.gstinTyped('27AAPFU0939F1ZV');
    expect(c.form()!.stateCode).toBe('27');
    expect(c.form()!.pan).toBe('AAPFU0939F');
    expect(c.gstinCheck()!.ok).toBe(true);
  });

  it('saves with the version it opened, then opens the saved ledger', async () => {
    const f = await create(true, '?open=7');
    const c = f.componentInstance;
    c.onEdit();
    c.form()!.creditDays = 60;
    c.touch();
    f.detectChanges();
    expect(c.dirty()).toBe(true);
    c.onSave();
    expect(api.saveLedger).toHaveBeenCalledWith(expect.objectContaining({ ledgerId: 7, version: 99, creditDays: 60 }));
    expect(api.getLedger).toHaveBeenCalledTimes(2);
  });

  it('Esc asks in the app\'s own box, then discards the changes', async () => {
    const f = await create(true, '?open=7');
    const c = f.componentInstance;
    const ask = vi.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValue(false);
    c.onEdit();
    c.form()!.name = 'Changed';
    c.touch();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await new Promise(r => setTimeout(r));
    expect(ask).toHaveBeenCalledWith('Leave without saving the changes?');
    expect(c.form()!.name).toBe('Changed');
    ask.mockResolvedValue(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await new Promise(r => setTimeout(r));
    expect(c.form()!.name).toBe('Kerala Electricals Supply');
    expect(c.mode()).toBe('view');
  });

  it('a customer ledger: contact fields are locked and point to the customer; the name stays editable', async () => {
    api.getLedger = vi.fn(() => ok(party({ ledgerId: 31, name: 'Rahul Nair Edappally', customerId: 77, customerName: 'Rahul Nair', customerMobile: '9847014821' })));
    const f = await create(true, '?open=31');
    f.componentInstance.onEdit();
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(el(f).textContent).toContain('Linked to customer');
    expect(el(f).textContent).toContain('from the customer');
    for (const n of ['mobile', 'email', 'address', 'pin']) expect((el(f).querySelector(`[name="${n}"]`) as HTMLInputElement).disabled).toBe(true);
    expect((el(f).querySelector('[name="name"]') as HTMLInputElement).disabled).toBe(false);
    expect((el(f).querySelector('[name="registered"]') as HTMLInputElement).disabled).toBe(true);
  });

  it('a system ledger keeps its group and cannot be deactivated', async () => {
    api.getLedger = vi.fn(() => ok(party({ ledgerId: 3, name: 'Cash', groupId: 16, ledgerKind: 3, isSystem: true })));
    const f = await create(true, '?open=3');
    expect(f.componentInstance.canCancel()).toBe(false);
    f.componentInstance.onEdit();
    f.detectChanges();
    expect((el(f).querySelector('[name="group"]') as HTMLSelectElement).disabled).toBe(true);
  });

  it('finds a group by any part of its path and picks it with the keys', async () => {
    const f = await create(true, '?open=new');
    const c = f.componentInstance;
    c.groupTyped('credi');
    expect(c.groupMatches().map(n => n.group.name)).toEqual(['Sundry Creditors', 'Staff Payables']);
    c.groupTyped('liab staff');
    expect(c.groupMatches().map(n => n.group.name)).toEqual(['Staff Payables']);
    c.groupTyped('credi');
    c.groupKey(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    c.groupKey(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(c.form()!.groupId).toBe(40);
    expect(c.groupPath()).toBe('Current Liabilities › Sundry Creditors › Staff Payables');
    expect(c.form()!.partyRole).toBe(2);
    expect(c.groupOpen()).toBe(false);
  });

  it('hides the GST card until "GST registered" is ticked and offers Regular, Composition, SEZ and UIN holder', async () => {
    const f = await create(true, '?open=new');
    const c = f.componentInstance;
    c.changeGroup(27);
    f.detectChanges();
    expect(c.registered()).toBe(false);
    expect(el(f).querySelector('[name="gstin"]')).toBeNull();
    expect(el(f).querySelector('[name="state"]')).not.toBeNull();
    c.setRegistered(true);
    f.detectChanges();
    expect(c.form()!.gstRegType).toBe(1);
    const reg = el(f).querySelector('[name="reg"]') as HTMLSelectElement;
    expect([...reg.options].map(o => o.textContent!.trim())).toEqual(['Regular', 'Composition', 'SEZ unit / developer', 'UIN holder (embassy, UN body)']);
    // how sales are taxed: what fits a regular party; GST TDS only for a regular one
    const supply = el(f).querySelector('[name="supply"]') as HTMLSelectElement;
    expect([...supply.options].map(o => o.textContent!.trim())).toEqual(['Normal (CGST + SGST or IGST)', 'Deemed export (tax charged, buyer claims refund)', 'Merchant export (0.1%)']);
    expect(el(f).querySelector('[name="gsttds"]')).not.toBeNull();
    c.form()!.gstRegType = 5; c.regChanged(); f.detectChanges();
    expect(c.form()!.gstSupplyType).toBe(5);
    expect(el(f).querySelector('[name="gsttds"]')).toBeNull();
    c.form()!.gstRegType = 1; c.regChanged(); f.detectChanges();
    expect(c.form()!.gstSupplyType).toBe(1);
    c.form()!.name = 'Anand Traders';
    c.onSave();
    expect(api.saveLedger).not.toHaveBeenCalled();
    c.gstinTyped('27AAPFU0939F1ZV');
    c.setRegistered(false);
    expect(c.form()!.gstRegType).toBe(3);
    expect(c.form()!.gstin).toBeNull();
    expect(c.form()!.stateCode).toBe('27');
  });

  it('an unregistered party outside India is overseas: country and an export type', async () => {
    const f = await create(true, '?open=new');
    const c = f.componentInstance;
    c.changeGroup(27);
    f.detectChanges();
    c.partyStateChanged('96'); f.detectChanges();
    expect(c.overseas()).toBe(true);
    expect(c.form()!.gstRegType).toBe(7);
    expect(c.form()!.gstSupplyType).toBe(2);
    expect(el(f).querySelector('[name="country"]')).not.toBeNull();
    const supply = el(f).querySelector('[name="supplyx"]') as HTMLSelectElement;
    expect([...supply.options].map(o => o.textContent!.trim())).toEqual(['Export under LUT / bond (no IGST)', 'Export with IGST paid (refund later)']);
    c.partyStateChanged('32'); f.detectChanges();
    expect(c.overseas()).toBe(false);
    expect(c.form()!.gstRegType).toBe(3);
    expect(c.form()!.gstSupplyType).toBe(1);
    expect(el(f).querySelector('[name="country"]')).toBeNull();
  });

  it('a tax ledger has no rate, offers Both, and a system one keeps its type and side', async () => {
    api.getLedger = vi.fn(() => ok(party({ ledgerId: 7, groupId: 20, ledgerKind: 4, name: 'CGST', partyRole: null, taxType: 1, taxSide: 3, isSystem: true, openings: [] })));
    const f = await create(true, '?open=7');
    expect(el(f).querySelector('#lg-rate')).toBeNull();
    const sides = [...el(f).querySelectorAll('[aria-label="Side"] button')] as HTMLButtonElement[];
    expect(sides.map(b => b.textContent!.trim())).toEqual(['Both', 'Output', 'Input']);
    expect(sides[0].classList).toContain('on');
    btn(f, 'edit')!.click(); f.detectChanges();
    const types = [...el(f).querySelectorAll('[aria-label="Tax type"] button')] as HTMLButtonElement[];
    expect(types.every(b => b.disabled)).toBe(true);
    expect(sides.every(b => b.disabled)).toBe(true);
    expect(el(f).textContent).toContain('keeps its tax type and side');
  });

  it('a bill-wise party or a split ledger gets its opening from Opening Balances, and Track by is saved', async () => {
    api.getLedger = vi.fn(() => ok(party({ openings: [{ locationId: 5, locationName: 'Koratty', amount: 45000, drCr: 'C', isComputed: true }] })));
    const f = await create(true, '?open=7');
    const c = f.componentInstance;
    c.onEdit();
    f.detectChanges();
    expect(c.openingComputed()).toBe(true);
    expect((f.nativeElement.querySelector('table.openings input') as HTMLInputElement).disabled).toBe(true);
    expect(f.nativeElement.textContent).toContain('Enter it in Opening Balances');
    c.setBillWise(false);
    f.detectChanges();
    expect(c.openingComputed()).toBe(false);
    c.setTrackBy(2);
    f.detectChanges();
    expect(c.openingComputed()).toBe(true);
    c.onSave();
    expect(api.saveLedger).toHaveBeenCalledWith(expect.objectContaining({ ledgerId: 7, isBillWise: false, trackBy: 2 }));
  });

  it('an accountant with Create only adds ledgers but cannot change one', async () => {
    const f = await create({ create: true, edit: false }, '?open=7');
    expect(btn(f, 'new')!.disabled).toBe(false);
    expect(btn(f, 'edit')!.disabled).toBe(true);
    expect(el(f).textContent).not.toContain('Read only');
  });

  it('is read only for someone with no rights on Finance › Ledgers', async () => {
    const f = await create(false, '?open=7');
    expect(btn(f, 'edit')!.disabled).toBe(true);
    expect(btn(f, 'new')!.disabled).toBe(true);
    expect(el(f).textContent).toContain('Read only');
  });

  const popupOf = async (req: any, rights = true) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: false, ledgers: { create: rights, edit: rights } });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceLedgersComponent], providers: [provideRouter([]), { provide: FinanceService, useValue: api }] });
    const fixture = TestBed.createComponent(FinanceLedgersComponent);
    fixture.componentRef.setInput('popup', req);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  };

  it('as the Alt+C popup starts a new ledger with the typed name in the group the picker needs, and Save and use hands it back', async () => {
    const f = await popupOf({ name: '  Joseph Engineering Works ', party: 2, from: 'Godowns · job worker' });
    const c = f.componentInstance;
    expect(api.listLedgers).not.toHaveBeenCalled();
    expect(c.form()!.name).toBe('Joseph Engineering Works');
    expect(c.form()!.groupId).toBe(26);
    expect(c.form()!.partyRole).toBe(2);
    expect(el(f).textContent).toContain('from Godowns · job worker');
    expect(c.dirty()).toBe(false);
    const got: any[] = [];
    c.created.subscribe((l: any) => got.push(l));
    c.popupKey(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }));
    expect(api.saveLedger).toHaveBeenCalledWith(expect.objectContaining({ ledgerId: 0, name: 'Joseph Engineering Works', groupId: 26 }));
    expect(got).toEqual([expect.objectContaining({ ledgerId: 7, name: 'Joseph Engineering Works', groupId: 26, groupName: 'Sundry Creditors', partyRole: 2 })]);
  });

  it('as the popup puts a customer in Sundry Debtors and any other ledger in Indirect Expenses; Esc closes', async () => {
    let c = (await popupOf({ name: 'Mary Thomas Clinic', party: 1 })).componentInstance;
    expect(c.form()!.groupId).toBe(27);
    expect(c.form()!.partyRole).toBe(1);
    c = (await popupOf({ name: 'Courier Charges' })).componentInstance;
    expect(c.form()!.groupId).toBe(8);
    let closed = 0;
    c.closed.subscribe(() => closed++);
    c.popupKey(new KeyboardEvent('keydown', { key: 'Escape' }));
    await new Promise(r => setTimeout(r));
    expect(closed).toBe(1);
    expect(api.saveLedger).not.toHaveBeenCalled();
  });

  it('as the popup tells someone without Create that they cannot add ledgers', async () => {
    const f = await popupOf({ name: 'Courier Charges' }, false);
    expect(f.componentInstance.form()).toBeNull();
    expect(el(f).textContent).toContain('You cannot create ledgers');
  });
});

describe('GroupPickerComponent', () => {
  it('finds groups by any part of the path, offers all groups, and picks with the keys', async () => {
    const { GroupPickerComponent } = await import('./group-picker');
    await TestBed.configureTestingModule({ imports: [GroupPickerComponent] }).compileComponents();
    const f = TestBed.createComponent(GroupPickerComponent);
    f.componentRef.setInput('nodes', groupTree(GROUPS as any));
    f.componentRef.setInput('allLabel', 'All groups');
    const picked: (number | null)[] = [];
    f.componentInstance.picked.subscribe(v => picked.push(v));
    f.detectChanges();
    const c = f.componentInstance;
    expect(c.current()).toBe('All groups');
    expect(c.options()[0].id).toBeNull();
    c.typed('credi');
    expect(c.options().map(o => o.node!.group.name)).toEqual(['Sundry Creditors', 'Staff Payables']);
    c.key(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    c.key(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(picked).toEqual([40]);
    expect(c.open()).toBe(false);
  });
});
