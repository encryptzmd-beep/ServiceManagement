import { describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { ApiService } from '../../../Services/API/api-service';
import { CancelDespatchComponent } from './cancel-despatch';

const can = { success: true, message: '', data: { allowed: true, reasons: [] } };
const started = { success: false, message: 'DSP-0042 cannot be cancelled.', data: { allowed: false, reasons: ['The technician has started installation CMP-2026-0148.', 'Serial SN-10422 has another ticket: CMP-2026-0161.'] } };

// Cancel despatch: the question, the reason, and every reason it is refused
describe('cancel despatch', () => {
  function make(api: Record<string, unknown>, kind: 'sales' | 'service' = 'sales') {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [CancelDespatchComponent], providers: [{ provide: ApiService, useValue: api }] });
    const f = TestBed.createComponent(CancelDespatchComponent);
    f.componentRef.setInput('kind', kind);
    f.componentRef.setInput('despatchId', 42);
    f.componentRef.setInput('despatchNo', 'DSP-0042');
    f.componentRef.setInput('effects', [{ text: 'Bill SO-0057 goes back to ', strong: 'Billed', rest: ' and waits for despatch' }]);
    const done: string[] = [];
    f.componentInstance.cancelled.subscribe(m => done.push(m));
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const button = (t: string) => [...el.querySelectorAll('button')].find(b => b.textContent!.includes(t));
    return { f, el, done, button };
  }

  it('asks first, says what is taken back, and needs a reason', () => {
    const cancelDespatch = vi.fn();
    const t = make({ checkCancelDespatch: () => of(can), cancelDespatch });
    expect(t.el.querySelector('h3')!.textContent).toBe('Cancel despatch DSP-0042?');
    expect(t.el.querySelector('li')!.textContent).toBe('Bill SO-0057 goes back to Billed and waits for despatch');
    t.f.componentInstance.reason = '   ';
    t.button('Cancel despatch')!.click();
    t.f.detectChanges();
    expect(t.el.querySelector('.cd-err')!.textContent).toBe('Please enter the reason.');
    expect(cancelDespatch).not.toHaveBeenCalled();
  });

  it('cancels with the reason and passes the message on', () => {
    const cancelDespatch = vi.fn(() => of({ success: true, message: 'Despatch DSP-0042 cancelled.', data: can.data }));
    const t = make({ checkCancelDespatch: () => of(can), cancelDespatch });
    t.f.componentInstance.reason = ' Wrong serial numbers entered ';
    t.button('Cancel despatch')!.click();
    expect(cancelDespatch).toHaveBeenCalledWith(42, 'Wrong serial numbers entered');
    expect(t.done).toEqual(['Despatch DSP-0042 cancelled.']);
  });

  it('refused: every reason, and nothing to press but Close', () => {
    const t = make({ checkCancelDespatch: () => of(started) });
    expect(t.el.querySelector('h3')!.textContent).toBe('DSP-0042 cannot be cancelled');
    expect([...t.el.querySelectorAll('.cd-err')].map(e => e.textContent)).toEqual(started.data.reasons);
    expect(t.el.querySelector('textarea')).toBeNull();
    expect(t.button('Cancel despatch')).toBeUndefined();
    expect(t.button('Close')).toBeTruthy();
  });

  it('the work starts while the window is open: the reasons replace the question', () => {
    const t = make({ checkCancelDespatch: () => of(can), cancelDespatch: () => throwError(() => ({ status: 400, error: started })) });
    t.f.componentInstance.reason = 'Wrong serial';
    t.button('Cancel despatch')!.click();
    t.f.detectChanges();
    expect(t.el.querySelectorAll('.cd-err').length).toBe(2);
    expect(t.done).toEqual([]);
  });

  it('no answer or no right: the message is shown, nothing is cancelled', () => {
    const t = make({ checkCancelDespatch: () => throwError(() => ({ status: 403, error: { success: false, message: 'You do not have permission for this action. Ask your administrator.' } })) });
    expect(t.el.querySelector('.cd-err')!.textContent).toContain('You do not have permission');
  });

  it('a spare or repaired part uses its own calls', () => {
    const cancelServiceDespatch = vi.fn(() => of(can));
    const t = make({ checkCancelServiceDespatch: () => of(can), cancelServiceDespatch }, 'service');
    t.f.componentInstance.reason = 'Given to the wrong technician';
    t.button('Cancel despatch')!.click();
    expect(cancelServiceDespatch).toHaveBeenCalledWith(42, 'Given to the wrong technician');
  });
});
