import { HttpClient } from '@angular/common/http';
import { Component, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { finalize } from 'rxjs';
import { PLATFORM_API } from '../platform-session';
import { apiMessage } from '../platform-api';

export interface SchemaColumn {
  name: string; type: string; nullable: boolean; pk: boolean; identity: boolean;
  references: string; default: string; about: string; addedBy: string;
}
export interface SchemaTable {
  name: string; about: string; primaryKey: string; createdBy: string;
  columns: SchemaColumn[];
  relationsOut: { columns: string; table: string; toColumns: string; onDelete: string }[];
  relationsIn: { table: string; columns: string; toColumns: string }[];
  indexes: { name: string; kind: string; keys: string; included: string }[];
}
export interface SchemaDatabase {
  name: string; about: string; tables: SchemaTable[];
  procedures: { name: string; kind: string; parameters: string; createdBy: string }[];
}
export interface SchemaDoc { generated: string; commit: string; databases: SchemaDatabase[]; }

export type DocsTab = 'workflow' | 'schema';

/** One <section id> of docs/System-Workflow.html: a topic of the topic list. */
export interface WorkflowTopic { id: string; app: string; title: string; subtopics: string[]; html: string; text: string; }
/** How the topics show in the frame: auto = open when one topic is picked or a search is typed. */
export type Expand = 'auto' | 'all' | 'none';
export const ALL_APPS = 'All';
export interface WorkflowDoc { style: string; title: string; about: string; topics: WorkflowTopic[]; }

const words = (search: string) => search.trim().toLowerCase().split(/\s+/).filter(Boolean);

/** Splits the workflow document into its style, its heading and its topics (one per <section id>). */
export function parseWorkflow(html: string): WorkflowDoc {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const topics = Array.from(doc.querySelectorAll('section[id]')).map(s => ({
    id: s.id,
    app: (s.getAttribute('data-app') ?? '').trim() || 'General',
    title: (s.querySelector('h2')?.textContent ?? s.id).trim(),
    subtopics: Array.from(s.querySelectorAll('h3')).map(h => (h.textContent ?? '').trim()),
    html: s.outerHTML,
    text: (s.textContent ?? '').replace(/\s+/g, ' ').toLowerCase(),
  }));
  return {
    style: Array.from(doc.querySelectorAll('style')).map(s => s.textContent ?? '').join('\n'),
    title: (doc.querySelector('header h1')?.textContent ?? 'System workflow').trim(),
    about: (doc.querySelector('header p')?.textContent ?? '').trim(),
    topics,
  };
}

/** Topics whose text holds every word of the search (case ignored). */
export function filterTopics(topics: WorkflowTopic[], search: string): WorkflowTopic[] {
  const w = words(search);
  return w.length ? topics.filter(t => w.every(x => t.text.includes(x))) : topics;
}

/** Wraps every hit of the search words in <mark>, in text only (tags and attributes untouched). */
export function highlight(html: string, search: string): string {
  const w = words(search);
  if (!w.length) return html;
  const re = new RegExp('(' + w.map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    const text = node.data;
    re.lastIndex = 0;
    if (!re.test(text)) continue;
    const frag = doc.createDocumentFragment();
    let last = 0;
    text.replace(re, (m, _g, at: number) => {
      if (at > last) frag.appendChild(doc.createTextNode(text.slice(last, at)));
      const mark = doc.createElement('mark');
      mark.textContent = m;
      frag.appendChild(mark);
      last = at + m.length;
      return m;
    });
    if (last < text.length) frag.appendChild(doc.createTextNode(text.slice(last)));
    node.replaceWith(frag);
  }
  return doc.body.innerHTML;
}

/** The applications of the topics, in the order they first appear, after "All". */
export function workflowApps(topics: WorkflowTopic[]): string[] {
  return [ALL_APPS, ...Array.from(new Set(topics.map(t => t.app)))];
}

/**
 * Makes a topic collapsible without script: the section's h2 becomes the summary of a <details>,
 * and every h3 the summary of a nested <details> running to the next h3 or the Test checklist.
 */
export function collapsible(html: string, open: boolean): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const section = doc.body.firstElementChild;
  if (!section) return html;
  const outer = doc.createElement('details');
  outer.className = 'topic';
  if (open) outer.setAttribute('open', '');
  let sub: HTMLElement | null = null;
  for (const node of Array.from(section.childNodes)) {
    const el = node.nodeType === 1 ? node as HTMLElement : null;
    if (el?.tagName === 'H2' && !outer.querySelector('summary')) {
      const summary = doc.createElement('summary');
      summary.appendChild(el);
      outer.appendChild(summary);
    } else if (el?.tagName === 'H3') {
      sub = doc.createElement('details');
      sub.className = 'sub';
      sub.setAttribute('open', '');
      const summary = doc.createElement('summary');
      summary.appendChild(el);
      sub.appendChild(summary);
      outer.appendChild(sub);
    } else {
      if (el?.classList.contains('test')) sub = null;
      (sub ?? outer).appendChild(node);
    }
  }
  section.replaceChildren(outer);
  return doc.body.innerHTML;
}

const FOLD_STYLE = `
details > summary { list-style:none; cursor:pointer; display:flex; align-items:center; gap:10px; }
details > summary::-webkit-details-marker { display:none; }
details > summary::before { content:''; flex:none; width:0; height:0; border-left:6px solid var(--muted); border-top:5px solid transparent; border-bottom:5px solid transparent; transition:transform .15s; }
details[open] > summary::before { transform:rotate(90deg); }
details > summary h2, details > summary h3 { margin:0; }
details > summary:hover h2, details > summary:hover h3 { text-decoration:underline; }
details.topic[open] > summary { margin-bottom:10px; }
details.sub { margin:14px 0 4px; }
details.sub[open] > summary { margin-bottom:6px; }
section { padding:14px 22px; margin-bottom:10px; }
mark { background:#fef3e2; color:inherit; outline:1px solid #f9dbaf; border-radius:2px; }
.wrap { max-width:none; padding:20px 24px 0; }`;

/** The page shown in the frame: the document's own look, its heading and the chosen topics, each collapsible. */
export function workflowPage(doc: WorkflowDoc, topics: WorkflowTopic[], search: string, open = true): string {

  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<style>${doc.style}
${FOLD_STYLE}</style>`
    + `</head><body><header class="top"><div class="wrap" style="padding-top:0"><h1>${esc(doc.title)}</h1><p>${esc(doc.about)}</p></div></header>`
    + `<div class="wrap">${topics.map(t => collapsible(highlight(t.html, search), open)).join('\n')}</div></body></html>`;
}

/** Tables whose name, description or a column matches every word of the search (case ignored). */
export function filterTables(tables: SchemaTable[], search: string): SchemaTable[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return tables;
  return tables.filter(t => {
    const text = [t.name, t.about, ...t.columns.map(c => c.name + ' ' + c.about)].join(' ').toLowerCase();
    return words.every(w => text.includes(w));
  });
}

/** Columns that match the search, so an expanded table shows why it was found. */
export function columnMatches(column: SchemaColumn, search: string): boolean {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.some(w => column.name.toLowerCase().includes(w));
}

/**
 * Platform console > Documentation: the system workflow and the database schema, kept in git
 * under docs/ and served by the API (api/sa/docs) for every signed-in platform user.
 */
@Component({
  selector: 'app-platform-docs',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './platform-docs.html',
  styleUrl: './platform-docs.scss',
  host: { '[class.full]': 'full()' },
})
export class PlatformDocsComponent implements OnInit {
  private http = inject(HttpClient);
  private sanitizer = inject(DomSanitizer);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  tab = signal<DocsTab>('workflow');

  /** The whole page over the console (Esc leaves). */
  full = signal(false);

  private workflowDoc = signal<WorkflowDoc | null>(null);
  private workflowText = '';
  workflowError = signal('');
  workflowLoading = signal(false);
  topicSearch = signal('');
  /** Application tab of the workflow: ALL_APPS or one application. */
  app = signal(ALL_APPS);
  expand = signal<Expand>('auto');
  /** One topic picked from the list; null = every topic that matches the search. */
  topic = signal<string | null>(null);

  readonly workflowLoaded = computed(() => !!this.workflowDoc());
  readonly allTopics = computed(() => this.workflowDoc()?.topics ?? []);
  readonly apps = computed(() => workflowApps(this.allTopics()));
  /** Topics matching the search, per application tab (shown on the tabs). */
  readonly appCounts = computed(() => {
    const hits = filterTopics(this.allTopics(), this.topicSearch());
    return new Map(this.apps().map(a => [a, a === ALL_APPS ? hits.length : hits.filter(t => t.app === a).length]));
  });
  readonly topics = computed(() => filterTopics(
    this.app() === ALL_APPS ? this.allTopics() : this.allTopics().filter(t => t.app === this.app()),
    this.topicSearch()));
  readonly opened = computed(() => {
    const e = this.expand();
    return e === 'all' || (e === 'auto' && (!!this.topic() || !!this.topicSearch().trim()));
  });
  /** The frame's page: our own file from our own API, shown in a frame that runs no script. */
  readonly workflow = computed<SafeHtml | null>(() => {
    const doc = this.workflowDoc();
    if (!doc) return null;
    const picked = this.topic();
    const shown = picked ? doc.topics.filter(t => t.id === picked) : this.topics();
    return this.sanitizer.bypassSecurityTrustHtml(workflowPage(doc, shown, this.topicSearch(), this.opened()));
  });

  schema = signal<SchemaDoc | null>(null);
  schemaError = signal('');
  schemaLoading = signal(false);
  db = signal('MainDB');
  search = signal('');
  open = signal<string | null>(null);
  downloading = signal(false);

  readonly database = computed(() => this.schema()?.databases.find(d => d.name === this.db()) ?? null);
  readonly tables = computed(() => filterTables(this.database()?.tables ?? [], this.search()));
  readonly totals = computed(() => {
    const dbs = this.schema()?.databases ?? [];
    return {
      tables: dbs.reduce((n, d) => n + d.tables.length, 0),
      columns: dbs.reduce((n, d) => n + d.tables.reduce((m, t) => m + t.columns.length, 0), 0),
    };
  });

  ngOnInit(): void {
    const t = this.route.snapshot.queryParamMap.get('tab');
    this.show(t === 'schema' ? 'schema' : 'workflow');
  }

  show(tab: DocsTab): void {
    this.tab.set(tab);
    this.router.navigate([], { relativeTo: this.route, queryParams: { tab }, replaceUrl: true });
    if (tab === 'workflow' && !this.workflowDoc() && !this.workflowLoading()) this.loadWorkflow();
    if (tab === 'schema' && !this.schema() && !this.schemaLoading()) this.loadSchema();
  }

  loadWorkflow(): void {
    this.workflowLoading.set(true);
    this.workflowError.set('');
    this.http.get(`${PLATFORM_API}/docs/workflow`, { responseType: 'text' })
      .pipe(finalize(() => this.workflowLoading.set(false)))
      .subscribe({
        next: html => {
          this.workflowText = html;
          this.workflowDoc.set(parseWorkflow(html));
        },
        error: e => this.workflowError.set(apiMessage(e, 'The workflow document could not be loaded.')),
      });
  }

  loadSchema(): void {
    this.schemaLoading.set(true);
    this.schemaError.set('');
    this.http.get<SchemaDoc>(`${PLATFORM_API}/docs/schema`)
      .pipe(finalize(() => this.schemaLoading.set(false)))
      .subscribe({
        next: doc => {
          this.schema.set(doc);
          if (!doc.databases.some(d => d.name === this.db()) && doc.databases.length) this.db.set(doc.databases[0].name);
        },
        error: e => this.schemaError.set(apiMessage(e, 'The database schema could not be loaded.')),
      });
  }

  searchTopics(text: string): void {
    this.topicSearch.set(text);
    this.topic.set(null);
    this.expand.set('auto');
  }

  pickTopic(id: string | null): void {
    this.topic.set(id);
    this.expand.set('auto');
  }

  pickApp(app: string): void {
    this.app.set(app);
    this.topic.set(null);
    this.expand.set('auto');
  }

  /** Opens or folds every topic shown in the frame. */
  expandAll(open: boolean): void {
    this.expand.set(open ? 'all' : 'none');
  }

  /** Subtopics (h3) of a topic that match the search, shown under it in the list. */
  subtopicHits(t: WorkflowTopic): string[] {
    const w = words(this.topicSearch());
    return w.length ? t.subtopics.filter(s => w.some(x => s.toLowerCase().includes(x))) : [];
  }

  toggleFull(): void {
    this.full.update(f => !f);
  }

  @HostListener('document:keydown.escape')
  leaveFull(): void {
    this.full.set(false);
  }

  pickDb(name: string): void {
    this.db.set(name);
    this.open.set(null);
  }

  toggle(table: string): void {
    this.open.set(this.open() === table ? null : table);
  }

  matches(column: SchemaColumn): boolean {
    return columnMatches(column, this.search());
  }

  downloadWorkflow(): void {
    if (this.workflowText) this.save(new Blob([this.workflowText], { type: 'text/html' }), 'System-Workflow.html');
  }

  downloadWorkbook(): void {
    this.downloading.set(true);
    this.http.get(`${PLATFORM_API}/docs/schema.xlsx`, { responseType: 'blob' })
      .pipe(finalize(() => this.downloading.set(false)))
      .subscribe({
        next: blob => this.save(blob, 'Database-Schema.xlsx'),
        error: e => this.schemaError.set(apiMessage(e, 'The Excel file could not be downloaded.')),
      });
  }

  private save(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
