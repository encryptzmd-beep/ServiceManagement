import { DestroyRef, Injectable, signal, computed, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, map, tap, timeout } from 'rxjs';
import { ApiResponse, CompanyInfoDto, CompanyUserDetailDto, InvitationDetailDto, JoinRequestDto, LoginResponse, LocationDto, MenuItem, ModuleDto, PersonalApp, RegisterRequest } from '../Models/ApiModels';
import {environment} from '../../../../src/environments/environment'
import { MenuAccessDto, RoleDto, UserDto } from '../components/auth-management-component/auth-management-component';
import { LocationMonitorService } from '../Services/location-monitor-service';
import { legacyModuleKey, ScopeState } from './scope-flow';
import { tabSession } from './tab-session';
import { CompanyCreationState, NewCompanyForm } from './company-creation';
import { forgetPartnerCode, partnerCode } from './partner-referral';
import { SignupApplication, SignupProduct } from './signup-plans';

export interface Company {
  companyId: number;
  companyName: string;
  companyCode: string;
  address?: string;
  city?: string;
  phoneNumber?: string;
  roleInCompany: string;
  isLinked: boolean;
  /** State of the company's database: None | Provisioning | Ready | Failed. */
  provisionStatus?: string;
  /** The user created this company and may retry a failed set-up. */
  isCreator?: boolean;
}

export interface MyProfile {
  userId: number;
  fullName: string;
  email: string;
  mobileNumber: string;
  aadhaarNumber: string;
  /** The lifelong ID as it is shown: EZ-XXXX-XXXX-XXXX ('' when there is none). */
  individualId?: string;
  globalRole: string;
  roleInCompany: string;
  companyId: number;
  companyName: string;
  companyCode: string;
  createdAt: string;
  memberSince?: string;
}

/** What the account pages must offer (GET auth/registration-options). */
export interface RegistrationOptions {
  /** The mobile number must be verified by SMS. */
  mobileOtp: boolean;
  /** The Google OAuth client id; empty = no "Continue with Google". */
  googleClientId?: string;
  /** A new Google account may skip the SMS code and verify the mobile later. */
  googleVerifyLater?: boolean;
}

/** GET auth/me/mobile-status: the signed-in person's mobile; needsVerify = skipped at Google sign-up, not proved yet. */
export interface MobileStatus {
  mobileNumber: string;
  needsVerify: boolean;
}

/** POST auth/registration-check: already on an account? (the mobile in any spelling) */
export interface RegistrationCheck {
  emailTaken: boolean;
  mobileTaken: boolean;
}

/** POST auth/google: signed in (login), or the details of a new person (signUp). */
export interface GoogleSignInResult {
  login?: ExtendedLoginResponse | null;
  signUp?: { fullName: string; email: string } | null;
}

export interface ExtendedLoginResponse extends LoginResponse {
  companies: Company[];
}

export interface SelectCompanyResponse {  token: string;
  role: string;
  redirectUrl: string;
}

export interface InvitationResponse {
  invitationId: number;
  companyId: number;
  companyName: string;
  roleInCompany: string;
  token: string;
  expiresAt: string;
  invitedByName: string;
}
@Injectable({ providedIn: 'root' })
export class AuthService {
  private apiUrl = `${environment.apiUrl}/api/auth`;
  private companyUrl = `${environment.apiUrl}/api`;  // ADD THIS




  private _currentUser = signal<LoginResponse | null>(null);
  private _menus = signal<MenuItem[]>([]);
  private locationMonitor = inject(LocationMonitorService);

  currentUser = this._currentUser.asReadonly();
  menus = this._menus.asReadonly();
  isLoggedIn = computed(() => !!this._currentUser());
  userRole = computed(() => this._currentUser()?.role ?? '');
  userName = computed(() => this._currentUser()?.fullName ?? '');
  userId = computed(() => this._currentUser()?.userId ?? 0);
  technicianId = computed(() => this._currentUser()?.technicianId ?? 0);
    private _companies = signal<Company[]>([]);
  private _selectedCompanyId = signal<number | null>(null);
  private _selectedCompanyRole = signal<string | null>(null);

  // NEW PUBLIC READONLY SIGNALS
  companies = this._companies.asReadonly();
  selectedCompanyId = this._selectedCompanyId.asReadonly();
  selectedCompanyRole = this._selectedCompanyRole.asReadonly();
  hasMultipleCompanies = computed(() => this._companies().length > 1);
  hasSingleCompany = computed(() => this._companies().length === 1);
  hasNoCompany = computed(() => this._companies().length === 0);

  // Module -> Branch scoping (within the selected company)
  private _selectedModuleKey = signal<string | null>(null);
  private _selectedLocationId = signal<number | null>(null);
  private _selectedLocationName = signal<string>('');
  /** Tenant scope id of the token. Still read by the invitation and platform screens. */
  private _selectedProjectId = signal<number | null>(null);

  /** Keys of the modules this person may open in the selected company (null: not read yet). */
  private _openModules = signal<string[] | null>(null);

  canOpenModule(moduleKey: string): boolean {
    const open = this._openModules();
    return !open || open.includes(moduleKey.toUpperCase());
  }

  selectedModuleKey = this._selectedModuleKey.asReadonly();
  selectedLocationId = this._selectedLocationId.asReadonly();
  selectedLocationName = this._selectedLocationName.asReadonly();
  selectedProjectId = this._selectedProjectId.asReadonly();

  /** Where this session is on the way into the application (see scope-flow.ts). */
  scopeState(): ScopeState {
    return {
      loggedIn: this.isLoggedIn(),
      companyId: this._selectedCompanyId() || null,
      moduleKey: this._selectedModuleKey() || null,
      locationId: this._selectedLocationId() || null,
    };
  }

  constructor(private http: HttpClient, private router: Router) {
    this.migrateStorageKeys();
    tabSession.start();
    this.loadFromStorage();

    // each tab keeps its own module and branch; only the end of the login reaches the other tabs
    const onStorage = (event: StorageEvent) => {
      // a tab without a session (the login page) has nothing to end; a customer page uses other keys
      if (!this.isLoggedIn() || this.currentPath().startsWith('/customer') || tabSession.isSupport()) return;
      const loggedOut = event.key === null || (event.key === 'encryptz_token' && !event.newValue);
      const otherUser = event.key === 'encryptz_user' && !!event.newValue
        && tabSession.userIdOf(event.newValue) !== tabSession.userIdOf(tabSession.getItem('encryptz_user'));
      if (loggedOut || otherUser) {
        tabSession.forgetTab();
        this.reloadPage();
      }
    };
    window.addEventListener('storage', onStorage);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('storage', onStorage));
  }

  protected currentPath(): string {
    return window.location.pathname;
  }

  protected reloadPage(): void {
    window.location.reload();
  }

  /**
   * Storage keys used to carry a client name. Browsers that still hold the old keys
   * keep their session: the values are moved to the new names once.
   */
  private migrateStorageKeys(): void {
    const legacyPrefix = ['fe', 'lix_'].join('');

    for (const storage of [localStorage, sessionStorage]) {
      const legacyKeys = Object.keys(storage).filter(k => k.startsWith(legacyPrefix));

      for (const oldKey of legacyKeys) {
        const newKey = 'encryptz_' + oldKey.substring(legacyPrefix.length);
        const value = storage.getItem(oldKey);
        if (value !== null && storage.getItem(newKey) === null) storage.setItem(newKey, value);
        storage.removeItem(oldKey);
      }
    }
  }

  /** Keeps the stored session in step after the user edited the own profile. */
  updateCurrentUser(changes: Partial<LoginResponse>): void {
    const current = this._currentUser();
    if (!current) return;

    const updated = { ...current, ...changes };
    tabSession.setItem('encryptz_user', JSON.stringify(updated));
    this._currentUser.set(updated);
  }

  login(email: string, password: string): Observable<ApiResponse<LoginResponse>> {
    return this.http.post<ApiResponse<LoginResponse>>(`${this.apiUrl}/login`, { email, password })
      .pipe(tap(res => { if (res.success && res.data) this.startNewSession(res.data); }));
  }

  sendOtp(mobileNumber: string): Observable<ApiResponse<string>> {
    return this.http.post<ApiResponse<string>>(`${this.apiUrl}/send-otp`, { mobileNumber });
  }

  verifyOtp(mobileNumber: string, otpCode: string): Observable<ApiResponse<LoginResponse>> {
    return this.http.post<ApiResponse<LoginResponse>>(`${this.apiUrl}/verify-otp`, { mobileNumber, otpCode })
      .pipe(tap(res => { if (res.success && res.data) this.startNewSession(res.data); }));
  }

  /** A login token has no company yet: a selection left by an expired session must not be trusted. */
  private startNewSession(data: LoginResponse): void {
    this.clearSelectedCompany();
    this.setSession(data);
  }

  register(data: RegisterRequest): Observable<ApiResponse> {
    return this.http.post<ApiResponse>(`${this.apiUrl}/register`, data);
  }
 getUsers(): Observable<UserDto[]>         { return this.http.get<UserDto[]>(`${this.apiUrl}/users`); }
  saveUser(payload: any): Observable<any>   { return this.http.post(`${this.apiUrl}/users/save`, payload); }
  getRoles(): Observable<RoleDto[]>         { return this.http.get<RoleDto[]>(`${this.apiUrl}/roles`); }
  saveRole(payload: any): Observable<any>   { return this.http.post(`${this.apiUrl}/roles/save`, payload); }
  deleteRole(roleId: number): Observable<any> { return this.http.delete(`${this.apiUrl}/roles/${roleId}`); }
  getMenuAccess(roleId: number): Observable<MenuAccessDto[]> {
    return this.http.get<MenuAccessDto[]>(`${this.apiUrl}/menu-access/${roleId}`);
  }
  saveMenuAccessBulk(roleId: number, items: any[]): Observable<any> {
    return this.http.post(`${this.apiUrl}/menu-access/save-bulk`, { roleId, items });
  }
 logout(): void {
    // a support tab ends there: it never signs anyone in, and the other tabs keep their session
    if (tabSession.isSupport()) {
      this.clearSession();
      tabSession.endSupport();
      this.router.navigate(['/support-session'], { queryParams: { ended: 1 } });
      return;
    }
    this.clearSession();
    this.router.navigate(['/login']);
  }

  /** Clear auth state without triggering navigation. Safe to call from /login. */
  clearSession(): void {
    tabSession.removeItem('encryptz_token');
    tabSession.removeItem('encryptz_user');
    tabSession.removeItem('selected_company_id');
    tabSession.removeItem('selected_company_role');
    tabSession.removeItem('selected_project_key');
    tabSession.removeItem('selected_project_id');
    tabSession.removeItem('selected_location_id');
    tabSession.removeItem('selected_module_key');
    tabSession.removeItem('selected_location_name');
    tabSession.removeItem('encryptz_menus');
    tabSession.removeItem('selected_company_card');
    tabSession.removeItem('temp_login');
    this._openModules.set(null);
    this._currentUser.set(null);
    this._menus.set([]);
    this._companies.set([]);
    this._selectedCompanyId.set(null);
    this._selectedCompanyRole.set(null);
    this._selectedModuleKey.set(null);
    this._selectedProjectId.set(null);
    this._selectedLocationId.set(null);
    this._selectedLocationName.set('');
  }

  getToken(): string | null {
    const token = tabSession.getItem('encryptz_token');
    if (token) return token;

    // Between login and company selection only the login token exists; the
    // select-company / invitation calls are authenticated with it.
    const temp = tabSession.getItem('temp_login');
    if (temp) {
      try { return JSON.parse(temp).token || null; } catch { return null; }
    }
    return null;
  }

  hasAccess(path: string): boolean {
    const menus = this._menus();
    return this.checkMenuAccess(menus, path);
  }

  private checkMenuAccess(menus: MenuItem[], path: string): boolean {
    for (const m of menus) {
      if (m.menuPath === path && m.canView) return true;
      if (m.children?.length && this.checkMenuAccess(m.children, path)) return true;
    }
    return false;
  }

setSession(data: any): void {
  tabSession.setItem('encryptz_token', data.token);
  tabSession.setItem('encryptz_user', JSON.stringify(data));
  tabSession.setItem('encryptz_menus', JSON.stringify(data.menus || []));

  this._currentUser.set(data);
  this._menus.set(data.menus || []);
}

  // private loadFromStorage(): void {
  //   const stored = tabSession.getItem('encryptz_user');
  //   if (stored) {
  //     try {
  //       const user: LoginResponse = JSON.parse(stored);
  //       this._currentUser.set(user);
  //       this._menus.set(user.menus);
  //     } catch { /* ignore */ }
  //   }
  // }

  // NEW: Self Registration (no company/role)
  selfRegister(data: {
    fullName: string;
    email: string;
    mobileNumber: string;
    password: string;
    aadhaarNumber: string;
    emailOtpCode?: string;
    mobileOtpCode?: string;
    referralToken?: string;
    inviterKey?: string;
  }): Observable<ApiResponse<{ userId: number }>> {
    return this.http.post<ApiResponse<{ userId: number }>>(`${this.apiUrl}/self-register`, data);
  }

  sendRegistrationEmailOtp(email: string): Observable<ApiResponse<string>> {
    return this.http.post<ApiResponse<string>>(`${this.apiUrl}/send-registration-email-otp`, { email });
  }

  verifyRegistrationEmailOtp(email: string, code: string): Observable<ApiResponse<string>> {
    return this.http.post<ApiResponse<string>>(`${this.apiUrl}/verify-registration-email-otp`, { email, code });
  }

  /**
   * Whether a new account must also verify its mobile number by SMS, and the Google client id
   * ("" = no Continue with Google) (Platform console › Settings).
   */
  getRegistrationOptions(): Observable<ApiResponse<RegistrationOptions>> {
    return this.http.get<ApiResponse<RegistrationOptions>>(`${this.apiUrl}/registration-options`);
  }

  /** Create Account, before any code is sent: is the e-mail or mobile number already registered? */
  checkRegistration(email: string, mobileNumber: string): Observable<ApiResponse<RegistrationCheck>> {
    return this.http.post<ApiResponse<RegistrationCheck>>(`${this.apiUrl}/registration-check`, { email, mobileNumber });
  }

  /**
   * "Continue with Google": a Google account that has an account here is signed in (like login-v2);
   * a new one gets its name and e-mail back (signUp) to create the account.
   */
  googleSignIn(credential: string): Observable<ApiResponse<GoogleSignInResult>> {
    return this.http.post<ApiResponse<GoogleSignInResult>>(`${this.apiUrl}/google`, { credential }).pipe(
      tap(res => { if (res.success && res.data?.login) this.setTempSession(res.data.login); })
    );
  }

  /** Creates the account of a Google account (mobile and its SMS code) and signs it in. */
  googleRegister(data: {
    credential: string;
    fullName: string;
    mobileNumber: string;
    mobileOtpCode?: string;
    /** "Skip, verify later": no SMS code (only when the options allow it). */
    verifyLater?: boolean;
    referralToken?: string;
    inviterKey?: string;
  }): Observable<ApiResponse<ExtendedLoginResponse>> {
    return this.http.post<ApiResponse<ExtendedLoginResponse>>(`${this.apiUrl}/google-register`, data).pipe(
      tap(res => { if (res.success && res.data) this.setTempSession(res.data); })
    );
  }

  sendRegistrationMobileOtp(mobileNumber: string): Observable<ApiResponse<string>> {
    return this.http.post<ApiResponse<string>>(`${this.apiUrl}/send-registration-mobile-otp`, { mobileNumber });
  }

  verifyRegistrationMobileOtp(mobileNumber: string, code: string): Observable<ApiResponse<string>> {
    return this.http.post<ApiResponse<string>>(`${this.apiUrl}/verify-registration-mobile-otp`, { mobileNumber, code });
  }

loginWithCompanies(email: string, password: string): Observable<ApiResponse<ExtendedLoginResponse>> {
  return this.http
    .post<ApiResponse<ExtendedLoginResponse>>(`${this.apiUrl}/login-v2`, {
      email,
      password
    })
    .pipe(
      tap(res => {
        if (res.success && res.data) {
          this.setTempSession(res.data);
        }
      })
    );
}
private setTempSession(data: ExtendedLoginResponse): void {
  // Only store temporary login + companies.
  // Do NOT store menus yet because company is not selected.

  tabSession.setItem('temp_login', JSON.stringify(data));

  this._currentUser.set({
    ...data,
    menus: []
  });

  this._menus.set([]);
  this._companies.set(data.companies || []);
}
/**
 * The name, address and phone printed on documents. The list of companies is not kept over a page
 * reload, so the card of the selected one is.
 */
companyCard(): Partial<Company> | null {
  const id = this._selectedCompanyId();
  const listed = this._companies().find(c => c.companyId === id);
  if (listed) return listed;
  try {
    const kept = JSON.parse(tabSession.getItem('selected_company_card') || 'null');
    return kept && kept.companyId === id ? kept : null;
  } catch { return null; }
}

private keepCard(c: Company | undefined): void {
  if (!c) return;   // the list is empty after a reload: what was kept says its own companyId
  const { companyId, companyName, address, city, phoneNumber } = c;
  tabSession.setItem('selected_company_card', JSON.stringify({ companyId, companyName, address, city, phoneNumber }));
}

selectCompany(companyId: number): Observable<ApiResponse<any>> {
    const currentUser = this._currentUser();
  return this.http
    .post<ApiResponse<any>>(`${this.apiUrl}/select-company`, {
      userId: currentUser?.userId,
      companyId
    })
    .pipe(
      tap(res => {
        if (res.success && res.data) {
          const data = res.data;

          tabSession.setItem('encryptz_token', data.token);
          tabSession.setItem('encryptz_user', JSON.stringify(data));
          tabSession.setItem('encryptz_menus', JSON.stringify(data.menus || []));
          tabSession.setItem('selected_company_id', companyId.toString());
          tabSession.setItem('selected_company_role', data.role);

          // a company token has no module or branch yet: forget those of the previous company
          this.clearScope();

          tabSession.removeItem('temp_login');

          this._selectedCompanyId.set(companyId);
          this._selectedCompanyRole.set(data.role);

          this._currentUser.set(data);
          this._menus.set(data.menus || []);

          const existingCompanies = this._companies();
          this.keepCard(existingCompanies.find(c => c.companyId === companyId));

          this._companies.set(
            existingCompanies.map(c => ({
              ...c,
              isLinked: c.companyId === companyId
            }))
          );
        }
      })
    );
}

// ============================================
// MODULE -> BRANCH SCOPING
// ============================================

/** Every module of the catalogue, with whether this user can open it in the selected company. */
getModules(): Observable<ApiResponse<ModuleDto[]>> {
  return this.http.get<ApiResponse<ModuleDto[]>>(`${this.apiUrl}/modules`).pipe(tap(res => {
    if (res.success) this._openModules.set((res.data ?? []).filter(m => m.state === 'Available').map(m => m.moduleKey.toUpperCase()));
  }));
}

/** Personal applications: the same for everybody, no company needed. */
getPersonalApps(): Observable<ApiResponse<PersonalApp[]>> {
  return this.http.get<ApiResponse<PersonalApp[]>>(`${this.apiUrl}/personal-apps`);
}

/** Branches of the selected company for a module. */
getBranches(moduleKey: string): Observable<ApiResponse<LocationDto[]>> {
  return this.http.get<ApiResponse<LocationDto[]>>(`${this.apiUrl}/locations`, { params: { moduleKey } });
}

/**
 * Enter a module at a branch. The API checks the company's subscription and this user's
 * access and re-issues the token; every later call is routed and filtered by it.
 */
setScope(moduleKey: string, locationId: number, locationName = ''): Observable<ApiResponse<LoginResponse>> {
  const companyId = this._selectedCompanyId() ?? this._currentUser()?.companyId ?? 0;
  return this.http
    .post<ApiResponse<LoginResponse>>(`${this.apiUrl}/set-scope`, { companyId, moduleKey, locationId })
    .pipe(timeout({ first: 45_000 }), tap(res => {
      if (res.success && res.data) {
        const data = res.data;
        tabSession.setItem('encryptz_token', data.token);
        tabSession.setItem('encryptz_user', JSON.stringify(data));
        tabSession.setItem('encryptz_menus', JSON.stringify(data.menus || []));
        this._currentUser.set(data);
        this._menus.set(data.menus || []);
        this.persistScope(data.moduleKey || moduleKey, data.locationId || locationId, locationName, data.projectId);
      }
    }));
}

/** Store the module and branch of the session in localStorage + signals. */
private persistScope(moduleKey: string, locationId: number, locationName: string, scopeId?: number): void {
  tabSession.setItem('selected_module_key', moduleKey);
  tabSession.setItem('selected_location_id', locationId.toString());
  tabSession.setItem('selected_location_name', locationName);
  this._selectedModuleKey.set(moduleKey || null);
  this._selectedLocationId.set(locationId || null);
  this._selectedLocationName.set(locationName);

  const rememberKey = this.branchMemoryKey();
  if (rememberKey && locationId) tabSession.setItem(rememberKey, locationId.toString());

  if (scopeId != null) {
    tabSession.setItem('selected_project_id', scopeId.toString());
    this._selectedProjectId.set(scopeId || null);
  }
}

/** Whether this person may open Users & Roles of the selected company. */
getCompanyAccessMe(): Observable<ApiResponse<{ canManage: boolean; canGrant: boolean }>> {
  return this.http.get<ApiResponse<{ canManage: boolean; canGrant: boolean }>>(`${this.companyUrl}/company-access/me`);
}

/** Last branch is kept per user and company, and survives logout, so the step is asked only once. */
private branchMemoryKey(): string | null {
  const user = this._currentUser();
  const companyId = this._selectedCompanyId() ?? user?.companyId;
  return user?.userId && companyId ? `encryptz_last_branch_${user.userId}_${companyId}` : null;
}

/** The branch this user last worked in for the selected company (null = none yet). */
rememberedBranchId(): number | null {
  const key = this.branchMemoryKey();
  const stored = key ? Number(tabSession.getItem(key)) : 0;
  return stored > 0 ? stored : null;
}

/** Forget the module and branch (another company was selected). */
private clearScope(): void {
  this._openModules.set(null);
  tabSession.removeItem('selected_module_key');
  tabSession.removeItem('selected_project_key');
  tabSession.removeItem('selected_project_id');
  tabSession.removeItem('selected_location_id');
  tabSession.removeItem('selected_location_name');
  this._selectedModuleKey.set(null);
  this._selectedProjectId.set(null);
  this._selectedLocationId.set(null);
  this._selectedLocationName.set('');
}

private loadFromStorage(): void {
  const storedUser = tabSession.getItem('encryptz_user');
  const storedMenus = tabSession.getItem('encryptz_menus');
  const storedCompanyId = tabSession.getItem('selected_company_id');
  const storedCompanyRole = tabSession.getItem('selected_company_role');
  const storedProjectId = tabSession.getItem('selected_project_id');
  const storedLocationId = tabSession.getItem('selected_location_id');
  const tempLogin = tabSession.getItem('temp_login');

  if (storedProjectId) this._selectedProjectId.set(+storedProjectId);
  if (storedLocationId) this._selectedLocationId.set(+storedLocationId);
  this._selectedLocationName.set(tabSession.getItem('selected_location_name') || '');

  if (storedUser) {
    try {
      this._currentUser.set(JSON.parse(storedUser));
    } catch {}
  }

  if (storedMenus) {
    try {
      this._menus.set(JSON.parse(storedMenus));
    } catch {}
  }

  if (storedCompanyId) {
    this._selectedCompanyId.set(+storedCompanyId);
  }

  if (storedCompanyRole) {
    this._selectedCompanyRole.set(storedCompanyRole);
  }

  if (tempLogin) {
    try {
      const temp = JSON.parse(tempLogin);
      this._companies.set(temp.companies || []);
      // a reload on the company list: keep the user logged in (as setTempSession does)
      if (!storedUser) this._currentUser.set({ ...temp, menus: [] });
    } catch {}
  }

  // A session scoped by the previous UI has no module stored: it was the Service module.
  const storedModuleKey = tabSession.getItem('selected_module_key');
  this._selectedModuleKey.set(storedModuleKey || legacyModuleKey(this._currentUser()));
}
private setSessionWithCompanies(data: ExtendedLoginResponse): void {

  tabSession.setItem('encryptz_token', data.token);
  tabSession.setItem('encryptz_user', JSON.stringify(data));
  this._currentUser.set(data);
  this._menus.set(data.menus);
  this._companies.set(data.companies || []);
}

  // NEW: Select Company after login
  // selectCompany(companyId: number): Observable<ApiResponse<SelectCompanyResponse>> {
  //   return this.http.post<ApiResponse<SelectCompanyResponse>>(`${this.apiUrl}/select-company`, { companyId })
  //     .pipe(tap(res => {
  //       if (res.success && res.data) {
  //         // Update token with company context
  //         tabSession.setItem('encryptz_token', res.data.token);
  //         this._selectedCompanyId.set(companyId);
  //         this._selectedCompanyRole.set(res.data.role);

  //         // Update current user's role to company-specific role
  //         const currentUser = this._currentUser();
  //         if (currentUser) {
  //           const updatedUser = { ...currentUser, role: res.data.role };
  //           tabSession.setItem('encryptz_user', JSON.stringify(updatedUser));
  //           this._currentUser.set(updatedUser);
  //         }
  //       }
  //     }));
  // }

  /** Whether the user may create a company now, and why not. */
  getCompanyCreation(): Observable<ApiResponse<CompanyCreationState>> {
    return this.http.get<ApiResponse<CompanyCreationState>>(`${this.apiUrl}/company-creation`);
  }

  /** Who creates it comes from the token: nothing about the user is sent. */
  createCompany(form: NewCompanyForm, products?: SignupProduct[]): Observable<ApiResponse<{ companyId: number; provisionStatus: string }>> {
    const text = (value: string) => (value ?? '').trim();
    const referralCode = partnerCode();
    return this.http.post<ApiResponse<{ companyId: number; provisionStatus: string }>>(`${this.apiUrl}/create-company`, {
      ...(products ? { products } : {}),
      companyName: text(form.companyName),
      companyCode: text(form.companyCode).toUpperCase(),
      firstBranchName: text(form.firstBranchName),
      address: text(form.address),
      city: text(form.city),
      phoneNumber: text(form.phoneNumber),
      // the sales partner of the sign-up link, if any (the server ignores an unknown code)
      ...(referralCode ? { referralCode } : {}),
    }).pipe(tap(res => { if (res?.success) forgetPartnerCode(); }));
  }

  /** The applications and plans a new customer may choose (MainDB 84). */
  getSignupCatalogue(): Observable<ApiResponse<SignupApplication[]>> {
    return this.http.get<ApiResponse<SignupApplication[]>>(`${this.apiUrl}/signup-catalogue`);
  }

  /** Ask the platform team to look at a set-up that did not finish. */
  askSetupHelp(companyId: number): Observable<ApiResponse<boolean>> {
    return this.http.post<ApiResponse<boolean>>(`${this.apiUrl}/companies/${companyId}/setup-help`, {});
  }

  retryProvision(companyId: number): Observable<ApiResponse<boolean>> {
    return this.http.post<ApiResponse<boolean>>(`${this.apiUrl}/companies/${companyId}/retry-provision`, {});
  }

  // NEW: Get User's Companies
  getUserCompanies(): Observable<Company[]> {
    return this.http.get<any>(`${this.apiUrl}/user-companies`).pipe(
      // the API answers with { success, data }; callers work with the list
      map(res => (Array.isArray(res) ? res : (res?.data ?? [])) as Company[]),
      tap(companies => {
        this._companies.set(companies);
        // Check if user has companies in storage
        const storedCompanyId = tabSession.getItem('selected_company_id');
        if (storedCompanyId && companies.length > 0) {
          const found = companies.find(c => c.companyId.toString() === storedCompanyId);
          if (found) {
            this._selectedCompanyId.set(found.companyId);
            this._selectedCompanyRole.set(found.roleInCompany);
            this.keepCard(found);
          }
        }
      })
    );
  }

  // NEW: Check if user exists (for admin invite)
  checkUserExists(email: string): Observable<{ exists: boolean; userId?: number; fullName?: string }> {
    return this.http.get<any>(`${this.apiUrl}/check-user`, { params: { email } })
      .pipe(map(res => res?.data ?? res));
  }

  // NEW: Get Pending Invitations
  getPendingInvitations(email: string): Observable<any> {
    return this.http.get<any>(`${this.apiUrl}/pending-invitations`);
  }

  // NEW: Accept Invitation
  acceptInvitation(token: string, projectId: number): Observable<ApiResponse<{ companyId: number; role: string }>> {
  const currentUser = this._currentUser();

  return this.http.post<ApiResponse<{ companyId: number; role: string }>>(
    `${this.apiUrl}/accept-invitation`,
    { token, userId: currentUser?.userId, projectId }   // ✅ correct
  );
}

  // NEW: Get current selected company ID from storage
  getStoredCompanyId(): number | null {
    const id = tabSession.getItem('selected_company_id');
    return id ? parseInt(id) : null;
  }

  // NEW: Clear selected company (on logout)
  clearSelectedCompany(): void {
    tabSession.removeItem('selected_company_id');
    tabSession.removeItem('selected_company_role');
    tabSession.removeItem('selected_company_card');
    this._selectedCompanyId.set(null);
    this._selectedCompanyRole.set(null);
    this._companies.set([]);
    this.clearScope();
  }

  // NEW: Helper to check if user has access to current company
  hasCompanyAccess(): boolean {
    return !!this._selectedCompanyId();
  }
//  private setSessionWithCompanies(data: ExtendedLoginResponse): void {
//     tabSession.setItem('encryptz_token', data.token);
//     tabSession.setItem('encryptz_user', JSON.stringify(data));
//     this._currentUser.set(data);
//     this._menus.set(data.menus);
//     this._companies.set(data.companies || []);

//     // If only one company, auto-select it
//     if (data.companies && data.companies.length === 1) {
//       const singleCompany = data.companies[0];
//       this._selectedCompanyId.set(singleCompany.companyId);
//       this._selectedCompanyRole.set(singleCompany.roleInCompany);
//       tabSession.setItem('selected_company_id', singleCompany.companyId.toString());
//       tabSession.setItem('selected_company_role', singleCompany.roleInCompany);
//     }
//   }

// Encryptz/Auth/auth-service.ts - ADD THESE METHODS

// ============================================
// COMPANY USERS MANAGEMENT
// ============================================

getCompanyUsers(): Observable<any> {
  return this.http.get(`${this.companyUrl}/company/users`);
}

getPendingInvitationsComp(): Observable<any> {
  return this.http.get(`${this.companyUrl}/company/invitations`);
}

cancelInvitation(invitationId: number): Observable<any> {
  return this.http.delete(`${this.companyUrl}/company/invitations/${invitationId}`);
}

updateUserRole(userId: number, newRole: string): Observable<any> {
  return this.http.put(`${this.companyUrl}/company/users/${userId}/role`, { newRole });
}

removeUserFromCompany(userId: number): Observable<any> {
  return this.http.delete(`${this.companyUrl}/company/users/${userId}`);
}
inviteUser(email: string, roleInCompany: string, remarks?: string, projectID?: number): Observable<any> {
  // invitations are for the project the admin is working in
  projectID = projectID ?? this._selectedProjectId() ?? 0;
  return this.http.post(`${this.companyUrl}/company/invite`, {
    email,
    roleInCompany,
    remarks,
    projectID
  });
}
// ============================================
// JOIN REQUESTS
// ============================================

getPendingJoinRequests(): Observable<any> {
  return this.http.get(`${this.companyUrl}/company/requests`);
}

createJoinRequest(companyId: number, requestedRole: string, remarks?: string): Observable<any> {
  return this.http.post(`${this.companyUrl}/company/requests`, { companyId, requestedRole, remarks });
}

approveJoinRequest(requestId: number): Observable<any> {
  return this.http.put(`${this.companyUrl}/company/requests/${requestId}/approve`, {});
}

rejectJoinRequest(requestId: number, reason: string): Observable<any> {
  return this.http.put(`${this.companyUrl}/company/requests/${requestId}/reject`, { reason });
}

getAllCompanies(): Observable<any> {
  return this.http.get(`${this.companyUrl}/company/all`);
}
getMyJoinRequests(): Observable<any[]> {
  return this.http.get<any>(`${this.companyUrl}/company/my-requests`)
    .pipe(map(res => (Array.isArray(res) ? res : (res?.data ?? [])) as any[]));
}

// Cancel user's own join request
cancelJoinRequest(requestId: number): Observable<any> {
  return this.http.delete(`${this.companyUrl}/company/requests/${requestId}`);
}
// auth-service.ts - searchUsers method

searchUsers(searchTerm: string): Observable<any> {
  return this.http.get(`${this.apiUrl}/users/search`, {
    params: { searchTerm }
  });
}
// auth-service.ts - ADD THIS METHOD

// Reject invitation
rejectInvitation(invitationId: number): Observable<any> {
  return this.http.delete(`${this.apiUrl}/invitations/${invitationId}/reject`);
}

// ============================================
// PASSWORD MANAGEMENT
// ============================================

forgotPassword(email: string): Observable<ApiResponse<string>> {
  return this.http.post<ApiResponse<string>>(`${this.apiUrl}/forgot-password`, { email });
}

resetPassword(data: { email: string; otpCode: string; newPassword: string }): Observable<ApiResponse<string>> {
  return this.http.post<ApiResponse<string>>(`${this.apiUrl}/reset-password`, data);
}

// ============================================
// MY PROFILE (the logged-in user, main database)
// ============================================

/** The signed-in person's mobile and whether it still has to be verified. */
getMyMobileStatus(): Observable<ApiResponse<MobileStatus>> {
  return this.http.get<ApiResponse<MobileStatus>>(`${this.apiUrl}/me/mobile-status`);
}

/** Sends the SMS code to the signed-in person's own mobile. */
sendMyMobileCode(): Observable<ApiResponse<string>> {
  return this.http.post<ApiResponse<string>>(`${this.apiUrl}/me/mobile/send-code`, {});
}

/** Checks the SMS code; the answer is the new status. */
verifyMyMobile(code: string): Observable<ApiResponse<MobileStatus>> {
  return this.http.post<ApiResponse<MobileStatus>>(`${this.apiUrl}/me/mobile/verify`, { code });
}

getMyProfile(): Observable<ApiResponse<MyProfile>> {
  return this.http.get<ApiResponse<MyProfile>>(`${this.apiUrl}/me`);
}

updateMyProfile(data: { fullName: string; mobileNumber: string }): Observable<ApiResponse<MyProfile>> {
  return this.http.put<ApiResponse<MyProfile>>(`${this.apiUrl}/me`, data).pipe(
    tap(res => {
      if (res.success && res.data) {
        this.updateCurrentUser({ fullName: res.data.fullName, mobileNumber: res.data.mobileNumber });
      }
    })
  );
}

changeMyPassword(oldPassword: string, newPassword: string): Observable<ApiResponse<string>> {
  return this.http.post<ApiResponse<string>>(`${this.apiUrl}/me/change-password`, { oldPassword, newPassword });
}

changePassword(data: { oldPassword: string; newPassword: string ; userId : number, Username: string }): Observable<ApiResponse<string>> {
  return this.http.post<ApiResponse<string>>(`${this.apiUrl}/change-password`, data);
}
}
