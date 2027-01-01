import { TestBed } from '@angular/core/testing';
import { FinanceGstRateComponent } from './finance-gst-rate';
import { clearRate, keepRate, needsRate, rateNote, rateProblem, ratesText, takeRates } from './gst-rate';
import { GstRateLine } from '../../Models/PurchaseModels';

const RATES = [{ rate: 5, text: 'Sale value up to 2,500 a piece', isVerified: true }, { rate: 18, text: '', isVerified: false }];
const jacket = (x: Partial<GstRateLine> = {}): GstRateLine => ({ itemName: 'Knitted jacket', hsnCode: '6109', gstRate: null, gstRates: RATES, ...x });

describe('GST rate of a voucher line', () => {
  it('asks for the rate only when the HSN has more than one and none is taken', () => {
    expect(rateProblem(jacket(), 2)).toBe('Line 3: choose the GST rate of Knitted jacket (5% or 18%).');
    expect(rateProblem(jacket({ gstRate: 5 }), 2)).toBeNull();
    expect(needsRate({ gstRate: null, gstRates: [] })).toBe(false);
    expect(ratesText([...RATES, { rate: 40, text: '', isVerified: true }])).toBe('5%, 18% or 40%');
  });

  it('says where the rate came from', () => {
    expect(rateNote(jacket())).toBe('5% / 18%');
    expect(rateNote(jacket({ gstRate: 5, gstRateAuto: 5, gstRateAutoBy: 'item' }))).toBe('rate chosen on the item');
    expect(rateNote(jacket({ gstRate: 18, gstRateAuto: 18, gstRateAutoBy: 'value' }))).toBe('rate by the value of one');
    expect(rateNote(jacket({ gstRate: 18, gstRateChoice: 18, gstRateAuto: 5, gstRateAutoBy: 'item' }))).toBe('5% / 18%');
  });

  it('a saved line keeps its rate; one it takes by itself follows the item or the value again', () => {
    const l = jacket({ gstRate: 18 });
    keepRate(l);
    expect(l.gstRateChoice).toBe(18);
    takeRates(l, { gstRates: RATES, gstRateAuto: 5, gstRateAutoBy: 'item' });
    expect(l.gstRateChoice).toBe(18);
    const same = jacket({ gstRate: 5 });
    keepRate(same);
    takeRates(same, { gstRates: RATES, gstRateAuto: 5, gstRateAutoBy: 'value' });
    expect(same.gstRateChoice).toBeNull();
    const export01 = jacket({ gstRate: 0.1 });
    keepRate(export01);
    expect(export01.gstRateChoice).toBeNull();
    clearRate(l);
    expect(l).toEqual(expect.objectContaining({ gstRate: null, gstRateChoice: null, gstRates: [] }));
  });

  it('the box: amber Choose, the rates with their text and "not verified", keys choose and Esc closes only the list', () => {
    const f = TestBed.createComponent(FinanceGstRateComponent);
    f.componentRef.setInput('rates', RATES);
    f.componentRef.setInput('name', 'gst2');
    const got: number[] = [];
    f.componentInstance.chosen.subscribe(r => got.push(r));
    f.detectChanges();
    const el = f.nativeElement as HTMLElement, b = el.querySelector('button')!;
    expect(b.classList).toContain('need');
    expect(b.textContent).toContain('Choose');
    b.click(); f.detectChanges();
    expect(el.querySelectorAll('[role=option]').length).toBe(2);
    expect(el.textContent).toContain('Sale value up to 2,500 a piece');
    expect(el.querySelectorAll('.nv').length).toBe(1);
    const outer = vi.fn();
    el.addEventListener('keydown', outer);
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); f.detectChanges();
    expect(outer).not.toHaveBeenCalled();
    expect(el.querySelector('[role=option]')).toBeNull();
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(got).toEqual([18]);
    f.componentRef.setInput('rate', 18); f.detectChanges();
    expect(b.classList).not.toContain('need');
    expect(b.textContent).toContain('18%');
    f.componentRef.setInput('rate', null); f.componentRef.setInput('long', true); f.detectChanges();
    expect(b.textContent).toContain('Choose: 5% or 18%');
  });
});
