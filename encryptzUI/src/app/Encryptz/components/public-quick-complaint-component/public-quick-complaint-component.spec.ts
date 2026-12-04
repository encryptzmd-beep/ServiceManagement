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
    f.detectChanges();

    expect(f.nativeElement.querySelector('.masked-name')).toBeNull();
    expect(f.nativeElement.querySelector('input[name="name"]')).not.toBeNull();
    expect(f.nativeElement.querySelector('.btn-continue').disabled).toBe(true);
  });
});
