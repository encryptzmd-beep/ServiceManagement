import { HttpClient } from '@angular/common/http';
import { Injectable, NgZone, inject } from '@angular/core';
import { Observable, firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { apiErrorMessage } from '../Auth/api-error';
import { BillingCycle } from '../Auth/signup-plans';
import { ApiResponse } from '../Models/ApiModels';

// Paying online through Razorpay (MainDB 85). Amounts come from the server; the browser only shows them.

export interface PayItem {
  moduleId: number; moduleName: string; planId: number; planName: string; billingCycle: BillingCycle;
  price: number; gstPercent: number; freeUntil: string | null; paidFrom: string | null; paidUntil: string | null;
}
export interface PayBuyer { name: string; gstin: string; stateCode: string; address: string; }
export interface PayPick { moduleId: number; planId: number; billingCycle: BillingCycle; }

export interface PayOptions { available: boolean; isTest: boolean; sellerStateCode: string; }
export interface PayPlanOption { planId: number; planName: string; includedUsers: number; cycles: PayItem[]; }
export interface PayTenantRow {
  moduleId: number; moduleKey: string; moduleName: string; planId: number; planName: string; state: string; billingCycle: string | null;
  endsOn: string | null; freePlanOn: string | null; due: PayItem | null; plans: PayPlanOption[];
}
export interface PayTenantPage extends PayOptions { companyId: number; buyer: PayBuyer; rows: PayTenantRow[]; }
export interface PayLinkPage extends PayOptions {
  linkState: 'Waiting' | 'Paid' | 'Cancelled' | 'Expired'; companyName: string; askedAt: string; worksUntil: string; items: PayItem[]; buyer: PayBuyer;
}

export interface PayStart {
  orderKey: string; keyId: string; gatewayOrderId: string; amount: number; description: string;
  payerName: string; payerEmail: string; payerMobile: string; isTest: boolean;
}
export interface PayFinish { gatewayOrderId: string; gatewayPaymentId: string; signature: string; }
export interface PayStatus {
  /** Open (no money yet), Received (being recorded), Paid, Test, Twice or Refunded. */
  state: string; amount: number; companyName: string; invoiceNo: string | null; items: PayItem[];
}

/** How one attempt ended. Checking: money may have moved, the server is still finding out. */
export interface PayOutcome { state: 'Paid' | 'Checking' | 'Failed'; orderKey: string; message: string; status: PayStatus | null; }

/** The three calls of one payment; the same for a signed-in administrator and for a payment link. */
export interface PayCalls {
  start(): Observable<ApiResponse<PayStart>>;
  finish(f: PayFinish): Observable<ApiResponse<PayStatus>>;
  status(orderKey: string): Observable<ApiResponse<PayStatus>>;
}

interface RazorpayWindow { open(): void; }
declare global {
  interface Window { Razorpay?: new (options: Record<string, unknown>) => RazorpayWindow; }
}
const CHECKOUT_URL = 'https://checkout.razorpay.com/v1/checkout.js';

@Injectable({ providedIn: 'root' })
export class OnlinePaymentService {
  private http = inject(HttpClient);
  private zone = inject(NgZone);
  private base = `${environment.apiUrl}/api`;
  private loading?: Promise<void>;

  // ── an administrator of the business ──
  options() { return this.http.get<ApiResponse<PayOptions>>(`${this.base}/online-payments/options`); }
  tenantPage() { return this.http.get<ApiResponse<PayTenantPage>>(`${this.base}/company/billing/pay`); }
  invoice<T>(orderKey: string) { return this.http.get<ApiResponse<T>>(`${this.base}/online-payments/${orderKey}/invoice`); }
  /** items null: what was chosen while creating the business. */
  calls(companyId: number, items: PayPick[] | null, buyer: PayBuyer): PayCalls {
    const url = `${this.base}/online-payments`;
    return {
      start: () => this.http.post<ApiResponse<PayStart>>(`${url}/start`, { companyId, signUp: !items, items: items ?? [], buyer }),
      finish: f => this.http.post<ApiResponse<PayStatus>>(`${url}/finish`, f),
      status: key => this.http.get<ApiResponse<PayStatus>>(`${url}/${key}`),
    };
  }

  // ── a payment link: the token is the key, sent in the body ──
  openLink(token: string) { return this.http.post<ApiResponse<PayLinkPage>>(`${this.base}/pay/open`, { token }); }
  linkInvoice<T>(token: string, orderKey: string) { return this.http.post<ApiResponse<T>>(`${this.base}/pay/invoice`, { token, orderKey }); }
  linkCalls(token: string, buyer: PayBuyer): PayCalls {
    const url = `${this.base}/pay`;
    return {
      start: () => this.http.post<ApiResponse<PayStart>>(`${url}/start`, { token, buyer }),
      finish: finish => this.http.post<ApiResponse<PayStatus>>(`${url}/finish`, { token, finish }),
      status: orderKey => this.http.post<ApiResponse<PayStatus>>(`${url}/status`, { token, orderKey }),
    };
  }

  // ── one payment, from the order to its answer ──

  /** Never throws: every end is one of the three outcomes. */
  async pay(calls: PayCalls): Promise<PayOutcome> {
    const failed = (message: string, orderKey = ''): PayOutcome => ({ state: 'Failed', orderKey, message, status: null });
    let order: PayStart;
    try {
      const res = await firstValueFrom(calls.start().pipe(timeout(40000)));
      if (!res.success || !res.data) return failed(res.message || 'The payment could not be started.');
      order = res.data;
    } catch (err) { return failed(apiErrorMessage(err, 'The payment could not be started. Please try again.')); }

    try { await this.load(); }
    catch { return failed('The payment window could not be opened. Check your internet connection, or switch off an ad blocker, and try again.', order.orderKey); }

    const answer = await this.open(order);
    if (!answer) return this.check(calls, order.orderKey);   // closed: a UPI payment can still have gone through
    try { return this.read(order.orderKey, await firstValueFrom(calls.finish(answer).pipe(timeout(40000))), true); }
    catch { return { state: 'Checking', orderKey: order.orderKey, message: '', status: null }; }
  }

  /** Asks the server how a payment stands now. */
  async check(calls: PayCalls, orderKey: string, moved = false): Promise<PayOutcome> {
    try { return this.read(orderKey, await firstValueFrom(calls.status(orderKey).pipe(timeout(20000))), moved); }
    catch { return { state: moved ? 'Checking' : 'Failed', orderKey, message: '', status: null }; }
  }

  private read(orderKey: string, res: ApiResponse<PayStatus>, moved: boolean): PayOutcome {
    const status = res.success ? res.data ?? null : null;
    const state = status && (status.state === 'Paid' || status.state === 'Test') ? 'Paid' : moved || (status && status.state !== 'Open') ? 'Checking' : 'Failed';
    return { state, orderKey, message: '', status };
  }

  private load(): Promise<void> {
    if (window.Razorpay) return Promise.resolve();
    this.loading ??= new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      const fail = () => { this.loading = undefined; script.remove(); reject(new Error('Razorpay did not load')); };
      script.src = CHECKOUT_URL;
      script.async = true;
      script.onload = () => window.Razorpay ? resolve() : fail();
      script.onerror = fail;
      document.head.appendChild(script);
    });
    return this.loading;
  }

  /** Razorpay's own window; null when it was closed without a payment. */
  private open(order: PayStart): Promise<PayFinish | null> {
    return new Promise(resolve => {
      const done = (f: PayFinish | null) => this.zone.run(() => resolve(f));
      new window.Razorpay!({
        key: order.keyId, order_id: order.gatewayOrderId, amount: Math.round(order.amount * 100), currency: 'INR',
        name: 'Encryptz', description: order.description, theme: { color: '#1b4a7a' },
        prefill: { name: order.payerName, email: order.payerEmail, contact: order.payerMobile },
        handler: (r: Record<string, string>) => done({
          gatewayOrderId: r['razorpay_order_id'] ?? '', gatewayPaymentId: r['razorpay_payment_id'] ?? '', signature: r['razorpay_signature'] ?? '',
        }),
        modal: { ondismiss: () => done(null), confirm_close: true },
      }).open();
    });
  }
}
