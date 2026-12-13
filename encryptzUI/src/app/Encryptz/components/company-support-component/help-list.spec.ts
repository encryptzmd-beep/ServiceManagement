import { describe, expect, it } from 'vitest';
import { SupportTicketRow } from '../../Services/company-support-service';
import { agoText, firstHelpTab, firstName, helpCounts, helpRows, inHelpTab, lastAuthor } from './help-list';

function row(p: Partial<SupportTicketRow>): SupportTicketRow {
  return {
    ticketId: 1, ticketNo: 'SUP-000001', subject: 'Invoice print comes out blank', status: 'Open', moduleName: 'Operations',
    createdAt: '2026-12-13T09:00:00', updatedAt: '2026-12-13T09:00:00', customerUnread: false, raisedByName: 'Anjali Menon', isMine: true,
    ...p,
  };
}

const rows = [
  row({ ticketId: 1, status: 'Open' }),
  row({ ticketId: 2, status: 'WaitingOnCustomer', subject: 'Job card print shows wrong GST', lastBody: 'Please set GST to 18%' }),
  row({ ticketId: 3, status: 'Resolved', moduleName: 'Sales' }),
  row({ ticketId: 4, status: 'Closed' }),
];

describe('Help list tabs', () => {
  it('puts each status on its tabs', () => {
    expect(inHelpTab(rows[0], 'Active')).toBe(true);
    expect(inHelpTab(rows[1], 'Active')).toBe(true);
    expect(inHelpTab(rows[1], 'Waiting')).toBe(true);
    expect(inHelpTab(rows[0], 'Waiting')).toBe(false);
    expect(inHelpTab(rows[2], 'Closed')).toBe(true);
    expect(inHelpTab(rows[3], 'Closed')).toBe(true);
    expect(inHelpTab(rows[3], 'Active')).toBe(false);
  });

  it('counts the tabs', () => {
    expect(helpCounts(rows)).toEqual({ Active: 2, Waiting: 1, Closed: 2, All: 4 });
  });

  it('opens on Active while something is open, otherwise All', () => {
    expect(firstHelpTab(rows)).toBe('Active');
    expect(firstHelpTab([rows[2], rows[3]])).toBe('All');
    expect(firstHelpTab([])).toBe('All');
  });

  it('searches number, subject, product and the last message, every word', () => {
    expect(helpRows(rows, 'All', 'gst 18').map(r => r.ticketId)).toEqual([2]);
    expect(helpRows(rows, 'All', 'sales').map(r => r.ticketId)).toEqual([3]);
    expect(helpRows(rows, 'Active', '  ').map(r => r.ticketId)).toEqual([1, 2]);
    expect(helpRows(rows, 'Closed', 'gst')).toEqual([]);
  });
});

describe('Help list texts', () => {
  it('names the author of the last message', () => {
    expect(lastAuthor(row({ lastBody: 'x', lastIsMine: true, lastAuthorName: 'Anjali Menon' }))).toBe('You');
    expect(lastAuthor(row({ lastBody: 'x', lastAuthorKind: 'Platform', lastAuthorName: 'Encryptz support (Sneha)' }))).toBe('Encryptz support (Sneha)');
    expect(lastAuthor(row({ lastBody: 'x', lastAuthorKind: 'Platform', lastAuthorName: null }))).toBe('Encryptz support');
    expect(lastAuthor(row({ lastBody: null }))).toBe('');
  });

  it('greets with the first name', () => {
    expect(firstName('Vishnu Prasad')).toBe('Vishnu');
    expect(firstName('  ')).toBe('');
    expect(firstName(null)).toBe('');
  });

  it('says how long ago', () => {
    const now = new Date('2026-12-13T12:00:00');
    expect(agoText('2026-12-13T11:59:40', now)).toBe('just now');
    expect(agoText('2026-12-13T11:50:00', now)).toBe('10 min ago');
    expect(agoText('2026-12-13T10:00:00', now)).toBe('2 h ago');
    expect(agoText('2026-12-12T10:00:00', now)).toBe('yesterday');
    expect(agoText('2026-12-10T10:00:00', now)).toBe('3 days ago');
    expect(agoText('2026-11-20T10:00:00', now)).toBe('20 Nov');
    expect(agoText('bad', now)).toBe('');
  });
});
