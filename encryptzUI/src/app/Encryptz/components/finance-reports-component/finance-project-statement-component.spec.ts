import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceProjectStatementComponent } from './finance-project-statement-component';
import { centreLines, idsOf, projectLines, shareText, statementLines, statementTotal, sumFigures } from './project-statement-rules';

const fig = (income: number, goods: number, material: number, expenses: number) => sumFigures([{ income, goods, material, expenses }]);
/** The figures of the approved mock. */
const ROWS = [
  { finProjectId: 3, costCentreId: 2, ...fig(156000, 82400, 44331.26, 17650) }, { finProjectId: 5, costCentreId: 4, ...fig(48000, 0, 5350, 12400) }, { finProjectId: 6, costCentreId: 4, ...fig(0, 0, 8200, 3100) },
  { finProjectId: 0, costCentreId: 4, ...fig(0, 0, 0, 1200) }, { finProjectId: 0, costCentreId: 1, ...fig(210320, 140126.33, 0, 51850.1) },
];
const P = (finProjectId: number, name: string, costCentreId: number, x: any = {}) => ({ finProjectId, name, costCentreId, customerName: null, startDate: null, endDate: null, isOpen: true, ...x });
const PROJECTS = [P(3, 'ABC Hospital AMC', 2, { customerName: 'Kerala Electricals Supply', startDate: '2026-10-01T00:00:00', endDate: '2027-09-30T00:00:00' }), P(6, 'Green Valley Flats', 4, { isOpen: false }), P(5, 'Joseph Textiles fit-out', 4), P(8, 'New job', 4), P(9, 'Old job', 2, { isOpen: false })];
const CENTRES = [{ costCentreId: 4, name: 'Projects', isDefault: false }, { costCentreId: 2, name: 'Service', isDefault: false }, { costCentreId: 7, name: 'Unused', isDefault: false }, { costCentreId: 1, name: 'General', isDefault: true }];
const BASE = { from: '2026-04-01T00:00:00', to: '2027-03-31T00:00:00', projects: PROJECTS, costCentres: CENTRES, leftOut: [], updating: [] };
const LIST = { ...BASE, rows: ROWS, total: sumFigures(ROWS) };
const L = (finProjectId: number, section: number, kind: string, refId: number, name: string, amount: number, x: any = {}) => ({ finProjectId, section, kind, refId, name, qty: 0, unitSymbol: null, decimals: null, amount, vouchers: 2, voucherNo: null, noCost: false, ...x });
const LINES = [
  L(3, 1, 'L', 60, 'Sales', 120000, { vouchers: 5 }), L(3, 1, 'L', 61, 'Service charges', 36000, { vouchers: 3 }), L(3, 2, 'G', 0, 'Goods on the invoices', 82400),
  L(3, 3, 'I', 4, 'Split AC', 33680, { qty: 1, unitSymbol: 'NOS' }), L(3, 3, 'I', 7, 'Copper pipe', 10651.26, { qty: 30, unitSymbol: 'MTR', noCost: true }),
  L(3, 4, 'L', 70, 'Wages', 9500, { vouchers: 1, voucherNo: 'PAY/0004' }), L(3, 4, 'I', 10, 'Duct work', 6000, { vouchers: 1, voucherNo: 'PI/0021' }), L(3, 4, 'L', 71, 'Travelling', 2150, { vouchers: 0 }),
];
const OTHER = [L(5, 1, 'L', 61, 'Service charges', 48000), L(5, 3, 'I', 7, 'Copper pipe', 5350, { qty: 25, unitSymbol: 'MTR' }), L(5, 4, 'L', 70, 'Wages', 10800), L(5, 4, 'L', 71, 'Travelling', 1600)];
const MONTHS = [{ ym: 202611, income: 88000, cost: 60750, profit: 27250 }, { ym: 202612, income: 68000, cost: 83631.26, profit: -15631.26 }];
const VOUCHERS = [
  { voucherId: null, voucherTypeId: null, typeName: null, voucherNo: null, voucherDate: '2026-04-01T00:00:00', partyName: null, narration: null, qty: 0, amount: 500, withItems: false },
  { voucherId: 81, voucherTypeId: 4, typeName: 'Payment', voucherNo: 'PAY/0004', voucherDate: '2026-12-10T00:00:00', partyName: null, narration: 'Site wages', qty: 0, amount: 9000, withItems: false },
  { voucherId: 90, voucherTypeId: 7, typeName: 'Credit Note', voucherNo: 'CN/0002', voucherDate: '2026-12-12T00:00:00', partyName: 'ABC Hospital', narration: null, qty: 0, amount: -100, withItems: false },
  { voucherId: 91, voucherTypeId: 7, typeName: 'Credit Note', voucherNo: 'CN/0003', voucherDate: '2026-12-13T00:00:00', partyName: 'ABC Hospital', narration: null, qty: 0, amount: -100, withItems: true },
];

describe('Project Statement rules', () => {
  it('open projects always, a closed one only with figures, no project last', () => {
    const n = (s: any, f = '') => projectLines(LIST, s, f).map(p => p.name);
    expect(n('all')).toEqual(['ABC Hospital AMC', 'Green Valley Flats', 'Joseph Textiles fit-out', 'New job', 'Not for a project']);
    expect(n('open')).toEqual(['ABC Hospital AMC', 'Joseph Textiles fit-out', 'New job']);
    expect(n('closed')).toEqual(['Green Valley Flats']);
    expect(n('all', 'kerala')).toEqual(['ABC Hospital AMC']);
    expect(projectLines(LIST, 'all', '')[4].profit).toBe(17143.57);      // both cost centres of it
  });
  it('the cost centres have the same total; under each its projects and what is on it itself', () => {
    const c = centreLines(LIST, '');
    expect(c.map(x => x.name)).toEqual(['Projects', 'Service', 'General']);
    expect(c[0].children.map(x => [x.name, x.profit])).toEqual([['Green Valley Flats', -11300], ['Joseph Textiles fit-out', 30250], ['New job', 0], ['On the cost centre itself', -1200]]);
    expect(c[2].children).toEqual([]);
    expect(sumFigures(c)).toEqual(sumFigures(projectLines(LIST, 'all', '')));
    expect(sumFigures(c).profit).toBe(47712.31);
    expect(centreLines(LIST, 'joseph').map(x => x.name)).toEqual(['Projects']);
  });
  it('the lines side by side, and brought together for a cost centre', () => {
    const l = statementLines([...LINES, ...OTHER], [3, 5], '');
    expect(l.find(x => x.key === '1-L-61')!.amounts).toEqual([36000, 48000]);
    expect(l.find(x => x.key === '1-L-60')!.amounts).toEqual([120000, 0]);
    expect(l.map(x => x.section)).toEqual([...l.map(x => x.section)].sort());
    const one = statementLines([...LINES, ...OTHER], null, '');
    expect(one.find(x => x.key === '3-I-7')).toMatchObject({ amount: 16001.26, note: '55 MTR · cost not known yet' });
    expect(one.find(x => x.key === '4-L-70')).toMatchObject({ amount: 20300, note: '' });      // one voucher may be on both projects
    expect(statementTotal([...LINES, ...OTHER], 5)).toMatchObject({ income: 48000, material: 5350, expenses: 12400, profit: 30250, margin: 63 });
  });
  it('percent of the income, and the projects of the address', () => {
    expect([shareText(9500, 156000), shareText(5, 0)]).toEqual(['6.1%', '—']);
    expect(idsOf('3,x,3,0,5,6,7,8,9')).toEqual([3, 5, 6, 7, 8]);
  });
});

describe('FinanceProjectStatementComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  const RIGHTS = { projectStatement: { view: true }, payment: { view: true }, creditNote: { view: true } };
  let api: any;
  const create = async (query = '', rights: any = RIGHTS) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceProjectStatementComponent], providers: [provideRouter([{ path: '**', component: FinanceProjectStatementComponent }]), { provide: FinanceService, useValue: api }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/finance/reports/project-statement${query}`);
    const fixture = TestBed.createComponent(FinanceProjectStatementComponent);
    fixture.detectChanges();
    await settle(fixture);
    return { fixture, c: fixture.componentInstance, router };
  };
  const settle = async (f: any) => { await new Promise(r => setTimeout(r, 10)); f.detectChanges(); };
  const text = (f: any, sel: string) => (f.nativeElement.querySelector(sel) as HTMLElement | null)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const key = (k: string, x: any = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...x }));

  beforeEach(() => {
    api = {
      projectStatement: vi.fn(() => ok(LIST)),
      projectStatementLines: vi.fn((q: any) => ok({ ...BASE, lines: q.projects === '3' ? LINES : q.projects ? [...LINES, ...OTHER] : OTHER, months: MONTHS, bills: q.projects === '3' ? [{ finProjectId: 3, invoices: 7, due: 42480 }] : [], total: fig(0, 0, 0, 0) })),
      projectStatementVouchers: vi.fn(() => ok(VOUCHERS)),
    };
  });

  it('the list begins with the year: five cards, the rows and their total; a loss is not red', async () => {
    const { fixture } = await create();
    const q = api.projectStatement.mock.calls[0][0];
    expect([q.from.slice(4), q.to.slice(4), q.whole]).toEqual(['-04-01', '-03-31', undefined]);
    expect(text(fixture, '.gpk')).toContain('Income4,14,320.00');
    expect(text(fixture, '.gpk')).toContain('Profit47,712.3111.5% of the income');
    expect(fixture.nativeElement.querySelectorAll('table.st tbody tr.mo')).toHaveLength(5);
    expect(text(fixture, 'tr.tot')).toBe('Total4,14,320.002,22,526.3357,881.2686,200.1047,712.3111.5%');
    expect(fixture.nativeElement.querySelector('.loss')).toBeNull();
  });

  it('Enter opens the statement of the whole project; Enter on a line its vouchers, then the voucher; Esc comes back to the same rows', async () => {
    const { fixture, c, router } = await create();
    key('Enter');
    await settle(fixture);
    expect(api.projectStatementLines.mock.lastCall[0]).toEqual({ whole: true, projects: '3' });
    const t = text(fixture, 'table.st');
    expect(t).toContain('Income1,56,000.00100.0%');
    expect(t).toContain('Duct work (service)PI/00216,000.003.8%');
    expect(t).toContain('Copper pipe30 MTR · cost not known yet');
    expect(t).toContain('Travellingopening balance');
    expect(t).toContain('Profit11,618.747.4%');
    expect(text(fixture, '.side')).toContain('Kerala Electricals Supply');
    expect(text(fixture, '.side')).toContain('Still to be received42,480.00');
    expect(text(fixture, '.mons')).toContain('December 202668,000.0083,631.26−15,631.26');
    c.pick('4-L-70');
    key('Enter');
    await settle(fixture);
    expect(api.projectStatementVouchers.mock.lastCall[0]).toEqual({ whole: true, projects: '3', section: 4, kind: 'L', refId: 70 });
    expect(text(fixture, 'table.st')).toContain('Opening balance');
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.openVoucher(VOUCHERS[0] as any);
    expect(go).not.toHaveBeenCalled();
    c.enter('81');
    expect(go.mock.calls[0][0]).toEqual(['/finance/vouchers/payment']);
    const back = go.mock.calls[0][1]!.queryParams!['back'];
    for (const part of ['proj=3', 'line=4-L-70', 'row=81', 'r=3']) expect(back).toContain(part);
    go.mockRestore();
    key('Escape');
    await settle(fixture);
    expect([c.level(), c.cur()]).toEqual(['one', '4-L-70']);
    key('Escape');
    await settle(fixture);
    expect([c.level(), c.cur()]).toEqual(['project', '3']);
  });

  it('Back from a voucher opens the same line and chooses the voucher', async () => {
    const { fixture, c } = await create('?r=3&proj=3&line=4-L-70&row=81');
    expect(text(fixture, '.lt')).toBe('WagesABC Hospital AMC');
    expect([c.level(), c.cur()]).toEqual(['vouchers', '81']);
  });

  it('a note opens its own page, a return with goods the page of returns, and only with the right', async () => {
    const { c, router } = await create('?proj=3&line=1-L-60');
    const go = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.openVoucher(VOUCHERS[2] as any);
    expect(go.mock.calls[0][0]).toEqual(['/finance/vouchers/credit-note']);
    c.openVoucher(VOUCHERS[3] as any);      // no right to Sales Return
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('what is for no project opens with 0', async () => {
    const { fixture, c } = await create();
    c.enter('0');
    await settle(fixture);
    expect(api.projectStatementLines.mock.lastCall[0]).toEqual({ whole: true, projects: '0' });
    expect(c.subjectName()).toBe('Not for a project');
    expect(fixture.nativeElement.querySelector('.side')).toBeNull();
  });

  it('cost centres: Space shows the projects, Enter the statement of the centre or of what is on it itself', async () => {
    const { fixture, c } = await create('?v=centre');
    expect(fixture.nativeElement.querySelectorAll('tr.kid')).toHaveLength(0);
    key(' ');
    await settle(fixture);
    expect(fixture.nativeElement.querySelectorAll('tr.kid')).toHaveLength(4);
    expect(text(fixture, 'tr.tot')).toContain('47,712.31');
    c.enter('4');
    await settle(fixture);
    expect(api.projectStatementLines.mock.lastCall[0]).toEqual({ whole: true, costCentreId: 4 });
    expect(c.subjectName()).toBe('Projects');
    c.up();
    await settle(fixture);
    c.enter('4/0');
    await settle(fixture);
    expect(api.projectStatementLines.mock.lastCall[0]).toEqual({ whole: true, projects: '0', costCentreId: 4 });
    expect(c.subjectName()).toBe('On the cost centre itself: Projects');
    c.up();
    await settle(fixture);
    c.enter('4/5');
    await settle(fixture);
    expect(api.projectStatementLines.mock.lastCall[0]).toEqual({ whole: true, projects: '5' });
  });

  it('Space ticks projects for Compare: side by side, at most five, not what is for no project', async () => {
    const { fixture, c } = await create();
    key(' ');
    c.pick('5');
    key(' ');
    c.pick('0');
    key(' ');
    expect(c.picked()).toEqual([3, 5]);
    c.setTab('compare');
    await settle(fixture);
    expect(api.projectStatementLines.mock.lastCall[0]).toEqual({ whole: true, projects: '3,5' });
    expect(text(fixture, '.cmp thead')).toBe('ParticularsABC Hospital AMCJoseph Textiles fit-out');
    expect(text(fixture, 'tr.pro')).toBe('Profit11,618.7430,250.00');
    c.picked.set([1, 2, 3, 4, 5]);
    c.tick(6);
    expect(c.picked()).toHaveLength(5);
  });

  it('Compare with nothing chosen says how, and offers the projects', async () => {
    const { fixture, c } = await create('?v=compare');
    expect(text(fixture, '.none')).toContain('Choose 2 to 5 projects');
    c.addPicked('8');
    await settle(fixture);
    expect(api.projectStatementLines.mock.lastCall[0]).toEqual({ whole: true, projects: '8' });
  });

  it('the period: Alt+F2 takes the dates shown; the list and the statement keep their own', async () => {
    const { fixture, c } = await create();
    key('F2', { altKey: true });
    c.setRange('from', '2026-10-01');
    await settle(fixture);
    expect(api.projectStatement.mock.lastCall[0]).toEqual({ from: '2026-10-01', to: '2027-03-31' });
    c.enter('3');
    await settle(fixture);
    expect(api.projectStatementLines.mock.lastCall[0]).toEqual({ whole: true, projects: '3' });
  });

  it('prints each level with as many cells as columns', async () => {
    const { fixture, c } = await create();
    const check = () => { const d = c.printDoc(), t = d.blocks.filter((b: any) => b.kind === 'table') as any[]; t.forEach(b => expect(b.rows.every((r: any) => r.cells.length === b.columns.length)).toBe(true)); return { d, t }; };
    expect(check().t[0].rows.at(-1).cells).toEqual(['Total', '', '', '4,14,320.00', '2,22,526.33', '57,881.26', '86,200.10', '47,712.31', '11.5%']);
    c.setTab('centre'); await settle(fixture); expect(check().d.title).toBe('Project Statement by cost centre');
    c.setTab('project'); await settle(fixture); c.enter('3'); await settle(fixture);
    const one = check();
    expect(one.d.title).toBe('Project Statement: ABC Hospital AMC');
    expect(one.t).toHaveLength(2);
    // a band row (group) prints only its name: the headings carry an amount, so they are bold rows
    expect(one.t[0].rows.find((r: any) => r.cells[0] === 'Income')).toEqual({ cls: 'bold', cells: ['Income', ' ', '1,56,000.00', '100.0%'] });
    expect(JSON.stringify(one.d.blocks[0])).toContain('42,480.00');
    c.enter('3-I-4'); await settle(fixture); expect(check().t[0].columns.map((x: any) => x.title)).toContain('Quantity');
    c.picked.set([3, 5]); c.setTab('compare'); await settle(fixture); expect(check().t[0].rows.at(-1).cells).toEqual(['% of income', '7.4%', '63.0%']);
  });

  it('names what is left out, and without the right asks for nothing', async () => {
    api.projectStatement = vi.fn(() => ok({ ...LIST, leftOut: [{ voucherNo: 'INV/0035', sales: 9600, items: 'Remote sensor', vouchers: 1 }] }));
    expect(text((await create()).fixture, '.upd')).toContain('INV/0035 (9,600.00) is not in the totals');
    api.projectStatement.mockClear();
    const { fixture } = await create('', { projectStatement: { view: false } });
    expect(text(fixture, '.denied')).toContain('You do not have View on Finance › Project Statement');
    expect(api.projectStatement).not.toHaveBeenCalled();
  });
});
