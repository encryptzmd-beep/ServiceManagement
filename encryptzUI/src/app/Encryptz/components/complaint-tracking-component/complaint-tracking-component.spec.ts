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
        getMyComplaints: () => of({ success: true, data: { items: [item(6), item(7)], totalCount: 2, openCount: 2, closedCount: 0 } }),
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

/** All complaints of the customer, ten at a time, with the counts of all of them. */
describe('ComplaintTrackingComponent: list and counts', () => {
  let fixture: ComponentFixture<ComplaintTrackingComponent>;
  let asked: { page: number; size: number; answer: Subject<any> }[];
  const item = (id: number, more = {}) => ({ complaintId: id, complaintNumber: `CMP-${id}`, subject: 'Remote not working', priority: 'Low', statusName: 'New', createdAt: '2026-12-07T19:29:09', ...more });
  /** Complaints from..to, the newest (highest) first. */
  const items = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => item(from - i));
  const page = (list: any[], totalCount = 23, openCount = 6, closedCount = 16) => ({ success: true, data: { items: list, totalCount, openCount, closedCount } });

  const el = () => fixture.nativeElement as HTMLElement;
  const text = (s: string) => (el().querySelector(s)?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const cards = () => el().querySelectorAll('.complaint-card').length;
  const counts = () => Array.from(el().querySelectorAll('.fx-stat-val')).map(e => e.textContent!.trim());
  const click = (s: string) => { el().querySelector<HTMLButtonElement>(s)!.click(); fixture.detectChanges(); };
  const answer = (i: number, value: any) => { asked[i].answer.next(value); fixture.detectChanges(); };
  const fail = (i: number) => { asked[i].answer.error(new Error('offline')); fixture.detectChanges(); };

  beforeEach(async () => {
    asked = [];
    await TestBed.configureTestingModule({
      imports: [ComplaintTrackingComponent],
      providers: [provideRouter([]), { provide: ApiService, useValue: {
        getMyComplaints: (_: number | undefined, p: number, size: number) => { const a = { page: p, size, answer: new Subject<any>() }; asked.push(a); return a.answer; },
        getComplaintDetail: () => of({ success: true, data: { timeline: [], technicians: [] } }),
        confirmMyComplaintClosure: () => of({ success: true }),
      } }],
    }).compileComponents();
    fixture = TestBed.createComponent(ComplaintTrackingComponent);
    fixture.detectChanges();
  });

  it('counts all complaints and shows the rest ten by ten', () => {
    expect(text('.list-note')).toBe('Loading your complaints…');
    expect(el().querySelector('.empty-state')).toBeNull();
    answer(0, page(items(23, 14)));
    expect(counts()).toEqual(['23', '6', '16']);
    expect(text('.more span')).toBe('Showing 10 of 23');
    click('.timeline-toggle');
    click('.more-btn');
    expect(text('.more-btn')).toBe('Loading…');
    answer(1, page(items(13, 4)));
    expect(text('.more span')).toBe('Showing 20 of 23');
    expect(el().querySelectorAll('.timeline').length).toBe(1);        // an opened timeline stays open
    click('.more-btn');
    answer(2, page(items(3, 1)));
    expect(cards()).toBe(23);
    expect(text('.more')).toBe('Showing 23 of 23');
    expect(asked.map(a => [a.page, a.size])).toEqual([[1, 10], [2, 10], [3, 10]]);
  });

  it('shows a complaint once when a new one moved the pages', () => {
    answer(0, page(items(12, 3), 12, 12, 0));
    click('.more-btn');
    answer(1, page([item(3), item(2), item(1)], 13, 13, 0));
    expect(cards()).toBe(12);
    expect(counts()[0]).toBe('13');
    click('.more-btn');
    answer(2, page([item(3), item(2), item(1)], 13, 13, 0));          // the new one is on top: read from the top
    expect([asked[3].page, asked[3].size]).toEqual([1, 20]);
    answer(3, page(items(13, 1), 13, 13, 0));
    expect(text('.more')).toBe('Showing 13 of 13');
  });

  it('keeps the list when the next ones cannot be read, and Try again reads them', () => {
    answer(0, page(items(23, 14)));
    click('.more-btn');
    fail(1);
    expect(cards()).toBe(10);
    expect(text('.more')).toContain('The next complaints could not be loaded.');
    click('.more .tl-retry');
    answer(2, page(items(13, 4)));
    expect(cards()).toBe(20);
  });

  it('does not say "No Complaints Yet" when the list could not be read', () => {
    fail(0);
    expect(text('.list-error')).toContain('Your complaints could not be loaded.');
    expect(el().querySelector('.empty-state')).toBeNull();
    click('.list-error .tl-retry');
    answer(1, { success: false, data: null });
    expect(text('.list-error')).toContain('could not be loaded');
    click('.list-error .tl-retry');
    answer(2, page([], 0, 0, 0));
    expect(el().querySelector('.list-error')).toBeNull();
    expect(text('.empty-state')).toContain('No Complaints Yet');
  });

  it('Confirm & Close reads as many as were shown, and says when it was confirmed', () => {
    const done = item(23, { statusName: 'WorkCompleted', isCustomerConfirmed: true });   // confirmed once, opened again
    answer(0, page([done, ...items(22, 14)]));
    expect(el().querySelector('.confirmed-bar')).toBeNull();
    click('.more-btn');
    answer(1, page(items(13, 4)));
    click('.btn-confirm');
    expect([asked[2].page, asked[2].size]).toEqual([1, 20]);
    answer(2, page([item(23, { statusName: 'Closed', isCustomerConfirmed: true, closedAt: '2026-12-30T10:00:00' }), ...items(22, 4)], 23, 5, 17));
    expect(counts()).toEqual(['23', '5', '17']);
    expect(text('.confirmed-bar')).toContain('You confirmed closure on 30 Dec 2026');
  });

  it('shows what the complaint is about, and no SLA', () => {
    answer(0, page([item(1, { description: 'It does not switch on.', serialNumber: 'SN-1001', natureOfJob: 'Repair', warrantyStatus: 'In Warranty', isSLABreached: true })], 1, 1, 0));
    const card = text('.complaint-card');
    for (const t of ['It does not switch on.', 'SN-1001', 'Repair', 'In Warranty']) expect(card).toContain(t);
    expect(el().textContent).not.toContain('SLA');
  });
});
