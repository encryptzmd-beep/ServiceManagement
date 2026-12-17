import { TestBed } from '@angular/core/testing';
import { Component, NO_ERRORS_SCHEMA } from '@angular/core';
import { provideRouter } from '@angular/router';
import { FINANCE_PIN_KEY, FinanceShellComponent } from './finance-shell-component';
import { FINANCE_MENU, financeGroupOf } from './finance-menu';

@Component({ selector: 'app-header', standalone: true, template: '' }) class FakeHeader {}
@Component({ selector: 'app-footer', standalone: true, template: '' }) class FakeFooter {}
@Component({ selector: 'app-platform-notices', standalone: true, template: '' }) class FakeNotices {}

describe('FinanceShellComponent', () => {
  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceShellComponent], providers: [provideRouter([])] });
    TestBed.overrideComponent(FinanceShellComponent, {
      set: { imports: [FakeHeader, FakeFooter, FakeNotices], schemas: [NO_ERRORS_SCHEMA] },
    });
    const f = TestBed.createComponent(FinanceShellComponent);
    f.detectChanges();
    return f;
  };

  beforeEach(() => localStorage.removeItem(FINANCE_PIN_KEY));

  it('starts collapsed: icons only, no sub-menu open', () => {
    const f = create();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.ri').length).toBe(FINANCE_MENU.length + 1);   // the groups and the pin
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
    expect(el.querySelector('.fly .fi.soon')!.textContent).toContain('Soon');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    f.detectChanges();
    expect(el.querySelector('.fly')).toBeNull();
  });

  it('» pins the full menu and remembers it', () => {
    const f = create();
    f.componentInstance.togglePin();
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('.fin-side.pinned')).not.toBeNull();
    expect(localStorage.getItem(FINANCE_PIN_KEY)).toBe('1');
    expect(create().componentInstance.pinned()).toBe(true);
  });

  it('knows the group of a page', () => {
    expect(financeGroupOf('/finance/settings/general')).toBe('settings');
    expect(financeGroupOf('/finance/unknown')).toBeNull();
  });
});
