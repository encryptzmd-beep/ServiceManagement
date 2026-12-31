import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DialogService } from '../../Services/dialog-service';
import { FinanceService } from '../../Services/finance-service';
import { FinanceSettingsComponent } from './finance-settings-component';
import { formatNumber, gstinProblem, longestNumberLength, lutStatus, seriesProblem, NumberFormat, inPeriod, nextRestart, nextSeq } from './finance-rules';

const series = (over: Record<string, unknown> = {}) => ({
  seriesId: 11, voucherTypeId: 1, voucherTypeName: 'Sales', locationId: 5, locationName: 'HO – Kochi', locationCode: 'HO', name: 'B2B',
  prefixText: 'INV', suffixText: '', separator: '/', includeBranch: true, fyFormat: 3, includeMonth: false, partOrder: 'P,B,Y,M,N,S',
  digits: 4, startNo: 1, restartOn: 1, method: 1, renumberOn: true, preventDuplicate: true, allowedRoleIds: null, isDefault: true,
  isActive: true, lastNo: 0, nextNumber: 'INV/HO/2728/0001', ...over,
});

describe('finance rules (same as FinanceRules.cs)', () => {
  const f = { prefixText: 'INV', separator: '/', includeBranch: true, branchCode: 'HO', fyFormat: 3, includeMonth: false, partOrder: 'P,B,Y,M,N,S', digits: 4 };

  it('builds the number from its parts in their order', () => {
    expect(formatNumber(f, 1, new Date(2027, 5, 1))).toBe('INV/HO/2728/0001');
    expect(formatNumber({ ...f, partOrder: 'N,P,B,Y,M,S' }, 7, new Date(2027, 5, 1))).toBe('0007/INV/HO/2728');
    expect(formatNumber({ ...f, fyFormat: 1 }, 1, new Date(2028, 1, 1))).toBe('INV/HO/27-28/0001');
  });

  it('blocks a series whose longest number is over 16 characters', () => {
    expect(longestNumberLength(f)).toBe(16);
    expect(seriesProblem(f)).toBeNull();
    expect(seriesProblem({ ...f, fyFormat: 1 })).toContain('17 characters');
    expect(seriesProblem({ ...f, prefixText: 'IN V' })).toContain('letters, digits');
  });

  it('checks the GSTIN check digit', () => {
    expect(gstinProblem('27AAPFU0939F1ZV')).toBeNull();
    expect(gstinProblem('27AAPFU0939F1ZX')).toBe('GSTIN check digit does not match.');
    expect(gstinProblem('')).toBeNull();
    expect(gstinProblem('99AAPFU0939F1ZV')).toContain('state code');
  });
});

describe('FinanceSettingsComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;

  const create = (isOwner = true, ledgers = true) => {
    api.me = () => ok({ userId: 1, isOwner, enabled: false, ledgers: { create: ledgers } });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceSettingsComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }],
    });
    const fixture = TestBed.createComponent(FinanceSettingsComponent);
    fixture.detectChanges();
    return fixture;
  };
  const btn = (f: any, name: string) => (f.nativeElement as HTMLElement).querySelector(`[data-tb="${name}"]`) as HTMLButtonElement | null;

  beforeEach(() => {
    api = {
      getSettings: () => ok({ values: { 'Finance.Enabled': '0', 'Qty.Decimals': '2', 'Books.StartDate': '2027-04-01', 'Stock.Negative': 'Warn' },
        years: [{ finYearId: 1, name: '2027-28', startDate: '2027-04-01', endDate: '2028-03-31', isBooksStartYear: true }] }),
      getStructure: () => ok({
        branches: [{ locationId: 5, locationName: 'HO – Kochi', locationCode: 'HO', isActive: true, isHeadOffice: true, gstin: '27AAPFU0939F1ZV', stateCode: '27', gstRegType: 1 }],
        costCentres: [{ costCentreId: 2, locationId: 5, name: 'General', isDefault: true, isActive: true }],
        projects: [{ finProjectId: 3, costCentreId: 2, locationId: 5, name: 'General', status: 1, isDefault: true, isActive: true }],
      }),
      getSeries: () => ok({ series: [series()], userDefaults: [], types: [{ voucherTypeId: 1, name: 'Sales' }], users: [], roles: [{ roleId: 2, roleName: 'Accountant' }] }),
      getApprovalRules: () => ok([]),
      hsnMode: () => ok({ mode: 'Standard', copyChangeId: null, ownCount: 0, ownCodes: 0, pendingChanges: 0 }),
      setHsnMode: vi.fn(() => ok({ mode: 'Own', copyChangeId: 0, ownCount: 22609, ownCodes: 0, pendingChanges: 0 })),
      saveSettings: vi.fn(() => ok(1)),
      saveSeries: vi.fn(() => ok(11)),
      saveCostCentre: vi.fn(() => ok(9)),
      getAudit: () => ok([]),
      getCustomerLedgerSummary: () => ok({ customers: 0, withLedger: 0, ready: 0, needName: 0, onFirstUse: 0, clashes: [] }),
      itemErpSummary: () => ok({ products: 0, spareParts: 0, linked: 0, waiting: 0, fromErpDone: false }),
      getCustomFields: () => ok([{ customFieldId: 4, entity: 'Ledger', label: 'Route', kind: 4, options: 'Koratty town', groupId: null, isRequired: false, sortOrder: 1, isActive: true, usedBy: 2, version: 1 }]),
      getGroups: () => ok([]),
      saveCustomField: vi.fn(() => ok(5)),
    };
  });

  it('Branches & GST: the owner switches to an own list after a confirm; others cannot', async () => {
    const f = create();
    const c = f.componentInstance;
    const dialog = TestBed.inject(DialogService);
    const ask = vi.spyOn(dialog, 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    c.tab.set('branches'); f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).toContain('Encryptz standard list');
    await c.setHsnList('Own');
    expect(api.setHsnMode).not.toHaveBeenCalled();   // No: nothing changes
    await new Promise(r => setTimeout(r));          // the card is drawn again
    await c.setHsnList('Own');
    expect(ask).toHaveBeenCalledTimes(2);
    expect(api.setHsnMode).toHaveBeenCalledWith('Own');
    expect(c.hsnMode()!.mode).toBe('Own');

    const g = create(false);
    await g.componentInstance.setHsnList('Own');
    expect(api.setHsnMode).toHaveBeenCalledTimes(1);
  });

  it('hands the toolbar to the Custom fields tab', () => {
    const f = create();
    const c = f.componentInstance;
    c.tab.set('custom');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Route');
    expect(c.selectedLabel()).toBe('Route');
    expect(btn(f, 'new')!.disabled).toBe(false);
    c.onNew();
    f.detectChanges();
    expect(el.textContent).toContain('New custom field');
    expect(c.toolbarMode()).toBe('edit');
    expect(c.canDiscard()).toBe(true);
    c.onDiscard();
    expect(c.toolbarMode()).toBe('view');
  });

  it('shows Custom fields read only to everyone but the owner', () => {
    const f = create(false);
    f.componentInstance.tab.set('custom');
    f.detectChanges();
    expect(f.componentInstance.canNew()).toBe(false);
    expect(f.componentInstance.canEdit()).toBe(false);
  });

  it('opens on General; Save comes on only after a change and sends only the changed key', () => {
    const f = create();
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Books start date');
    expect(el.textContent).toContain('2027-28');
    expect(btn(f, 'save')!.disabled).toBe(true);

    f.componentInstance.set('Qty.Decimals', '3');
    f.detectChanges();
    expect(btn(f, 'save')!.disabled).toBe(false);
    btn(f, 'save')!.click();
    expect(api.saveSettings).toHaveBeenCalledWith({ 'Qty.Decimals': '3' });
  });

  it('Ctrl+A saves the tab', () => {
    const f = create();
    f.componentInstance.set('Qty.Decimals', '4');
    f.detectChanges();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }));
    expect(api.saveSettings).toHaveBeenCalledWith({ 'Qty.Decimals': '4' });
  });

  it('is read only for someone who is not the owner', () => {
    const f = create(false);
    f.componentInstance.set('Qty.Decimals', '3');
    f.detectChanges();
    expect(btn(f, 'save')!.disabled).toBe(true);
    expect(f.componentInstance.dirty()).toBe(false);
    expect((f.nativeElement as HTMLElement).textContent).toContain('Read only');
  });

  it('numbering: a series that can pass 16 characters is not saved', () => {
    const f = create();
    const c = f.componentInstance;
    c.tab.set('numbering');
    c.seriesId.set(11);
    f.detectChanges();
    c.onEdit();
    c.patchSeries({ fyFormat: 1 });
    f.detectChanges();
    expect(c.preview()!.problem).toContain('17 characters');
    expect((f.nativeElement as HTMLElement).textContent).toContain('17 characters');
    c.onSave();
    expect(api.saveSeries).not.toHaveBeenCalled();

    c.patchSeries({ fyFormat: 3 });
    expect(c.preview()!.next).toMatch(/^INV\/HO\/\d{4}\/0001$/);
    c.onSave();
    expect(api.saveSeries).toHaveBeenCalled();
  });

  it('numbering: the year (or month) is added when the series starts again', () => {
    const f: NumberFormat = { prefixText: 'SI', separator: '/', includeBranch: false, branchCode: 'KRT', fyFormat: 0, includeMonth: false, digits: 4 };
    const no = (x: NumberFormat, restart: number, plain: string | null, d: Date) => formatNumber(inPeriod(x, restart, plain, d), 1, d);
    expect(no(f, 1, '2026-04-01', new Date(2027, 2, 31))).toBe('SI/0001');
    expect(no(f, 1, '2026-04-01T00:00:00', new Date(2027, 3, 1))).toBe('SI/27-28/0001');
    expect(no(f, 1, null, new Date(2027, 3, 1))).toBe('SI/0001');
    expect(no(f, 0, '2026-04-01', new Date(2027, 3, 1))).toBe('SI/0001');
    expect(no({ ...f, fyFormat: 3 }, 1, '2026-04-01', new Date(2027, 3, 1))).toBe('SI/2728/0001');
    expect(no({ ...f, includeBranch: true }, 1, '2026-04-01', new Date(2027, 3, 1))).toBe('SI/KRT/2728/0001');
    expect(no(f, 2, '2026-12-01', new Date(2027, 0, 1))).toBe('SI/26-27/01/0001');
    expect(no({ ...f, includeMonth: true }, 2, '2026-12-01', new Date(2027, 0, 1))).toBe('SI/01/0001');
    expect(no({ ...f, includeMonth: true }, 2, '2026-12-01', new Date(2027, 11, 1))).toBe('SI/27-28/12/0001');
    expect(nextRestart(1, new Date(2026, 11, 31))).toEqual(new Date(2027, 3, 1));
    expect(nextRestart(2, new Date(2026, 11, 31))).toEqual(new Date(2027, 0, 1));
    expect(nextRestart(0, new Date())).toBeNull();
  });

  it('numbering: the settings show the first number of the next year', () => {
    const f = create();
    const c = f.componentInstance;
    c.tab.set('numbering');
    c.seriesId.set(11);
    f.detectChanges();
    c.onEdit();
    c.patchSeries({ prefixText: 'SI', includeBranch: false, fyFormat: 0, restartOn: 1, plainOn: null });
    f.detectChanges();
    const line = () => (f.nativeElement as HTMLElement).querySelector('[data-restart]')?.textContent ?? '';
    expect(line()).toMatch(/From 01-04-\d{4}:\s*SI\/\d\d-\d\d\/0001/);
    expect(line()).toContain('The year is added by itself');
    c.patchSeries({ prefixText: 'WHOLESALE' });
    f.detectChanges();
    expect(line()).toContain('19 characters');
    c.patchSeries({ prefixText: 'SI', fyFormat: 1 });
    f.detectChanges();
    expect(line()).not.toContain('by itself');
    c.patchSeries({ restartOn: 0 });
    f.detectChanges();
    expect(line()).toBe('');
  });

  it('numbering: a changed start number moves the counter forward, never back', () => {
    expect([nextSeq(0, 1, 1), nextSeq(0, 100, 1), nextSeq(6, 1, 1), nextSeq(6, 100, 100), nextSeq(6, 100, 1), nextSeq(6, 5, 1), nextSeq(6, 7, 1)]).toEqual([1, 100, 7, 7, 100, 7, 7]);
    const f = create();
    const c = f.componentInstance;
    c.tab.set('numbering');
    c.seriesId.set(11);
    c.seriesList.update(l => ({ ...l, series: l.series.map(s => s.seriesId === 11 ? { ...s, lastNo: 6 } : s) }));
    f.detectChanges();
    c.onEdit();
    const note = () => (f.nativeElement as HTMLElement).querySelector('[data-start]')?.textContent ?? '';
    f.detectChanges();
    expect(note()).toBe('');
    c.patchSeries({ startNo: 100 });
    f.detectChanges();
    expect(c.preview()!.next).toMatch(/\/0100$/);
    expect(note()).toMatch(/\/0007 to .*\/0099 are left out/);
    c.patchSeries({ startNo: 5 });
    f.detectChanges();
    expect(c.preview()!.next).toMatch(/\/0007$/);
    expect(note()).toContain('counts from the next year');
  });

  it('numbering: the parts can be reordered from the keyboard', () => {
    const f = create();
    const c = f.componentInstance;
    c.tab.set('numbering');
    c.seriesId.set(11);
    c.onEdit();
    c.movePart('N', -1);
    expect(c.seriesForm()!.partOrder).toBe('P,B,Y,N,M,S');
  });

  it('cost centres: New on a branch makes a cost centre; the default one cannot be deactivated', () => {
    const f = create();
    const c = f.componentInstance;
    c.tab.set('costs');
    c.node.set({ kind: 'cc', id: 2 });
    f.detectChanges();
    expect(c.canCancel()).toBe(false);

    c.node.set({ kind: 'branch', id: 5 });
    c.onNew();
    expect(c.ccForm()!.locationId).toBe(5);
    c.patchCc({ name: 'Service' });
    c.onSave();
    expect(api.saveCostCentre).toHaveBeenCalledWith(expect.objectContaining({ costCentreId: 0, locationId: 5, name: 'Service' }));
  });

  it('projects: the customer is searched among party ledgers, picked from the keyboard and can be removed', () => {
    api.listLedgers = vi.fn(() => ok({ rows: [
      { ledgerId: 41, name: 'ABC Hospital, Kochi', groupName: 'Sundry Debtors', ledgerKind: 1 },
      { ledgerId: 42, name: 'Kerala Electricals Supply', groupName: 'Sundry Creditors', ledgerKind: 1 },
    ], hasMore: false }));
    api.saveProject = vi.fn(() => ok(12));
    const f = create();
    const c = f.componentInstance;
    c.tab.set('costs');
    c.node.set({ kind: 'cc', id: 2 });
    f.detectChanges();
    c.onNew();
    c.patchProject({ name: 'ABC Hospital AMC' });
    f.detectChanges();

    const box = (f.nativeElement as HTMLElement).querySelector('#pCust') as HTMLInputElement;
    box.dispatchEvent(new FocusEvent('focus'));
    f.detectChanges();
    expect(api.listLedgers).toHaveBeenCalledWith(expect.objectContaining({ filter: 'party' }));
    expect((f.nativeElement as HTMLElement).querySelectorAll('.cs-opt:not(.cs-create)').length).toBe(2);

    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    f.detectChanges();
    expect(c.projectForm()).toEqual(expect.objectContaining({ customerLedgerId: 42, customerName: 'Kerala Electricals Supply' }));
    expect(c.custOpen()).toBe(false);

    // Esc on an open list closes it and keeps the form
    box.dispatchEvent(new FocusEvent('focus'));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(c.custOpen()).toBe(false);
    expect(c.projectForm()).not.toBeNull();

    c.pickCustomer(null);
    expect(c.projectForm()!.customerLedgerId).toBeNull();
    c.pickCustomer(c.custMatches()[1]);

    c.onSave();
    expect(api.saveProject).toHaveBeenCalledWith(expect.objectContaining({ name: 'ABC Hospital AMC', customerLedgerId: 42 }));
  });

  it('branches: a wrong GSTIN is shown and not saved', () => {
    api.saveBranch = vi.fn(() => ok(5));
    const f = create();
    const c = f.componentInstance;
    c.tab.set('branches');
    c.branchId.set(5);
    c.onEdit();
    c.patchBranch({ gstin: '27AAPFU0939F1ZX' });
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).toContain('GSTIN check digit does not match');
    c.onSave();
    expect(api.saveBranch).not.toHaveBeenCalled();
  });

  it('parties: customer ledgers show the counts, create the ready ones and name a clash', () => {
    const summary = (over: Record<string, unknown> = {}) => ({
      customers: 12, withLedger: 4, ready: 3, needName: 1, onFirstUse: 4,
      clashes: [{ customerId: 77, customerName: 'Rahul Nair', mobileNumber: '9847014821', city: 'Edappally', takenByLedgerId: 31,
                  takenByName: 'Rahul Nair', takenByKind: 'customer', takenByCity: 'Kakkanad' }], ...over,
    });
    api.getCustomerLedgerSummary = vi.fn(() => ok(summary()));
    api.syncCustomerLedgers = vi.fn(() => ok(3));
    api.createCustomerLedger = vi.fn((_id: number, name: string) => name === 'Rahul Nair'
      ? of({ success: false, message: 'taken', data: { ledgerId: 0, nameTaken: true } })
      : ok({ ledgerId: 40, nameTaken: false }));
    const f = create();
    const c = f.componentInstance;
    c.tab.set('parties');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Customer ledgers');
    expect(el.textContent).toContain('Create ledgers (3)');
    expect(el.textContent).toContain('customer, Kakkanad');

    c.syncCustomerLedgers();
    expect(api.syncCustomerLedgers).toHaveBeenCalled();

    // the box starts with the customer name; the same name is refused, a new one is saved
    expect(c.custNames()[77]).toBe('Rahul Nair');
    c.saveCustName(c.custSummary()!.clashes[0]);
    expect(c.custErrors()[77]).toBe('This name is used by another ledger.');
    c.setCustName(77, 'Rahul Nair Edappally');
    expect(c.custErrors()[77]).toBeUndefined();
    c.saveCustName(c.custSummary()!.clashes[0]);
    expect(api.createCustomerLedger).toHaveBeenLastCalledWith(77, 'Rahul Nair Edappally');
  });

  it('inventory: the owner creates items from products and spare parts after a confirm; others only see the counts', async () => {
    api.itemErpSummary = () => ok({ products: 120, spareParts: 340, linked: 451, waiting: 9, fromErpDone: false });
    api.itemFromErp = vi.fn(() => ok({ made: 9, summary: { products: 120, spareParts: 340, linked: 460, waiting: 0, fromErpDone: true } }));
    const f = create();
    const c = f.componentInstance;
    const ask = vi.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    c.tab.set('inventory'); f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.item-erp h3 button')!.textContent).toContain('Create items (9)');
    expect(el.querySelector('.item-erp')!.textContent).toContain('waiting for an item');
    await c.createErpItems();
    expect(api.itemFromErp).not.toHaveBeenCalled();
    await c.createErpItems();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(api.itemFromErp).toHaveBeenCalledTimes(1);
    f.detectChanges();
    expect(el.querySelector('.item-erp')!.textContent).toContain('get their item automatically');
    expect((el.querySelector('.item-erp h3 button') as HTMLButtonElement).disabled).toBe(true);

    api.itemErpSummary = () => ok({ products: 120, spareParts: 340, linked: 451, waiting: 9, fromErpDone: false });
    const g = create(false);
    g.componentInstance.tab.set('inventory'); g.detectChanges();
    expect((g.nativeElement as HTMLElement).querySelector('.item-erp h3 button')).toBeNull();
    await g.componentInstance.createErpItems();
    expect(api.itemFromErp).toHaveBeenCalledTimes(1);
  });

  it('parties: only the owner can create customer ledgers', () => {
    api.getCustomerLedgerSummary = () => ok({ customers: 2, withLedger: 0, ready: 2, needName: 0, onFirstUse: 0, clashes: [] });
    api.syncCustomerLedgers = vi.fn(() => ok(2));
    const f = create(false);
    f.componentInstance.tab.set('parties');
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('.cust-ledgers h3 button')).toBeNull();
    f.componentInstance.syncCustomerLedgers();
    expect(api.syncCustomerLedgers).not.toHaveBeenCalled();
  });
  it('projects: Alt+C in the customer box opens a new customer ledger with the typed name; the saved ledger becomes the customer', () => {
    api.listLedgers = vi.fn(() => ok({ rows: [], hasMore: false }));
    api.saveProject = vi.fn(() => ok(12));
    const f = create();
    const c = f.componentInstance;
    c.tab.set('costs'); c.node.set({ kind: 'cc', id: 2 }); f.detectChanges();
    c.onNew(); c.patchProject({ name: 'Mary Thomas Clinic AMC' }); f.detectChanges();
    c.custTyped('Mary Thomas Clinic');
    c.custKey(new KeyboardEvent('keydown', { key: 'c', altKey: true }));
    expect(c.ledgerAsk()).toEqual({ name: 'Mary Thomas Clinic', party: 1, from: 'Projects · customer' });
    c.onLedgerCreated({ ledgerId: 55, name: 'Mary Thomas Clinic', groupName: 'Sundry Debtors' } as any);
    expect(c.ledgerAsk()).toBeNull();
    c.onSave();
    expect(api.saveProject).toHaveBeenCalledWith(expect.objectContaining({ name: 'Mary Thomas Clinic AMC', customerLedgerId: 55 }));
  });

  it('projects: Alt+C without Create on Finance Ledgers opens nothing', () => {
    api.listLedgers = vi.fn(() => ok({ rows: [], hasMore: false }));
    const f = create(true, false);
    const c = f.componentInstance;
    c.tab.set('costs'); c.node.set({ kind: 'cc', id: 2 }); f.detectChanges();
    c.onNew(); c.custTyped('Mary');
    c.custKey(new KeyboardEvent('keydown', { key: 'c', altKey: true }));
    expect(c.ledgerAsk()).toBeNull();
  });
});

describe('the LUT of a branch', () => {
  it('says valid with the days left, ends soon, expired, not yet valid or none', () => {
    expect(lutStatus('AD320426000123X', '2026-04-01T00:00:00', '2027-03-31T00:00:00', '2026-12-23')).toEqual({ text: 'Valid · 98 days left', tone: 'ok' });
    expect(lutStatus('AD320426000123X', '2026-04-01', '2027-03-31', '2027-03-20').tone).toBe('warn');
    expect(lutStatus('AD320426000123X', '2026-04-01', '2027-03-31', '2027-04-01')).toEqual({ text: 'Expired', tone: 'warn' });
    expect(lutStatus('AD320427000001X', '2027-04-01', '2028-03-31', '2027-03-01')).toEqual({ text: 'Valid from 01-04-2027', tone: 'warn' });
    expect(lutStatus(null, null, null, '2026-12-23')).toEqual({ text: 'No LUT', tone: 'off' });
  });
});
