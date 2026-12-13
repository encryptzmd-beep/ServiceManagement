import type { SupportQueueRow, TenantProfileMember } from '../platform-api';
import { contactsOf, filterMembers, filterTickets, initialsOf, tabFrom, tabsFor, whenText } from './tenant-profile-helpers';

const member = (p: Partial<TenantProfileMember>): TenantProfileMember => ({
  userId: 1, fullName: 'Meera Nair', email: 'meera.nair@example.invalid', mobileNumber: '9000000011', individualId: 'EZ-1',
  roleInCompany: 'User', isCreator: false, isActive: true, assignedAt: null, lastActiveAt: null, applications: '', ...p,
});
const ticket = (p: Partial<SupportQueueRow>): SupportQueueRow => ({
  ticketId: 1, ticketNo: 'ST-0042', subject: 'Invoice print shows wrong GST', status: 'Open', priority: 'High', moduleName: 'CRM',
  companyId: 629, companyName: null, companyCode: null, raisedByName: 'Meera Nair', assignedTo: null, assignedToName: null,
  createdAt: '2026-12-10T10:00:00', updatedAt: '2026-12-12T09:00:00', platformUnread: false, lastCustomerAt: null, ...p,
});

describe('tenant page tabs', () => {
  it('hides Support tickets without support.tickets', () => {
    expect(tabsFor(false).map(t => t.key)).not.toContain('tickets');
    expect(tabsFor(true).map(t => t.key)).toEqual(['overview', 'subs', 'users', 'branches', 'tickets', 'db', 'history']);
  });

  it('opens the tab named in the address, Overview otherwise', () => {
    expect(tabFrom('db', false)).toBe('db');
    expect(tabFrom('tickets', false)).toBe('overview');
    expect(tabFrom('nonsense', true)).toBe('overview');
    expect(tabFrom('payments', true)).toBe('overview');
    expect(tabFrom(null, true)).toBe('overview');
  });
});

describe('tenant contacts and members', () => {
  it('lists the creator first, then active administrators, at most four', () => {
    const list = [
      member({ userId: 1, fullName: 'Rajesh Kumar', roleInCompany: 'Admin' }),
      member({ userId: 2, fullName: 'Meera Nair', roleInCompany: 'Admin', isCreator: true }),
      member({ userId: 3, fullName: 'Anil Thomas', roleInCompany: 'Sales Executive' }),
      member({ userId: 4, fullName: 'Divya Pillai', roleInCompany: 'Admin', isActive: false }),
    ];
    expect(contactsOf(list).map(m => m.userId)).toEqual([2, 1]);
  });

  it('searches name, e-mail, mobile and Individual ID', () => {
    const list = [member({ userId: 1 }), member({ userId: 2, fullName: 'Anil Thomas', email: 'anil@example.invalid', mobileNumber: '9000000013', individualId: 'EZ-2' })];
    expect(filterMembers(list, 'anil').map(m => m.userId)).toEqual([2]);
    expect(filterMembers(list, '0013').map(m => m.userId)).toEqual([2]);
    expect(filterMembers(list, 'ez-1').map(m => m.userId)).toEqual([1]);
    expect(filterMembers(list, '  ')).toHaveLength(2);
  });
});

describe('tenant tickets', () => {
  const rows = [ticket({ ticketId: 1 }), ticket({ ticketId: 2, ticketNo: 'ST-0039', subject: 'Add a second branch', status: 'WaitingOnCustomer' }),
    ticket({ ticketId: 3, ticketNo: 'ST-0031', subject: 'Cannot add technician', status: 'Resolved' })];

  it('filters by status, open-or-waiting and words', () => {
    expect(filterTickets(rows, '', '')).toHaveLength(3);
    expect(filterTickets(rows, 'active', '').map(t => t.ticketId)).toEqual([1, 2]);
    expect(filterTickets(rows, 'Resolved', '').map(t => t.ticketId)).toEqual([3]);
    expect(filterTickets(rows, '', 'st-0039').map(t => t.ticketId)).toEqual([2]);
    expect(filterTickets(rows, '', 'branch').map(t => t.ticketId)).toEqual([2]);
  });
});

describe('tenant display words', () => {
  it('says today, yesterday or the date', () => {
    expect(whenText('2026-12-12T09:12:00', '2026-12-12')).toBe('today 09:12');
    expect(whenText('2026-12-11T20:00:00', '2026-12-12')).toBe('yesterday');
    expect(whenText('2026-12-08T10:00:00', '2026-12-12')).toBe('08 Dec 2026');
    expect(whenText(null, '2026-12-12')).toBe('—');
  });

  it('makes two letters for a badge', () => {
    expect(initialsOf('Meera Nair')).toBe('MN');
    expect(initialsOf('sreeja.menon@example.invalid')).toBe('SM');
    expect(initialsOf('')).toBe('?');
  });
});
