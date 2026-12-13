import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { DbScriptRow, DbUpdateCell, DbUpdateScript, PlatformConsoleApi } from '../platform-api';
import { PLATFORM_NAV } from '../shell/platform-shell';
import { PLATFORM_ROUTES } from '../platform.routes';
import { cellLabel, companyLines, planText, plannedScripts } from './db-maintenance-helpers';

const script = (id: number, no: number, status: DbScriptRow['status'], tested = false): DbScriptRow => ({
  scriptId: id, scriptKey: `${no}_S${id}`, title: 'Script ' + id, status, source: 'Console', runOrder: no, checksum: '',
  createdAt: '', updatedAt: null, publishedAt: null, retiredAt: null, appliedCount: 0, pendingCount: 0, tested,
  lastRunAt: null, lastRunStatus: null,
} as DbScriptRow);

const cell = (runId: number, companyId: number, status: DbUpdateCell['status'], message: string | null = null): DbUpdateCell => ({
  runId, companyId, companyName: companyId === 1 ? 'Arjun Electricals' : 'Kavitha Cooling', companyCode: 'C' + companyId,
  isTestDatabase: false, status, message, durationMs: null, finishedAt: null,
});

describe('DB maintenance: what an update runs', () => {
  const all = [script(1, 54, 'Published'), script(2, 55, 'Published'), script(3, 56, 'Retired'),
               script(4, -1, 'Draft', true), script(5, -2, 'Draft', false)];

  it('runs every published script in number order, never a retired one', () => {
    expect(plannedScripts(all, 'Published', null).run.map(s => s.runOrder)).toEqual([54, 55]);
    expect(plannedScripts(all, 'Published', null).drafts).toEqual([]);
  });

  it('stops at the number typed', () => {
    expect(plannedScripts(all, 'UpTo', 54).run.map(s => s.runOrder)).toEqual([54]);
    expect(plannedScripts(all, 'UpTo', null).run).toEqual([]);
  });

  it('takes tested drafts only, and says so', () => {
    const p = plannedScripts(all, 'WithDrafts', null);
    expect(p.drafts.map(s => s.scriptId)).toEqual([4]);
    expect(p.untested.map(s => s.scriptId)).toEqual([5]);
    expect(planText(p)).toBe('54, 55 and 1 tested draft (published first)');
  });
});

describe('DB maintenance: one update', () => {
  const scripts: DbUpdateScript[] = [
    { runId: 10, scriptId: 1, scriptKey: '54_A', runOrder: 54, title: 'A', status: 'Done' },
    { runId: 11, scriptId: 2, scriptKey: '55_B', runOrder: 55, title: 'B', status: 'Done' },
  ];

  it('stops a company at its first failure and shows the next one up to date', () => {
    const lines = companyLines(scripts, [
      cell(10, 1, 'Succeeded'), cell(11, 1, 'Succeeded'),
      cell(10, 2, 'Failed', 'Batch 1 of 1: Invalid column name'), cell(11, 2, 'Skipped', 'Not run: 54_A did not succeed on this company.'),
    ]);
    expect(lines.map(l => [l.companyName, l.result, l.stoppedAt])).toEqual([
      ['Kavitha Cooling', 'Stopped', 54], ['Arjun Electricals', 'Up to date', null],
    ]);
    expect(lines[0].cells.map(cellLabel)).toEqual(['Failed', 'Not run']);
  });

  it('shows "Had it" where the company had the script before', () => {
    const [line] = companyLines(scripts, [cell(11, 1, 'Running')]);
    expect(line.cells.map(cellLabel)).toEqual(['Had it', 'Running']);
    expect(line.result).toBe('Running');
  });
});

describe('DB maintenance in the console', () => {
  it('is listed under Databases for scripts.run, with its update page', () => {
    const item = PLATFORM_NAV.find(n => n.key === '/platform/db-maintenance');
    expect(item?.permission).toBe('scripts.run');
    expect(item?.group).toBe('Databases');
    const shell = PLATFORM_ROUTES.find(r => r.path === '' && r.children)!;
    expect(shell.children!.some(r => r.path === 'db-maintenance/updates/:id')).toBe(true);
  });

  it('starts an update and runs a tool with the right calls', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const api = TestBed.inject(PlatformConsoleApi);
    const http = TestBed.inject(HttpTestingController);
    api.startDbUpdate({ mode: 'UpTo', upToNumber: 55, companyIds: [1, 2] }).subscribe();
    const start = http.expectOne(r => r.url.endsWith('/db-maintenance/updates'));
    expect(start.request.method).toBe('POST');
    expect(start.request.body).toEqual({ mode: 'UpTo', upToNumber: 55, companyIds: [1, 2] });
    api.runDbTool(7, 'shrink_log').subscribe();
    expect(http.expectOne(r => r.url.endsWith('/db-maintenance/companies/7/tools/shrink_log')).request.method).toBe('POST');
    api.dbMaintenanceLog({ companyId: 7, status: 'Failed', search: '55', page: 2 }).subscribe();
    const log = http.expectOne(r => r.url.endsWith('/db-maintenance/log'));
    expect(log.request.params.get('status')).toBe('Failed');
    expect(log.request.params.get('page')).toBe('2');
    http.verify();
  });
});
