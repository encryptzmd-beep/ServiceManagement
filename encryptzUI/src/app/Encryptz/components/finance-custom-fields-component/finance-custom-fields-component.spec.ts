import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { CustomFieldForm, FinanceCustomFieldsComponent, customFieldProblem } from './finance-custom-fields-component';
import { fieldsFor, groupAndBelow, optionsOf, valueProblem, valueText } from './custom-fields';

const g = (groupId: number, name: string, parentGroupId: number | null) =>
  ({ groupId, name, parentGroupId, nature: 1, ledgerKind: 0, systemNo: null, isSystem: false, sortOrder: groupId, isActive: true, affectsGrossProfit: false, ledgerCount: 0 });
const GROUPS = [g(3, 'Current Assets', null), g(27, 'Sundry Debtors', 3), g(41, 'Hospitals', 27), g(16, 'Bank Accounts', 3)] as any[];

const field = (o: Record<string, unknown> = {}) => ({
  customFieldId: 1, entity: 'Ledger', label: 'Drug licence no', kind: 1, options: null, groupId: null, groupName: null,
  isRequired: false, sortOrder: 1, isActive: true, usedBy: 0, version: 1, ...o,
}) as any;

describe('custom field rules', () => {
  it('cleans the options of a list', () => {
    expect(optionsOf(' Aluva \r\n\nKoratty town\naluva\n')).toEqual(['Aluva', 'Koratty town']);
    expect(optionsOf(null)).toEqual([]);
  });

  it('gives a ledger the fields of its group, its parents and all ledgers, in order', () => {
    expect([...groupAndBelow(27, GROUPS)].sort()).toEqual([27, 41]);
    const fields = [
      field({ customFieldId: 1, label: 'Route', sortOrder: 3 }),
      field({ customFieldId: 2, label: 'Drug licence no', groupId: 27, sortOrder: 1 }),
      field({ customFieldId: 3, label: 'IFSC check', groupId: 16, sortOrder: 2 }),
      field({ customFieldId: 4, label: 'Old', isActive: false, sortOrder: 0 }),
    ];
    expect(fieldsFor(41, fields, GROUPS).map(f => f.label)).toEqual(['Drug licence no', 'Route']);
    expect(fieldsFor(16, fields, GROUPS).map(f => f.label)).toEqual(['IFSC check', 'Route']);
  });

  it('checks a value the way the API does', () => {
    expect(valueProblem(field({ isRequired: true }), '  ')).toBe('Enter Drug licence no.');
    expect(valueProblem(field(), '')).toBeNull();
    expect(valueProblem(field({ label: 'Beds', kind: 2 }), '12a')).toBe('Beds must be a number.');
    expect(valueProblem(field({ label: 'Beds', kind: 2 }), '1,250.50')).toBeNull();
    expect(valueProblem(field({ label: 'Route', kind: 4, options: 'Aluva\nKoratty town' }), 'koratty TOWN')).toBeNull();
    expect(valueProblem(field({ label: 'Route', kind: 4, options: 'Aluva' }), 'Kochi')).toBe('Choose Route from its list.');
    expect(valueProblem(field(), 'x'.repeat(201))).toBe('Drug licence no is at most 200 characters.');
  });

  it('shows dates as dd-MM-yyyy and switches as Yes / No', () => {
    expect(valueText(field({ kind: 3 }), '2028-03-31')).toBe('31-03-2028');
    expect(valueText(field({ kind: 5 }), '1')).toBe('Yes');
    expect(valueText(field({ kind: 5 }), '0')).toBe('No');
    expect(valueText(field(), null)).toBe('');
  });

  it('says what is wrong with a field before saving', () => {
    const f: CustomFieldForm = { customFieldId: 0, label: ' route ', kind: 4, options: '', groupId: null, isRequired: false, isActive: true, usedBy: 0 };
    expect(customFieldProblem({ ...f, label: '' }, [])).toBe('Enter the label.');
    expect(customFieldProblem(f, [field({ customFieldId: 9, label: 'Route' })])).toBe('"route" is already a custom field.');
    expect(customFieldProblem(f, [])).toBe('Type the options of the list, one per line.');
    const twenty = Array.from({ length: 20 }, (_, i) => field({ customFieldId: i + 1, label: 'F' + i }));
    expect(customFieldProblem({ ...f, kind: 1 }, twenty)).toBe('Up to 20 custom fields can be active. Deactivate one first.');
    expect(customFieldProblem({ ...f, kind: 1 }, [])).toBeNull();
  });
});

describe('FinanceCustomFieldsComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;

  const create = (owner = true) => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceCustomFieldsComponent], providers: [{ provide: FinanceService, useValue: api }] });
    const fixture = TestBed.createComponent(FinanceCustomFieldsComponent);
    fixture.componentRef.setInput('owner', owner);
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;

  beforeEach(() => {
    api = {
      getCustomFields: () => ok([
        field({ customFieldId: 1, label: 'Drug licence no', groupId: 27, groupName: 'Sundry Debtors', isRequired: true, usedBy: 12 }),
        field({ customFieldId: 2, label: 'Route', kind: 4, options: 'Aluva\nKoratty town', sortOrder: 2, usedBy: 1 }),
        field({ customFieldId: 3, label: 'Old code', sortOrder: 3, isActive: false }),
      ]),
      getGroups: () => ok(GROUPS),
      getAudit: vi.fn(() => ok([])),
      saveCustomField: vi.fn(() => ok(4)),
      moveCustomField: vi.fn(() => ok(2)),
    };
  });

  it('lists the active fields with where they are used and opens the first', () => {
    const f = create();
    const text = el(f).textContent!;
    expect(text).toContain('Drug licence no');
    expect(text).toContain('Sundry Debtors');
    expect(text).toContain('12 ledgers');
    expect(text).toContain('2 of 20 fields');
    expect(text).not.toContain('Old code');
    expect(f.componentInstance.selectedId()).toBe(1);
    expect(api.getAudit).toHaveBeenCalledWith('CustomField', 1);
    f.componentInstance.showInactive.set(true);
    f.detectChanges();
    expect(el(f).textContent).toContain('Old code');
  });

  it('adds a list field and sends the cleaned options', () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew();
    c.patch({ label: ' Licence expiry ', kind: 4, options: 'A\n\nB\na' });
    c.onSave();
    expect(api.saveCustomField).toHaveBeenCalledWith(expect.objectContaining({ customFieldId: 0, label: 'Licence expiry', kind: 4, options: 'A\nB' }));
  });

  it('shows the form error instead of saving a duplicate label', () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew();
    c.patch({ label: 'route' });
    c.onSave();
    f.detectChanges();
    expect(api.saveCustomField).not.toHaveBeenCalled();
    expect(el(f).querySelector('[role="alert"]')!.textContent).toContain('"route" is already a custom field.');
  });

  it('locks the type of a field that ledgers use', () => {
    const f = create();
    f.componentInstance.onEdit();
    f.detectChanges();
    const seg = [...el(f).querySelectorAll('.seg button')] as HTMLButtonElement[];
    expect(seg.find(b => b.textContent!.trim() === 'Number')!.disabled).toBe(true);
    expect(seg.find(b => b.textContent!.trim() === 'Text')!.disabled).toBe(false);
    expect(el(f).textContent).toContain('The type is fixed: 12 ledgers have a value.');
  });

  it('moves a field with the arrows', () => {
    const f = create();
    const down = el(f).querySelector('.r button[aria-label="Move down"]') as HTMLButtonElement;
    down.click();
    expect(api.moveCustomField).toHaveBeenCalledWith(1, 1);
  });

  it('lets only the owner change anything', () => {
    const f = create(false);
    const c = f.componentInstance;
    expect(c.canNew()).toBe(false);
    expect(c.canEdit()).toBe(false);
    expect((el(f).querySelector('.r button[aria-label="Move down"]') as HTMLButtonElement).disabled).toBe(true);
  });
});
