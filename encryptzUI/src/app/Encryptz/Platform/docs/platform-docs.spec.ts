import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { PlatformDocsComponent, SchemaDoc, SchemaTable, columnMatches, filterTables } from './platform-docs';
import { PLATFORM_NAV } from '../shell/platform-shell';

const table = (name: string, about: string, columns: string[]): SchemaTable => ({
  name, about, primaryKey: '', createdBy: 'MainDB/01_Schema.sql',
  columns: columns.map(c => ({ name: c, type: 'int', nullable: false, pk: false, identity: false, references: '', default: '', about: '', addedBy: '' })),
  relationsOut: [], relationsIn: [], indexes: [],
});

const doc: SchemaDoc = {
  generated: '2026-12-05T10:00:00Z', commit: 'abc1234',
  databases: [
    { name: 'MainDB', about: 'Control plane', procedures: [], tables: [table('Companies', 'Every company', ['CompanyId', 'CompanyName']), table('Users', 'Logins', ['UserId', 'Email'])] },
    { name: 'ProjectDB', about: 'One per company', procedures: [], tables: [table('Complaints', 'Service tickets', ['ComplaintId', 'StatusId'])] },
  ],
};

describe('Platform console documentation', () => {
  describe('search', () => {
    const tables = doc.databases[0].tables;

    it('finds a table by its name, its description or a column, case ignored', () => {
      expect(filterTables(tables, 'users').map(t => t.name)).toEqual(['Users']);
      expect(filterTables(tables, 'every company').map(t => t.name)).toEqual(['Companies']);
      expect(filterTables(tables, 'EMAIL').map(t => t.name)).toEqual(['Users']);
      expect(filterTables(tables, '  ')).toEqual(tables);
      expect(filterTables(tables, 'nothing-like-this')).toEqual([]);
    });

    it('marks the columns that matched', () => {
      expect(columnMatches(tables[1].columns[1], 'mail')).toBe(true);
      expect(columnMatches(tables[1].columns[0], 'mail')).toBe(false);
      expect(columnMatches(tables[1].columns[0], '')).toBe(false);
    });
  });

  describe('the page', () => {
    let http: HttpTestingController;
    const navigate = vi.fn();

    const render = (tab: string | null) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [PlatformDocsComponent],
        providers: [
          provideHttpClient(), provideHttpClientTesting(),
          { provide: Router, useValue: { navigate } },
          { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(tab ? { tab } : {}) } } },
        ],
      });
      http = TestBed.inject(HttpTestingController);
      const fixture = TestBed.createComponent(PlatformDocsComponent);
      fixture.detectChanges();
      return fixture;
    };

    afterEach(() => http.verify());

    it('opens the workflow from the console API in a frame that runs no script', () => {
      const fixture = render(null);
      http.expectOne(r => r.url.endsWith('/api/sa/docs/workflow')).flush('<html><body><h1>Workflow</h1></body></html>');
      fixture.detectChanges();

      const frame = fixture.nativeElement.querySelector('iframe') as HTMLIFrameElement;
      expect(frame).toBeTruthy();
      expect(frame.hasAttribute('sandbox')).toBe(true);
      expect(frame.getAttribute('sandbox')).toBe('');
    });

    it('lists the tables of the chosen database and opens one', () => {
      const fixture = render('schema');
      http.expectOne(r => r.url.endsWith('/api/sa/docs/schema')).flush(doc);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;

      expect(el.textContent).toContain('3 tables, 6 columns in 2 databases');
      expect(Array.from(el.querySelectorAll('.pd-name')).map(n => n.textContent)).toEqual(['Companies', 'Users']);

      fixture.componentInstance.pickDb('ProjectDB');
      fixture.componentInstance.toggle('Complaints');
      fixture.detectChanges();
      expect(Array.from(el.querySelectorAll('.pd-col')).map(n => n.textContent)).toEqual(['ComplaintId', 'StatusId']);
    });

    it('says when a document cannot be loaded and offers to try again', () => {
      const fixture = render('schema');
      http.expectOne(r => r.url.endsWith('/api/sa/docs/schema'))
        .flush({ success: false, message: 'This document is not part of this build.' }, { status: 404, statusText: 'Not Found' });
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('This document is not part of this build.');
      expect(fixture.nativeElement.textContent).toContain('Try again');
    });
  });

  it('is in the sidebar for every platform user', () => {
    const item = PLATFORM_NAV.find(n => n.path === '/platform/docs');
    expect(item?.permission).toBeNull();
  });
});
