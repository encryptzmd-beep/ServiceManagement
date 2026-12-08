import { tabSession } from './tab-session';

describe('support tab (MainDB 55)', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

  it('keeps its session in the tab and never touches the shared one', () => {
    localStorage.setItem('encryptz_token', 'own-token');
    localStorage.setItem('encryptz_user', JSON.stringify({ userId: 4 }));
    tabSession.start();
    expect(sessionStorage.getItem('encryptz_token')).toBe('own-token');

    tabSession.beginSupport();
    expect(tabSession.isSupport()).toBe(true);
    expect(tabSession.getItem('encryptz_token')).toBeNull();            // the copied session is gone

    tabSession.setItem('encryptz_token', 'support-token');
    tabSession.setItem('temp_login', '{}');
    expect(localStorage.getItem('encryptz_token')).toBe('own-token');   // the other tabs keep theirs
    expect(localStorage.getItem('temp_login')).toBeNull();
    expect(tabSession.getItem('encryptz_token')).toBe('support-token');

    tabSession.start();                                                 // a reload keeps the support session
    expect(tabSession.getItem('encryptz_token')).toBe('support-token');

    tabSession.removeItem('encryptz_token');
    expect(localStorage.getItem('encryptz_token')).toBe('own-token');
  });

  it('ends without a trace and stays apart, so a late refusal never signs the other tabs out', () => {
    localStorage.setItem('encryptz_token', 'own-token');
    localStorage.setItem('encryptz_user', JSON.stringify({ userId: 4 }));
    tabSession.beginSupport();
    tabSession.setItem('encryptz_token', 'support-token');
    tabSession.endSupport();
    expect(sessionStorage.getItem('encryptz_token')).toBeNull();

    // a second request of the ended tab answered 401: the sign-out still stays in this tab
    expect(tabSession.isSupport()).toBe(true);
    tabSession.removeItem('encryptz_token');
    tabSession.removeItem('encryptz_user');
    expect(localStorage.getItem('encryptz_token')).toBe('own-token');
    tabSession.start();
    expect(tabSession.getItem('encryptz_token')).toBeNull();            // it does not take the shared session either

    tabSession.beginSupport();                                          // a new code in the same tab works again
    expect(tabSession.isSupport()).toBe(true);
  });
});
