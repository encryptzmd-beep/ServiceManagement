/**
 * Finance themes (docs/mockups/finance-theme-chooser.html). The choice is kept against the person
 * (MainDB 121, PUT api/finance/me/theme); a copy on this device shows it at once on the next visit,
 * before the server answers. The colours are the tokens of _finance-theme.scss.
 */
export type FinanceTheme = 'navy' | 'teal' | 'light' | 'dark';

export interface FinanceThemeOption { id: FinanceTheme; label: string; hint: string; }

export const FINANCE_THEMES: FinanceThemeOption[] = [
  { id: 'navy', label: 'Navy', hint: 'The brand colours. Default.' },
  { id: 'teal', label: 'Teal', hint: 'Slate and teal, calm.' },
  { id: 'light', label: 'Light', hint: 'White menu, blue actions.' },
  { id: 'dark', label: 'Dark', hint: 'Dark screens for night work.' },
];

export const FINANCE_THEME_DEFAULT: FinanceTheme = 'navy';
/** The device copy of the person's choice. */
export const FINANCE_THEME_KEY = 'ez.finance.theme';
/** Set on <html> while a Finance page is open. */
export const FINANCE_THEME_ATTR = 'data-fin-theme';

/** A known theme, or the default for anything else. */
export function financeTheme(value: string | null | undefined): FinanceTheme {
  const v = (value ?? '').trim().toLowerCase();
  return (FINANCE_THEMES.find(t => t.id === v)?.id) ?? FINANCE_THEME_DEFAULT;
}

/** ← → (and ↑ ↓) move through the four themes, round. */
export function nextTheme(current: FinanceTheme, step: number): FinanceTheme {
  const i = FINANCE_THEMES.findIndex(t => t.id === current);
  const n = FINANCE_THEMES.length;
  return FINANCE_THEMES[((i < 0 ? 0 : i) + step + n) % n].id;
}
