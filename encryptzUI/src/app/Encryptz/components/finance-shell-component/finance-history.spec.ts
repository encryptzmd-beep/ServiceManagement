import { TestBed } from '@angular/core/testing';
import { FinanceAuditDto } from '../../Models/FinanceModels';
import { FinanceHistoryComponent, HistoryChange } from './finance-history';

const audit = (auditId: number, action: string, changes: { field: string; old: unknown; new: unknown }[]): FinanceAuditDto =>
  ({ auditId, entityName: 'Ledger', entityId: 7, action, changes: JSON.stringify(changes), userName: 'Leo Joseph', at: '2026-12-18T17:09:00' });

const of = (a: FinanceAuditDto): HistoryChange[] =>
  (JSON.parse(a.changes) as { field: string; old: unknown; new: unknown }[]).map(c => ({ field: c.field, old: c.old == null ? '—' : String(c.old), new: c.new == null ? '—' : String(c.new) }));

describe('FinanceHistoryComponent', () => {
  async function render(items: FinanceAuditDto[] | null) {
    await TestBed.configureTestingModule({ imports: [FinanceHistoryComponent] }).compileComponents();
    const f = TestBed.createComponent(FinanceHistoryComponent);
    f.componentRef.setInput('items', items);
    f.componentRef.setInput('changesOf', of);
    f.detectChanges();
    return f;
  }

  it('tags each entry and shows old → new for a change', async () => {
    const f = await render([
      audit(3, 'D', [{ field: 'Active', old: 'Yes', new: 'No' }]),
      audit(2, 'U', [{ field: 'Role', old: 'Supplier', new: 'Both' }]),
    ]);
    const el = f.nativeElement as HTMLElement;
    expect([...el.querySelectorAll('.act')].map(x => x.textContent)).toEqual(['Deactivated', 'Changed']);
    expect(el.querySelector('.he.d')).not.toBeNull();
    expect(el.querySelectorAll('.he')[1].querySelector('s')!.textContent).toBe('Supplier');
    expect(el.textContent).toContain('18-12-2026 17:09');
  });

  it('lists only the values entered on Created and folds more than four fields', async () => {
    const fields = ['Name', 'Group', 'GSTIN', 'Registration', 'State', 'PAN', 'Mobile'].map(n => ({ field: n, old: null, new: n + ' value' }));
    const f = await render([audit(1, 'C', [...fields, { field: 'Alias', old: null, new: null }])]);
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.hf').length).toBe(4);
    expect(el.querySelector('s')).toBeNull();
    const more = el.querySelector('.more') as HTMLButtonElement;
    expect(more.textContent).toContain('Show 3 more');
    more.click();
    f.detectChanges();
    expect(el.querySelectorAll('.hf').length).toBe(7);
    expect(el.textContent).not.toContain('Alias');
  });

  it('says when there is nothing yet', async () => {
    const f = await render([]);
    expect((f.nativeElement as HTMLElement).textContent).toContain('No changes recorded yet.');
  });
});
