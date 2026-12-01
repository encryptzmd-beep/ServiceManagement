import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { ApiService } from '../../Services/API/api-service';
import { ComplaintListComponent } from './complaint-list-component';

describe('ComplaintListComponent (Tickets)', () => {
  let asked: any[];
  let getComplaints: any;

  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [ComplaintListComponent],
      providers: [provideRouter([]), { provide: ApiService, useValue: { getComplaintStatuses: () => of([]), getComplaints } }],
    });
    const f = TestBed.createComponent(ComplaintListComponent);
    f.detectChanges();
    return f;
  };
  const tabs = (f: any) => Array.from((f.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.tab'));

  beforeEach(() => {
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
});
