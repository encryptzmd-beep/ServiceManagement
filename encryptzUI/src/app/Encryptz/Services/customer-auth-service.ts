import { Injectable, signal, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, tap } from 'rxjs';
import { ApiResponse, Customer, CustomerMenu, RegisterResponse, LoginResponse, LoginResponseCustomer } from '../Models/ApiModels';
import { environment } from '../../../environments/environment';

export interface CustomerTenantProject {
  companyName: string;
  projectName: string;
  projectKey: string;
}


/**
 * The other portal entry page (sign-in ↔ registration) for the company chosen: by its link's code (?c=),
 * else its company code. A ?project= key is never put in a link: the keys run in order.
 */
export function customerEntryUrl(page: 'login' | 'register', companyCodeInPath: string | null): string {
  const linkCode = localStorage.getItem('customer_link_code');
  if (linkCode) return `/customer/${page}?c=${encodeURIComponent(linkCode)}`;
  const companyCode = companyCodeInPath || localStorage.getItem('customer_company_code');
  return companyCode ? `/customer/${page}/${encodeURIComponent(companyCode)}` : `/customer/${page}`;
}

/** The sign-in logo kept for the session, with the project it belongs to. */
const LOGO_KEY = 'customer_company_logo';

@Injectable({ providedIn: 'root' })
export class CustomerAuthService {
  private http = inject(HttpClient);
  private router = inject(Router);
   private apiUrl = `${environment.apiUrl}/api/Customer`;

  // Signals for state management
  currentCustomer = signal<Customer | null>(null);
  isLoggedIn = signal<boolean>(false);
  customerMenus = signal<CustomerMenu[]>([]);
  /** Company the portal is opened for (shown as the portal brand and in the tab title). */
  tenantName = signal<string>(localStorage.getItem('customer_company_name') || '');

  /** The company logo of Print Settings (a data URL), or '' when the company has none. */
  tenantLogo = signal<string>(this.cachedLogo());

  /** Loads the logo of the company the portal is opened for; kept for the session, per project. */
  loadTenantLogo(): void {
    const key = localStorage.getItem('customer_project_key') || '';
    if (!key) return;
    this.http.get<ApiResponse<string>>(`${this.apiUrl}/tenant-logo`).subscribe({
      next: res => {
        const logo = res?.success && res.data?.startsWith('data:image/') ? res.data : '';
        this.tenantLogo.set(logo);
        try { sessionStorage.setItem(LOGO_KEY, JSON.stringify({ key, logo })); } catch { /* storage full: shown, not kept */ }
      },
      error: () => {},   // the initial stays
    });
  }

  private cachedLogo(): string {
    try {
      const kept = JSON.parse(sessionStorage.getItem(LOGO_KEY) || 'null');
      return kept && kept.key === localStorage.getItem('customer_project_key') ? kept.logo || '' : '';
    } catch { return ''; }
  }

  getTenantCompanyName(): Observable<ApiResponse<string>> {
    return this.http.get<ApiResponse<string>>(`${this.apiUrl}/tenant-info`);
  }

  /** The company of a customer portal link's random code (/customer/login?c=), in the shape of resolveTenant. */
  resolveLink(code: string): Observable<ApiResponse<CustomerTenantProject[]>> {
    return this.http.get<ApiResponse<CustomerTenantProject[]>>(
      `${environment.apiUrl}/api/auth/customer/resolve-link`,
      { params: { code: code.trim() } }
    );
  }

  resolveTenant(companyCode: string): Observable<ApiResponse<CustomerTenantProject[]>> {
    return this.http.get<ApiResponse<CustomerTenantProject[]>>(
      `${environment.apiUrl}/api/auth/customer/resolve-tenant`,
      { params: { companyCode: companyCode.trim() } }
    );
  }

  /**
   * Makes sure the company name is known. A portal opened through a ?project= link
   * (or the configured default project) never went through the company-code step.
   */
  ensureTenantName(): void {
    if (this.tenantName()) return;
    this.getTenantCompanyName().subscribe({
      next: res => {
        if (res?.success && res.data) {
          localStorage.setItem('customer_company_name', res.data);
          this.tenantName.set(res.data);
        }
      },
      error: () => {}
    });
  }

  /** A company was chosen in this tab: by its link's code (?c=) or its company code. A ?project= key is not read: the keys run in order. */
  hasTenantProject(): boolean {
    return sessionStorage.getItem('customer_tenant_selected') === 'true';
  }

  setTenantProject(project: CustomerTenantProject, companyCode = '', linkCode = ''): void {
    const currentProjectKey = localStorage.getItem('customer_project_key');
    if (currentProjectKey && currentProjectKey !== project.projectKey) this.clearSession();

    const url = new URL(window.location.href);
    url.searchParams.delete('project');
    url.searchParams.delete('c');
    window.history.replaceState({}, '', url.toString());
    localStorage.setItem('customer_project_key', project.projectKey);
    localStorage.setItem('customer_company_name', project.companyName);
    this.tenantName.set(project.companyName);
    if (companyCode) localStorage.setItem('customer_company_code', companyCode);
    if (linkCode) localStorage.setItem('customer_link_code', linkCode);
    sessionStorage.setItem('customer_tenant_selected', 'true');
  }

  clearTenantSelection(): void {
    this.clearSession();
    localStorage.removeItem('customer_project_key');
    localStorage.removeItem('customer_company_name');
    this.tenantName.set('');
    localStorage.removeItem('customer_company_code');
    localStorage.removeItem('customer_link_code');
    sessionStorage.removeItem('customer_tenant_selected');
    sessionStorage.removeItem(LOGO_KEY);
    this.tenantLogo.set('');

    const url = new URL(window.location.href);
    url.searchParams.delete('project');
    window.history.replaceState({}, '', url.toString());
  }

  constructor() {
    this.checkSession();
  }

  register(registrationData: any): Observable<RegisterResponse> {
    return this.http.post<RegisterResponse>(`${this.apiUrl}/register`, registrationData);
  }

  /** Whether a new account must also verify its mobile number by SMS (Platform Admin setting). */
  getRegistrationOptions(): Observable<ApiResponse<{ mobileOtp: boolean }>> {
    return this.http.get<ApiResponse<{ mobileOtp: boolean }>>(`${environment.apiUrl}/api/Auth/registration-options`);
  }

  sendRegistrationMobileOtp(mobileNumber: string): Observable<ApiResponse<string>> {
    return this.http.post<ApiResponse<string>>(`${environment.apiUrl}/api/Auth/send-registration-mobile-otp`, { mobileNumber, customerPortal: true });
  }

  sendRegistrationEmailOtp(email: string): Observable<ApiResponse<string>> {
    return this.http.post<ApiResponse<string>>(`${environment.apiUrl}/api/Auth/send-registration-email-otp`, { email, customerPortal: true });
  }

login(email: string, password: string): Observable<LoginResponseCustomer> {
  return this.http.post<LoginResponseCustomer>(`${this.apiUrl}/login`, { email, password })
    .pipe(
      tap((response: any) => {
        if (response.success && response.data?.customer && response.data?.menus) {
          this.setSession(
            response.data.customer,      // ← fixed
            response.data.menus,
            response.data.token || ''
          );
        }
      })
    );
}

requestPasswordReset(email: string): Observable<ApiResponse<string>> {
  return this.http.post<ApiResponse<string>>(`${this.apiUrl}/forgot-password`, { email });
}

resetPassword(email: string, otpCode: string, newPassword: string): Observable<ApiResponse<string>> {
  return this.http.post<ApiResponse<string>>(`${this.apiUrl}/reset-password`, { email, otpCode, newPassword });
}

getExistingUserCompanies(userId: number, password: string) {
  return this.http.post<any[]>(
    `${this.apiUrl}/get-existing-user-companies`,
    { userId, password }
  );
}

insertCustomerForExistingUser(payload: any) {
  return this.http.post(
    `${this.apiUrl}/insert-customer-for-existing-user`,
    payload
  );
}
  logout(): void {
    localStorage.removeItem('customer_token');
    localStorage.removeItem('customer_data');
    localStorage.removeItem('customer_menus');
    this.currentCustomer.set(null);
    this.isLoggedIn.set(false);
    this.customerMenus.set([]);
    this.router.navigate(['/customer/login']);
  }

private setSession(customer: Customer, menus: CustomerMenu[] = [], token: string = ''): void {
  if (!customer) {
    console.error('setSession called without customer object');
    return;
  }
  localStorage.setItem('customer_token', token);
  localStorage.setItem('customer_data', JSON.stringify(customer));
  localStorage.setItem('customer_menus', JSON.stringify(menus ?? []));
  this.currentCustomer.set(customer);
  this.customerMenus.set(menus ?? []);
  this.isLoggedIn.set(true);
}
private clearSession(): void {
  localStorage.removeItem('customer_token');
  localStorage.removeItem('customer_data');
  localStorage.removeItem('customer_menus');

  this.currentCustomer.set(null);
  this.customerMenus.set([]);
  this.isLoggedIn.set(false);
}
public checkSession(): void {
  const token = localStorage.getItem('customer_token');
  const customerData = localStorage.getItem('customer_data');
  const menusData = localStorage.getItem('customer_menus');

  if (!token || !customerData || customerData === 'undefined') {
    this.clearSession();   // ← use the existing helper instead of partial reset
    return;
  }

  try {
    this.currentCustomer.set(JSON.parse(customerData));
    this.customerMenus.set(
      menusData && menusData !== 'undefined' ? JSON.parse(menusData) : []
    );
    this.isLoggedIn.set(true);
  } catch {
    this.clearSession();   // ← same here
  }
}

  getToken(): string | null {
    return localStorage.getItem('customer_token');
  }

  hasMenuAccess(menuPath: string, permission: 'view' | 'create' | 'edit' | 'delete' = 'view'): boolean {
    const menu = this.customerMenus().find(m => m.menuPath === menuPath);
    if (!menu) return false;

    switch (permission) {
      case 'view': return menu.canView;
      case 'create': return menu.canCreate;
      case 'edit': return menu.canEdit;
      case 'delete': return menu.canDelete;
      default: return false;
    }
  }
}
