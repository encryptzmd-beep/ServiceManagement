import { describe, expect, it } from 'vitest';
import { buildText, endFacts, planChips, planText, tenantInitials, usersMeter } from './subscriptions-helpers';

describe('Subscriptions list', () => {
  it('splits the plans into chips, also with the broken separator', () => {
    const c = planChips('Sales: Free (Free) Â· Supply Chain: Free (Free) Â· Operations: Free (Free)');
    expect(c.map(x => x.app)).toEqual(['Sales', 'Supply Chain', 'Operations']);
    expect(c[0]).toMatchObject({ plan: 'Free', state: 'Free', tone: 'free', text: 'Free', count: 1 });
    expect(planChips('CRM: Basic (Active) · Sales: Pro (Trial)').map(x => x.text)).toEqual(['Basic', 'Pro · trial']);
  });

  it('puts the same application and plan twice into one chip', () => {
    const c = planChips('Sales: Free (Free) · Sales: Free (Free) · Operations: Free (Free)');
    expect(c.length).toBe(2);
    expect(c[0].count).toBe(2);
  });

  it('reads no plan as no chip', () => {
    expect(planChips('')).toEqual([]);
    expect(planChips(null)).toEqual([]);
  });

  it('colours and words the states', () => {
    expect(planChips('CRM: Basic (Grace)')[0]).toMatchObject({ tone: 'grace', text: 'Basic · grace' });
    expect(planChips('CRM: Basic (Expired)')[0].tone).toBe('bad');
    expect(planText('Basic', 'Active')).toBe('Basic');
  });

  it('makes two initials', () => {
    expect(tenantInitials('ZELOVA TECHNOLOGIES')).toBe('ZT');
    expect(tenantInitials('Felix Fitness (Demo)')).toBe('FF');
    expect(tenantInitials('Acme')).toBe('AC');
    expect(tenantInitials('')).toBe('?');
  });

  it('measures the users', () => {
    expect(usersMeter(1, 1)).toEqual({ text: '1 of 1', pct: 100, full: true });
    expect(usersMeter(1, 2)).toEqual({ text: '1 of 2', pct: 50, full: false });
    expect(usersMeter(0, null)).toEqual({ text: '0 · no limit', pct: null, full: false });
  });

  it('says when the next end is', () => {
    expect(endFacts('2026-12-15', '2026-12-13')).toEqual({ date: '15 Dec 2026', left: 'in 2 days', soon: true });
    expect(endFacts('2027-05-01', '2026-12-13')?.soon).toBe(false);
    expect(endFacts('2026-12-12', '2026-12-13')?.left).toBe('1 day ago');
    expect(endFacts(null, '2026-12-13')).toBeNull();
  });

  it('words the database build', () => {
    expect(buildText('Ready')).toBe('');
    expect(buildText('None')).toBe('Not built');
    expect(buildText('Failed')).toBe('Build failed');
  });
});
