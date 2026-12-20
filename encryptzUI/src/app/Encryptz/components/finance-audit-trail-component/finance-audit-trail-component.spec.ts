import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import {
  FinanceAuditTrailComponent, auditChanges, auditSummary, rangeDates, recordLink, settingLabel,
} from './finance-audit-trail-component';

const row = (auditId: number, entityName: string, recordName: string, action: string, changes: unknown[], extra: any = {}) =>
  ({ auditId, entityName, entityId: auditId * 10, action, changes: JSON.stringify(changes), userId: 1, userName: 'Leo Joseph',
     at: '2026-12-19T17:31:54', ip: '127.0.0.1', recordName, ...extra });

const ROWS = [
  row(49, 'Salesman', 'Deepa Menon', 'U', [{ field: 'Mobile', old: '9000000102', new: '9000000109' }]),
  row(41, 'Godown', 'Back store', 'U', [{ field: 'Default', old: '0', new: '1' }]),
  row(38, 'Setting', 'Stock.MultipleGodowns', 'U', [{ field: 'Stock.MultipleGodowns', old: '0', new: '1' }], { userName: 'Nisha Varghese' }),
  row(36, 'Unit', 'PAIR', 'D', [{ field: 'Active', old: '1', new: '0' }]),
];

describe('FinanceAuditTrailComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;

  const create = (view = true) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, auditTrail: { view, create: false, edit: false } });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceAuditTrailComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: api }],
    });
    const fixture = TestBed.createComponent(FinanceAuditTrailComponent);
    fixture.detectChanges();
    return fixture;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const records = (f: any) => [...el(f).querySelectorAll('.r .c-rec b')].map(n => n.textContent!.trim());

  beforeEach(() => {
    api = {
      getAuditTrail: vi.fn(() => ok({ rows: ROWS, hasMore: true })),
      getAuditTrailUsers: () => ok([{ userId: 1, userName: 'Leo Joseph' }, { userId: 2, userName: 'Nisha Varghese' }]),
      getAudit: vi.fn(() => ok([{ auditId: 39, entityName: 'Godown', entityId: 410, action: 'C', changes: '[{"field":"Name","old":"","new":"Back store"}]', userName: 'Leo Joseph', at: '2026-12-19T17:30:00' }])),
    };
  });

  it('lists the last 30 days newest first and opens the newest change with its compare', () => {
    const f = create();
    const q = api.getAuditTrail.mock.calls[0][0];
    expect(q.take).toBe(100);
    expect(q.beforeId).toBeNull();
    expect(records(f)).toEqual(['Deepa Menon', 'Back store', 'Stock multiple godowns', 'PAIR']);
    expect(el(f).textContent).toContain('Last 30 days · 4+ changes');
    expect(el(f).querySelector('.sd')!.textContent).toContain('90000 00109');
    expect(el(f).querySelector('.sd .old')!.textContent).toContain('90000 00102');
  });

  it('a change shows yes / no, the IP, the open link and the record\'s other changes', () => {
    const f = create();
    f.componentInstance.select(41);
    f.detectChanges();
    const side = el(f).querySelector('.side')!.textContent!;
    expect(side).toContain('from 127.0.0.1');
    expect(side).toContain('Open in Masters › Godowns');
    expect(side).toContain('Other changes of Back store');
    expect(side).toContain('Created');
    expect(api.getAudit).toHaveBeenCalledWith('Godown', 410);
    expect(f.componentInstance.changes()).toEqual([{ field: 'Default', old: 'No', new: 'Yes' }]);
  });

  it('Load more asks for the rows older than the last one and adds them', () => {
    const f = create();
    api.getAuditTrail.mockReturnValue(ok({ rows: [row(20, 'Ledger', 'Main Cash', 'U', [{ field: 'Name', old: 'Cash', new: 'Main Cash' }])], hasMore: false }));
    (el(f).querySelector('.more button') as HTMLButtonElement).click();
    f.detectChanges();
    expect(api.getAuditTrail.mock.calls[1][0].beforeId).toBe(36);
    expect(records(f)).toEqual(['Deepa Menon', 'Back store', 'Stock multiple godowns', 'PAIR', 'Main Cash']);
    expect(el(f).querySelector('.more')).toBeNull();
  });

  it('each filter reloads from the first page', () => {
    const f = create();
    const c = f.componentInstance;
    c.setEntity('Godown');
    c.setUser(2);
    c.setAction('D');
    c.setRange('today');
    const q = api.getAuditTrail.mock.calls.at(-1)[0];
    expect([q.entity, q.userId, q.action, q.from === q.to, q.beforeId]).toEqual(['Godown', 2, 'D', true, null]);
  });

  it('without View on Finance Audit Trail the page says so and asks nothing', () => {
    const f = create(false);
    expect(el(f).querySelector('.denied')!.textContent).toContain('Ask the owner to tick Finance Audit Trail');
    expect(api.getAuditTrail).not.toHaveBeenCalled();
  });

  it('a refusal from the API shows the same message', () => {
    api.getAuditTrail = vi.fn(() => throwError(() => ({ status: 403 })));
    const f = create();
    f.detectChanges();
    expect(el(f).querySelector('.denied')).not.toBeNull();
  });

  it('helpers: ranges, labels, summaries and links', () => {
    const today = new Date(2026, 11, 20);
    expect(rangeDates('7', today)).toEqual({ from: '2026-12-14', to: '2026-12-20' });
    expect(rangeDates('fy', today).from).toBe('2026-04-01');
    expect(rangeDates('fy', new Date(2027, 1, 3)).from).toBe('2026-04-01');
    expect(settingLabel('Stock.MultipleGodowns')).toBe('Stock multiple godowns');
    expect(auditSummary('[{"field":"A"},{"field":"B"},{"field":"C"},{"field":"D"}]')).toBe('A, B + 2 more');
    expect(auditChanges('not json')).toEqual([]);
    expect(recordLink({ entityName: 'Ledger', entityId: 12, recordName: 'Main Cash' })).toEqual({ path: '/finance/masters/ledgers', query: { open: 12 }, label: 'Masters › Ledgers' });
    expect(recordLink({ entityName: 'Setting', entityId: 1, recordName: 'Party.DefaultCreditDays' })!.path).toBe('/finance/settings/parties');
    expect(recordLink({ entityName: 'CustomField', entityId: 3, recordName: 'Route' })!.path).toBe('/finance/settings/custom');
  });
});
