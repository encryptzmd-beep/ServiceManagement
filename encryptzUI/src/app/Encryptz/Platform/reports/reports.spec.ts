import { describe, expect, it } from 'vitest';
import type { ReportOnboardingRow, ReportSmsRow, ReportTicketRow } from '../platform-api';
import { PLATFORM_NAV } from '../shell/platform-shell';
import {
  DETAILS, avgResolve, dmy, onboardingFigures, onboardingTable, periodRange, reportFileName, smsFigures, smsTable,
  summaryRows, ticketFigures, ticketTable, timeBucket,
} from './report-helpers';
import { columnWidths, excelCell, printHtml } from './report-export';

const t = (o: Partial<ReportTicketRow>): ReportTicketRow => ({
  ticketId: 1, ticketNo: 'SUP-000001', subject: 'Print is blank', status: 'Open', priority: 'Normal',
  createdAt: '2026-12-10T10:00:00', resolvedAt: null, closedAt: null, companyId: 1, companyName: 'Felix Fitness', companyCode: 'C001',
  partnerId: 1, partnerName: 'Direct', moduleId: 1, moduleName: 'Operations', assignedTo: null, agentName: null, ...o,
});

const tickets: ReportTicketRow[] = [
  t({ ticketId: 1 }),
  t({ ticketId: 2, status: 'Resolved', resolvedAt: '2026-12-11T10:00:00', assignedTo: 7, agentName: 'Arjun Menon' }),
  t({ ticketId: 3, status: 'Closed', createdAt: '2026-12-01T10:00:00', resolvedAt: '2026-12-04T10:00:00', companyId: 2, companyName: 'Malabar Cool Services',
      companyCode: 'C004', partnerId: 2, partnerName: 'Anil Kumar', moduleId: 11, moduleName: 'Sales', assignedTo: 7, agentName: 'Arjun Menon' }),
  t({ ticketId: 4, status: 'WaitingOnCustomer', companyId: 2, companyName: 'Malabar Cool Services', companyCode: 'C004', partnerId: 2, partnerName: 'Anil Kumar' }),
];

const o = (x: Partial<ReportOnboardingRow>): ReportOnboardingRow => ({
  companyId: 1, companyName: 'Kochi Home Appliances', companyCode: 'C010', city: 'Kochi', createdAt: '2026-12-02T10:00:00',
  partnerId: 1, partnerName: 'Direct', state: 'Trial', applications: 'Operations', users: 2, ...x,
});

const s = (x: Partial<ReportSmsRow>): ReportSmsRow => ({
  smsLogId: 1, sentAt: '2026-12-13T10:42:00', smsType: 'SignUp', companyId: null, companyName: null, companyCode: null,
  mobileMasked: '+91 98•••••210', sent: true, error: null, ...x,
});

describe('Reports: periods and dates', () => {
  it('works out the dates of each period from today', () => {
    expect(periodRange('thisMonth', '2026-12-13')).toEqual({ from: '2026-12-01', to: '2026-12-13' });
    expect(periodRange('lastMonth', '2026-12-13')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(periodRange('lastMonth', '2026-01-20')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(periodRange('thisQuarter', '2026-11-05')).toEqual({ from: '2026-10-01', to: '2026-11-05' });
    expect(periodRange('last12', '2026-12-13')).toEqual({ from: '2026-01-01', to: '2026-12-13' });
    expect(periodRange('lastYear', '2026-12-13')).toEqual({ from: '2025-01-01', to: '2025-12-31' });
  });

  it('names days, months, quarters and years so they sort in time order', () => {
    expect(dmy('2026-12-13T15:05:14')).toBe('13-12-2026');
    expect(timeBucket('2026-12-13T15:05:14', 'month')).toEqual({ key: '2026-12', label: 'Dec 2026' });
    expect(timeBucket('2026-11-02T00:00:00', 'quarter')).toEqual({ key: '2026-Q4', label: 'Oct–Dec 2026' });
    expect(timeBucket('2026-02-02T00:00:00', 'year')).toEqual({ key: '2026', label: '2026' });
  });
});

describe('Reports: support tickets', () => {
  it('groups by tenant, most tickets first, with the counts by status and the total', () => {
    const tb = ticketTable(tickets, 'tenant');
    expect(tb.groups.map(g => g.label)).toEqual(['Felix Fitness', 'Malabar Cool Services']);
    expect(tb.groups[0].sub).toBe('C001 · Direct');
    expect(tb.groups[1].cells).toEqual(expect.objectContaining({ opened: 2, open: 0, waiting: 1, closed: 1 }));
    expect(tb.total).toEqual(expect.objectContaining({ opened: 4, open: 1, waiting: 1, resolved: 1, closed: 1 }));
    expect(tb.groups[0].share).toBe(50);
  });

  it('groups by agent, application, status and partner', () => {
    expect(ticketTable(tickets, 'agent').groups.map(g => g.label)).toEqual(['Arjun Menon', 'Nobody yet']);
    expect(ticketTable(tickets, 'application').groups.map(g => g.label)).toEqual(['Operations', 'Sales']);
    expect(ticketTable(tickets, 'status').groups.map(g => g.label)).toEqual(['Open', 'Waiting on customer', 'Resolved', 'Closed']);
    expect(ticketTable(tickets, 'partner').groups.map(g => g.label)).toEqual(['Anil Kumar', 'Direct']);
  });

  it('averages the days to resolve over the resolved tickets only', () => {
    expect(avgResolve(tickets)).toBe('2.0 d');
    expect(avgResolve([tickets[0]])).toBe('—');
    expect(ticketFigures(tickets).map(f => f.value)).toEqual(['4', '1', '1', '2', '2.0 days']);
  });
});

describe('Reports: tenant onboarding', () => {
  const rows = [
    o({ companyId: 1, createdAt: '2026-10-05T10:00:00', state: 'Paid' }),
    o({ companyId: 2, createdAt: '2026-12-02T10:00:00', state: 'Trial', partnerId: 2, partnerName: 'Reshma Nair' }),
    o({ companyId: 3, createdAt: '2026-12-06T10:00:00', state: 'Deleted', users: 0 }),
    o({ companyId: 4, createdAt: '2026-11-20T10:00:00', state: 'Grace' }),
  ];

  it('groups by month in time order with a running total', () => {
    const tb = onboardingTable(rows, 'month');
    expect(tb.groups.map(g => [g.label, g.cells['added'], g.cells['cumulative']])).toEqual([['Oct 2026', 1, 1], ['Nov 2026', 1, 2], ['Dec 2026', 2, 4]]);
    expect(tb.columns.at(-1)?.key).toBe('cumulative');
  });

  it('counts grace as paid and suspended with deleted, and groups by partner without a running total', () => {
    expect(onboardingFigures(rows).map(f => f.value)).toEqual(['4', '1', '2', '0', '1']);
    const tb = onboardingTable(rows, 'partner');
    expect(tb.groups.map(g => g.label)).toEqual(['Direct', 'Reshma Nair']);
    expect(tb.columns.some(c => c.key === 'cumulative')).toBe(false);
  });
});

describe('Reports: SMS log', () => {
  const rows = [
    s({ smsLogId: 1 }),
    s({ smsLogId: 2, sent: false, error: 'Provider refused (400)', sentAt: '2026-12-12T18:05:00' }),
    s({ smsLogId: 3, smsType: 'OwnNumber', companyId: 9, companyName: 'Felix Fitness', companyCode: 'C001' }),
  ];

  it('groups by type and by tenant; codes sent before a tenant is chosen have no tenant', () => {
    const byType = smsTable(rows, 'type');
    expect(byType.groups.map(g => [g.label, g.cells['total'], g.cells['failed']])).toEqual([['Sign-up code', 2, 1], ['Own number code', 1, 0]]);
    expect(smsTable(rows, 'tenant').groups.map(g => g.label)).toEqual(['No tenant (sign-up or customer portal)', 'Felix Fitness']);
    expect(smsFigures(rows).map(f => f.value)).toEqual(['3', '1', '2', '1', '2']);
  });

  it('lists a row with the hidden mobile and the reason it failed', () => {
    expect(DETAILS.sms.cells(rows[1])).toEqual(['12-12-2026 18:05', 'Sign-up code', '—', '+91 98•••••210', 'Failed', 'Provider refused (400)']);
  });
});

describe('Reports: downloads', () => {
  it('writes the summary with a header, one row per group, the total and the share', () => {
    const rows = summaryRows(ticketTable(tickets, 'tenant'), 'tenant');
    expect(rows[0]).toEqual(['Tenant', 'Opened', 'Open', 'Waiting', 'Resolved', 'Closed', 'Avg to resolve', 'Share']);
    expect(rows[1][0]).toBe('Felix Fitness (C001 · Direct)');
    expect(rows.at(-1)).toEqual(['Total', '4', '1', '1', '1', '1', '2.0 d', '']);
    expect(reportFileName('tickets', 'partner', '2026-12-01', '2026-12-13')).toBe('Support-tickets-by-sales-partner_2026-12-01_2026-12-13');
  });

  it('keeps numbers as numbers in Excel and sizes PDF columns to the page', () => {
    expect(excelCell('14')).toBe(14);
    expect(excelCell('2.0 d')).toBe('2.0 d');
    expect(excelCell('C001')).toBe('C001');
    const w = columnWidths([['Tenant', 'Opened'], ['Malabar Cool Services', '11']], 180);
    expect(Math.round(w[0] + w[1])).toBe(180);
    expect(w[0]).toBeGreaterThan(w[1]);
  });

  it('prints the title, filters and the rows, with text made safe', () => {
    const html = printHtml({
      company: { name: 'Encryptz Technologies', address: 'Kakkanad, Kochi', gstin: '32ABCDE1234F1Z5', phone: '0484 2345678', email: null },
      logo: null, report: 'Ticket report', title: 'Support tickets by tenant',
      subtitle: 'Period: 01-12-2026 to 13-12-2026 · Sales partner: All partners', generatedAt: '13-12-2026 22:40', generatedBy: 'Platform Administrator',
      fileName: 'x', view: 'Summary', blocks: [{ heading: 'Summary', rows: [['Tenant', 'Opened'], ['<b>Felix</b>', '14'], ['Total', '14']], total: true }],
    });
    expect(html).toContain('<b>Encryptz Technologies</b><span>Kakkanad, Kochi</span><span>GSTIN 32ABCDE1234F1Z5 · Phone 0484 2345678</span>');
    expect(html).toContain('<b>TICKET REPORT</b><span>Generated 13-12-2026 22:40</span>');
    expect(html).toContain('<h1>Support tickets by tenant</h1><div class="sub">Period: 01-12-2026 to 13-12-2026 · Sales partner: All partners</div>');
    expect(html).toContain('@bottom-left { content: "Encryptz Technologies platform console · Generated 13-12-2026 22:40 by Platform Administrator · Confidential"');
    expect(html).toContain('counter(page) " of " counter(pages)');
    expect(html).toContain('&lt;b&gt;Felix&lt;/b&gt;');
    expect(html).toContain('<td class="n">14</td>');
  });

  it('prints the Detailed view group by group, with no total row', () => {
    const html = printHtml({
      company: { name: 'Encryptz', address: null, gstin: null, phone: null, email: null },
      logo: null, report: 'Ticket report', title: 'Support tickets by tenant', subtitle: 'Period: 01-12-2026 to 13-12-2026',
      generatedAt: '13-12-2026 22:40', generatedBy: 'Platform Administrator', fileName: 'x', view: 'Details',
      blocks: [
        { heading: 'Felix Cooling: 1 ticket', rows: [['Ticket', 'Status'], ['T-1', 'Open']], total: false },
        { heading: 'Arjun Electricals: 2 tickets', rows: [['Ticket', 'Status'], ['T-2', 'Closed'], ['T-3', 'Open']], total: false },
      ],
    });
    expect(html).toContain('<h2>Felix Cooling: 1 ticket</h2>');
    expect(html).toContain('<h2>Arjun Electricals: 2 tickets</h2>');
    expect(html.indexOf('Felix Cooling')).toBeLessThan(html.indexOf('Arjun Electricals'));
    expect(html).not.toContain('<h2>Summary</h2>');
    expect(html).not.toContain('<tr class="t">');
  });

  it('lists each report as its own item under Reports, with its permission', () => {
    expect(PLATFORM_NAV.filter(n => n.group === 'Reports').map(n => [n.label, n.permission])).toEqual([
      ['Ticket report', 'support.tickets'], ['Onboarding report', 'tenants.view'], ['SMS log', 'settings.manage'],
    ]);
  });
});
