import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PlatformConsoleApi, SupportHistoryItem, SupportTicketDetail } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformSupportTicketComponent } from './platform-support-ticket';
import { historyLine, matchAssignees } from './support-helpers';

const h = (o: Partial<SupportHistoryItem>): SupportHistoryItem => ({
  kind: 'Raised', at: '2026-12-12T10:51:00', actorName: 'Platform Administrator', fromValue: null, toValue: null,
  fromName: null, toName: null, note: null, files: 0, ...o,
});

describe('support ticket history in words', () => {
  it('says each kind of event plainly', () => {
    expect(historyLine(h({ kind: 'Raised', actorName: 'Anjali Menon', toValue: 'Operations', files: 1 })).text).toBe('raised the ticket (Operations, 1 screenshot)');
    expect(historyLine(h({ kind: 'Status', fromValue: 'Open', toValue: 'WaitingOnCustomer', note: 'reply sent' })).text)
      .toBe('changed the status: Open → Waiting on customer (reply sent)');
    expect(historyLine(h({ kind: 'Priority', fromValue: 'High', toValue: 'Urgent' })).tone).toBe('red');
    expect(historyLine(h({ kind: 'AutoClosed', actorName: null })).who).toBe('Closed automatically');
    expect(historyLine(h({ kind: 'Reopened', actorName: 'Anjali Menon', fromValue: 'Resolved' })).text).toContain('Open again (was Resolved)');
  });

  it('tells who handed the ticket to whom, with the note', () => {
    const handed = historyLine(h({ kind: 'Assigned', fromValue: '1', toValue: '2', fromName: 'Rahul Varma', toName: 'Sneha Nair', note: 'You handled the last one.' }));
    expect(handed.text).toBe('handed it from Rahul Varma to Sneha Nair');
    expect(handed.note).toBe('You handled the last one.');
    expect(historyLine(h({ kind: 'Assigned', toValue: '2', toName: 'Sneha Nair' })).text).toBe('assigned it to Sneha Nair');
    expect(historyLine(h({ kind: 'Assigned', toValue: '1', toName: 'Platform Administrator' })).text).toBe('took it');
    expect(historyLine(h({ kind: 'Assigned', fromValue: '2', fromName: 'Sneha Nair' })).text).toBe('put it back in the queue (was Sneha Nair)');
    const byReply = historyLine(h({ kind: 'Assigned', toValue: '1', toName: 'Platform Administrator', note: 'took it by replying' }));
    expect([byReply.text, byReply.note]).toEqual(['took it by replying', null]);
  });
});

describe('hand-over search', () => {
  const people = [
    { fullName: 'Platform Administrator', email: 'admin@example.invalid', role: 'Administrator' },
    { fullName: 'Sneha Nair', email: 'sneha.nair@example.invalid', role: 'Support' },
  ];
  it('matches every word in the name, e-mail or role', () => {
    expect(matchAssignees(people, '').length).toBe(2);
    expect(matchAssignees(people, ' SNE ').map(p => p.fullName)).toEqual(['Sneha Nair']);
    expect(matchAssignees(people, 'admin@').map(p => p.fullName)).toEqual(['Platform Administrator']);
    expect(matchAssignees(people, 'support nair').length).toBe(1);
    expect(matchAssignees(people, 'zzz')).toEqual([]);
  });
});

describe('platform support ticket page', () => {
  const ticket = (o: Partial<SupportTicketDetail> = {}): SupportTicketDetail => ({
    ticketId: 1, ticketNo: 'SUP-000001', subject: 'Invoice print comes out blank', status: 'Open', priority: 'Urgent',
    moduleId: 1, moduleName: 'Operations', companyId: 5, companyName: 'Arjun Electricals', companyCode: 'DEMOOV2',
    raisedByName: 'Anjali Menon', raisedByEmail: 'anjali.menon@example.invalid', assignedTo: 2, assignedToName: 'Rahul Varma',
    createdAt: '2026-12-12T10:51:00', updatedAt: '2026-12-12T11:24:00', resolvedAt: null, closedAt: null,
    messages: [
      { messageId: 1, authorKind: 'Customer', isInternal: false, createdAt: '2026-12-12T10:51:00', body: 'The page comes out blank.', authorName: 'Anjali Menon' },
      { messageId: 2, authorKind: 'Platform', isInternal: true, createdAt: '2026-12-12T11:20:00', body: 'Printer setting.', authorName: 'Rahul Varma' },
      { messageId: 3, authorKind: 'Platform', isInternal: false, createdAt: '2026-12-12T11:24:00', body: 'Please tick Background graphics.', authorName: 'Rahul Varma' },
    ],
    files: [], ...o,
  });

  async function open(t: SupportTicketDetail) {
    const calls: { name: string; body: unknown }[] = [];
    const history: SupportHistoryItem[] = [
      h({ kind: 'Assigned', at: '2026-12-12T11:05:00', toValue: '2', toName: 'Rahul Varma', note: 'Printing issue.' }),
      h({ kind: 'Raised', actorName: 'Anjali Menon', toValue: 'Operations' }),
    ];
    const ok = { success: true, data: 1, message: 'Saved.' };
    const api = {
      supportTicket: () => of({ success: true, data: t, message: '' }),
      supportHistory: () => of({ success: true, data: history, message: '' }),
      supportAssignees: () => of({ success: true, data: [
        { platformUserId: 1, fullName: 'Platform Administrator', role: 'Administrator', openTickets: 2 },
        { platformUserId: 2, fullName: 'Rahul Varma', role: 'Support', openTickets: 4 },
        { platformUserId: 3, fullName: 'Sneha Nair', role: 'Support', openTickets: 1 },
      ], message: '' }),
      supportFile: () => of(new Blob()),
      supportUpdate: (_: number, body: unknown) => { calls.push({ name: 'update', body }); return of(ok); },
      supportAssign: (_: number, body: unknown) => { calls.push({ name: 'assign', body }); return of(ok); },
      supportReply: () => of(ok),
    };
    const session = { me: () => ({ platformUserId: 1, isAdmin: true, permissions: [] }), has: () => false };
    TestBed.configureTestingModule({
      imports: [PlatformSupportTicketComponent],
      providers: [
        provideRouter([]),
        { provide: PlatformConsoleApi, useValue: api },
        { provide: PlatformSessionService, useValue: session },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '1' }) } } },
      ],
    });
    const fixture = TestBed.createComponent(PlatformSupportTicketComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, calls };
  }

  it('shows the conversation as bubbles with the hand-over between them, and who has it', async () => {
    const { el } = await open(ticket());
    expect(el.querySelectorAll('li.st-msg').length).toBe(3);
    expect(el.querySelector('li.st-msg.st-cust')?.textContent).toContain('The page comes out blank.');
    expect(el.querySelector('li.st-msg.st-note')?.textContent).toContain('internal note');
    expect(el.querySelector('li.st-msg.st-team')?.textContent).toContain('reply');
    const sys = el.querySelector('.st-sys')?.textContent ?? '';
    expect(sys).toContain('assigned it to Rahul Varma');
    expect(sys).toContain('Printing issue.');
    expect(el.querySelector('.st-holder')?.textContent).toContain('Rahul Varma');
    expect(el.querySelector('.st-holder')?.textContent).toContain('4 open tickets');
  });

  it('shows the history timeline on its tab', async () => {
    const { fixture, el } = await open(ticket());
    (el.querySelectorAll('.st-views button')[1] as HTMLButtonElement).click();
    fixture.detectChanges();
    const lines = [...el.querySelectorAll('.st-tl li')].map(l => l.textContent?.replace(/\s+/g, ' ') ?? '');
    expect(lines.length).toBe(2);
    expect(lines[0]).toContain('assigned it to Rahul Varma: “Printing issue.”');
    expect(lines[1]).toContain('Anjali Menon raised the ticket (Operations)');
  });

  it('saves a priority or status change at once, keeping who has it', async () => {
    const { fixture, el, calls } = await open(ticket());
    const high = [...el.querySelectorAll<HTMLButtonElement>('.st-seg button')].find(b => b.textContent?.trim() === 'High')!;
    high.click();
    fixture.detectChanges();
    expect(calls[0]).toEqual({ name: 'update', body: { status: 'Open', priority: 'High', assignedTo: 2 } });
    [...el.querySelectorAll<HTMLButtonElement>('.st-acts button')].find(b => b.textContent?.includes('Mark resolved'))!.click();
    expect(calls[1]).toEqual({ name: 'update', body: { status: 'Resolved', priority: 'Urgent', assignedTo: 2 } });
  });

  it('hands the ticket to another person with a note, or takes it', async () => {
    const { fixture, el, calls } = await open(ticket());
    const c = fixture.componentInstance;
    c.openAssign();
    fixture.detectChanges();
    expect([...el.querySelectorAll('.st-person')].map(p => p.textContent?.replace(/\s+/g, ' ').trim()))
      .toEqual(expect.arrayContaining([expect.stringContaining('Sneha Nair'), expect.stringContaining('Nobody')]));
    expect(el.querySelector('.st-person.on')?.textContent).toContain('has it now');
    c.assignSearch.set('sneha');
    fixture.detectChanges();
    expect([...el.querySelectorAll('.st-person strong')].map(s => s.textContent)).toEqual(['Sneha Nair', 'Nobody']);
    c.assignSearch.set('zzz');
    fixture.detectChanges();
    expect(el.querySelector('.st-none-match')?.textContent).toContain('No platform user matches “zzz”');
    expect(el.querySelector('.st-person strong')?.textContent).toBe('Nobody');
    c.assignPick = 3; c.assignNote = '  On leave tomorrow.  ';
    c.confirmAssign();
    expect(calls.at(-1)).toEqual({ name: 'assign', body: { assignedTo: 3, note: 'On leave tomorrow.' } });
    c.takeIt();
    expect(calls.at(-1)).toEqual({ name: 'assign', body: { assignedTo: 1, note: null } });
  });

  it('offers only a note on a closed ticket', async () => {
    const { fixture, el } = await open(ticket({ status: 'Closed' }));
    expect(fixture.componentInstance.kind).toBe('note');
    expect(el.querySelector('.st-closed')).not.toBeNull();
    expect([...el.querySelectorAll('.st-acts button')].some(b => b.textContent?.includes('Mark resolved'))).toBe(false);
  });
});
