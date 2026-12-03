import { HttpClient } from '@angular/common/http';
import { Injectable, effect, inject, signal } from '@angular/core';
import { environment } from '../../../environments/environment';
import { AuthService } from '../Auth/auth-service';

const KEY = 'company_logo';

/**
 * The selected company's logo from Print Settings, for the header of the signed-in screens.
 * Read once per company and kept for the browser tab; '' when the company has none.
 */
@Injectable({ providedIn: 'root' })
export class CompanyLogoService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private url = `${environment.apiUrl}/api/company-access/logo`;
  private loadedFor: number | null = null;

  readonly logo = signal<string>('');

  constructor() {
    // a change of company shows that company's logo
    effect(() => {
      const id = this.companyId();
      if (id && id !== this.loadedFor) this.load(id);
      if (!id) { this.loadedFor = null; this.logo.set(''); }
    });
  }

  /** The company the session works in: the one picked, or the one of the login. */
  private companyId(): number | null {
    return this.auth.selectedCompanyId() ?? this.auth.currentUser()?.companyId ?? null;
  }

  /** Read the logo again, e.g. after Print Settings saved a new one. */
  refresh(): void {
    const id = this.companyId();
    if (id) this.load(id, true);
  }

  private load(companyId: number, fresh = false): void {
    this.loadedFor = companyId;
    const cached = fresh ? null : this.cached(companyId);
    if (cached !== null) { this.logo.set(cached); return; }
    this.logo.set('');
    this.http.get<{ success: boolean; data?: string }>(this.url).subscribe({
      next: r => {
        if (this.loadedFor !== companyId) return;
        const logo = r?.success && r.data ? r.data : '';
        this.logo.set(logo);
        try { sessionStorage.setItem(KEY, JSON.stringify({ companyId, logo })); } catch { /* a full store: it is read again next time */ }
      },
      error: () => { /* no logo: the header shows the name */ },
    });
  }

  private cached(companyId: number): string | null {
    try {
      const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
      return saved?.companyId === companyId && typeof saved.logo === 'string' ? saved.logo : null;
    } catch { return null; }
  }
}
