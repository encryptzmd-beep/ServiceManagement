/** What belongs to one browser tab: its token (issued for one module), company, branch and menus. */
const TAB_KEYS = [
  'encryptz_token', 'encryptz_user', 'encryptz_menus',
  'selected_company_id', 'selected_company_role', 'selected_project_key', 'selected_project_id',
  'selected_location_id', 'selected_module_key', 'selected_location_name',
];
const isTabKey = (key: string) => TAB_KEYS.includes(key);

/** Marks a support tab (MainDB 55): its session lives in this tab only and never reaches the others. */
const SUPPORT_FLAG = 'encryptz_support';
// '1' while it works, 'ended' after: an ended support tab stays apart, so a late answer of one of its
// requests can never sign the other tabs out (it ends at the 'Support session ended' page)
const inSupportTab = () => { const v = sessionStorage.getItem(SUPPORT_FLAG); return v === '1' || v === 'ended'; };

const userIdOf = (json: string | null): unknown => {
  try { return json ? JSON.parse(json)?.userId ?? null : null; } catch { return null; }
};

/**
 * Each tab keeps its own module and screens. The tab reads its own copy (sessionStorage); every
 * write also goes to localStorage, so a NEW tab starts from the last choice. Logging out, or
 * another person logging in, still reaches every tab (see the storage listener of AuthService).
 */
export const tabSession = {
  /** On start: a tab with no copy takes the shared session; a copy of a session that ended is dropped. */
  start(): void {
    if (inSupportTab()) return;
    const shared = localStorage.getItem('encryptz_token');
    const own = sessionStorage.getItem('encryptz_token');
    const sameUser = userIdOf(localStorage.getItem('encryptz_user')) === userIdOf(sessionStorage.getItem('encryptz_user'));
    if (own && shared && sameUser) return;
    this.forgetTab();
    for (const key of TAB_KEYS) {
      const value = localStorage.getItem(key);
      if (value !== null) sessionStorage.setItem(key, value);
    }
  },

  forgetTab(): void {
    for (const key of TAB_KEYS) sessionStorage.removeItem(key);
  },

  getItem(key: string): string | null {
    return isTabKey(key) || inSupportTab() ? sessionStorage.getItem(key) : localStorage.getItem(key);
  },

  setItem(key: string, value: string): void {
    if (isTabKey(key) || inSupportTab()) sessionStorage.setItem(key, value);
    if (!inSupportTab()) localStorage.setItem(key, value);
  },

  removeItem(key: string): void {
    if (isTabKey(key) || inSupportTab()) sessionStorage.removeItem(key);
    if (!inSupportTab()) localStorage.removeItem(key);
  },

  /** A support tab: Encryptz support working in a company that gave access; kept apart from the other tabs. */
  isSupport(): boolean { return inSupportTab(); },

  /** Makes this tab a support tab: whatever session it copied is dropped, nothing is written to the shared session. */
  beginSupport(): void {
    this.forgetTab();
    sessionStorage.removeItem('temp_login');
    sessionStorage.setItem(SUPPORT_FLAG, '1');
  },

  /** Ends the support tab: its session is gone, the tab stays apart (closing it ends it); the other tabs were never touched. */
  endSupport(): void {
    this.forgetTab();
    sessionStorage.removeItem('temp_login');
    sessionStorage.setItem(SUPPORT_FLAG, 'ended');
  },

  userIdOf,
};
