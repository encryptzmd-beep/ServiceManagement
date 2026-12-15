import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { ApiService } from '../../../Services/API/api-service';
import { CancelTicketDialog, workDoneText } from './cancel-ticket-dialog';

describe('CancelTicketDialog', () => {
  let check: any;
  let sent: any[];
  let answer: any;

  const base = { success: true, message: 'can be cancelled', workStarted: false, complaintNumber: 'CMP-2026-0016', subject: 'Outdoor unit noise', customerName: 'Anitha Varghese', visits: 0, photos: 0, parts: 0, payments: 0 };

  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [CancelTicketDialog],
      providers: [{
        provide: ApiService,
        useValue: {
          cancelTicketCheck: () => check,
          cancelTicket: (id: number, reason: string, yes: boolean) => { sent.push({ id, reason, yes }); return answer; },
        },
      }],
    });
    const f = TestBed.createComponent(CancelTicketDialog);
    f.componentRef.setInput('complaintId', 16);
    f.detectChanges();
    return f;
  };
  const el = (f: any) => f.nativeElement as HTMLElement;
  const type = (f: any, text: string) => {
    const ta = el(f).querySelector('#ct-reason') as HTMLTextAreaElement;
    ta.value = text;
    ta.dispatchEvent(new Event('input'));
    f.detectChanges();
  };
  const ok = (f: any) => el(f).querySelector('.ct-ok') as HTMLButtonElement;

  beforeEach(() => {
    sent = [];
    check = of(base);
    answer = of({ ...base, message: 'Ticket CMP-2026-0016 cancelled.' });
  });

  it('needs a reason before Cancel ticket works', () => {
    const f = create();
    expect(el(f).querySelector('.ct-note')!.textContent).toContain('not informed');
    expect(ok(f).disabled).toBe(true);
    type(f, '   ');
    expect(ok(f).disabled).toBe(true);
    type(f, 'Customer fixed it');
    expect(ok(f).disabled).toBe(false);
  });

  it('cancels with the reason and says which ticket', () => {
    const f = create();
    let done = '';
    f.componentInstance.cancelled.subscribe(n => done = n);
    type(f, 'Customer fixed it');
    ok(f).click();
    expect(sent).toEqual([{ id: 16, reason: 'Customer fixed it', yes: false }]);
    expect(done).toBe('CMP-2026-0016');
  });

  it('lists the work done and needs the tick when work has started', () => {
    check = of({ ...base, workStarted: true, technicians: 'Joseph Mathew (In Progress)', visits: 1, photos: 2, parts: 1, payments: 1 });
    const f = create();
    const warn = el(f).querySelector('.ct-warn')!.textContent!;
    expect(warn).toContain('Joseph Mathew (In Progress)');
    expect(warn).toContain('1 site visit, 2 photos, 1 part request, 1 payment');
    type(f, 'Customer replaced the unit');
    expect(ok(f).disabled).toBe(true);
    const box = el(f).querySelector('.ct-check input') as HTMLInputElement;
    box.click();
    f.detectChanges();
    expect(ok(f).disabled).toBe(false);
    ok(f).click();
    expect(sent).toEqual([{ id: 16, reason: 'Customer replaced the unit', yes: true }]);
  });

  it('a despatch ticket is refused, with no Cancel ticket button', () => {
    check = of({ ...base, success: false, despatchNo: 'DSP-20261214-0002', message: 'This installation ticket was made by despatch DSP-20261214-0002. Cancel the despatch instead, on the Despatches screen.' });
    const f = create();
    expect(el(f).querySelector('.ct-error')!.textContent).toContain('DSP-20261214-0002');
    expect(el(f).querySelector('.ct-ok')).toBeNull();
    expect(el(f).querySelector('#ct-reason')).toBeNull();
  });

  it('keeps the box open and says why when the server refuses the cancel', () => {
    answer = of({ ...base, success: false, message: 'Ticket CMP-2026-0016 is closed and cannot be cancelled.' });
    const f = create();
    let done = false;
    f.componentInstance.cancelled.subscribe(() => done = true);
    type(f, 'Duplicate');
    ok(f).click();
    f.detectChanges();
    expect(done).toBe(false);
    expect(el(f).querySelector('.ct-error')!.textContent).toContain('cannot be cancelled');
  });

  it('says so when the check fails', () => {
    check = throwError(() => ({ status: 403 }));
    const f = create();
    expect(el(f).querySelector('.ct-error')!.textContent).toContain('You cannot cancel tickets.');
  });

  it('Back closes without cancelling', () => {
    const f = create();
    let gone = false;
    f.componentInstance.dismissed.subscribe(() => gone = true);
    (el(f).querySelector('.ct-back') as HTMLButtonElement).click();
    expect(gone).toBe(true);
    expect(sent).toEqual([]);
  });

  it('puts the work in words', () => {
    expect(workDoneText({ visits: 0, photos: 0, parts: 0, payments: 0 })).toBe('');
    expect(workDoneText({ visits: 2, photos: 1, parts: 0, payments: 3 })).toBe('2 site visits, 1 photo, 3 payments');
    expect(workDoneText(null)).toBe('');
  });
});
