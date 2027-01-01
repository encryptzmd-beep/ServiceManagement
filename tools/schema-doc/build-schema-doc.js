#!/usr/bin/env node
/*
 * Builds docs/Database-Schema.xlsx: every table, column, relation, index and procedure of the
 * three databases, straight from the scripts in EncryptzAPI/Database.
 *
 *   node tools/schema-doc/build-schema-doc.js            build the workbook
 *   node tools/schema-doc/build-schema-doc.js --check    exit 1 when the workbook is out of date
 *
 * How: each database is built from its scripts in a throw-away LocalDB database
 * ((localdb)\MSSQLLocalDB, names EZDOC_*), read from the catalog, then dropped. No live server
 * is ever contacted. Needs sqlcmd and LocalDB (both come with SQL Server tools / Visual Studio).
 *
 *   MainDB      MainDB/NN_*.sql in order, without the prechecks and rollbacks (SKIP_MAIN)
 *   ProjectDB   ProjectDB/New_Tenant_Database.sql, then ProjectDB/10_*.sql and up, as the API
 *               builds a company database (EncryptzBL/Common/Provisioning/TenantScript.cs)
 *   PersonalDB  PersonalDB/NN_*.sql in order
 *
 * The hash of every script read is written to docs/schema-doc.hash; --check compares it.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const DB_DIR = path.join(ROOT, 'EncryptzAPI', 'Database');
const OUT = path.join(ROOT, 'docs', 'Database-Schema.xlsx');
const JSON_OUT = path.join(ROOT, 'docs', 'Database-Schema.json');
const HASH_FILE = path.join(ROOT, 'docs', 'schema-doc.hash');
const SERVER = process.env.SCHEMA_DOC_SERVER || '(localdb)\\MSSQLLocalDB';
const TMP = path.join(require('os').tmpdir(), 'ezdoc-schema');

// MainDB scripts that are not part of building the database (see 14_Company_Tenancy_README.md)
const SKIP_MAIN = /^(15|16|17|18|39)_/;

// script errors that are expected on an empty database, and why they do no harm
const KNOWN = {
  'MainDB/06_UI_Coverage_Fixes.sql':
    'expected on an empty database: sp_Company_InviteUser refers to a column added by a later script, which creates the procedure again.',
};

const numbered = (dir, filter = () => true) =>
  fs.readdirSync(dir).filter(f => /^\d{2,3}_.*\.sql$/i.test(f) && filter(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b));

function plan() {
  const main = path.join(DB_DIR, 'MainDB');
  const project = path.join(DB_DIR, 'ProjectDB');
  const personal = path.join(DB_DIR, 'PersonalDB');
  return [
    {
      name: 'MainDB', db: 'EZDOC_MainDB',
      about: 'SaaS control plane: companies, users, roles, menus, plans, platform console, settings. One per installation (MainDBEncryptz).',
      scripts: numbered(main, f => !SKIP_MAIN.test(f)).map(f => ({ label: 'MainDB/' + f, file: path.join(main, f) })),
      // the scripts refuse to run anywhere but in a database named MainDBEncryptz
      rewrite: text => text.replace(/MainDBEncryptz/g, 'EZDOC_MainDB'),
    },
    {
      name: 'ProjectDB', db: 'EZDOC_ProjectDB',
      about: 'One per company (project): customers, complaints/tickets, technicians, products, sales, despatch, CRM, consultancy. Every business row carries CompanyId + ProjectId + LocationId.',
      scripts: [
        { label: 'ProjectDB/New_Tenant_Database.sql', file: path.join(project, 'New_Tenant_Database.sql') },
        ...numbered(project, f => parseInt(f, 10) >= 10).map(f => ({ label: 'ProjectDB/' + f, file: path.join(project, f) })),
      ],
      // the base script stops until CompanyId / ProjectId are filled in; lookups are not copied
      rewrite: (text, label) => label.endsWith('New_Tenant_Database.sql')
        ? text.replace(/0,(\s*-- <<< CompanyId)/, '1,$1').replace(/0,(\s*-- <<< ProjectId)/, '1,$1')
              .replace(/N'FelixServiceDB'(\s*-- <<< or NULL)/, 'NULL$1')
        : text,
    },
    {
      name: 'PersonalDB', db: 'EZDOC_PersonalDB',
      about: 'Shared by all companies: personal accounts, Job Portal profiles, postings, matching, messages, verification.',
      scripts: numbered(personal).map(f => ({ label: 'PersonalDB/' + f, file: path.join(personal, f) })),
      rewrite: text => text,
    },
  ];
}

function scriptsHash(plans) {
  const h = crypto.createHash('sha256');
  for (const p of plans) for (const s of p.scripts) {
    h.update(s.label + '\n');
    h.update(fs.readFileSync(s.file, 'utf8').replace(/\r\n/g, '\n'));
  }
  h.update(fs.readFileSync(__filename, 'utf8').replace(/\r\n/g, '\n'));
  if (fs.existsSync(NOTES_FILE)) h.update(fs.readFileSync(NOTES_FILE, 'utf8').replace(/\r\n/g, '\n'));
  return h.digest('hex');
}

// ── sqlcmd ────────────────────────────────────────────────────────────────────

function sqlcmd(args) {
  return execFileSync('sqlcmd', ['-S', SERVER, '-b', '-I', ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

function runFile(db, file) {
  try {
    sqlcmd(['-d', db, '-i', file]);
    return null;
  } catch (e) {
    const out = String(e.stdout || '') + String(e.stderr || '');
    return out.split(/\r?\n/).filter(l => /Msg \d+|error/i.test(l)).slice(0, 4).join(' | ') || 'failed';
  }
}

/** One JSON value from a query written as SELECT (... FOR JSON PATH). */
function json(db, query) {
  // -y 0: no width limit (it cannot be combined with -h, so the header line is skipped here)
  const out = sqlcmd(['-d', db, '-y', '0', '-Q', 'SET NOCOUNT ON; SELECT ISNULL((' + query + '), N\'[]\') AS j;']);
  const start = out.indexOf('['), end = out.lastIndexOf(']');
  return start >= 0 && end > start ? JSON.parse(out.slice(start, end + 1)) : [];
}

const Q = {
  tables: `SELECT s.name AS sch, t.name AS tbl FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
           WHERE t.is_ms_shipped = 0 FOR JSON PATH`,
  columns: `SELECT s.name AS sch, t.name AS tbl, c.column_id AS ord, c.name AS col,
                   ty.name AS type, c.max_length AS len, c.precision AS prec, c.scale AS scale,
                   c.is_nullable AS nullable, c.is_identity AS ident, c.is_computed AS computed,
                   cc.definition AS formula, dc.definition AS dflt,
                   CAST(CASE WHEN EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.indexes i ON i.object_id = ic.object_id AND i.index_id = ic.index_id
                        WHERE i.is_primary_key = 1 AND ic.object_id = c.object_id AND ic.column_id = c.column_id) THEN 1 ELSE 0 END AS BIT) AS pk
            FROM sys.columns c
            JOIN sys.tables t ON t.object_id = c.object_id AND t.is_ms_shipped = 0
            JOIN sys.schemas s ON s.schema_id = t.schema_id
            JOIN sys.types ty ON ty.user_type_id = c.user_type_id
            LEFT JOIN sys.computed_columns cc ON cc.object_id = c.object_id AND cc.column_id = c.column_id
            LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
            FOR JSON PATH, INCLUDE_NULL_VALUES`,
  fks: `SELECT fk.name AS fk, ps.name AS fsch, pt.name AS ftbl, rs.name AS tsch, rt.name AS ttbl,
               STRING_AGG(pc.name, ', ') WITHIN GROUP (ORDER BY fkc.constraint_column_id) AS fcols,
               STRING_AGG(rc.name, ', ') WITHIN GROUP (ORDER BY fkc.constraint_column_id) AS tcols,
               fk.delete_referential_action_desc AS ondelete, fk.update_referential_action_desc AS onupdate,
               fk.is_disabled AS disabled
        FROM sys.foreign_keys fk
        JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
        JOIN sys.tables pt ON pt.object_id = fk.parent_object_id JOIN sys.schemas ps ON ps.schema_id = pt.schema_id
        JOIN sys.tables rt ON rt.object_id = fk.referenced_object_id JOIN sys.schemas rs ON rs.schema_id = rt.schema_id
        JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
        JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
        GROUP BY fk.name, ps.name, pt.name, rs.name, rt.name, fk.delete_referential_action_desc, fk.update_referential_action_desc, fk.is_disabled
        FOR JSON PATH`,
  indexes: `SELECT s.name AS sch, t.name AS tbl, i.name AS idx, i.type_desc AS kind, i.is_unique AS uniq, i.is_primary_key AS pk,
                   i.is_unique_constraint AS uq, i.filter_definition AS filter,
                   (SELECT STRING_AGG(c.name + CASE WHEN ic.is_descending_key = 1 THEN ' DESC' ELSE '' END, ', ') WITHIN GROUP (ORDER BY ic.key_ordinal)
                      FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
                     WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 0) AS keys,
                   (SELECT STRING_AGG(c.name, ', ')
                      FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
                     WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 1) AS incl
            FROM sys.indexes i JOIN sys.tables t ON t.object_id = i.object_id AND t.is_ms_shipped = 0
            JOIN sys.schemas s ON s.schema_id = t.schema_id
            WHERE i.type > 0 FOR JSON PATH`,
  routines: `SELECT s.name AS sch, o.name AS name, o.type_desc AS kind,
                    (SELECT STRING_AGG(p.name + ' ' + ty.name
                               + CASE WHEN ty.name IN ('varchar','char','varbinary','binary') THEN '(' + CASE WHEN p.max_length = -1 THEN 'MAX' ELSE CAST(p.max_length AS VARCHAR(10)) END + ')'
                                      WHEN ty.name IN ('nvarchar','nchar') THEN '(' + CASE WHEN p.max_length = -1 THEN 'MAX' ELSE CAST(p.max_length / 2 AS VARCHAR(10)) END + ')'
                                      WHEN ty.name IN ('decimal','numeric') THEN '(' + CAST(p.precision AS VARCHAR(5)) + ',' + CAST(p.scale AS VARCHAR(5)) + ')'
                                      ELSE '' END
                               + CASE WHEN p.is_output = 1 THEN ' OUTPUT' ELSE '' END, ', ') WITHIN GROUP (ORDER BY p.parameter_id)
                       FROM sys.parameters p JOIN sys.types ty ON ty.user_type_id = p.user_type_id
                      WHERE p.object_id = o.object_id AND p.parameter_id > 0) AS params
             FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id
             WHERE o.is_ms_shipped = 0 AND o.type IN ('P','V','FN','IF','TF','TR')
             FOR JSON PATH`,
  colKeys: `SELECT CASE WHEN SCHEMA_NAME(t.schema_id) = 'dbo' THEN '' ELSE SCHEMA_NAME(t.schema_id) + '.' END + t.name + '.' + c.name AS k FROM sys.columns c JOIN sys.tables t ON t.object_id = c.object_id AND t.is_ms_shipped = 0 FOR JSON PATH`,
  objKeys: `SELECT CASE WHEN SCHEMA_NAME(o.schema_id) = 'dbo' THEN '' ELSE SCHEMA_NAME(o.schema_id) + '.' END + o.name AS k FROM sys.objects o WHERE o.is_ms_shipped = 0 AND o.type IN ('U','P','V','FN','IF','TF','TR') FOR JSON PATH`,
};

// ── comments written next to columns in the scripts ───────────────────────────

/** "Table.Column" -> the comment written after it in a CREATE TABLE or ALTER TABLE ... ADD. */
function columnComments(text, into) {
  const src = text.replace(/\r\n/g, '\n');
  const create = /CREATE\s+TABLE\s+(?:\[?(\w+)\]?\.)?\[?(\w+)\]?\s*\(/gi;
  let m;
  while ((m = create.exec(src))) {
    const table = qualified(m[1], m[2]);
    let depth = 1, i = create.lastIndex;
    while (i < src.length && depth > 0) {
      const ch = src[i];
      if (ch === '-' && src[i + 1] === '-') { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      i++;
    }
    for (const line of src.slice(create.lastIndex, i).split('\n')) {
      const c = /^\s*\[?(\w+)\]?\s+(?:\[?\w+\]?)[^-]*?--\s*(.+?)\s*$/.exec(line);
      if (c && !/^(CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|INDEX|CHECK)$/i.test(c[1])) setComment(into, table, c[1], c[2]);
    }
  }
  const alter = /ALTER\s+TABLE\s+(?:\[?(\w+)\]?\.)?\[?(\w+)\]?\s+ADD\s+\[?(\w+)\]?\s+[^\n]*?--\s*([^\n]+)/gi;
  while ((m = alter.exec(src))) setComment(into, qualified(m[1], m[2]), m[3], m[4].trim());
}

function qualified(sch, table) {
  return !sch || sch.toLowerCase() === 'dbo' ? table : sch + '.' + table;
}

function setComment(into, table, col, text) {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length < 3 || /^[-=─]+$/.test(t)) return;
  into.set(table.toLowerCase() + '.' + col.toLowerCase(), t);   // the later script wins
}

// ── build one database ────────────────────────────────────────────────────────

function buildDatabase(p) {
  fs.mkdirSync(TMP, { recursive: true });
  sqlcmd(['-Q', `IF DB_ID('${p.db}') IS NOT NULL BEGIN ALTER DATABASE [${p.db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${p.db}]; END; CREATE DATABASE [${p.db}];`]);

  const addedBy = new Map();     // "table.column" / "object" -> script label
  const comments = new Map();
  const warnings = [];
  let seenCols = new Set(), seenObjs = new Set();

  try {
    for (const s of p.scripts) {
      const text = fs.readFileSync(s.file, 'utf8').replace(/^﻿/, '');
      columnComments(text, comments);
      const tmp = path.join(TMP, path.basename(s.file));
      fs.writeFileSync(tmp, p.rewrite(text, s.label), 'utf8');
      const err = runFile(p.db, tmp);
      if (err) warnings.push(`${s.label}: ${KNOWN[s.label] || err}`);

      const cols = new Set(json(p.db, Q.colKeys).map(r => r.k.toLowerCase()));
      const objs = new Set(json(p.db, Q.objKeys).map(r => r.k.toLowerCase()));
      for (const k of cols) if (!seenCols.has(k)) addedBy.set(k, s.label);
      for (const k of objs) if (!seenObjs.has(k)) addedBy.set(k, s.label);
      seenCols = cols; seenObjs = objs;
    }

    const qn = (sch, name) => sch === 'dbo' ? name : sch + '.' + name;
    const q = rows => rows.map(r => ({ ...r, tbl: r.tbl && qn(r.sch, r.tbl) }));
    return {
      ...p,
      tables: q(json(p.db, Q.tables)),
      columns: q(json(p.db, Q.columns)),
      fks: json(p.db, Q.fks).map(r => ({ ...r, ftbl: qn(r.fsch, r.ftbl), ttbl: qn(r.tsch, r.ttbl) })),
      indexes: q(json(p.db, Q.indexes)),
      routines: json(p.db, Q.routines).map(r => ({ ...r, name: qn(r.sch, r.name) })),
      addedBy, comments, warnings,
    };
  } finally {
    sqlcmd(['-Q', `IF DB_ID('${p.db}') IS NOT NULL BEGIN ALTER DATABASE [${p.db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${p.db}]; END;`]);
  }
}

function typeText(c) {
  const t = c.type;
  if (['varchar', 'char', 'varbinary', 'binary'].includes(t)) return `${t}(${c.len === -1 ? 'MAX' : c.len})`;
  if (['nvarchar', 'nchar'].includes(t)) return `${t}(${c.len === -1 ? 'MAX' : c.len / 2})`;
  if (['decimal', 'numeric'].includes(t)) return `${t}(${c.prec},${c.scale})`;
  if (['datetime2', 'time', 'datetimeoffset'].includes(t)) return `${t}(${c.scale})`;
  return t;
}

/** A default as SQL Server stores it, "((0))" or "(N'x')", without the brackets around it. */
function clean(d) {
  let t = (d || '').trim();
  const wrapped = x => {
    if (!x.startsWith('(') || !x.endsWith(')')) return false;
    let depth = 0;
    for (let i = 0; i < x.length; i++) {
      if (x[i] === '(') depth++;
      else if (x[i] === ')' && --depth === 0 && i < x.length - 1) return false;
    }
    return true;
  };
  while (wrapped(t)) t = t.slice(1, -1).trim();
  return t.replace(/^N?'(.*)'$/, '$1');
}

// ── descriptions ──────────────────────────────────────────────────────────────

const NOTES_FILE = path.join(__dirname, 'notes.json');

/** tools/schema-doc/notes.json: { "MainDB": { "Table": { "_": "what the table holds", "Column": "..." } } } */
function loadNotes() {
  if (!fs.existsSync(NOTES_FILE)) return {};
  const raw = JSON.parse(fs.readFileSync(NOTES_FILE, 'utf8').replace(/^﻿/, ''));
  const out = {};
  for (const [db, tables] of Object.entries(raw)) {
    if (db.startsWith('_')) continue;
    out[db] = new Map();
    for (const [t, cols] of Object.entries(tables)) {
      for (const [c, text] of Object.entries(cols)) out[db].set((t + '.' + c).toLowerCase(), text);
    }
  }
  return out;
}

/** Columns that mean the same everywhere. Used only when nothing better is written. */
const CONVENTIONS = [
  [/^CompanyId$/i, db => db === 'MainDB' ? 'The company (Companies.CompanyId).' : 'The company this row belongs to (MainDB Companies.CompanyId). Every query filters on it.'],
  [/^ProjectId$/i, db => db === 'MainDB' ? 'The project (Projects.ProjectId).' : 'The project this row belongs to (MainDB Projects.ProjectId). Every query filters on it.'],
  [/^LocationId$/i, () => 'The branch (location) this row belongs to (Locations.LocationId).'],
  [/^MainUserId$/i, () => 'The same person in MainDB (Users.UserId).'],
  [/^(CreatedBy|CreatedByUserId)$/i, () => 'Who created the row (user id).'],
  [/^(UpdatedBy|ModifiedBy|UpdatedByUserId)$/i, () => 'Who changed the row last (user id).'],
  [/^(CreatedAt|CreatedOn|CreatedDate)$/i, () => 'When the row was created.'],
  [/^(UpdatedAt|ModifiedAt|ModifiedOn|UpdatedOn|ModifiedDate)$/i, () => 'When the row was changed last.'],
  [/^IsActive$/i, () => 'Inactive rows are kept for history but not offered for new work.'],
  [/^IsDeleted$/i, () => 'Soft delete: the row stays but is hidden.'],
  [/^(RowVer|RowVersion)$/i, () => 'Changes on every update; stops two people overwriting each other.'],
  [/^SortOrder$/i, () => 'Display order (lowest first).'],
];

function convention(db, col) {
  for (const [re, text] of CONVENTIONS) if (re.test(col)) return text(db);
  return '';
}

// ── workbook ──────────────────────────────────────────────────────────────────

function loadExcelJs() {
  for (const base of [ROOT, path.join(ROOT, 'encryptzUI')]) {
    try { return require(require.resolve('exceljs', { paths: [base] })); } catch { /* next */ }
  }
  throw new Error('exceljs not found: run "npm install" in encryptzUI first.');
}

const NAVY = 'FF1B4A7A', LIGHT = 'FFF5F7FA', BORDER = 'FFE2E8F0', FONT = 'Arial';

function sheet(wb, name, columns, rows, opts = {}) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1, xSplit: opts.freezeCols || 0 }] });
  ws.columns = columns.map(c => ({ header: c.h, key: c.k, width: c.w }));
  for (const r of rows) ws.addRow(r);
  const head = ws.getRow(1);
  head.height = 20;
  head.eachCell(cell => {
    cell.font = { name: FONT, bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
    cell.alignment = { vertical: 'middle' };
  });
  ws.eachRow((row, n) => {
    if (n === 1) return;
    row.eachCell({ includeEmpty: true }, cell => {
      cell.font = { name: FONT, size: 10, ...(cell.font && cell.font.bold ? { bold: true } : {}) };
      cell.alignment = { vertical: 'top', wrapText: !!columns[cell.col - 1].wrap };
      cell.border = { bottom: { style: 'thin', color: { argb: BORDER } } };
    });
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return ws;
}

function gitCommit() {
  try { return execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return ''; }
}

async function write(dbs, hash) {
  const ExcelJS = loadExcelJs();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'tools/schema-doc/build-schema-doc.js';
  wb.created = new Date();

  // rows ------------------------------------------------------------------------
  const tableRows = [], columnRows = [], relRows = [], idxRows = [], procRows = [], crossRows = [];
  const mainTables = new Set();
  const notes = loadNotes();
  const doc = { generated: new Date().toISOString(), commit: gitCommit(), databases: [] };

  for (const d of dbs) {
    const fkByCol = new Map();
    const fkIn = new Map(), fkOut = new Map();
    for (const f of d.fks) {
      const fc = f.fcols.split(', '), tc = f.tcols.split(', ');
      fc.forEach((c, i) => fkByCol.set(`${f.ftbl}.${c}`.toLowerCase(), `${f.ttbl}.${tc[i]}`));
      fkOut.set(f.ftbl, (fkOut.get(f.ftbl) || 0) + 1);
      fkIn.set(f.ttbl, (fkIn.get(f.ttbl) || 0) + 1);
      relRows.push({ db: d.name, fk: f.fk, from: f.ftbl, fcols: f.fcols, to: f.ttbl, tcols: f.tcols,
        del: f.ondelete.replace(/_/g, ' '), upd: f.onupdate.replace(/_/g, ' '), state: f.disabled ? 'Disabled' : '' });
    }

    const cols = d.columns.slice().sort((a, b) => a.tbl.localeCompare(b.tbl) || a.ord - b.ord);
    const byTable = new Map();
    for (const c of cols) {
      if (!byTable.has(c.tbl)) byTable.set(c.tbl, []);
      byTable.get(c.tbl).push(c);
      const key = `${c.tbl}.${c.col}`.toLowerCase();
      columnRows.push({
        db: d.name, tbl: c.tbl, ord: c.ord, col: c.col, type: typeText(c),
        nul: c.nullable ? 'Yes' : 'No', pk: c.pk ? 'PK' : '', fk: fkByCol.get(key) || '',
        ident: c.ident ? 'Yes' : '', dflt: c.computed ? 'AS ' + clean(c.formula) : clean(c.dflt),
        about: (notes[d.name] && notes[d.name].get(key)) || d.comments.get(key) || convention(d.name, c.col),
        by: d.addedBy.get(key) || '',
      });
      if (d.name !== 'MainDB' && /^(CompanyId|ProjectId|MainUserId)$/i.test(c.col)) {
        const target = { companyid: 'Companies.CompanyId', projectid: 'Projects.ProjectId', mainuserid: 'Users.UserId' }[c.col.toLowerCase()];
        crossRows.push({ db: d.name, tbl: c.tbl, col: c.col, to: 'MainDB.' + target });
      }
    }

    for (const t of d.tables.slice().sort((a, b) => a.tbl.localeCompare(b.tbl))) {
      if (d.name === 'MainDB') mainTables.add(t.tbl);
      const tc = byTable.get(t.tbl) || [];
      tableRows.push({
        db: d.name, tbl: t.tbl, about: (notes[d.name] && notes[d.name].get(t.tbl.toLowerCase() + '._')) || '', cols: tc.length,
        pk: tc.filter(c => c.pk).map(c => c.col).join(', '),
        out: fkOut.get(t.tbl) || 0, in: fkIn.get(t.tbl) || 0,
        by: d.addedBy.get(t.tbl.toLowerCase()) || '',
      });
    }

    for (const i of d.indexes.sort((a, b) => a.tbl.localeCompare(b.tbl) || (a.idx || '').localeCompare(b.idx || ''))) {
      idxRows.push({ db: d.name, tbl: i.tbl, idx: i.idx, kind: i.pk ? 'Primary key' : i.uq ? 'Unique constraint' : i.kind.replace(/_/g, ' ').toLowerCase(),
        uniq: i.uniq ? 'Yes' : '', keys: i.keys || '', incl: i.incl || '', filter: i.filter || '' });
    }

    const kinds = { SQL_STORED_PROCEDURE: 'Procedure', VIEW: 'View', SQL_SCALAR_FUNCTION: 'Function', SQL_INLINE_TABLE_VALUED_FUNCTION: 'Function (table)', SQL_TABLE_VALUED_FUNCTION: 'Function (table)', SQL_TRIGGER: 'Trigger' };
    for (const r of d.routines.sort((a, b) => a.name.localeCompare(b.name))) {
      procRows.push({ db: d.name, name: r.name, kind: kinds[r.kind] || r.kind, params: r.params || '', by: d.addedBy.get(r.name.toLowerCase()) || '' });
    }
  }

  // JSON for the platform console (Documentation page) --------------------------
  for (const d of dbs) {
    doc.databases.push({
      name: d.name, about: d.about,
      tables: tableRows.filter(t => t.db === d.name).map(t => ({
        name: t.tbl, about: t.about, primaryKey: t.pk, createdBy: t.by,
        columns: columnRows.filter(c => c.db === d.name && c.tbl === t.tbl).map(c => ({
          name: c.col, type: c.type, nullable: c.nul === 'Yes', pk: !!c.pk, identity: !!c.ident,
          references: c.fk, default: c.dflt, about: c.about, addedBy: c.by })),
        relationsOut: relRows.filter(x => x.db === d.name && x.from === t.tbl).map(x => ({ columns: x.fcols, table: x.to, toColumns: x.tcols, onDelete: x.del })),
        relationsIn: relRows.filter(x => x.db === d.name && x.to === t.tbl).map(x => ({ table: x.from, columns: x.fcols, toColumns: x.tcols })),
        indexes: idxRows.filter(i => i.db === d.name && i.tbl === t.tbl).map(i => ({ name: i.idx, kind: i.kind, keys: i.keys, included: i.incl })),
      })),
      procedures: procRows.filter(p => p.db === d.name).map(p => ({ name: p.name, kind: p.kind, parameters: p.params, createdBy: p.by })),
    });
  }

  // Read me ---------------------------------------------------------------------
  const ws = wb.addWorksheet('Read me', { views: [{ showGridLines: false }] });
  ws.columns = [{ width: 24 }, { width: 18 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 70 }];
  const put = (r, values, style = {}) => {
    const row = ws.getRow(r);
    values.forEach((v, i) => { const cell = row.getCell(i + 1); cell.value = v; cell.font = { name: FONT, size: 10, ...style }; cell.alignment = { vertical: 'top', wrapText: i === 5 }; });
    return row;
  };
  put(1, ['Encryptz ERP: database schema'], { size: 16, bold: true, color: { argb: NAVY } });
  put(2, ['Every table, column, relation, index and procedure of the three databases, built from the scripts in EncryptzAPI/Database.'], { color: { argb: 'FF5A6A7E' } });
  put(3, [`Generated ${new Date().toISOString().slice(0, 10)} from commit ${gitCommit() || '(uncommitted)'} by tools/schema-doc/build-schema-doc.js. Do not edit by hand: change the SQL scripts and run the tool again.`], { color: { argb: 'FF5A6A7E' } });

  const head = put(5, ['Database', 'Tables', 'Columns', 'Relations', 'Procedures', 'What it holds'], { bold: true, color: { argb: 'FFFFFFFF' } });
  head.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }; });
  dbs.forEach((d, i) => {
    const r = 6 + i;
    const row = put(r, [d.name, null, null, null, null, d.about]);
    // counts are formulas over the sheets, so they follow any filtering-free edit of the data
    row.getCell(2).value = { formula: `COUNTIF(Tables!A:A,A${r})`, result: d.tables.length };
    row.getCell(3).value = { formula: `COUNTIF(Columns!A:A,A${r})`, result: d.columns.length };
    row.getCell(4).value = { formula: `COUNTIF(Relations!A:A,A${r})`, result: d.fks.length };
    row.getCell(5).value = { formula: `COUNTIF(Procedures!A:A,A${r})`, result: d.routines.length };
    row.height = 30;
  });

  let r = 6 + dbs.length + 1;
  put(r++, ['Sheets'], { bold: true, size: 12, color: { argb: NAVY } });
  for (const [n, t] of [
    ['Tables', 'One row per table: column count, primary key, how many relations go out and come in, and the script that created it.'],
    ['Columns', 'One row per column: type, null, primary key, the column it refers to (FK), identity, default, the note written next to it in the script, and the script that added it.'],
    ['Relations', 'Every foreign key: from table/columns to table/columns, and what happens on delete/update.'],
    ['Cross-DB links', 'Columns in ProjectDB and PersonalDB that point at MainDB by name (CompanyId, ProjectId, MainUserId). SQL Server cannot enforce these across databases; the API keeps them right.'],
    ['Indexes', 'Every index: key columns, included columns, filter.'],
    ['Procedures', 'Stored procedures, views, functions and triggers with their parameters and the script that created them.'],
  ]) put(r++, [n, t]).getCell(1).font = { name: FONT, size: 10, bold: true };

  r++;
  put(r++, ['How it is built'], { bold: true, size: 12, color: { argb: NAVY } });
  for (const line of [
    'MainDB: MainDB/NN_*.sql in order, without 15-18 and 39 (prechecks and rollbacks).',
    'ProjectDB: ProjectDB/New_Tenant_Database.sql, then ProjectDB/10_*.sql and up: the way the API builds a new company database.',
    'PersonalDB: PersonalDB/NN_*.sql in order.',
    'Regenerate: node tools/schema-doc/build-schema-doc.js   (needs sqlcmd and LocalDB; never touches a live server)',
  ]) put(r++, ['', line]);

  const warnings = dbs.flatMap(d => d.warnings);
  if (warnings.length) {
    r++;
    put(r++, ['Script messages'], { bold: true, size: 12, color: { argb: 'FFD42B2B' } });
    put(r++, ['', 'These scripts reported an error while the copy was built. Objects a later script creates are still listed.'], { color: { argb: 'FF5A6A7E' } });
    for (const w of warnings) put(r++, ['', w.slice(0, 400)]);
  }
  for (let i = 1; i <= r; i++) ws.getRow(i).getCell(2).alignment = { vertical: 'top' };
  ws.mergeCells('A2:F2'); ws.mergeCells('A3:F3');
  for (let i = 6 + dbs.length + 2; i < r; i++) { try { ws.mergeCells(`B${i}:F${i}`); } catch { /* already merged */ } }

  // data sheets -----------------------------------------------------------------
  sheet(wb, 'Tables', [
    { h: 'Database', k: 'db', w: 12 }, { h: 'Table', k: 'tbl', w: 34 }, { h: 'What it holds', k: 'about', w: 60, wrap: true }, { h: 'Columns', k: 'cols', w: 9 },
    { h: 'Primary key', k: 'pk', w: 26 }, { h: 'Relations out', k: 'out', w: 12 }, { h: 'Relations in', k: 'in', w: 12 },
    { h: 'Created by script', k: 'by', w: 46 },
  ], tableRows, { freezeCols: 2 });

  sheet(wb, 'Columns', [
    { h: 'Database', k: 'db', w: 12 }, { h: 'Table', k: 'tbl', w: 30 }, { h: '#', k: 'ord', w: 5 }, { h: 'Column', k: 'col', w: 28 },
    { h: 'Data type', k: 'type', w: 18 }, { h: 'Null', k: 'nul', w: 6 }, { h: 'Key', k: 'pk', w: 5 }, { h: 'Refers to (FK)', k: 'fk', w: 30 },
    { h: 'Identity', k: 'ident', w: 8 }, { h: 'Default / formula', k: 'dflt', w: 28, wrap: true },
    { h: 'Description (from the script)', k: 'about', w: 60, wrap: true }, { h: 'Added by script', k: 'by', w: 44 },
  ], columnRows, { freezeCols: 4 });

  sheet(wb, 'Relations', [
    { h: 'Database', k: 'db', w: 12 }, { h: 'Foreign key', k: 'fk', w: 44 }, { h: 'From table', k: 'from', w: 30 }, { h: 'From column(s)', k: 'fcols', w: 26 },
    { h: 'To table', k: 'to', w: 30 }, { h: 'To column(s)', k: 'tcols', w: 22 }, { h: 'On delete', k: 'del', w: 12 }, { h: 'On update', k: 'upd', w: 12 }, { h: 'State', k: 'state', w: 10 },
  ], relRows, { freezeCols: 2 });

  sheet(wb, 'Cross-DB links', [
    { h: 'Database', k: 'db', w: 12 }, { h: 'Table', k: 'tbl', w: 34 }, { h: 'Column', k: 'col', w: 16 }, { h: 'Points at', k: 'to', w: 30 },
  ], crossRows, { freezeCols: 2 });

  sheet(wb, 'Indexes', [
    { h: 'Database', k: 'db', w: 12 }, { h: 'Table', k: 'tbl', w: 30 }, { h: 'Index', k: 'idx', w: 44 }, { h: 'Kind', k: 'kind', w: 18 },
    { h: 'Unique', k: 'uniq', w: 8 }, { h: 'Key columns', k: 'keys', w: 40, wrap: true }, { h: 'Included', k: 'incl', w: 40, wrap: true }, { h: 'Filter', k: 'filter', w: 30, wrap: true },
  ], idxRows, { freezeCols: 2 });

  sheet(wb, 'Procedures', [
    { h: 'Database', k: 'db', w: 12 }, { h: 'Name', k: 'name', w: 44 }, { h: 'Kind', k: 'kind', w: 16 },
    { h: 'Parameters', k: 'params', w: 90, wrap: true }, { h: 'Created by script', k: 'by', w: 44 },
  ], procRows, { freezeCols: 2 });

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await wb.xlsx.writeFile(OUT);
  fs.writeFileSync(JSON_OUT, JSON.stringify(doc));
  fs.writeFileSync(HASH_FILE, hash + '\n');
  return { tables: tableRows.length, columns: columnRows.length, relations: relRows.length, procedures: procRows.length, warnings };
}

// ── main ──────────────────────────────────────────────────────────────────────

(async () => {
  const plans = plan();
  const hash = scriptsHash(plans);

  if (process.argv.includes('--check')) {
    const saved = fs.existsSync(HASH_FILE) ? fs.readFileSync(HASH_FILE, 'utf8').trim() : '';
    if (saved !== hash || !fs.existsSync(OUT) || !fs.existsSync(JSON_OUT)) {
      console.log('docs/Database-Schema.xlsx is out of date: run  node tools/schema-doc/build-schema-doc.js');
      process.exit(1);
    }
    console.log('docs/Database-Schema.xlsx is up to date.');
    return;
  }

  const dbs = [];
  for (const p of plans) {
    process.stdout.write(`${p.name}: ${p.scripts.length} scripts ... `);
    const d = buildDatabase(p);
    console.log(`${d.tables.length} tables, ${d.columns.length} columns${d.warnings.length ? `, ${d.warnings.length} script message(s)` : ''}`);
    dbs.push(d);
  }
  const s = await write(dbs, hash);
  console.log(`Wrote ${path.relative(ROOT, OUT)}: ${s.tables} tables, ${s.columns} columns, ${s.relations} relations, ${s.procedures} procedures.`);
  for (const w of s.warnings) console.log('  ! ' + w);
})().catch(e => { console.error(e.message || e); process.exit(1); });
