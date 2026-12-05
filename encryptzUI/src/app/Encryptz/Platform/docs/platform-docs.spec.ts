import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { PlatformDocsComponent, SchemaDoc, SchemaTable, columnMatches, collapsible, filterTables, filterTopics, highlight, parseWorkflow, workflowApps, workflowPage } from './platform-docs';
import { PLATFORM_NAV } from '../shell/platform-shell';

const table = (name: string, about: string, columns: string[]): SchemaTable => ({
  name, about, primaryKey: '', createdBy: 'MainDB/01_Schema.sql',
  columns: columns.map(c => ({ name: c, type: 'int', nullable: false, pk: false, identity: false, references: '', default: '', about: '', addedBy: '' })),
  relationsOut: [], relationsIn: [], indexes: [],
});

const WORKFLOW = '<html><head><style>h2 { color: navy; }</style></head><body>'
  + '<header class="top"><h1>System workflow</h1><p>For training.</p></header>'
  + '<nav class="toc"><a href="#tickets">Tickets</a></nav>'
  + '<section id="tickets" data-app="Service"><h2>6. Service: tickets</h2><h3>Ticket statuses</h3><p>New, Assigned, Closed.</p></section>'
  + '<section id="sales" data-app="Sales"><h2>10. Sales</h2><h3>Invoice</h3><p>Billed orders get an invoice <b>PDF</b>.</p></section>'
  + '</body></html>';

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

  describe('workflow topics', () => {
    const wf = parseWorkflow(WORKFLOW);

    it('takes one topic per section, with its title and subtopics', () => {
      expect(wf.title).toBe('System workflow');
      expect(wf.topics.map(t => t.id)).toEqual(['tickets', 'sales']);
      expect(wf.topics[0].title).toBe('6. Service: tickets');
      expect(wf.topics[1].subtopics).toEqual(['Invoice']);
      expect(wf.style).toContain('color: navy');
    });

    it('finds topics by any text in them, every word, case ignored', () => {
      expect(filterTopics(wf.topics, 'INVOICE pdf').map(t => t.id)).toEqual(['sales']);
      expect(filterTopics(wf.topics, 'assigned').map(t => t.id)).toEqual(['tickets']);
      expect(filterTopics(wf.topics, ' ')).toEqual(wf.topics);
      expect(filterTopics(wf.topics, 'invoice assigned')).toEqual([]);
    });

    it('marks the hits in text only, never inside tags or attributes', () => {
      const out = highlight('<p class="pdf">Billed orders get an invoice <b>PDF</b>.</p>', 'pdf');
      expect(out).toBe('<p class="pdf">Billed orders get an invoice <b><mark>PDF</mark></b>.</p>');
      expect(highlight('<p>a</p>', '')).toBe('<p>a</p>');
    });

    it('lists the applications in document order, after All', () => {
      expect(wf.topics.map(t => t.app)).toEqual(['Service', 'Sales']);
      expect(workflowApps(wf.topics)).toEqual(['All', 'Service', 'Sales']);
    });

    it('folds a topic under its heading and each subtopic under its own, the Test list outside', () => {
      const html = '<section id="x"><h2>Title</h2><p>Intro</p><h3>Part A</h3><p>A text</p><h3>Part B</h3><p>B text</p><div class="test">Check</div></section>';
      const host = document.createElement('div');
      host.innerHTML = collapsible(html, false);
      const topic = host.querySelector('section > details.topic')!;
      expect(topic.hasAttribute('open')).toBe(false);
      expect(topic.querySelector(':scope > summary h2')?.textContent).toBe('Title');
      const subs = Array.from(topic.querySelectorAll(':scope > details.sub'));
      expect(subs.map(d => d.querySelector('summary h3')?.textContent)).toEqual(['Part A', 'Part B']);
      expect(subs[1].textContent).toContain('B text');
      expect(subs[1].querySelector('.test')).toBeNull();
      expect(topic.querySelector(':scope > .test')).toBeTruthy();
      host.innerHTML = collapsible(html, true);
      expect(host.querySelector('details.topic')!.hasAttribute('open')).toBe(true);
    });

    it('builds a page of only the chosen topics, without scripts', () => {
      const page = workflowPage(wf, [wf.topics[1]], '');
      expect(page).toContain('10. Sales');
      expect(page).not.toContain('Ticket statuses');
      expect(page).not.toContain('<script');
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
      http.expectOne(r => r.url.endsWith('/api/sa/docs/workflow')).flush(WORKFLOW);
      fixture.detectChanges();

      const frame = fixture.nativeElement.querySelector('iframe') as HTMLIFrameElement;
      expect(frame).toBeTruthy();
      expect(frame.hasAttribute('sandbox')).toBe(true);
      expect(frame.getAttribute('sandbox')).toBe('');
    });

    it('searches the topics and shows one topic when picked', () => {
      const fixture = render(null);
      http.expectOne(r => r.url.endsWith('/api/sa/docs/workflow')).flush(WORKFLOW);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      const page = () => String((fixture.componentInstance.workflow() as any).changingThisBreaksApplicationSecurity);

      expect(Array.from(el.querySelectorAll('.pd-topic')).map(b => b.textContent!.trim())).toEqual(['All topics', '6. Service: tickets', '10. Sales']);

      fixture.componentInstance.searchTopics('invoice');
      fixture.detectChanges();
      expect(el.textContent).toContain('1 topic matches');
      expect(el.querySelector('.pd-sub')?.textContent).toBe('Invoice');
      expect(page()).toContain('<mark>invoice</mark>');
      expect(page()).not.toContain('Ticket statuses');

      fixture.componentInstance.searchTopics('');
      fixture.componentInstance.pickTopic('tickets');
      fixture.detectChanges();
      expect(page()).toContain('Ticket statuses');
      expect(page()).not.toContain('10. Sales');

      fixture.componentInstance.searchTopics('nothing-like-this');
      fixture.detectChanges();
      expect(el.querySelector('iframe')).toBeNull();
      expect(el.textContent).toContain('No topic matches');
    });

    it('shows one application per tab, folded until searched, picked or expanded', () => {
      const fixture = render(null);
      http.expectOne(r => r.url.endsWith('/api/sa/docs/workflow')).flush(WORKFLOW);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      const c = fixture.componentInstance;
      const page = () => String((c.workflow() as any).changingThisBreaksApplicationSecurity);
      const openTopics = () => (page().match(/<details class="topic" open/g) ?? []).length;

      expect(Array.from(el.querySelectorAll('.pd-apps button')).map(b => b.textContent!.replace(/\s+/g, ' ').trim()))
        .toEqual(['All 2', 'Service 1', 'Sales 1']);
      expect(openTopics()).toBe(0);

      c.pickApp('Sales');
      fixture.detectChanges();
      expect(Array.from(el.querySelectorAll('.pd-topic')).map(b => b.textContent!.trim())).toEqual(['All Sales topics', '10. Sales']);
      expect(page()).not.toContain('Ticket statuses');

      c.expandAll(true);
      expect(openTopics()).toBe(1);
      c.expandAll(false);
      expect(openTopics()).toBe(0);

      c.pickApp('All');
      c.searchTopics('closed');
      fixture.detectChanges();
      expect(Array.from(el.querySelectorAll('.pd-apps button')).map(b => b.textContent!.replace(/\s+/g, ' ').trim()))
        .toEqual(['All 1', 'Service 1', 'Sales 0']);
      expect(openTopics()).toBe(1);
    });

    it('goes full screen and leaves it with Esc', () => {
      const fixture = render(null);
      http.expectOne(r => r.url.endsWith('/api/sa/docs/workflow')).flush(WORKFLOW);
      fixture.detectChanges();
      const host = fixture.nativeElement as HTMLElement;

      (host.querySelector('.pd-full') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(host.classList.contains('full')).toBe(true);
      expect(host.querySelector('.pd-full')?.textContent).toContain('Exit full screen');

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      fixture.detectChanges();
      expect(host.classList.contains('full')).toBe(false);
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
