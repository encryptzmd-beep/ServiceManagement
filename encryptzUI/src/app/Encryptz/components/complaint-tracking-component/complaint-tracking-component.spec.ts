import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';
import { ApiService } from '../../Services/API/api-service';
import { ComplaintTrackingComponent } from './complaint-tracking-component';

/** My Complaints of the customer portal: the Timeline of a complaint. */
describe('ComplaintTrackingComponent: Timeline', () => {
  let fixture: ComponentFixture<ComplaintTrackingComponent>;
  let answers: Subject<any>[];
  const item = (id: number) => ({ complaintId: id, complaintNumber: `CMP-2026-000${id}`, subject: 'Outdoor unit noise', priority: 'High', statusName: 'InProgress', createdAt: '2026-12-07T19:29:09' });
  const line = (id: number, statusName: string, more = {}) => ({ timelineId: id, statusName, statusColor: '#1b4a7a', actionAt: '2026-12-14T19:36:57', ...more });
  const detail = (timeline: any[], technicians: any[] = []) => ({ success: true, data: { serialNumber: 'SN-1001', timeline, technicians } });

  const el = () => fixture.nativeElement as HTMLElement;
  const toggles = () => Array.from(el().querySelectorAll<HTMLButtonElement>('.timeline-toggle'));
  const open = (i: number) => { toggles()[i].click(); fixture.detectChanges(); };
  const answer = (i: number, value: any) => { answers[i].next(value); fixture.detectChanges(); };
  const text = () => (el().querySelector('.timeline')?.textContent ?? '').replace(/\s+/g, ' ').trim();

  beforeEach(async () => {
    answers = [];
    await TestBed.configureTestingModule({
      imports: [ComplaintTrackingComponent],
      providers: [provideRouter([]), { provide: ApiService, useValue: {
        getMyComplaints: () => of({ data: { items: [item(6), item(7)] } }),
        getComplaintDetail: () => { const s = new Subject<any>(); answers.push(s); return s; },
      } }],
    }).compileComponents();
    fixture = TestBed.createComponent(ComplaintTrackingComponent);
    fixture.detectChanges();
  });

  it('is on every complaint before anything is read', () => {
    expect(toggles().map(b => b.textContent!.includes('Timeline'))).toEqual([true, true]);
    expect(answers.length).toBe(0);
  });

  it('shows the steps, the technician and the technicians of the complaint', () => {
    open(0);
    expect(text()).toBe('Loading the timeline…');
    answer(0, detail([line(-4, 'Work started', { technicianName: 'Sijo Kochi' }), line(3, 'OnHold'), line(0, 'Complaint registered')],
      [{ assignmentId: 1, technicianName: 'Sijo Kochi', assignmentRole: 'Primary', status: 'InProgress' }]));
    expect(Array.from(el().querySelectorAll('.tl-status')).map(e => e.textContent)).toEqual(['Work started', 'On Hold', 'Complaint registered']);
    expect(text()).toContain('Technician: Sijo Kochi');
    expect(el().querySelector('.tech-chip')!.textContent).toContain('In Progress');
    expect(toggles()[0].getAttribute('aria-expanded')).toBe('true');
    open(0);
    expect(el().querySelector('.timeline')).toBeNull();
    open(0);
    expect(answers.length).toBe(2);              // read again
  });

  it('says when there is nothing yet', () => {
    open(1);
    answer(0, detail([]));
    expect(text()).toBe('No updates yet.');
  });

  it('says when it could not be read, and Try again reads it', () => {
    open(0);
    answers[0].error(new Error('offline'));
    fixture.detectChanges();
    expect(text()).toContain('The timeline could not be loaded.');
    el().querySelector<HTMLButtonElement>('.tl-retry')!.click();
    fixture.detectChanges();
    answer(1, { success: false });
    expect(text()).toContain('could not be loaded');
    el().querySelector<HTMLButtonElement>('.tl-retry')!.click();
    answer(2, detail([line(0, 'Complaint registered')]));
    expect(text()).toContain('Complaint registered');
  });

  it('forgets the answer of a timeline that was closed', () => {
    open(0);
    open(0);
    answer(0, detail([line(0, 'Complaint registered')]));
    expect(el().querySelector('.timeline')).toBeNull();
  });
});
