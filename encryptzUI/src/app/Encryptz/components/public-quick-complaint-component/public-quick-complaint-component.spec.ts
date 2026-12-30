import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';

import { PublicQuickComplaintComponent } from './public-quick-complaint-component';
import { AuthService } from '../../Auth/auth-service';

describe('PublicQuickComplaintComponent', () => {
  let http: HttpTestingController;

  function open(search: string) {
    window.history.replaceState({}, '', `/customer/public-complaint${search}`);
    TestBed.configureTestingModule({
      imports: [PublicQuickComplaintComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: AuthService, useValue: {} }],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(PublicQuickComplaintComponent);
    fixture.detectChanges();
    return fixture;
  }

  const info = () => http.expectOne(r => r.url.endsWith('/public-link/info'));

  function openFor(company: { companyName: string; logo?: string; categories?: string[] }) {
    const f = open('?c=Ab3dEf7hJk9mNp2q');
    info().flush({ success: true, data: { logo: '', categories: [], ...company } });
    f.detectChanges();
    return f;
  }

  function typeMobile(f: ReturnType<typeof open>, mobile: string) {
    const input: HTMLInputElement = f.nativeElement.querySelector('input[name="mobile"]');
    input.value = mobile;
    input.dispatchEvent(new Event('input'));
    f.detectChanges();
  }

  const options = (mobileOtp: boolean) =>
    http.expectOne(r => r.url.endsWith('/registration-options')).flush({ success: true, data: { mobileOtp } });
  const text = (f: ReturnType<typeof open>) => f.nativeElement.textContent.replace(/\s+/g, ' ');

  /** A new customer with the complaint typed, up to Submit. */
  function newCustomer(mobileOtp = true, email = '') {
    const f = openFor({ companyName: 'NNV' });
    const c = f.componentInstance;
    vi.spyOn(c, 'initMiniMap').mockImplementation(() => {});
    typeMobile(f, '9847012345');
    http.expectOne(r => r.url.includes('/check-by-mobile/')).flush({ success: true, data: { exists: false } });
    options(mobileOtp);
    c.name = 'Rahul Nair';
    c.email = email;
    c.confirmIdentity();
    c.subject = 'Mixer grinder not starting';
    return { f, c };
  }
  const smsSend = () => http.expectOne(r => r.url.endsWith('/send-registration-mobile-otp'));
  const saved = () => http.expectOne(r => r.url.endsWith('/public-quick-complaint'));

  afterEach(() => { http.verify(); window.history.replaceState({}, '', '/'); });

  it('stops without ?c=, so a complaint never goes to another company', () => {
    const f = open('');
    http.expectNone(r => r.url.includes('public-link/info'));
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('This link is incomplete');
    expect(f.nativeElement.querySelector('input[name="mobile"]')).toBeNull();
  });

  it('does not open for an old ?project= key link', () => {
    const f = open('?project=T001010');
    http.expectNone(() => true);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('This link is incomplete');
  });

  it('shows the company name and logo of the link, and its categories', () => {
    const f = openFor({ companyName: 'NNV', logo: 'data:image/png;base64,AAAA', categories: ['Split AC'] });

    expect(f.nativeElement.querySelector('.brand-name').textContent.trim()).toBe('NNV');
    expect(f.nativeElement.querySelector('.brand-logo').getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(f.nativeElement.querySelector('input[name="mobile"]')).not.toBeNull();
    expect(document.title).toBe('Quick Complaint · NNV');
    expect(f.componentInstance.categories()).toEqual(['Split AC']);
  });

  it('shows the name alone when the company has no logo', () => {
    const f = openFor({ companyName: 'NNV' });
    expect(f.nativeElement.querySelector('.brand-name').textContent.trim()).toBe('NNV');
    expect(f.nativeElement.querySelector('.brand-logo')).toBeNull();
  });

  it('says the link is not valid for an unknown code, without the form', () => {
    const f = open('?c=WrongCode1234567');
    info().flush({ success: false, message: 'This link is not valid.' }, { status: 400, statusText: 'Bad Request' });
    f.detectChanges();

    expect(f.nativeElement.textContent).toContain('This complaint link is not valid');
    expect(f.nativeElement.querySelector('.brand')).toBeNull();
    expect(f.nativeElement.querySelector('input[name="mobile"]')).toBeNull();
  });

  it('an existing customer sees only the masked name and needs no name or e-mail', () => {
    const f = openFor({ companyName: 'NNV' });
    typeMobile(f, '9746555451');
    http.expectOne(r => r.url.endsWith('/check-by-mobile/9746555451')).flush({ success: true, data: { exists: true, maskedName: 'A*** H***' } });
    f.detectChanges();

    expect(f.nativeElement.querySelector('.masked-name').textContent.trim()).toBe('A*** H***');
    expect(f.nativeElement.querySelector('input[name="name"]')).toBeNull();
    expect(f.nativeElement.querySelector('input[name="email"]')).toBeNull();
    expect(f.nativeElement.querySelector('.btn-continue').disabled).toBe(false);
  });

  it('a new customer is asked the name before going on', () => {
    const f = openFor({ companyName: 'NNV' });
    typeMobile(f, '9000000001');
    http.expectOne(r => r.url.endsWith('/check-by-mobile/9000000001')).flush({ success: true, data: { exists: false, maskedName: '' } });
    options(true);
    f.detectChanges();

    expect(f.nativeElement.querySelector('.masked-name')).toBeNull();
    expect(f.nativeElement.querySelector('input[name="name"]')).not.toBeNull();
    expect(f.nativeElement.querySelector('.btn-continue').disabled).toBe(true);
  });

  it('leaving the mobile field does not look the number up again and keeps the name', () => {
    const { c } = newCustomer();
    c.resetIdentity();
    c.onMobileBlur();
    http.expectOne(r => r.url.includes('/check-by-mobile/')).flush({ success: true, data: { exists: false } });
    options(true);
    c.name = 'Rahul Nair';
    c.onMobileBlur();
    http.expectNone(r => r.url.includes('/check-by-mobile/'));
    expect(c.name).toBe('Rahul Nair');
  });

  it('a new customer gets an SMS code after Submit and the complaint is sent with it', () => {
    const { f, c } = newCustomer();
    c.submit();
    const sms = smsSend();
    expect(sms.request.body).toEqual({ mobileNumber: '9847012345', customerPortal: true });
    sms.flush({ success: true });
    f.detectChanges();
    expect(text(f)).toContain('We sent a 6-digit code by SMS to 98470 12345');
    expect(text(f)).toContain('Send again in 1:00');
    expect(f.nativeElement.querySelector('.complaint-section').hidden).toBe(true);

    c.code = '482915';
    c.submitCode();
    const req = saved();
    expect(req.request.body).toMatchObject({ mobileNumber: '9847012345', fullName: 'Rahul Nair', subject: 'Mixer grinder not starting', code: '482915' });
    expect(req.request.body.email).toBeUndefined();
    req.flush({ success: true, data: { complaintNumber: 'CMP-1' } });
    f.detectChanges();
    expect(text(f)).toContain('Complaint #CMP-1 registered successfully.');
    expect(text(f)).toContain('We will contact you on 98470 12345');
    c.ngOnDestroy();
  });

  it('a wrong code says so, and Back keeps the complaint and sends no second SMS', () => {
    const { f, c } = newCustomer();
    c.submit();
    smsSend().flush({ success: true });
    c.code = '111111';
    c.submitCode();
    saved().flush({ success: false, message: 'The code is wrong or no longer valid. Check it, or send a new one' }, { status: 400, statusText: 'Bad Request' });
    f.detectChanges();
    expect(text(f)).toContain('The code is wrong or no longer valid');

    c.backToForm();
    f.detectChanges();
    expect(c.subject).toBe('Mixer grinder not starting');
    expect(f.nativeElement.querySelector('.complaint-section').hidden).toBe(false);
    c.submit();
    expect(c.step()).toBe('code');
    c.ngOnDestroy();
  });

  it('a code that could not be sent leaves the form open with the reason', () => {
    const { f, c } = newCustomer();
    c.submit();
    smsSend().flush({ success: false, message: 'SMS could not be sent' });
    f.detectChanges();
    expect(c.step()).toBe('form');
    expect(text(f)).toContain('SMS could not be sent');
  });

  it('a code of less than a minute ago can still be typed after the page was opened again', () => {
    const { c } = newCustomer();
    c.submit();
    smsSend().flush({ success: false, message: 'A code was sent recently. Wait one minute before requesting another.' });
    expect(c.step()).toBe('code');
    c.ngOnDestroy();
  });

  it('with SMS codes off the e-mail is needed and gets the code', () => {
    const { f, c } = newCustomer(false);
    expect(c.identityConfirmed()).toBe(false);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.btn-continue').disabled).toBe(true);
    c.email = 'rahul@example.invalid';
    c.confirmIdentity();
    c.submit();
    http.expectOne(r => r.url.endsWith('/send-registration-email-otp')).flush({ success: true });
    f.detectChanges();
    expect(text(f)).toContain('We sent a 6-digit code by e-mail to rahul@example.invalid');
    c.ngOnDestroy();
  });

  it('an existing customer submits without a code, and a refusal shows its reason', () => {
    const f = openFor({ companyName: 'NNV' });
    const c = f.componentInstance;
    vi.spyOn(c, 'initMiniMap').mockImplementation(() => {});
    typeMobile(f, '9746555451');
    http.expectOne(r => r.url.includes('/check-by-mobile/')).flush({ success: true, data: { exists: true, maskedName: 'A***' } });
    c.confirmIdentity();
    c.subject = 'Not working';
    c.submit();
    const req = saved();
    expect(req.request.body.code).toBeUndefined();
    req.flush({ success: false, message: 'Subject is required' }, { status: 400, statusText: 'Bad Request' });
    f.detectChanges();
    expect(text(f)).toContain('Subject is required');
    expect(text(f)).not.toContain('check your connection');
  });
});
