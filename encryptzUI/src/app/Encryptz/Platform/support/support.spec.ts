import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { CompanySupportComponent } from '../../components/company-support-component/company-support-component';
import { CompanySupportApi, SupportTicketRow, supportFilesProblem, supportStatusText } from '../../Services/company-support-service';
import { sinceText, supportStatusLabel } from './support-helpers';

function file(name: string, type: string, size: number): File {
  return new File([new Uint8Array(size)], name, { type });
}

describe('support tickets', () => {
  it('takes up to three PNG or JPEG screenshots of up to 2 MB', () => {
    expect(supportFilesProblem([file('a.png', 'image/png', 10), file('b.jpg', 'image/jpeg', 10)])).toBe('');
    expect(supportFilesProblem([1, 2, 3, 4].map(i => file(`${i}.png`, 'image/png', 10)))).toContain('up to 3');
    expect(supportFilesProblem([file('a.png', 'image/png', 2 * 1024 * 1024 + 1)])).toContain('2 MB');
    expect(supportFilesProblem([file('a.svg', 'image/svg+xml', 10)])).toContain('PNG or JPEG');
    expect(supportFilesProblem([file('a.png', 'image/png', 0)])).toContain('empty');
  });

  it('says the statuses in plain words for each side', () => {
    expect(supportStatusText('WaitingOnCustomer')).toBe('Waiting on you');
    expect(supportStatusLabel('WaitingOnCustomer')).toBe('Waiting on customer');
    expect(supportStatusLabel('Resolved')).toBe('Resolved');
  });

  it('says how long ago, in India time', () => {
    const now = new Date('2026-12-08T06:30:00Z');            // 12:00 in India
    expect(sinceText('2026-12-08T11:45:00', now)).toBe('15 min ago');
    expect(sinceText('2026-12-08T07:00:00', now)).toBe('5 h ago');
    expect(sinceText('2026-12-05T12:00:00', now)).toBe('3 d ago');
    expect(sinceText(null, now)).toBe('');
  });

  it('lists the company requests and marks a new reply', async () => {
    const rows: SupportTicketRow[] = [
      { ticketId: 7, ticketNo: 'SUP-000007', subject: 'Invoice print is blank', status: 'WaitingOnCustomer', moduleName: 'Sales',
        createdAt: '2026-12-08T10:00:00', updatedAt: '2026-12-08T11:00:00', customerUnread: true, raisedByName: 'Divya Nair', isMine: true },
    ];
    const api = {
      products: () => of({ success: true, data: [], message: '' }),
      mine: () => of({ success: true, data: rows, message: '' }),
    };
    TestBed.configureTestingModule({
      imports: [CompanySupportComponent],
      providers: [provideRouter([]), { provide: CompanySupportApi, useValue: api }],
    });
    const fixture = TestBed.createComponent(CompanySupportComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Invoice print is blank');
    expect(el.textContent).toContain('Waiting on you');
    expect(el.querySelector('.sp-unread')).not.toBeNull();
  });
});
