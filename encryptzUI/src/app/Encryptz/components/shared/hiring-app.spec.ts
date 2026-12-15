import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { hiringAppInterceptor, hiringAppName, hiringAppOf, hiringAppOfRoute, hiringBase, hiringModuleKey, hiringRefusal } from './hiring-app';

@Component({ selector: 'app-blank', standalone: true, template: '' })
class Blank {}

describe('hiring-app', () => {
  it('the address under /hr is HR & Payroll, anything else Job Consultancy', () => {
    expect(hiringAppOf('/hr/postings')).toBe('hr');
    expect(hiringAppOf('/hr')).toBe('hr');
    expect(hiringAppOf('/hr?x=1')).toBe('hr');
    expect(hiringAppOf('/hrm/postings')).toBe('consultancy');
    expect(hiringAppOf('/consultancy/postings')).toBe('consultancy');
    expect(hiringAppOf(null)).toBe('consultancy');
  });

  it('a route, or a route above it, with hiringApp: hr is HR & Payroll', () => {
    expect(hiringAppOfRoute({ snapshot: { pathFromRoot: [{ data: {} }, { data: { hiringApp: 'hr' } }, { data: {} }] } } as any)).toBe('hr');
    expect(hiringAppOfRoute({ pathFromRoot: [{ data: { hiringApp: 'hr' } }] } as any)).toBe('hr');
    expect(hiringAppOfRoute({ snapshot: { data: {} } } as any)).toBe('consultancy');
    expect(hiringAppOfRoute(null)).toBe('consultancy');
  });

  it('names the base, the module, the name and the refusal of each application', () => {
    expect(hiringBase('hr')).toBe('/hr');
    expect(hiringBase('consultancy')).toBe('/consultancy');
    expect(hiringModuleKey('hr')).toBe('PAYROLL');
    expect(hiringModuleKey('consultancy')).toBe('JOBCONSULTANCY');
    expect(hiringAppName('hr')).toBe('HR & Payroll');
    expect(hiringRefusal('hr')).toBe("You don't have access to HR & Payroll. Ask your administrator");
    expect(hiringRefusal('consultancy')).toBe("You don't have access to Job Consultancy. Ask your administrator");
  });

  describe('the interceptor', () => {
    let http: HttpClient;
    let ctrl: HttpTestingController;
    let router: Router;

    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [
          provideRouter([{ path: '**', component: Blank }]),
          provideHttpClient(withInterceptors([hiringAppInterceptor])),
          provideHttpClientTesting(),
        ],
      });
      http = TestBed.inject(HttpClient);
      ctrl = TestBed.inject(HttpTestingController);
      router = TestBed.inject(Router);
    });

    afterEach(() => ctrl.verify());

    it('says HR on the calls about jobs of an HR & Payroll page', async () => {
      await router.navigateByUrl('/hr/postings');
      for (const url of ['/api/company-jobs/postings', '/api/consultancy/candidates', '/api/messages/company/unread']) {
        http.get(url).subscribe();
        expect(ctrl.expectOne(url).request.headers.get('X-Hiring-App')).toBe('HR');
      }
    });

    it('says nothing on other calls, and nothing on a Job Consultancy page', async () => {
      await router.navigateByUrl('/hr/postings');
      http.get('/api/messages/me').subscribe();
      expect(ctrl.expectOne('/api/messages/me').request.headers.has('X-Hiring-App')).toBe(false);

      await router.navigateByUrl('/consultancy/postings');
      http.get('/api/company-jobs/postings').subscribe();
      expect(ctrl.expectOne('/api/company-jobs/postings').request.headers.has('X-Hiring-App')).toBe(false);
    });
  });
});
