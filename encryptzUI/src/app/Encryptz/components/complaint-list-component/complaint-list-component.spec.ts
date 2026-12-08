import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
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

  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [ComplaintListComponent],
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: { getComplaintStatuses: () => of([]), getComplaints, closeTicket: (id: number, reason?: string) => closeTicket(id, reason) } },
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
});
