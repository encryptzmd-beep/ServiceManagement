import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceReportHubComponent } from './finance-report-hub-component';
import { ACCOUNTS_HUB, REGISTERS_HUB, hubFor } from './report-hub-rules';

describe('report hub rules', () => {
  it('a book without its right is not shown; a type register needs the type and the Voucher Register; Sales / Purchase register need their own right', () => {
    const me: any = { accounts: { view: true }, ledgerReport: { view: true }, voucherRegister: { view: true }, receipt: { view: true } };
    expect(hubFor(ACCOUNTS_HUB, me).flatMap(s => s.tiles).map(t => t.key)).toEqual(['G', 'V', 'L']);
    expect(hubFor(REGISTERS_HUB, me).flatMap(s => s.tiles).map(t => t.name)).toEqual(['All vouchers', 'Receipt register']);
    expect(hubFor(REGISTERS_HUB, { receipt: { view: true } } as any).flatMap(s => s.tiles).map(t => t.name)).toEqual([]);
    expect(hubFor(REGISTERS_HUB, { salesRegister: { view: true }, purchaseRegister: { view: true } } as any).flatMap(s => s.tiles).map(t => t.name)).toEqual(['Sales register', 'Purchase register']);
  });
});

describe('FinanceReportHubComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  const all = { view: true, create: true, edit: true, delete: true };
  const setup = async (url: string, rights: any) => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'finance/reports/accounts', component: FinanceReportHubComponent, data: { hub: 'accounts' } },
          { path: 'finance/reports/registers', component: FinanceReportHubComponent, data: { hub: 'registers' } },
          { path: '**', children: [] },
        ]),
        { provide: FinanceService, useValue: { me: () => ok({ userId: 1, isOwner: false, enabled: true, ...rights }) } },
      ],
    });
    const harness = await RouterTestingHarness.create();
    const c = await harness.navigateByUrl(url, FinanceReportHubComponent);
    await new Promise(r => setTimeout(r));
    harness.detectChanges();
    return { harness, c, router: TestBed.inject(Router), text: () => harness.routeNativeElement!.textContent! };
  };
  const key = (k: string, extra: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...extra }); document.dispatchEvent(e); return e; };

  it('Accounts: the letter opens the book with the way back; the arrows move', async () => {
    const { c, router, text } = await setup('/finance/reports/accounts', { accounts: { view: true }, trialBalance: { view: true }, outstanding: { view: true } });
    expect(text()).toContain('Group Summary');
    expect(text()).not.toContain('Cash / Bank book');
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    expect(key('o').defaultPrevented).toBe(true);
    expect(nav.mock.calls[0][0]).toEqual(['/finance/reports/outstanding']);
    expect(nav.mock.calls[0][1]!.queryParams).toMatchObject({ backName: 'Accounts' });
    key('ArrowRight');
    expect(c.cursor()).toBe(1);
    key('Enter');
    expect(nav.mock.calls.at(-1)![0]).toEqual(['/finance/reports/accounts/group-vouchers']);
  });

  it('Registers: Enter opens the Voucher Register on the type; without the Voucher Register right the page says so', async () => {
    const a = await setup('/finance/reports/registers', { voucherRegister: { view: true }, receipt: all, payment: all });
    const nav = vi.spyOn(a.router, 'navigate').mockResolvedValue(true);
    a.c.cursor.set(1);
    key('Enter');
    expect(nav.mock.calls[0][0]).toEqual(['/finance/vouchers/register']);
    expect(nav.mock.calls[0][1]!.queryParams).toMatchObject({ t: 3 });
    nav.mockRestore();
    const b = await setup('/finance/reports/registers', { receipt: all });
    expect(b.text()).toContain('You do not have View on Finance › Voucher Register');
  });
});
