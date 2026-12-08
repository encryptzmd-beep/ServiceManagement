import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PlatformConsoleApi } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { PlatformTenantComponent } from './platform-tenant';

/** Delete in the Tenants list opens the tenant page with ?action=delete (and ?from=tenants). */
describe('tenant page opened from the Tenants list', () => {
  function open(query: Record<string, string>, blocked: string | null, perms = ['tenants.view', 'tenants.delete'], canRemove = false) {
    const deletion = { companyId: 8, companyName: 'Malabar Service Centre', companyCode: 'T001008', status: 'Active', blocked, canRemove, databaseName: 'EZ_TEN_MALABAR', backups: [] };
    // every read answers "nothing" except the delete check; the tenant itself is not needed here
    const api = new Proxy({}, { get: (_t, name) => name === 'tenantDelete'
      ? () => of({ success: true, message: '', data: deletion })
      : name === 'removeTenant' ? () => of({ success: true, message: 'Removed.', data: 0 })
      : () => of({ success: false, message: 'not in this test', data: null }) });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [PlatformTenantComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '8' }), queryParamMap: convertToParamMap(query) } } },
        { provide: PlatformConsoleApi, useValue: api },
        { provide: PlatformSessionService, useValue: { me: signal(null), has: (p: string) => perms.includes(p) } },
        { provide: PlatformStepUpService, useValue: { ensure: () => Promise.resolve(true), expired: () => {} } },
      ],
    });
    const f = TestBed.createComponent(PlatformTenantComponent);
    f.detectChanges();
    return f;
  }
  const toasts = () => TestBed.inject(ToastService).items().map(t => t.text).join(' ');

  it('opens the delete box when the tenant can be deleted', () => {
    const f = open({ action: 'delete', from: 'tenants' }, null);
    expect((f.componentInstance as any).panel()?.kind).toBe('delete');
    expect(f.componentInstance.fromTenants).toBe(true);
  });

  it('says at once why a tenant cannot be deleted, and opens no box', () => {
    const f = open({ action: 'delete' }, 'Set the backup folder first (Maintenance and backups, or the database server).');
    expect((f.componentInstance as any).panel()).toBeNull();
    expect(toasts()).toContain('cannot be deleted now: Set the backup folder first');
  });

  it('opens the remove box when its database is not on its server', () => {
    const f = open({ action: 'delete' }, 'Its database is not on its server, so there is nothing to back up: use Remove instead.', undefined, true);
    expect((f.componentInstance as any).panel()?.kind).toBe('remove');
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Remove the tenant');
    expect(f.nativeElement.textContent).toContain('Nothing is dropped');
  });

  it('goes back to the Tenants list once removed', async () => {
    const f = open({ action: 'delete', from: 'tenants' }, 'use Remove instead.', undefined, true);
    const went: any[][] = [];
    (TestBed.inject(Router) as any).navigate = (...a: any[]) => { went.push(a); return Promise.resolve(true); };
    (f.componentInstance as any).panel.set({ kind: 'remove', confirmCode: 'T001008', reason: 'Test company; database dropped' });
    f.componentInstance.saveRemove();
    await new Promise(r => setTimeout(r, 0));
    expect(went).toEqual([[['/platform/admin'], { queryParams: { section: 'companies' } }]]);
    expect(toasts()).toContain('Removed.');
  });

  it('opens no delete box without tenants.delete, or without the action', () => {
    expect((open({ action: 'delete' }, null, ['tenants.view']).componentInstance as any).panel()).toBeNull();
    const plain = open({}, null);
    expect((plain.componentInstance as any).panel()).toBeNull();
    expect(plain.componentInstance.fromTenants).toBe(false);
  });
});
