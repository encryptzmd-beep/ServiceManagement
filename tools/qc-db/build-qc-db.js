#!/usr/bin/env node
/**
 * Builds (or brings up to date) the two databases of the QC site (https://qc.encryptz.in):
 *
 *   EZQC_MainDB      MainDB/NN_*.sql in order (without the prechecks and rollbacks)
 *   EZQC_PersonalDB  PersonalDB/NN_*.sql in order
 *
 * The QC site is on the same SQL Server as the live databases. What keeps them apart:
 *   - only a database whose name starts with EZQC_ is created or changed;
 *   - MainDBEncryptz in a script (USE, checks) is replaced by EZQC_MainDB, and a script that still
 *     names another database in a USE, CREATE, ALTER or DROP DATABASE is refused before anything runs;
 *   - every script starts with a check of DB_NAME() and sends nothing when it is not the EZQC_ database;
 *   - the demo tenant of 03_Seed.sql (it points at an old database) is left out.
 *
 * Safe to re-run: run it again after each release, before the new code starts.
 *
 *   node tools/qc-db/build-qc-db.js                   on LocalDB, to try the scripts
 *   node tools/qc-db/build-qc-db.js --server          on the server of ConnectionStrings:MainConnection
 *                                                     in EncryptzAPI/appsettings.json
 *   --app-login <name>    give this SQL login db_owner in the two databases (the login of the QC site)
 *   --only-new <Main>,<Personal>   only scripts from these numbers on, for example 146,32
 *
 * One message is expected on an empty database: 06_UI_Coverage_Fixes.sql (a later script creates that
 * procedure again).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const DB_DIR = path.join(ROOT, 'EncryptzAPI', 'Database');
const MAIN = 'EZQC_MainDB';
const PERSONAL = 'EZQC_PersonalDB';
const SKIP_MAIN = /^(15|16|17|18|39)_/;   // prechecks and rollbacks, as in tools/schema-doc

const args = process.argv.slice(2);
const has = n => args.includes(n);
const value = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

function target() {
  if (!has('--server')) return { label: 'LocalDB', args: ['-S', '(localdb)\\MSSQLLocalDB', '-E'], env: {} };
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'EncryptzAPI', 'appsettings.json'), 'utf8').replace(/^\uFEFF/, ''));
  const c = {};
  for (const p of String(cfg.ConnectionStrings.MainConnection).split(';')) {
    const i = p.indexOf('=');
    if (i > 0) c[p.slice(0, i).trim().toLowerCase()] = p.slice(i + 1).trim();
  }
  // the password goes to sqlcmd by environment variable, never on the command line
  return { label: 'the server of appsettings.json', args: ['-S', c.server || c['data source'], '-U', c['user id'] || c.uid, '-C'], env: { SQLCMDPASSWORD: c.password || c.pwd } };
}
const T = target();
const sqlcmd = a => execFileSync('sqlcmd', [...T.args, '-b', '-I', '-l', '60', '-f', '65001', ...a],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...T.env }, stdio: ['ignore', 'pipe', 'pipe'] });

const numbered = (dir, from, skip) => fs.readdirSync(dir)
  .filter(f => /^\d{2,3}_.*\.sql$/i.test(f) && !(skip && skip.test(f)) && parseInt(f, 10) >= from)
  .sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b))
  .map(f => path.join(dir, f));

/** The script as it is sent: own database names, no demo tenant, guarded. Throws when it could reach another database. */
function prepare(file, db) {
  let t = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/MainDBEncryptz/g, MAIN);
  if (/^03_Seed\.sql$/i.test(path.basename(file)) && db === MAIN) t = t.split(/^GO\s*$/mi)[0] + '\nGO\n';   // roles only
  const code = t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '');
  for (const m of code.matchAll(/(?:^\s*USE\s+\[?([A-Za-z_][\w-]*)\]?\s*;?\s*$)|(?:\b(?:CREATE|ALTER|DROP)\s+DATABASE\s+\[?([A-Za-z_][\w-]*)\]?)/gmi))
    if ((m[1] || m[2]) !== db) throw new Error(`${path.basename(file)} names the database ${m[1] || m[2]}: refused. Nothing was run.`);
  // -b stops sqlcmd at the error, so nothing after the guard is sent
  return `IF DB_NAME() <> N'${db}' OR DB_NAME() NOT LIKE N'EZQC[_]%' THROW 50000, 'Not the QC database. Nothing was run.', 1;\nGO\n` + t;
}

function main() {
  const [fromMain, fromPersonal] = (value('--only-new') || '0,0').split(',').map(Number);
  const plan = [
    { db: MAIN, files: numbered(path.join(DB_DIR, 'MainDB'), fromMain || 0, SKIP_MAIN) },
    { db: PERSONAL, files: numbered(path.join(DB_DIR, 'PersonalDB'), fromPersonal || 0) },
  ];
  const login = value('--app-login');
  if (login && !/^[A-Za-z_]\w*$/.test(login)) throw new Error('--app-login is not a plain login name.');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ezqc-db-'));
  for (const p of plan) p.ready = p.files.map(f => {       // all prepared (and refused) before the first is run
    const out = path.join(tmp, p.db + '-' + path.basename(f));
    fs.writeFileSync(out, prepare(f, p.db), 'utf8');
    return out;
  });

  console.log('Target: ' + T.label);
  let failed = 0;
  for (const p of plan) {
    sqlcmd(['-d', 'master', '-Q', `IF DB_ID('${p.db}') IS NULL CREATE DATABASE [${p.db}];`]);
    const problems = [];
    for (const f of p.ready) {
      try { sqlcmd(['-d', p.db, '-i', f]); }
      catch (e) {
        const lines = (String(e.stdout || '') + String(e.stderr || '')).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        const at = lines.findIndex(l => /Msg \d+/.test(l));
        problems.push(path.basename(f).replace(p.db + '-', '') + ': ' + (at >= 0 ? lines.slice(at, at + 2).join(' ') : lines.slice(-1)[0] || 'failed'));
      }
    }
    if (login) sqlcmd(['-d', p.db, '-Q',
      `IF USER_ID('${login}') IS NULL CREATE USER [${login}] FOR LOGIN [${login}]; ALTER ROLE db_owner ADD MEMBER [${login}];`]);
    console.log(`${p.db}: ${p.files.length} scripts, ${problems.length} failed`);
    problems.forEach(x => console.log('  ! ' + x));
    failed += problems.length;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exitCode = failed ? 1 : 0;
}

try { main(); } catch (e) { console.error(e.message.split('\n')[0]); process.exit(1); }
