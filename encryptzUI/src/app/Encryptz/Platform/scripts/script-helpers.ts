import { DbScriptRunStatus, DbScriptTargetStatus, SaveDbScript } from '../platform-api';

/** The key of a script written in the console: its number, then the title in letters and digits (as DbScriptRules.MakeKey). */
export function makeKey(runOrder: number, title: string): string {
  const words = (title.match(/[A-Za-z0-9]+/g) ?? []).map(w => w[0].toUpperCase() + w.slice(1));
  let slug = words.join('_');
  if (!slug) slug = 'Script';
  if (slug.length > 60) slug = slug.slice(0, 60).replace(/_+$/, '');
  return `${String(runOrder).padStart(2, '0')}_${slug}`;
}

const KEY = /^([0-9]{2,4})_[A-Za-z0-9_]{1,90}$/;

/** What is wrong with a draft before it is sent (the server checks the same and more: the text's safety). */
export function draftProblem(d: SaveDbScript): string | null {
  const title = d.title.trim();
  if (!title || title.length > 200) return 'Give the title (up to 200 characters).';
  if ((d.description ?? '').length > 2000) return 'The description is up to 2,000 characters.';
  if (!Number.isInteger(d.runOrder) || d.runOrder < 10 || d.runOrder > 9999) return 'The number is 10 to 9999.';
  const m = KEY.exec(d.scriptKey.trim());
  if (!m) return 'The key is the number, an underscore and a name in letters, digits and underscores (55_Add_Customer_Notes).';
  if (Number(m[1]) !== d.runOrder) return "The key starts with the script's number.";
  if (!d.body.trim()) return 'Write the script.';
  if (d.body.length > 1_000_000) return 'The script is too long (up to 1,000,000 characters).';
  return null;
}

/** A run still has work to do: the run page keeps reading it. */
export function runActive(status: DbScriptRunStatus | null | undefined): boolean {
  return status === 'Queued' || status === 'Running';
}

export function modeLabel(mode: string): string {
  return mode === 'Test' ? 'Test run' : mode === 'AllPending' ? 'Every company without it' : 'Chosen companies';
}

/** The badge class of a database's result. */
export function targetClass(status: DbScriptTargetStatus | DbScriptRunStatus | string | null | undefined): string {
  switch (status) {
    case 'Succeeded': case 'Done': return 'ok';
    case 'Failed': case 'Stopped': return 'bad';
    case 'Running': case 'Queued': return 'warn';
    default: return '';
  }
}

export function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '';
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

/** A time from the server (UTC) as day and minute, in the browser's time. */
export function when(v: string | null | undefined): string {
  if (!v) return '';
  const d = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(v) ? v : v + 'Z');
  if (isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
