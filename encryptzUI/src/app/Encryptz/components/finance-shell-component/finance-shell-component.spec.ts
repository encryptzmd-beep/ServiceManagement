import { TestBed } from '@angular/core/testing';
import { Component, NO_ERRORS_SCHEMA } from '@angular/core';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FINANCE_PIN_KEY, FinanceShellComponent } from './finance-shell-component';
import { FINANCE_MENU, financeGroupOf, pageOwnsKey } from './finance-menu';
import { Router } from '@angular/router';
import { vi } from 'vitest';
import { FINANCE_THEME_ATTR, FINANCE_THEME_KEY, financeTheme, nextTheme } from './finance-theme';

@Component({ selector: 'app-header', standalone: true, template: '' }) class FakeHeader {}
@Component({ selector: 'app-footer', standalone: true, template: '' }) class FakeFooter {}
@Component({ selector: 'app-platform-notices', standalone: true, template: '' }) class FakeNotices {}

describe('FinanceShellComponent', () => {
  let rights: any = {};
  let saveTheme = vi.fn((t: string) => of({ success: true, message: '', data: t }));
  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceShellComponent], providers: [provideRouter([]),
      { provide: FinanceService, useValue: { me: () => of({ success: true, message: '', data: { userId: 1, isOwner: false, enabled: true, ...rights } }), saveTheme: (t: string) => saveTheme(t) } }] });
    TestBed.overrideComponent(FinanceShellComponent, {
      set: { imports: [FakeHeader, FakeFooter, FakeNotices], schemas: [NO_ERRORS_SCHEMA] },
    });
    const f = TestBed.createComponent(FinanceShellComponent);
    f.detectChanges();
    return f;
  };

  beforeEach(() => {
    localStorage.removeItem(FINANCE_PIN_KEY); localStorage.removeItem(FINANCE_THEME_KEY); rights = {};
    document.documentElement.removeAttribute(FINANCE_THEME_ATTR);
    saveTheme = vi.fn((t: string) => of({ success: true, message: '', data: t }));
  });

  it('starts collapsed: icons only, no sub-menu open', () => {
    const f = create();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.ri').length).toBe(FINANCE_MENU.length + 2);   // the groups, Theme and the pin
    expect(el.querySelector('.fin-side.pinned')).toBeNull();
    expect(el.querySelector('.fly')).toBeNull();
  });

  it('clicking an icon opens its sub-menu; Esc closes it', () => {
    const f = create();
    const el = f.nativeElement as HTMLElement;
    const settings = Array.from(el.querySelectorAll('.ri')).find(b => b.textContent?.includes('Settings')) as HTMLButtonElement;
    settings.click();
    f.detectChanges();
    expect(el.querySelector('.fly')!.textContent).toContain('Finance Settings');
    // pages not built yet are shown, not linked
    expect(el.querySelector('.fly .soon')!.textContent).toContain('Print Templates');
    expect(el.querySelector('.fly .fh')!.textContent).toContain('1 of 5 ready');
    expect(el.querySelectorAll('.fly a.fi').length).toBe(1);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    f.detectChanges();
    expect(el.querySelector('.fly')).toBeNull();
  });

  it('Ctrl+P presses the page\'s Print button instead of printing the screen', () => {
    const f = create();
    const el = f.nativeElement as HTMLElement;
    const btn = document.createElement('button');
    btn.setAttribute('data-tb', 'print');
    let pressed = 0;
    btn.addEventListener('click', () => pressed++);
    el.appendChild(btn);
    const ev = new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, cancelable: true });
    document.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(pressed).toBe(1);
  });

  it('» pins the full menu and remembers it', () => {
    const f = create();
    f.componentInstance.togglePin();
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('.fin-side.pinned')).not.toBeNull();
    expect(localStorage.getItem(FINANCE_PIN_KEY)).toBe('1');
    expect(create().componentInstance.pinned()).toBe(true);
  });

  it('shows the Audit Trail link only with View on it', () => {
    const audit = (el: HTMLElement) => Array.from(el.querySelectorAll('a.ti')).some(a => a.textContent?.includes('Audit Trail'));
    expect(audit(create().nativeElement)).toBe(false);
    rights = { auditTrail: { view: true, create: false, edit: false } };
    const f = create();
    expect(audit(f.nativeElement)).toBe(true);
    expect(financeGroupOf('/finance/audit/trail')).toBe('audit');
  });

  it('F7 opens a new journal with View on it; Alt+L stays with a voucher page (its line narration)', () => {
    rights = { journal: { view: true, create: true, edit: true } };
    const f = create();
    const router = TestBed.inject(Router);
    const go = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7', cancelable: true }));
    expect(go).toHaveBeenCalledWith('/finance/vouchers/journal?open=new');
    expect(pageOwnsKey('/finance/vouchers/journal?open=3', 'Alt+L')).toBe(true);
    expect(pageOwnsKey('/finance/masters/groups', 'Alt+L')).toBe(false);
    f.destroy();
  });

  it('Ctrl+F8 opens a new credit note and Ctrl+F9 a debit note, each only with View on it', () => {
    rights = { creditNote: { view: true, create: true, edit: true } };
    const f = create();
    const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', ctrlKey: true, cancelable: true }));
    expect(go).toHaveBeenCalledWith('/finance/vouchers/credit-note?open=new');
    go.mockClear();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F9', ctrlKey: true, cancelable: true }));
    expect(go).not.toHaveBeenCalled();
    f.destroy();
  });

  it('knows the group of a page', () => {
    expect(financeGroupOf('/finance/settings/general')).toBe('settings');
    expect(financeGroupOf('/finance/unknown')).toBeNull();
  });

  describe('theme chooser', () => {
    const themeButton = (el: HTMLElement) => el.querySelector('.ri.theme') as HTMLButtonElement;

    it('starts with Navy and sets it on the page', () => {
      create();
      expect(document.documentElement.getAttribute(FINANCE_THEME_ATTR)).toBe('navy');
    });

    it('opens with four themes, the chosen one ticked', () => {
      const f = create();
      const el = f.nativeElement as HTMLElement;
      themeButton(el).click();
      f.detectChanges();
      const ops = Array.from(el.querySelectorAll('.tp-op')) as HTMLElement[];
      expect(ops.map(o => o.dataset['theme'])).toEqual(['navy', 'teal', 'light', 'dark']);
      expect(el.querySelector('.tp-op.on')!.textContent).toContain('Navy');
    });

    it('a click changes the look at once, keeps it against the person and on this device', () => {
      const f = create();
      const el = f.nativeElement as HTMLElement;
      themeButton(el).click();
      f.detectChanges();
      (el.querySelector('.tp-op[data-theme="dark"]') as HTMLButtonElement).click();
      f.detectChanges();
      expect(document.documentElement.getAttribute(FINANCE_THEME_ATTR)).toBe('dark');
      expect(saveTheme).toHaveBeenCalledWith('dark');
      expect(localStorage.getItem(FINANCE_THEME_KEY)).toBe('dark');
      expect(el.querySelector('.tp-op.on')!.textContent).toContain('Dark');
    });

    it('choosing the theme already on saves nothing', () => {
      const f = create();
      const el = f.nativeElement as HTMLElement;
      themeButton(el).click();
      f.detectChanges();
      (el.querySelector('.tp-op[data-theme="navy"]') as HTMLButtonElement).click();
      expect(saveTheme).not.toHaveBeenCalled();
    });

    it("the person's theme from the server wins over this device's copy", () => {
      localStorage.setItem(FINANCE_THEME_KEY, 'teal');
      rights = { theme: 'light' };
      create();
      expect(document.documentElement.getAttribute(FINANCE_THEME_ATTR)).toBe('light');
      expect(localStorage.getItem(FINANCE_THEME_KEY)).toBe('light');
    });

    it('arrow keys move through the themes; Esc closes', () => {
      const f = create();
      const el = f.nativeElement as HTMLElement;
      themeButton(el).click();
      f.detectChanges();
      el.querySelector('.tp')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      f.detectChanges();
      expect(document.documentElement.getAttribute(FINANCE_THEME_ATTR)).toBe('teal');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      f.detectChanges();
      expect(el.querySelector('.tp')).toBeNull();
    });

    it('leaving Finance takes the theme off the page', () => {
      const f = create();
      f.destroy();
      expect(document.documentElement.hasAttribute(FINANCE_THEME_ATTR)).toBe(false);
    });

    it('an unknown value shows Navy; the keys go round', () => {
      expect(financeTheme('pink')).toBe('navy');
      expect(financeTheme(' DARK ')).toBe('dark');
      expect(nextTheme('dark', 1)).toBe('navy');
      expect(nextTheme('navy', -1)).toBe('dark');
    });
  });
});
