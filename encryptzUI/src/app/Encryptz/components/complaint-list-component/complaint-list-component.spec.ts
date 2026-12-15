import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { ApiService } from '../../Services/API/api-service';
import { ComplaintListComponent, canCloseTicket } from './complaint-list-component';
import { RightsService } from '../../Services/rights-service';

describe('ComplaintListComponent (Tickets)', () => {
  let asked: any[];
  let getComplaints: any;
  let closeTicket: any;
  let closed: any[];
  let canEdit: boolean;
  let unassign: any;
  let unassigned: any[];
  let held: any[];
  let cancelledTickets: any[];

  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [ComplaintListComponent],
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: { getComplaintStatuses: () => of([]), getComplaints, closeTicket: (id: number, reason?: string) => closeTicket(id, reason), unAssignTechnician: (p: any) => unassign(p), setComplaintHold: (id: number, r?: string) => { held.push({ id, r }); return of({ success: true }); }, cancelTicketCheck: (id: number) => of({ success: true, message: 'ok', workStarted: false, complaintNumber: 'TKT-00' + id, visits: 0, photos: 0, parts: 0, payments: 0 }), cancelTicket: (id: number, reason: string, yes: boolean) => { cancelledTickets.push({ id, reason, yes }); return of({ success: true, message: 'cancelled', workStarted: false, complaintNumber: 'TKT-00' + id, visits: 0, photos: 0, parts: 0, payments: 0 }); } } },
        { provide: RightsService, useValue: { can: () => canEdit } },
      ],
    });
    const f = TestBed.createComponent(ComplaintListComponent);
    f.detectChanges();
    return f;
  };
  const tabs = (f: any) => Array.from((f.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.tab'));

  beforeEach(() => {
    closed = [];
    unassigned = [];
    held = [];
    cancelledTickets = [];
    unassign = (p: any) => { unassigned.push(p); return of({ success: true, message: 'Unassigned' }); };
    canEdit = true;
    closeTicket = (id: number, reason?: string) => { closed.push({ id, reason }); return of({ success: true, message: 'Ticket closed' }); };
    asked = [];
    getComplaints = (filter: any) => {
      asked.push({ ...filter });
      return of({ items: [], totalCount: 10, totalPages: 1, pageNumber: 1, pageSize: 20, allCount: 10, installationCount: 8, serviceCount: 2 });
    };
  });

  it('starts with every ticket and shows the number of each tab', () => {
    const f = create();
    expect(asked[0].jobType).toBeUndefined();
    expect(tabs(f).map(t => t.querySelector('.tab-count')!.textContent)).toEqual(['8', '2', '10']);
    expect(tabs(f)[2].classList).toContain('active');
  });

  it('names every value of a ticket for the phone cards and gives its buttons text', () => {
    getComplaints = () => of({ items: [{ complaintId: 1, complaintNumber: 'TKT-0001', subject: 'Gas refill', customerName: 'Deepa Krishnan', productName: 'Split AC', warrantyStatus: 'Expired', priority: 'Low', statusName: 'New', statusColor: '#1b4a7a', isSLABreached: false, createdAt: '2026-12-09' }], totalCount: 1, totalPages: 1 });
    const row = (create().nativeElement as HTMLElement).querySelector('table.ticket-cards tbody tr')!;
    expect(Array.from(row.children).every(td => /\bc-/.test(td.className))).toBe(true);
    expect(row.querySelector('.c-customer')!.textContent).toContain('Deepa Krishnan');
    const labels = Array.from(row.querySelectorAll('.c-actions .ph')).map(e => e.textContent);
    expect(labels).toContain('View');
    expect(labels).toContain('Job card');
  });

  it('reads the tickets of the tab from its first page', () => {
    const f = create();
    f.componentInstance.filter.pageNumber = 3;
    tabs(f)[0].click();
    f.detectChanges();
    expect(asked.at(-1)).toMatchObject({ jobType: 'Installation', pageNumber: 1 });
    expect((f.nativeElement as HTMLElement).textContent).toContain('Installation Tickets');
  });

  it('says why a tab could not be read', () => {
    const f = create();
    getComplaints = null;
    (TestBed.inject(ApiService) as any).getComplaints = () => throwError(() => ({ error: { message: 'Run 34_Ticket_Job_Type.sql' } }));
    tabs(f)[1].click();
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).toContain('Run 34_Ticket_Job_Type.sql');
  });

  describe('Close from the list', () => {
    const row = (id: number, statusName: string) => ({ complaintId: id, complaintNumber: 'TKT-00' + id, subject: 'AC not cooling', customerName: 'Rahul Nair', statusName, statusColor: '#059669', priority: 'Medium' });
    const withRows = (...rows: any[]) => {
      getComplaints = (filter: any) => { asked.push({ ...filter }); return of({ items: rows, totalCount: rows.length, totalPages: 1, pageNumber: 1, pageSize: 20 }); };
    };
    const closeButtons = (f: any) => Array.from((f.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.close-btn'));

    it('closes only a ticket whose work is completed', () => {
      expect(canCloseTicket('WorkCompleted')).toBe(true);
      expect(canCloseTicket(' pendingconfirmation ')).toBe(true);
      for (const s of ['New', 'Assigned', 'InProgress', 'OnHold', 'Closed', 'Cancelled', '', null]) expect(canCloseTicket(s)).toBe(false);
    });

    it('shows Close on work-completed rows only, asks first, then closes with the remark and reloads', () => {
      withRows(row(1, 'InProgress'), row(2, 'WorkCompleted'), row(3, 'Closed'));
      const f = create();
      expect(closeButtons(f).length).toBe(1);
      closeButtons(f)[0].click();
      f.detectChanges();
      const el = f.nativeElement as HTMLElement;
      expect(el.querySelector('.close-box h2')!.textContent).toContain('TKT-002');
      expect(closed).toEqual([]);                       // nothing until confirmed
      f.componentInstance.closing()!.remark = 'Customer confirmed by phone';
      const reads = asked.length;
      (el.querySelector('.close-actions .fx-btn-navy') as HTMLButtonElement).click();
      f.detectChanges();
      expect(closed).toEqual([{ id: 2, reason: 'Customer confirmed by phone' }]);
      expect(el.querySelector('.close-box')).toBeNull();
      expect(asked.length).toBe(reads + 1);             // the list is read again
    });

    it('keeps the box open and says why when the server refuses', () => {
      withRows(row(2, 'WorkCompleted'));
      closeTicket = () => of({ success: false, message: 'This ticket is already closed.' });
      const f = create();
      closeButtons(f)[0].click();
      f.detectChanges();
      ((f.nativeElement as HTMLElement).querySelector('.close-actions .fx-btn-navy') as HTMLButtonElement).click();
      f.detectChanges();
      expect((f.nativeElement as HTMLElement).querySelector('.close-error')!.textContent).toContain('already closed');
    });

    it('Cancel closes the box without closing the ticket', () => {
      withRows(row(2, 'WorkCompleted'));
      const f = create();
      closeButtons(f)[0].click();
      f.detectChanges();
      ((f.nativeElement as HTMLElement).querySelector('.close-cancel') as HTMLButtonElement).click();
      f.detectChanges();
      expect((f.nativeElement as HTMLElement).querySelector('.close-box')).toBeNull();
      expect(closed).toEqual([]);
    });

    it('without the edit right the Close button does nothing', () => {
      canEdit = false;
      withRows(row(2, 'WorkCompleted'));
      const f = create();
      closeButtons(f)[0].click();
      f.detectChanges();
      expect((f.nativeElement as HTMLElement).querySelector('.close-box')).toBeNull();
    });
  });

  describe('Cancel from the list', () => {
    const row = (id: number, statusName: string) => ({ complaintId: id, complaintNumber: 'TKT-00' + id, subject: 'AC not cooling', customerName: 'Rahul Nair', statusName, statusColor: '#059669', priority: 'Medium' });
    const withRows = (...rows: any[]) => {
      getComplaints = (filter: any) => { asked.push({ ...filter }); return of({ items: rows, totalCount: rows.length, totalPages: 1, pageNumber: 1, pageSize: 20 }); };
    };
    const cancelButtons = (f: any) => Array.from((f.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.cancel-btn'));

    it('shows Cancel on open tickets only (not completed, closed or cancelled)', () => {
      withRows(row(1, 'New'), row(2, 'InProgress'), row(3, 'OnHold'), row(4, 'WorkCompleted'), row(5, 'Closed'), row(6, 'Cancelled'));
      expect(cancelButtons(create()).length).toBe(3);
    });

    it('asks the reason, cancels and reads the list again', () => {
      withRows(row(2, 'New'));
      const f = create();
      cancelButtons(f)[0].click();
      f.detectChanges();
      const el = f.nativeElement as HTMLElement;
      expect(el.querySelector('#ct-title')!.textContent).toContain('TKT-002');
      expect(cancelledTickets).toEqual([]);
      const ta = el.querySelector('#ct-reason') as HTMLTextAreaElement;
      ta.value = 'Duplicate ticket';
      ta.dispatchEvent(new Event('input'));
      f.detectChanges();
      const reads = asked.length;
      (el.querySelector('.ct-ok') as HTMLButtonElement).click();
      f.detectChanges();
      expect(cancelledTickets).toEqual([{ id: 2, reason: 'Duplicate ticket', yes: false }]);
      expect(el.querySelector('.ct-box')).toBeNull();
      expect(asked.length).toBe(reads + 1);
    });

    it('without the edit right the Cancel button does nothing', () => {
      canEdit = false;
      withRows(row(2, 'New'));
      const f = create();
      cancelButtons(f)[0].click();
      f.detectChanges();
      expect((f.nativeElement as HTMLElement).querySelector('.ct-box')).toBeNull();
    });
  });

  describe('the ticket window from the list', () => {
    it('can change the ticket with the edit right of Tickets, and is view-only without it', () => {
      expect(create().componentInstance.canEditTickets()).toBe(true);
      canEdit = false;
      expect(create().componentInstance.canEditTickets()).toBe(false);
    });

    it('Assign or Reassign in the window opens the Assign screen with the ticket chosen', async () => {
      const f = create();
      const router = TestBed.inject(Router);
      const went: any[] = [];
      (router as any).navigate = (cmds: any[], extras: any) => { went.push({ cmds, extras }); return Promise.resolve(true); };
      f.componentInstance.openComplaintDetails(7);
      f.componentInstance.assignFromPopup({ complaintId: 7, complaintNumber: 'TKT-007' });
      expect(went[0]).toEqual({ cmds: ['/complaints/assign'], extras: { queryParams: { complaintId: 7, complaintNumber: 'TKT-007' } } });
      expect(f.componentInstance.showDetailPopup()).toBe(false);
    });

    it('Unassign asks for a reason, takes the technician off, puts the ticket on hold and reads the list again', () => {
      const f = create();
      f.componentInstance.selectedComplaintId.set(7);   // the ticket whose window asked
      f.componentInstance.askUnassign({ AssignmentId: 31, TechnicianName: 'Anil Kumar', complaintNumber: 'TKT-007' });
      f.detectChanges();
      const el = f.nativeElement as HTMLElement;
      expect(el.querySelector('#unassign-title')!.textContent).toContain('Anil Kumar');
      expect(unassigned).toEqual([]);
      f.componentInstance.unassigning()!.reason = 'Technician on leave';
      const reads = asked.length;
      (el.querySelector('.unassign-ok') as HTMLButtonElement).click();
      f.detectChanges();
      expect(unassigned).toEqual([{ assignmentId: 31, reason: 'Technician on leave' }]);
      expect(held).toEqual([{ id: 7, r: 'Technician on leave' }]);
      expect(asked.length).toBe(reads + 1);
      expect(el.querySelector('#unassign-title')).toBeNull();
    });

    it('a refused unassign keeps the box open with the reason', () => {
      unassign = () => of({ success: false, message: 'The assignment is already completed' });
      const f = create();
      f.componentInstance.askUnassign({ assignmentId: 31, technicianName: 'Anil Kumar' });
      f.detectChanges();
      ((f.nativeElement as HTMLElement).querySelector('.unassign-ok') as HTMLButtonElement).click();
      f.detectChanges();
      expect((f.nativeElement as HTMLElement).querySelector('.close-error')!.textContent).toContain('already completed');
      expect(held).toEqual([]);
    });
  });
});
