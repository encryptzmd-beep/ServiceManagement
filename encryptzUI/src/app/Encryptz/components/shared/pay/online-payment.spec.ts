import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { OnlinePaymentService, PayItem, PayTenantPage, PayTenantRow } from '../../../Services/online-payment';
import { PlatformService } from '../../../Services/platform-service';
import { SubscriptionPayComponent } from '../../company-access-component/subscription-pay';
import { PayLinkComponent } from '../../pay-link-component/pay-link-component';
import { OnlinePaymentSettingsComponent } from '../../platform-admin-component/online-payment-settings';
import { PlatformOnlinePaymentsComponent } from '../../../Platform/billing/platform-online-payments';
import { PlatformTenantNewComponent } from '../../../Platform/tenants/platform-tenant-new';
import { PlatformSessionService } from '../../../Platform/platform-session';
import { createPaymentProblem } from '../../../Platform/tenants/tenant-helpers';
import { buyerProblem, paidText, payTotal } from './pay-helpers';

const buyer = { name: 'VARMA REFRIGERATION', gstin: '', stateCode: '32', address: '12/4 Market Road, Palakkad' };
const item = (more: Partial<PayItem> = {}): PayItem => ({ moduleId: 3, moduleName: 'CRM', planId: 31, planName: 'Basic', billingCycle: 'Monthly', price: 499, gstPercent: 18,
  freeUntil: '2026-12-28', paidFrom: '2026-12-29', paidUntil: '2027-01-28', ...more });
const ok = <T>(data: T) => ({ success: true, message: '', data });

describe('paying: words and sums', () => {
  it('adds CGST and SGST in the state, IGST outside it', () => {
    expect(payTotal([item()], '32', '32')).toEqual({ total: 588.82, lines: [{ text: 'CRM Basic, monthly', amount: 499 }, { text: 'CGST 9%', amount: 44.91 }, { text: 'SGST 9%', amount: 44.91 }] });
    expect(payTotal([item()], '29', '32')).toEqual({ total: 588.82, lines: [{ text: 'CRM Basic, monthly', amount: 499 }, { text: 'IGST 18%', amount: 89.82 }] });
  });
  it('checks the bill', () => {
    expect(buyerProblem(buyer)).toBe('');
    expect(buyerProblem({ ...buyer, gstin: '32ABC' })).toBe('The GSTIN is not valid');
    expect(buyerProblem({ ...buyer, address: ' ' })).toBe('Give the billing address');
  });
  it('says until when it is paid', () => {
    expect(paidText([item(), item({ moduleName: 'Sales' })])).toBe('CRM Basic and Sales Basic are paid until 28 Jan 2027.');
  });
});

describe('one payment', () => {
  const start = { orderKey: 'k', keyId: 'rzp_test_x', gatewayOrderId: 'order_1', amount: 588.82, description: '', payerName: '', payerEmail: '', payerMobile: '', isTest: true };
  const status = (state: string) => ok({ state, amount: 588.82, companyName: '', invoiceNo: null, items: [] });
  let end: 'paid' | 'closed';
  let opened: any;
  let svc: OnlinePaymentService;
  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    svc = TestBed.inject(OnlinePaymentService);
    window.Razorpay = class {
      constructor(private o: any) { opened = o; }
      open() { if (end === 'paid') this.o.handler({ razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: 's' }); else this.o.modal.ondismiss(); }
    } as any;
  });
  afterEach(() => { delete window.Razorpay; });
  const calls = (finish: string, now: string) => ({ start: () => of(ok(start)), finish: () => of(status(finish)), status: () => of(status(now)) }) as any;

  it('opens Razorpay for the order of the server and reads the answer', async () => {
    end = 'paid';
    expect((await svc.pay(calls('Paid', 'Open'))).state).toBe('Paid');
    expect(opened).toMatchObject({ key: 'rzp_test_x', order_id: 'order_1', amount: 58882, currency: 'INR' });
    expect((await svc.pay(calls('Received', 'Open'))).state).toBe('Checking');
  });
  it('a closed window is a failure only when the server saw no money', async () => {
    end = 'closed';
    expect((await svc.pay(calls('', 'Open'))).state).toBe('Failed');
    expect((await svc.pay(calls('', 'Paid'))).state).toBe('Paid');
    expect((await svc.pay(calls('', 'Received'))).state).toBe('Checking');
  });
  it('a refused start says why', async () => {
    const c = { start: () => of({ success: false, message: 'The price has changed.', data: null }) } as any;
    expect(await svc.pay(c)).toMatchObject({ state: 'Failed', message: 'The price has changed.' });
  });
});

describe('the payment screens', () => {
  let payments: any;
  let saved: string[];
  let http: HttpTestingController;
  beforeEach(() => {
    saved = [];
    payments = { calls: () => ({}), linkCalls: () => ({}), pay: async () => ({ state: 'Failed', orderKey: '', message: '', status: null }) };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: OnlinePaymentService, useValue: payments },
      { provide: PlatformService, useValue: { saveSetting: (k: string) => { saved.push(k); return of(ok(true)); } } }] });
    http = TestBed.inject(HttpTestingController);
  });
  const textOf = (f: any) => { f.detectChanges(); return f.nativeElement.textContent.replace(/\s+/g, ' '); };

  it('a payment link shows the bill, and nothing to pay when it has ended', () => {
    const page = { available: true, isTest: false, sellerStateCode: '32', linkState: 'Waiting', companyName: 'VARMA REFRIGERATION', askedAt: '2026-12-14', worksUntil: '2026-12-21', items: [item()], buyer };
    payments.openLink = () => of(ok(page));
    let f = TestBed.createComponent(PayLinkComponent);
    expect(textOf(f)).toContain('Pay for VARMA REFRIGERATION');
    expect(textOf(f)).toContain('Pay ₹588.82');
    payments.openLink = () => of(ok({ ...page, linkState: 'Expired' }));
    f = TestBed.createComponent(PayLinkComponent);
    expect(textOf(f)).toContain('This link has expired');
    expect(f.nativeElement.querySelector('.pl-pay')).toBeNull();
  });

  it('the Subscription tab pays for the plan of the trial', async () => {
    const row = { moduleId: 3, moduleKey: 'CRM', moduleName: 'CRM', planId: 31, planName: 'Basic', state: 'Trial', billingCycle: 'Monthly', endsOn: '2026-12-28', freePlanOn: null, due: item(),
      plans: [{ planId: 31, planName: 'Basic', includedUsers: 1, cycles: [item(), item({ billingCycle: 'Yearly', price: 4999 })] }] } as PayTenantRow;
    const f = TestBed.createComponent(SubscriptionPayComponent);
    f.componentRef.setInput('page', { available: true, isTest: false, sellerStateCode: '32', companyId: 77, buyer, rows: [row] } as PayTenantPage);
    expect(textOf(f)).toContain('Trial until 28 Dec 2026');
    const c = f.componentInstance;
    c.open(row, 31, 'Yearly');
    expect(c.total()).toBe(5898.82);
    let sent: any;
    payments.calls = (...a: any[]) => { sent = a; return {}; };
    await c.start();
    expect(sent[0]).toBe(77);
    expect(sent[1]).toEqual([{ moduleId: 3, planId: 31, billingCycle: 'Yearly' }]);
    expect(textOf(f)).toContain('did not go through');
  });

  it('Settings saves the keys before it switches on, and off before anything else', () => {
    const f = TestBed.createComponent(OnlinePaymentSettingsComponent);
    const set = (mode: string) => f.componentRef.setInput('items', [['RazorpayMode', mode], ['RazorpayKeyId', ''], ['RazorpayKeySecret', '********'], ['RazorpayWebhookSecret', '']].map(([settingKey, settingValue]) => ({ settingKey, settingValue })));
    set('Off');
    f.componentRef.setInput('publicUrl', 'https://app.example.invalid/');
    expect(textOf(f)).toContain('https://app.example.invalid/api/payments/razorpay/webhook');
    f.componentInstance.draft.set({ RazorpayMode: 'Test', RazorpayKeyId: 'rzp_test_abc', RazorpayKeySecret: '', RazorpayWebhookSecret: 'hook' });
    f.componentInstance.save();
    expect(saved).toEqual(['RazorpayKeyId', 'RazorpayWebhookSecret', 'RazorpayMode']);
    set('Live'); f.detectChanges(); saved.length = 0;
    f.componentInstance.draft.set({ RazorpayMode: 'Off', RazorpayKeyId: 'rzp_test_abc', RazorpayKeySecret: '', RazorpayWebhookSecret: '' });
    f.componentInstance.save();
    expect(saved).toEqual(['RazorpayMode', 'RazorpayKeyId']);
  });

  it('Online payments lists them and shows what needs you', () => {
    const f = TestBed.createComponent(PlatformOnlinePaymentsComponent);
    f.detectChanges();
    http.expectOne(r => r.url.endsWith('/sa/online-payments')).flush(ok({ mode: 'Live', counts: { all: 1, needsYou: 1, paid: 0, notFinished: 0 }, rows: [{ at: '2026-12-14T10:00:00',
      companyId: 7, companyName: 'VARMA REFRIGERATION', companyCode: 'VR', source: 'Link', gatewayPaymentId: 'pay_1', method: 'upi', amount: 588.82, isTest: false, state: 'Twice', problem: null, invoiceId: null, invoiceNo: null }] }));
    expect(textOf(f)).toContain('Paid twice by VARMA REFRIGERATION');
  });

  it('Create tenant has a Payment step only for a paid plan', () => {
    const allowed = new Set(['payments.record']);
    TestBed.inject(PlatformSessionService).has = p => allowed.has(p);
    const f = TestBed.createComponent(PlatformTenantNewComponent);
    f.detectChanges();
    http.expectOne(r => r.url.endsWith('/online-payments/ready')).flush(ok({ seller: true, sellerStateCode: '32', links: false }));
    http.expectOne(r => r.url.endsWith('/tenants/options')).flush(ok({ products: [{ moduleId: 3, moduleName: 'CRM', isReleased: true }], partners: [{ partnerId: 1, isSystem: true }], servers: [], licensePrices: [],
      plans: [{ planId: 30, moduleId: 3, planName: 'Free', isFree: true }, { planId: 31, moduleId: 3, planName: 'Basic', isFree: false, trialDays: 14, isDefaultTrial: true }],
      prices: [{ planId: 31, billingCycle: 'Yearly', price: 4999, gstPercent: 18, effectiveFrom: '2026-01-01', effectiveTo: null }] }));
    const c = f.componentInstance;
    expect(c.steps()).not.toContain('Payment');
    c.toggleProduct(3, true);
    expect(c.form().products[0]).toMatchObject({ planId: 31, mode: 'Trial', billingCycle: 'Yearly' });
    expect(c.steps()[6]).toBe('Payment');
    expect(c.noPayment()).toBe('');
    expect(c.noLink()).toContain('Online payments are off');
    c.patchPay({ way: 'Received', buyer });
    expect(c.payTotal()).toBe(5898.82);
    expect(createPaymentProblem(c.form(), c.today)).toContain('reference');
    c.patchPay({ reference: 'UTR 512345' });
    expect(createPaymentProblem(c.form(), c.today)).toBeNull();
    allowed.clear(); TestBed.inject(PlatformSessionService).me.set({} as any);
    expect(c.noPayment()).toContain('permission');
    c.setProduct(3, { planId: 30 });
    expect(c.steps()).not.toContain('Payment');
  });
});
