import { daysUntil, overUserLimit, planNeedsAction, planStatus, tierText, todayIso, usedOfText, usersText } from './company-entitlement';
import { ownerInviteClosed } from '../components/owner-invite-component/owner-invite-component';

describe("the company's Subscription page", () => {
  const today = '2026-12-08';

  it('says what each plan is now and until when', () => {
    expect(planStatus({ state: 'Trial', endsOn: '2026-12-15T00:00:00' }, today)).toBe('Trial until 2026-12-15 (7 days left)');
    expect(planStatus({ state: 'Active', endsOn: '2026-12-09' }, today)).toBe('Paid until 2026-12-09 (1 day left)');
    expect(planStatus({ state: 'Active', endsOn: '2026-12-08' }, today)).toBe('Paid until 2026-12-08 (ends today)');
    expect(planStatus({ state: 'Grace', endsOn: '2026-12-10' }, today)).toContain('free plan');
    expect(planStatus({ state: 'Free', endsOn: null }, today)).toBe('Free plan');
  });

  it('marks a plan ending within a week, and grace days', () => {
    expect(planNeedsAction({ state: 'Trial', endsOn: '2026-12-15' }, today)).toBe(true);
    expect(planNeedsAction({ state: 'Active', endsOn: '2026-12-16' }, today)).toBe(false);
    expect(planNeedsAction({ state: 'Grace', endsOn: '2026-12-20' }, today)).toBe(true);
    expect(planNeedsAction({ state: 'Free', endsOn: null }, today)).toBe(false);
  });

  it('counts users against the plan', () => {
    expect(usersText({ usedUsers: 3, licensedUsers: 5 })).toBe('3 of 5 users');
    expect(usersText({ usedUsers: 1, licensedUsers: null })).toBe('1 user (no limit)');
    expect(overUserLimit({ enforced: true, usedUsers: 6, licensedUsers: 5 })).toBe(true);
    expect(overUserLimit({ enforced: false, usedUsers: 6, licensedUsers: 5 })).toBe(false);
    expect(overUserLimit({ enforced: true, usedUsers: 6, licensedUsers: null })).toBe(false);
  });

  it('works in calendar days', () => {
    expect(daysUntil('2026-12-01', today)).toBe(-7);
    expect(daysUntil(null, today)).toBeNull();
    expect(todayIso(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});

describe("the owner's invitation", () => {
  it('can be accepted only while it waits', () => {
    expect(ownerInviteClosed('Waiting')).toBeNull();
    for (const s of ['Accepted', 'Expired', 'Replaced', 'Other']) expect(ownerInviteClosed(s)).toBeTruthy();
  });
});

describe('the Subscription page: tier, users and branches', () => {
  it('subscription page shows tier, users and branches', () => {
    expect(tierText({ tierName: 'Standard' })).toBe('Standard');
    expect(tierText({ tierName: null })).toBe('');
    expect(usedOfText(3, 5, 'Users')).toBe('Users 3 of 5');
    expect(usedOfText(2, null, 'Branches')).toBe('Branches 2 of no limit');
    expect(usedOfText(null, 4, 'Branches')).toBe('Branches 4 licensed');
  });
});
