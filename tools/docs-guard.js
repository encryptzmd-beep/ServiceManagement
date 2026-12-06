#!/usr/bin/env node
/**
 * Claude Code Stop hook (.claude/settings.json): keeps the two documents of CLAUDE.md in step.
 *
 *  1. The database schema workbook is out of date (build-schema-doc.js --check fails).
 *  2. Code changed in this working tree but docs/System-Workflow.html did not.
 *
 * Either one stops Claude from finishing, once, with the reason. The same set of changes is not
 * raised again (state in .git/docs-guard-state), and a hook already re-run (stop_hook_active)
 * never blocks, so it cannot loop. Never fails the session: any error lets Claude stop.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');

// files that count as a change of the system (the workflow document should say what changed)
const CODE = /^(EncryptzAPI|EncryptzBL|encryptzUI\/src)\//;
const NOT_CODE = [
  /\.spec\.ts$/,
  /(^|\/)appsettings[^/]*\.json$/,
  /^EncryptzAPI\/Database\/Tools\//,
  /\/(bin|obj)\//,
];

function readInput() {
  try { return JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return {}; }
}

function changedFiles() {
  const out = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: ROOT, encoding: 'utf8' });
  return out.split('\n').filter(Boolean).map(l => {
    let f = l.slice(3).trim();
    if (f.includes(' -> ')) f = f.split(' -> ')[1];
    return f.replace(/^"|"$/g, '');
  });
}

function schemaStale() {
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'tools/schema-doc/build-schema-doc.js'), '--check'], { cwd: ROOT, stdio: 'pipe' });
    return false;
  } catch (e) {
    return e.status === 1;
  }
}

function main() {
  const input = readInput();
  if (input.stop_hook_active) return;

  const files = changedFiles();
  const problems = [];

  if (schemaStale()) {
    problems.push('docs/Database-Schema.xlsx is out of date with the SQL scripts. Describe new tables and columns in '
      + 'tools/schema-doc/notes.json, then run: node tools/schema-doc/build-schema-doc.js');
  }

  const code = files.filter(f => CODE.test(f) && !NOT_CODE.some(r => r.test(f)));
  const workflowTouched = files.includes('docs/System-Workflow.html');
  if (code.length && !workflowTouched) {
    problems.push('Code changed but docs/System-Workflow.html did not (' + code.slice(0, 5).join(', ')
      + (code.length > 5 ? ', ...' : '') + '). Update the section and its Test checklist, and add a Change log line. '
      + 'If this change alters nothing a user or tester sees (a refactor, a test), say so and stop.');
  }

  if (!problems.length) return;

  // raise one set of changes only once
  const stateFile = path.join(ROOT, '.git', 'docs-guard-state');
  const key = crypto.createHash('sha256').update(problems.join('|') + '|' + code.sort().join('|')).digest('hex');
  let last = '';
  try { last = fs.readFileSync(stateFile, 'utf8').trim(); } catch { /* first run */ }
  if (last === key) return;
  try { fs.writeFileSync(stateFile, key); } catch { /* read-only: still remind */ }

  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason: 'CLAUDE.md documentation rules:\n- ' + problems.join('\n- '),
  }));
}

try { main(); } catch { /* never block on an error of the guard itself */ }
