import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PlatformConsoleApi, SaveDbScript } from '../platform-api';
import { PLATFORM_NAV } from '../shell/platform-shell';
import { PLATFORM_ROUTES } from '../platform.routes';
import { draftProblem, duration, makeKey, modeLabel, runActive, targetClass, when } from './script-helpers';
import { RUN_REFRESH_MS } from './platform-script-run';

const draft = (change: Partial<SaveDbScript> = {}): SaveDbScript => ({
  scriptId: 0, scriptKey: '55_Add_Customer_Notes', title: 'Add customer notes', description: null, runOrder: 55, rowVer: null,
  body: "IF COL_LENGTH('dbo.Customers', 'Notes') IS NULL\n    ALTER TABLE dbo.Customers ADD Notes NVARCHAR(500) NULL;\nGO\n",
  ...change,
});

describe('script keys', () => {
  it('are made of the number and the title, as the API makes them', () => {
    expect(makeKey(55, 'add customer notes!')).toBe('55_Add_Customer_Notes');
    expect(makeKey(56, '  ')).toBe('56_Script');
    expect(makeKey(120, 'GST on spares')).toBe('120_GST_On_Spares');
    expect(makeKey(57, 'x'.repeat(300)).length).toBeLessThanOrEqual(63);
  });
});

describe('a draft', () => {
  it('is checked as the API checks it', () => {
    expect(draftProblem(draft())).toBeNull();
    expect(draftProblem(draft({ title: ' ' }))).toContain('title');
    expect(draftProblem(draft({ runOrder: 56 }))).toBe("The key starts with the script's number.");
    expect(draftProblem(draft({ runOrder: 9, scriptKey: '09_X' }))).toBe('The number is 10 to 9999.');
    expect(draftProblem(draft({ scriptKey: '55 Add notes' }))).toContain('The key is');
    expect(draftProblem(draft({ body: '\n  ' }))).toBe('Write the script.');
    expect(draftProblem(draft({ description: 'x'.repeat(2001) }))).toContain('2,000');
  });
});

describe('runs', () => {
  it('are read again while queued or running', () => {
    expect(runActive('Queued')).toBe(true);
    expect(runActive('Running')).toBe(true);
    expect(runActive('Done')).toBe(false);
    expect(runActive('Stopped')).toBe(false);
    expect(runActive(null)).toBe(false);
    expect(RUN_REFRESH_MS).toBe(2000);
  });

  it('name their mode and colour their results', () => {
    expect(modeLabel('Test')).toBe('Test run');
    expect(modeLabel('AllPending')).toBe('Every company without it');
    expect(modeLabel('Selected')).toBe('Chosen companies');
    expect(targetClass('Succeeded')).toBe('ok');
    expect(targetClass('Failed')).toBe('bad');
    expect(targetClass('Queued')).toBe('warn');
    expect(targetClass('Skipped')).toBe('');
  });

  it('show durations and server times', () => {
    expect(duration(null)).toBe('');
    expect(duration(420)).toBe('420 ms');
    expect(duration(2500)).toBe('2.5 s');
    expect(duration(125000)).toBe('2 min 5 s');
    expect(when(null)).toBe('');
    expect(when('2026-12-08T10:01:07')).toMatch(/^2026-12-0[78] \d\d:\d\d$/);
  });
});

describe('the console', () => {
  it('lists Company scripts under Databases with scripts.view', () => {
    const item = PLATFORM_NAV.find(n => n.key === '/platform/scripts');
    expect(item?.permission).toBe('scripts.view');
    expect(item?.group).toBe('Databases');
  });

  it('opens a run before it reads runs/… as a script id, and asks scripts.edit for a new script', () => {
    const shell = PLATFORM_ROUTES.find(r => r.path === '' && r.children)!;
    const paths = shell.children!.map(r => r.path);
    expect(paths.indexOf('scripts/runs/:runId')).toBeLessThan(paths.indexOf('scripts/:id'));
    expect(paths.indexOf('scripts/new')).toBeLessThan(paths.indexOf('scripts/:id'));
    expect(shell.children!.find(r => r.path === 'scripts/new')!.canActivate!.length).toBe(2);
  });
});

describe('the API', () => {
  let api: PlatformConsoleApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(PlatformConsoleApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('sends a test run to one database', () => {
    api.testDbScript(7, 3).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/scripts/7/test'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ mode: 'Test', companyIds: [3], stopOnFailure: true });
    req.flush({ success: true, message: '', data: { runId: 1, targets: 1 } });
  });

  it('filters the companies of a run and leaves out what is not set', () => {
    api.dbScriptTargets(7, { partnerId: 2, moduleId: null, planId: null, search: '', onlyPending: true, onlyTest: false }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/scripts/7/targets'));
    expect(req.request.params.keys().sort()).toEqual(['onlyPending', 'partnerId']);
    expect(req.request.params.get('onlyPending')).toBe('true');
    req.flush({ success: true, message: '', data: [] });
  });

  it('starts a run, reads it, and stops it', () => {
    api.startDbScriptRun(7, { mode: 'AllPending', companyIds: null, stopOnFailure: true }).subscribe();
    http.expectOne(r => r.url.endsWith('/scripts/7/runs') && r.method === 'POST').flush({ success: true, message: '', data: { runId: 9, targets: 40 } });
    api.dbScriptRun(9).subscribe();
    http.expectOne(r => r.url.endsWith('/scripts/runs/9') && r.method === 'GET').flush({ success: true, message: '', data: null });
    api.stopDbScriptRun(9).subscribe();
    http.expectOne(r => r.url.endsWith('/scripts/runs/9/stop') && r.method === 'POST').flush({ success: true, message: '', data: 9 });
  });

  it('marks a test database', () => {
    api.setTestDatabase(4, true).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/scripts/test-databases/4'));
    expect(req.request.body).toEqual({ isTest: true });
    req.flush({ success: true, message: '', data: 4 });
  });
});
