import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceGodownsComponent, godownProblem } from './finance-godowns-component';

const g = (godownId: number, locationId: number, name: string, kind: number, extra: any = {}) =>
  ({ godownId, locationId, name, kind, ledgerId: null, ledgerName: null, address: null, isDefault: false, isSystem: false, isActive: true, version: 100 + godownId, ...extra });

const BRANCHES = [
  { locationId: 1, locationName: 'Koratty', gstin: '32AABCZ1234F1ZT', isActive: true, isHeadOffice: true },
  { locationId: 2, locationName: 'Chalakudy', gstin: null, isActive: true, isHeadOffice: false },
];
const GODOWNS = [
  g(1, 1, 'Main godown', 1, { isDefault: true, isSystem: true }),
  g(3, 1, 'Showroom', 3, { address: 'NH 544, Koratty Junction' }),
  g(2, 1, 'In transit', 9, { isSystem: true }),
  g(5, 1, 'Old store', 2, { isActive: false }),
  g(4, 2, 'Main godown', 1, { isDefault: true, isSystem: true }),
  g(6, 2, 'In transit', 9, { isSystem: true }),
];

describe('FinanceGodownsComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;

  const create = (multiple = true, rights: boolean = true, ledgers = true) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, godowns: { create: rights, edit: rights }, ledgers: { create: ledgers } });
    api.getGodowns = vi.fn(() => ok({ multipleGodowns: multiple, branches: BRANCHES, godowns: GODOWNS }));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceGodownsComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }],
    });
    const fixture = TestBed.createComponent(FinanceGodownsComponent);
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const names = (f: any) => [...el(f).querySelectorAll('.g .c-name b')].map(n => n.textContent!.trim());

  beforeEach(() => {
    api = {
      saveGodown: vi.fn(() => ok(9)), getAudit: () => ok([]), godownInUse: vi.fn(() => ok('4 NOS of Fan motor')),
      listLedgers: vi.fn(() => ok({ rows: [{ ledgerId: 12, name: 'JOSEPH COATINGS', groupName: 'Sundry Creditors' }], hasMore: false })),
    };
  });

  it('opens on the head office with its active godowns; ★ on the default, In transit locked; branch, chips and inactive filter', () => {
    const f = create();
    const c = f.componentInstance;
    expect(names(f)).toEqual(['Main godown', 'Showroom', 'In transit']);
    expect(el(f).querySelectorAll('.g .star').length).toBe(1);
    expect(el(f).querySelectorAll('.g .lock').length).toBe(1);
    expect(el(f).textContent).toContain('Branch address');
    expect(el(f).textContent).toContain('4 NOS of Fan motor');
    c.setFilter('own'); f.detectChanges();
    expect(names(f)).toEqual(['Showroom']);
    c.setFilter('all'); c.showInactive.set(true); f.detectChanges();
    expect(names(f)).toContain('Old store');
    c.setBranch(2); f.detectChanges();
    expect(names(f)).toEqual(['Main godown', 'In transit']);
  });

  it('with Multiple godowns off: the note links to Finance Settings and New does nothing', () => {
    const f = create(false);
    const c = f.componentInstance;
    expect(el(f).querySelector('.warn')!.textContent).toContain('Multiple godowns is off');
    expect(el(f).querySelector('.warn a')!.getAttribute('href')).toBe('/finance/settings/inventory');
    c.onNew();
    expect(c.editing()).toBe(false);
  });

  it('a job worker godown needs the party ledger, found as you type, and saves it', () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew(); f.detectChanges();
    c.patch({ name: 'Joseph Coatings', address: 'Industrial Estate, Angamaly' });
    c.setKind(5); f.detectChanges();
    c.onSave(); f.detectChanges();
    expect(el(f).querySelector('.hint.e')!.textContent).toContain("Pick the job worker's ledger.");
    c.partyInput('jose');
    expect(api.listLedgers).toHaveBeenCalledWith(expect.objectContaining({ search: 'jose', filter: 'party' }));
    c.pickParty(c.partyMatches()[0]);
    c.onSave();
    expect(api.saveGodown).toHaveBeenCalledWith(expect.objectContaining({ godownId: 0, locationId: 1, name: 'Joseph Coatings', kind: 5, ledgerId: 12, address: 'Industrial Estate, Angamaly', isDefault: false }));
  });

  it('refuses a name already used in the branch (case ignored) but allows it in another branch', () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew();
    c.patch({ name: 'showroom' });
    c.onSave(); f.detectChanges();
    expect(el(f).querySelector('.hint.e')!.textContent).toContain('"showroom" is already a godown in Koratty.');
    expect(api.saveGodown).not.toHaveBeenCalled();
    expect(godownProblem({ godownId: 0, locationId: 2, name: 'Showroom', kind: 3, ledgerId: null, ledgerName: null, address: '', isDefault: false, isActive: true }, GODOWNS as any, 'Chalakudy')).toBeNull();
  });

  it('opens on the branch the person is signed in to', () => {
    const f = create();
    const c = f.componentInstance as any;
    vi.spyOn(c.auth, 'selectedLocationId').mockReturnValue(2);
    c.branchId.set(null); c.load(); f.detectChanges();
    expect(names(f)).toEqual(['Main godown', 'In transit']);
  });

  it('In transit cannot be edited or deactivated; the default cannot be deactivated and its ★ box is locked', async () => {
    const f = create();
    const c = f.componentInstance;
    c.select(2);
    expect(c.canEdit()).toBe(false);
    expect(c.canCancel()).toBe(false);
    c.onEdit();
    expect(c.editing()).toBe(false);
    c.select(1);
    expect(c.canCancel()).toBe(false);
    c.onEdit(); f.detectChanges();
    await f.whenStable(); f.detectChanges();
    expect((el(f).querySelector('[name="isDefault"]') as HTMLInputElement).disabled).toBe(true);
    c.patch({ name: 'Koratty store' });
    c.onSave();
    expect(api.saveGodown).toHaveBeenCalledWith(expect.objectContaining({ godownId: 1, name: 'Koratty store', isDefault: true, version: 101 }));
  });

  it('without rights the page is read only', () => {
    const f = create(true, false);
    const c = f.componentInstance;
    expect(el(f).textContent).toContain('Read only');
    c.onNew();
    c.select(3); c.onEdit();
    expect(c.editing()).toBe(false);
  });
  it('Alt+C in the job-worker box opens a new supplier ledger with the typed name; the saved ledger fills the box and the form stays', () => {
    const f = create();
    const c = f.componentInstance;
    c.onNew(); f.detectChanges();
    c.patch({ name: 'Joseph Works godown', address: 'Angamaly' });
    c.setKind(5);
    c.partyInput('Joseph Engineering Works');
    c.partyKey(new KeyboardEvent('keydown', { key: 'c', altKey: true }));
    expect(c.ledgerAsk()).toEqual({ name: 'Joseph Engineering Works', party: 2, from: 'Godowns · job worker' });
    c.onLedgerCreated({ ledgerId: 41, name: 'Joseph Engineering Works', groupName: 'Sundry Creditors' } as any);
    expect(c.ledgerAsk()).toBeNull();
    c.onSave();
    expect(api.saveGodown).toHaveBeenCalledWith(expect.objectContaining({ name: 'Joseph Works godown', address: 'Angamaly', kind: 5, ledgerId: 41 }));
  });

  it('Alt+C without Create on Finance Ledgers opens nothing', () => {
    const c = create(true, true, false).componentInstance;
    c.onNew(); c.setKind(5); c.partyInput('Joseph');
    c.partyKey(new KeyboardEvent('keydown', { key: 'c', altKey: true }));
    expect(c.ledgerAsk()).toBeNull();
  });
});
