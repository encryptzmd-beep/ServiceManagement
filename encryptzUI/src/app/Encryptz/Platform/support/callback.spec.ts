import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { CompanySupportComponent } from '../../components/company-support-component/company-support-component';
import { CompanySupportAccessApi, CompanySupportApi, SupportTicketRow, callbackWhenShort, callbackWhenText, tidyPhone } from '../../Services/company-support-service';
import { channelText, historyLine } from './support-helpers';
import { newTicketMissing } from './new-ticket/support-new-ticket';

// Call backs and tickets written down for a client (MainDB 78).
describe('support call backs and tickets for a client', () => {
  it('tidies a phone number and refuses what is not one', () => {
    expect(tidyPhone(' +91 98470 12345 ')).toBe('+91 98470 12345');
    expect(tidyPhone('+91 (98470)-12345')).toBe('+91 98470 12345');
    expect(tidyPhone('9847012345')).toBe('9847012345');
    expect(tidyPhone('12345')).toBeNull();
    expect(tidyPhone('call me')).toBeNull();
    expect(tidyPhone('98470+12345')).toBeNull();
    expect(tidyPhone('')).toBeNull();
  });

  it('says the call back time in words', () => {
    expect(callbackWhenText('Asap')).toBe('as soon as possible');
    expect(callbackWhenText('Afternoon')).toBe('in the afternoon');
    expect(callbackWhenText(null)).toBe('as soon as possible');
    expect(callbackWhenShort('Asap')).toBe('ASAP');
    expect(callbackWhenShort('Evening')).toBe('Evening');
    expect(channelText('Email')).toBe('e-mail');
    expect(channelText(null)).toBe('phone');
  });

  it('asks for client, person, product, subject and message in that order', () => {
    const client = { companyId: 628, companyName: 'Arjun Electricals', companyCode: 'DEMOOV2', city: null, people: 1 };
    const full = { client, userId: 141, moduleId: 1, subject: 'Invoice print', body: 'Blank page' };
    expect(newTicketMissing(full)).toBe('');
    expect(newTicketMissing({ ...full, client: null })).toBe('Pick the client.');
    expect(newTicketMissing({ ...full, userId: null })).toBe('Pick the person the ticket is for.');
    expect(newTicketMissing({ ...full, moduleId: null })).toBe('Pick the product the problem is in.');
    expect(newTicketMissing({ ...full, subject: 'ab' })).toBe('Write a short subject.');
    expect(newTicketMissing({ ...full, body: ' ' })).toBe('Write what the client said.');
  });

  it('shows in the history who wrote a ticket down, a call back and the call', () => {
    const base = { actorName: 'Vishnu Prasad', fromValue: null, toValue: 'Sales', fromName: null, toName: null, note: null, files: 0 };
    const noted = historyLine({ ...base, kind: 'Raised', fromName: 'Sneha Nair', fromValue: 'WhatsApp' });
    expect(noted.who).toBe('Sneha Nair');
    expect(noted.text).toBe('wrote it down for Vishnu Prasad (by WhatsApp) (Sales)');
    const asked = historyLine({ ...base, kind: 'Raised', note: 'Call back on +91 90000 00021, in the afternoon' });
    expect(asked.text).toBe('asked for a call back (Sales)');
    expect(asked.note).toContain('+91 90000 00021');
    expect(historyLine({ ...base, kind: 'Raised' }).text).toBe('raised the ticket (Sales)');
    const called = historyLine({ ...base, kind: 'Called', actorName: 'Sneha Nair', toValue: '+91 90000 00021' });
    expect(called.text).toBe('called the client on +91 90000 00021');
    // the note of an assignment made while writing the ticket down is not shown as typed
    expect(historyLine({ ...base, kind: 'Assigned', toValue: '1006', toName: 'Sneha Nair', note: 'when the ticket was written down' }).note).toBeNull();
  });

  function setup(query: Record<string, string>, rows: SupportTicketRow[] = []) {
    const sent: unknown[] = [];
    const api = {
      products: () => of({ success: true, data: [{ moduleId: 1, moduleKey: 'SERVICE', moduleName: 'Operations' }, { moduleId: 11, moduleKey: 'SALES', moduleName: 'Sales' }], message: '' }),
      mine: () => of({ success: true, data: rows, message: '' }),
      callbackPhone: () => of({ success: true, data: '+91 90000 00021', message: '' }),
      callback: (b: unknown) => { sent.push(b); return of({ success: true, data: 12, message: 'We will call you.' }); },
      create: (...a: unknown[]) => { sent.push(a); return of({ success: true, data: 13, message: 'Sent.' }); },
    };
    const access = { get: () => of({ success: true, data: { current: null, canManage: false, grants: [], log: [] }, message: '' }) };
    TestBed.configureTestingModule({
      imports: [CompanySupportComponent],
      providers: [
        provideRouter([]),
        { provide: CompanySupportApi, useValue: api },
        { provide: CompanySupportAccessApi, useValue: access },
        { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap(query)) } },
      ],
    });
    const fixture = TestBed.createComponent(CompanySupportComponent);
    fixture.detectChanges();
    return { fixture, sent, el: fixture.nativeElement as HTMLElement };
  }

  it('offers both ways in on the Help list and tags a call back', async () => {
    const { fixture, el } = setup({}, [
      { ticketId: 12, ticketNo: 'SUP-000012', subject: 'GST rate', status: 'Open', moduleName: 'Sales', createdAt: '2026-12-13T10:00:00',
        updatedAt: '2026-12-13T10:00:00', customerUnread: false, raisedByName: 'Vishnu Prasad', isMine: true, kind: 'Callback', calledAt: null },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.textContent).toContain('New request');
    expect(el.textContent).toContain('Request a call back');
    expect(el.querySelector('.sp-cb')?.textContent).toContain('Call back');
  });

  it('starts the call back form with the mobile and needs a product', async () => {
    const { fixture, sent, el } = setup({ callback: '1' });
    await fixture.whenStable();
    fixture.detectChanges();
    const cmp = fixture.componentInstance;
    expect(el.textContent).toContain('Request a call back');
    expect(cmp.phone).toBe('+91 90000 00021');
    cmp.subject = 'GST rate on spare parts';
    cmp.requestCall();
    expect(cmp.error()).toBe('Pick the product.');
    expect(sent.length).toBe(0);
    cmp.moduleId = 11;
    cmp.when = 'Afternoon';
    cmp.requestCall();
    expect(sent[0]).toEqual({ moduleId: 11, subject: 'GST rate on spare parts', phone: '+91 90000 00021', when: 'Afternoon', note: '' });
  });

  it('needs a product for a written request too', async () => {
    const { fixture, sent } = setup({ new: '1' });
    await fixture.whenStable();
    const cmp = fixture.componentInstance;
    cmp.subject = 'Invoice print'; cmp.body = 'Blank page';
    cmp.send();
    expect(cmp.error()).toBe('Pick the product.');
    expect(sent.length).toBe(0);
  });
});
