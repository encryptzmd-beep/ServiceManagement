import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { PlatformConsoleApi } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { PLATFORM_NAV } from '../shell/platform-shell';
import { TenantPick, TenantPickerComponent, filterTenants } from './tenant-picker';
import { TenantDatabaseComponent, databaseFormProblem, newDatabaseForm } from './tenant-database';

const TENANTS: TenantPick[] = [
  { companyId: 7, companyName: 'Kerala Cool Air', companyCode: 'T001007', city: 'Kochi' },
  { companyId: 8, companyName: 'Malabar Service Centre', companyCode: 'T001008', city: 'Kozhikode' },
  { companyId: 9, companyName: 'Anjali Electricals', companyCode: 'T001009', city: 'Thrissur' },
];

describe('tenant picker', () => {
  it('filters by name, code or city, every word, case ignored', () => {
    expect(filterTenants(TENANTS, 'koz').map(t => t.companyId)).toEqual([8]);
    expect(filterTenants(TENANTS, 't001009').map(t => t.companyId)).toEqual([9]);
    expect(filterTenants(TENANTS, 'cool kochi').map(t => t.companyId)).toEqual([7]);
    expect(filterTenants(TENANTS, 'cool thrissur')).toEqual([]);
    expect(filterTenants(TENANTS, '  ').length).toBe(3);
    expect(filterTenants(TENANTS, '', 2).length).toBe(2);
  });

  function make(api: Partial<PlatformConsoleApi> = {}) {
    TestBed.configureTestingModule({ imports: [TenantPickerComponent], providers: [{ provide: PlatformConsoleApi, useValue: api }] });
    const f = TestBed.createComponent(TenantPickerComponent);
    const picked: (TenantPick | null)[] = [];
    f.componentInstance.picked.subscribe(p => picked.push(p));
    return { f, picked, input: () => f.nativeElement.querySelector('input') as HTMLInputElement };
  }

  it('picks from a given list with the arrow keys and Enter', () => {
    const { f, picked, input } = make();
    f.componentRef.setInput('options', TENANTS);
    f.detectChanges();
    input().value = 'k';
    input().dispatchEvent(new Event('input'));
    f.detectChanges();
    expect(f.nativeElement.querySelectorAll('[role=option]').length).toBe(2);   // Kerala (Kochi), Malabar (Kozhikode)
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    f.detectChanges();
    expect(picked.map(p => p?.companyId)).toEqual([8]);
    expect(f.nativeElement.querySelector('[role=listbox]')).toBeNull();
  });

  it('says when nothing matches and Escape closes the list', () => {
    const { f, input } = make();
    f.componentRef.setInput('options', TENANTS);
    f.detectChanges();
    input().value = 'zzz';
    input().dispatchEvent(new Event('input'));
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('No tenant matches');
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    f.detectChanges();
    expect(f.nativeElement.querySelector('[role=listbox]')).toBeNull();
  });

  it('asks the server with what was typed when no list is given', async () => {
    const asked: string[] = [];
    const { f, picked, input } = make({
      tenants: (q: { search?: string }) => { asked.push(q.search ?? ''); return of({ success: true, message: '', data: [{ companyId: 8, companyName: 'Malabar Service Centre', companyCode: 'T001008', city: 'Kozhikode' }] }) as any; },
    });
    f.detectChanges();
    input().value = 'mala';
    input().dispatchEvent(new Event('input'));
    await new Promise(r => setTimeout(r, 300));
    f.detectChanges();
    expect(asked).toEqual(['mala']);
    (f.nativeElement.querySelector('[role=option]') as HTMLElement).dispatchEvent(new MouseEvent('mousedown'));
    expect(picked.map(p => p?.companyName)).toEqual(['Malabar Service Centre']);
  });

  it('shows the chosen tenant and clears it', () => {
    const { f, picked, input } = make();
    f.componentRef.setInput('selected', TENANTS[2]);
    f.componentRef.setInput('clearable', true);
    f.detectChanges();
    expect(input().value).toBe('Anjali Electricals');
    (f.nativeElement.querySelector('.tp-clear') as HTMLButtonElement).click();
    expect(picked).toEqual([null]);
  });
});

describe('tenant database card', () => {
  it('needs the server, database, login and, for a new one, the password', () => {
    const f = newDatabaseForm(8, 'T001008');
    expect(f.projectKey).toBe('T001008-P001');
    expect(databaseFormProblem(f)).toContain('Server');
    expect(databaseFormProblem({ ...f, serverName: 'db1', databaseName: 'EZ_TEN_X', dbUser: 'ez' })).toContain('password');
    expect(databaseFormProblem({ ...f, serverName: 'db1', databaseName: 'EZ_TEN_X', dbUser: 'ez', dbPassword: 'x' })).toBe('');
    expect(databaseFormProblem({ ...f, projectId: 8, serverName: 'db1', databaseName: 'EZ_TEN_X', dbUser: 'ez' })).toBe('');
  });

  function card(canEdit: boolean, rows: unknown[]) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [TenantDatabaseComponent],
      providers: [
        { provide: PlatformConsoleApi, useValue: { tenantDatabases: () => of({ success: true, message: '', data: rows }) } },
        { provide: PlatformSessionService, useValue: { has: (p: string) => canEdit && p === 'tenants.database' } },
        { provide: PlatformStepUpService, useValue: {} },
      ],
    });
    const f = TestBed.createComponent(TenantDatabaseComponent);
    f.componentRef.setInput('companyId', 8);
    f.componentRef.setInput('companyCode', 'T001008');
    f.detectChanges();
    return f;
  }

  it('shows where the tenant database is, and Edit only with tenants.database', () => {
    const row = { projectId: 8, companyId: 8, projectName: 'Service Management', projectKey: 'T001008', isActive: true, serverName: '10.0.0.5',
      databaseName: 'EZ_TEN_MALABAR', dbUser: 'ez_app', extraOptions: '', hasPassword: true, userCount: 4 };
    const f = card(true, [row, { ...row, projectId: 9, companyId: 9 }]);
    const text = f.nativeElement.textContent as string;
    expect(text).toContain('EZ_TEN_MALABAR');
    expect(text).toContain('10.0.0.5');
    expect(text).toContain('4 users');
    expect(f.nativeElement.querySelectorAll('.tb-list li').length).toBe(1);   // another company's row is never shown
    expect(text).toContain('Edit');
    expect(card(false, [row]).nativeElement.textContent).not.toContain('Edit');
  });

  it('offers Attach database when the tenant has none', () => {
    const f = card(true, []);
    expect(f.nativeElement.textContent).toContain('No database is attached');
    (Array.from(f.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).find(b => b.textContent?.includes('Attach'))!.click();
    f.detectChanges();
    expect(f.nativeElement.querySelector('form')).not.toBeNull();
  });

  it('is no longer a page of its own in the console', () => {
    expect(PLATFORM_NAV.some(n => n.section === 'projects')).toBe(false);
  });
});
