import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { PlatformSessionService } from '../platform-session';
import { PlatformAccountComponent } from './platform-account';

describe('PlatformAccountComponent: trusted browsers', () => {
  const chrome = { id: 7, createdAt: '2026-12-11T10:00:00', expiresAt: '2027-01-10T10:00:00', lastUsedAt: null,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36', isThisBrowser: true };
  const edge = { id: 3, createdAt: '2026-12-02T09:00:00', expiresAt: '2027-01-01T09:00:00', lastUsedAt: '2026-12-05T18:30:00',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0', isThisBrowser: false };

  const create = (list: any[]) => {
    const session = {
      me: () => ({ platformUserId: 1, fullName: 'Leo', email: 'leo@example.com', mobileNumber: '', isAdmin: true, permissions: [] }),
      trustedBrowsers: vi.fn(() => of({ success: true, message: '', data: list })),
      forgetTrustedBrowser: vi.fn(() => of({ success: true, message: 'Forgotten.', data: null })),
      forgetAllTrustedBrowsers: vi.fn(() => of({ success: true, message: 'Forgotten.', data: null })),
      changePassword: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [PlatformAccountComponent],
      providers: [{ provide: PlatformSessionService, useValue: session }, { provide: Router, useValue: { navigate: vi.fn() } }],
    });
    const fixture = TestBed.createComponent(PlatformAccountComponent);
    fixture.detectChanges();
    return { fixture, session };
  };
  const text = (f: any) => (f.nativeElement.textContent as string).replace(/\s+/g, ' ');

  it('lists each trusted browser by name, marks this one, with its dates', () => {
    const { fixture } = create([chrome, edge]);
    const rows = fixture.nativeElement.querySelectorAll('.pa-browsers li');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('Chrome on Windows');
    expect(rows[0].textContent).toContain('This browser');
    expect(rows[0].textContent).toContain('Trusted 11 Dec 2026');
    expect(rows[1].textContent).toContain('Edge on Windows');
    expect(rows[1].textContent).not.toContain('This browser');
    expect(rows[1].textContent).toContain('last used');
  });

  it('Forget forgets that one browser and reads the list again', () => {
    const { fixture, session } = create([chrome, edge]);
    (fixture.nativeElement.querySelectorAll('.pa-browsers li button')[1] as HTMLButtonElement).click();
    expect(session.forgetTrustedBrowser).toHaveBeenCalledWith(3);
    expect(session.trustedBrowsers).toHaveBeenCalledTimes(2);
  });

  it('Forget all trusted browsers', () => {
    const { fixture, session } = create([chrome]);
    (fixture.nativeElement.querySelector('.pa-forget-all') as HTMLButtonElement).click();
    expect(session.forgetAllTrustedBrowsers).toHaveBeenCalled();
  });

  it('says so when no browser is trusted', () => {
    const { fixture } = create([]);
    expect(text(fixture)).toContain('No trusted browser.');
    expect(fixture.nativeElement.querySelector('.pa-forget-all')).toBeNull();
  });
});
