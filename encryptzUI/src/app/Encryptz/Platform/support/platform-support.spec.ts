import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PlatformConsoleApi, SupportQueue, SupportQueueRow } from '../platform-api';
import { PlatformSupportComponent } from './platform-support';
import { nameInitials, queueTiles } from './support-helpers';

const row = (o: Partial<SupportQueueRow>): SupportQueueRow => ({
  ticketId: 1, ticketNo: 'SUP-000001', subject: 'Invoice print comes out blank', status: 'Open', priority: 'Normal',
  moduleName: 'Operations', companyId: 5, companyName: 'Arjun Electricals', companyCode: 'DEMOOV2', raisedByName: 'Anjali Menon',
  assignedTo: null, assignedToName: null, createdAt: '2026-12-12T10:00:00', updatedAt: '2026-12-12T10:00:00',
  platformUnread: false, lastCustomerAt: null, ...o,
});

describe('platform support queue', () => {
  it('makes initials of up to two words', () => {
    expect(nameInitials('Platform Administrator')).toBe('PA');
    expect(nameInitials('  meera  ')).toBe('M');
    expect(nameInitials('Anjali K Menon')).toBe('AK');
    expect(nameInitials(null)).toBe('');
  });

  it('counts the four figures and marks nobody\'s red only when there are some', () => {
    const t = queueTiles({ open: 4, waitingOnCustomer: 1, unassigned: 3, mine: 2 });
    expect(t.map(x => [x.key, x.value])).toEqual([['Active', 5], ['Me', 2], ['None', 3], ['WaitingOnCustomer', 1]]);
    expect(t[2].tone).toBe('red');
    expect(queueTiles({ open: 0, waitingOnCustomer: 0, unassigned: 0, mine: 0 })[2].tone).toBe('navy');
    expect(queueTiles(null).every(x => x.value === 0)).toBe(true);
  });

  async function open(rows: SupportQueueRow[]) {
    const calls: { status: string; assigned: string; search: string }[] = [];
    const data: SupportQueue = { rows, counts: { open: 4, waitingOnCustomer: 1, resolved: 2, unassigned: 3, mine: 2 } };
    const api = { supportQueue: (q: { status: string; assigned: string; search: string }) => { calls.push(q); return of({ success: true, data, message: '' }); } };
    TestBed.configureTestingModule({
      imports: [PlatformSupportComponent],
      providers: [provideRouter([]), { provide: PlatformConsoleApi, useValue: api }],
    });
    const fixture = TestBed.createComponent(PlatformSupportComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, calls };
  }

  it('shows each ticket with its priority edge, unread dot and who has it', async () => {
    const { el } = await open([
      row({ ticketId: 1, priority: 'Urgent', platformUnread: true }),
      row({ ticketId: 2, subject: 'How to add a second branch', status: 'WaitingOnCustomer', assignedTo: 9, assignedToName: 'Platform Administrator' }),
    ]);
    const trs = el.querySelectorAll('a.su-tr');
    expect(trs.length).toBe(2);
    expect(trs[0].getAttribute('data-p')).toBe('Urgent');
    expect(trs[0].querySelector('.su-dot')).not.toBeNull();
    expect(trs[0].querySelector('.su-none')?.textContent).toContain('Unassigned');
    expect(trs[1].querySelector('.su-av')?.textContent).toBe('PA');
    expect(trs[1].textContent).toContain('Waiting on customer');
    expect(el.querySelector('.su-foot')?.textContent).toContain('2 tickets');
    expect([...el.querySelectorAll('.su-fig b')].map(b => b.textContent)).toEqual(['5', '2', '3', '1']);
  });

  it('a figure picks its tab and filter', async () => {
    const { fixture, el, calls } = await open([row({})]);
    (el.querySelectorAll('.su-fig')[2] as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(calls.at(-1)).toEqual(expect.objectContaining({ status: 'Active', assigned: 'None' }));
    expect(el.querySelectorAll('.su-fig')[2].classList.contains('on')).toBe(true);
    expect(el.querySelector('.su-seg .on')?.textContent).toContain("Nobody's");

    (el.querySelectorAll('.su-fig')[3] as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(calls.at(-1)).toEqual(expect.objectContaining({ status: 'WaitingOnCustomer', assigned: 'All' }));
    expect(el.querySelector('.su-tabs .on')?.textContent).toContain('Waiting on customer');
  });

  it('says so when there is no ticket', async () => {
    const { el } = await open([]);
    expect(el.querySelector('.su-empty')?.textContent).toContain('No ticket here.');
    expect(el.querySelector('.su-table')).toBeNull();
  });
});
