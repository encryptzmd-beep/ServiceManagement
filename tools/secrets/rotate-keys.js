#!/usr/bin/env node
/*
 * Replaces the two keys of the API without signing anybody out and without losing a password.
 *
 *   node tools/secrets/rotate-keys.js start  [path/to/appsettings.json]
 *   node tools/secrets/rotate-keys.js status [path/to/appsettings.json]
 *   node tools/secrets/rotate-keys.js finish [path/to/appsettings.json]
 *
 * The path defaults to EncryptzAPI/appsettings.json. Run it on the file the server actually uses.
 *
 * start   Jwt:Key          gets a new random key; the old one goes into Jwt:PreviousKeys, so the
 *                          tokens people hold now keep working until they expire (at most 7 days).
 *         Tenant:SecretKey gets a new random key; the old one goes into Tenant:PreviousSecretKeys.
 *                          On the next start the API (TenantSecretRotationWorker) writes every
 *                          stored database / mail password again with the new key and logs
 *                          "Key rotation: ... Done".
 *         Tenant:SecretFormat is set to "v2" (each stored password names its key).
 *         Then restart the API.
 * status  Shows which keys are set (never the keys themselves).
 * finish  Removes the previous keys. Only after 7 days AND after the API logged "Done".
 *
 * Before changing the file a copy is written next to it (<file>.bak-<time>). The script can be
 * run again: "start" on a file that is already rotating refuses, so a key is never lost.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function load(file) {
  if (!fs.existsSync(file)) fail(`${file} does not exist.`);
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  try {
    return JSON.parse(text);
  } catch (e) {
    fail(`${file} is not plain JSON (${e.message}). Remove comments and trailing commas first.`);
  }
}

function save(file, settings) {
  const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  fs.copyFileSync(file, backup);
  fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n', 'utf8');
  console.log(`Saved ${file} (copy of the old file: ${path.basename(backup)}).`);
}

function fail(message) {
  console.error(`rotate-keys: ${message}`);
  process.exit(1);
}

function list(value) {
  if (Array.isArray(value)) return value.filter(v => typeof v === 'string' && v.trim());
  if (typeof value === 'string') return value.split(';').map(v => v.trim()).filter(Boolean);
  return [];
}

function section(settings, name) {
  if (!settings[name] || typeof settings[name] !== 'object') settings[name] = {};
  return settings[name];
}

function start(settings) {
  const jwt = section(settings, 'Jwt');
  const tenant = section(settings, 'Tenant');

  if (!jwt.Key) fail('Jwt:Key is not set in this file: nothing to rotate.');
  if (!tenant.SecretKey) fail('Tenant:SecretKey is not set in this file: nothing to rotate.');
  if (list(jwt.PreviousKeys).length || list(tenant.PreviousSecretKeys).length)
    fail('A rotation is already going on (previous keys are set). Run "finish" first, once the API logged "Done".');

  jwt.PreviousKeys = [jwt.Key];
  jwt.Key = crypto.randomBytes(64).toString('base64');

  tenant.PreviousSecretKeys = [tenant.SecretKey];
  tenant.SecretKey = crypto.randomBytes(32).toString('base64');
  tenant.SecretFormat = 'v2';

  const platform = settings.PlatformJwt;
  if (platform && platform.Key && platform.Key === jwt.Key) fail('PlatformJwt:Key equals the new Jwt:Key; run again.');

  console.log('New Jwt:Key and Tenant:SecretKey written; the old keys are kept as previous keys.');
  console.log('Next: restart the API. Within a few minutes its log shows "Key rotation: ... Done".');
  console.log('After 7 days, run: node tools/secrets/rotate-keys.js finish <file>');
}

function finish(settings) {
  const jwt = section(settings, 'Jwt');
  const tenant = section(settings, 'Tenant');
  if (!list(jwt.PreviousKeys).length && !list(tenant.PreviousSecretKeys).length)
    fail('No previous keys are set: nothing to finish.');
  delete jwt.PreviousKeys;
  delete tenant.PreviousSecretKeys;
  console.log('Previous keys removed. Restart the API.');
}

function status(settings) {
  const jwt = settings.Jwt || {};
  const tenant = settings.Tenant || {};
  const show = (name, value) => console.log(`${name.padEnd(28)} ${value}`);
  show('Jwt:Key', jwt.Key ? 'set' : 'MISSING');
  show('Jwt:PreviousKeys', `${list(jwt.PreviousKeys).length}`);
  show('Tenant:SecretKey', tenant.SecretKey ? 'set' : 'MISSING');
  show('Tenant:PreviousSecretKeys', `${list(tenant.PreviousSecretKeys).length}`);
  show('Tenant:SecretFormat', tenant.SecretFormat || 'v1 (default)');
  show('PlatformJwt:Key', settings.PlatformJwt && settings.PlatformJwt.Key ? 'set' : 'not set (platform login off)');
}

function main(argv) {
  const [command, fileArg] = argv;
  const file = path.resolve(fileArg || path.join(__dirname, '..', '..', 'EncryptzAPI', 'appsettings.json'));
  const settings = load(file);

  switch (command) {
    case 'start': start(settings); save(file, settings); break;
    case 'finish': finish(settings); save(file, settings); break;
    case 'status': status(settings); break;
    default: fail('Use: rotate-keys.js start|status|finish [path/to/appsettings.json]');
  }
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { start, finish, list };
