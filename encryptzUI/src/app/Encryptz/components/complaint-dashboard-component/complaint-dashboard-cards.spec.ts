import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApiService } from '../../Services/API/api-service';
import { RightsService } from '../../Services/rights-service';
import { ComplaintDashboardComponent } from './complaint-dashboard-component';

/** The lists of the dashboard are cards on a phone: the styles find each value by its c-* name and the buttons need their text. */
describe('ComplaintDashboardComponent lists as cards', () => {
  const ticket = {
    complaintId: 7, complaintNumber: 'TKT-0007', subject: 'AC not cooling', customerName: 'Anitha Menon', productName: '',
    natureOfJob: 'Service', warrantyStatus: 'Expired', priority: 'High', statusName: 'InProgress', isSLABreached: true,
    assignedTechnicians: 'Sijo', createdAt: '2026-12-11T09:00:00',
  };
  const spare = {
    requestId: 87, complaintNumber: 'TKT-0007', complaintSubject: 'AC not cooling', customerName: 'Anitha Menon', partName: 'Capacitor',
    quantity: 2, stockQuantity: 14, isCatalogPart: true, urgencyLevel: 'Critical', technicianName: 'Sijo', status: 'Requested',
  };
  const text = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  let canEdit: boolean;

  const create = () => {
    TestBed.resetTestingModule();
    const answers: Record<string, any> = { getSpareAdminRequests: { data: [spare], totalCount: 1 }, getComplaintStatuses: [], getActiveAssignments: [], getStats: {} };
    const api = new Proxy({} as any, { get: (_t, name: string) => () => of(answers[name] ?? { items: [], totalCount: 0 }) });
    TestBed.configureTestingModule({
      imports: [ComplaintDashboardComponent],
      providers: [provideRouter([]), { provide: ApiService, useValue: api }, { provide: RightsService, useValue: { can: () => canEdit } }],
    });
    const f = TestBed.createComponent(ComplaintDashboardComponent);
    f.detectChanges();
    return f;
  };
  beforeEach(() => { canEdit = true; });

  const open = (tile: any, items: any[]) => {
    const f = create();
    f.componentInstance.activeTile.set(tile);
    f.componentInstance.tileItems.set(items);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  };

  it('names every value of a ticket and gives its buttons text', () => {
    const row = open({ key: 'inprogress', label: 'In Progress' }, [ticket]).querySelector('table.ticket-cards tbody tr')!;
    expect(Array.from(row.children).every(td => /\bc-/.test(td.className))).toBe(true);
    expect(text(row.querySelector('.c-no'))).toBe('TKT-0007');
    expect(text(row.querySelector('.c-customer'))).toBe('Anitha Menon');
    expect(text(row.querySelector('.c-sla'))).toContain('SLA Breached');
    expect(text(row.querySelector('.c-job'))).toContain('Warranty Expired');
    expect(row.querySelector('.c-product')!.classList).toContain('c-blank');
    expect(text(row.querySelector('.c-actions'))).toContain('View');
    expect(text(row.querySelector('.c-actions'))).toContain('Reassign');
  });

  it('a tile does not open the menu drawer over the list on a phone', () => {
    const width = window.innerWidth;
    try {
      Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
      const c = create().componentInstance;
      c.dashState.closeSidebar();
      c.onTileClick({ key: 'inprogress', label: 'In Progress', value: 1, statusId: 2 });
      expect(c.dashState.sidebarOpen()).toBe(false);
      c.clearTile();
      Object.defineProperty(window, 'innerWidth', { value: 1400, configurable: true });
      c.onTileClick({ key: 'inprogress', label: 'In Progress', value: 1, statusId: 2 });
      expect(c.dashState.sidebarOpen()).toBe(true);
    } finally { Object.defineProperty(window, 'innerWidth', { value: width, configurable: true }); }
  });

  it('Complete opens the Complete tab with the assignment chosen', () => {
    const c = create().componentInstance;
    c.quickComplete({ assignmentId: 12, complaintId: 7, complaintNumber: 'TKT-0007' });
    expect(c.panelTab).toBe('complete');
    expect(c.completeForm.id).toBe(12);
  });

  it('shows the empty message in a row of its own', () => {
    expect(text(open({ key: 'new', label: 'New' }, []).querySelector('tr.c-empty-row'))).toContain('No tickets found');
  });

  it('keeps the rights of the buttons', () => {
    canEdit = false;
    const el = open({ key: 'inprogress', label: 'In Progress' }, [ticket]);
    expect(el.querySelector('.c-actions .btn-assign')!.getAttribute('aria-disabled')).toBe('true');
  });

  it('gives the spare request buttons text, and selects all', () => {
    const f = create();
    f.componentInstance.openSparePanel();
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(Array.from(el.querySelectorAll('.sp-row-actions .ph')).map(text)).toEqual(['Approve', 'Reject']);
    el.querySelector<HTMLInputElement>('.sp-all input')!.click();
    expect(f.componentInstance.selectedSpareIds().has(87)).toBe(true);
  });
});
