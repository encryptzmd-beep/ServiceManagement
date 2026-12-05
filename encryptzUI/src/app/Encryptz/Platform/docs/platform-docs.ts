import { HttpClient } from '@angular/common/http';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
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
})
export class PlatformDocsComponent implements OnInit {
  private http = inject(HttpClient);
  private sanitizer = inject(DomSanitizer);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  tab = signal<DocsTab>('workflow');

  workflow = signal<SafeHtml | null>(null);
  private workflowText = '';
  workflowError = signal('');
  workflowLoading = signal(false);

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
    if (tab === 'workflow' && !this.workflow() && !this.workflowLoading()) this.loadWorkflow();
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
          // shown in a sandboxed frame without scripts: our own file, from our own API
          this.workflow.set(this.sanitizer.bypassSecurityTrustHtml(html));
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
