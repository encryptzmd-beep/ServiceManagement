#!/usr/bin/env node
/**
 * Builds (or brings up to date) the DEVELOPMENT databases on LocalDB, from the SQL scripts in
 * EncryptzAPI/Database. Only (localdb)\MSSQLLocalDB is ever contacted: never a live server.
 *
 *   EZDEV_MainDB      MainDB/NN_*.sql in order (without the prechecks and rollbacks), then Seed_*.sql
 *   EZDEV_PersonalDB  PersonalDB/NN_*.sql in order
 *
 * Safe to re-run: the scripts are re-runnable, so a second run applies new scripts and keeps the
 * test data. --fresh drops both databases first.
 *
 * Options
 *   --fresh               start from empty databases
 *   --mail-catcher        send all mail to the local mail catcher (tools/dev-db/mail-catcher.js,
 *                         127.0.0.1:2525); needs the environment variable Tenant__SecretKey (the same
 *                         value the API runs with) to store the SMTP password the way the API reads it
 *   --settings-from-main  copy every Platform setting (SMS key, SMTP, ...) from the MainConnection database
 *                         of EncryptzAPI/appsettings.json (read only); run the API WITHOUT a Tenant__SecretKey
 *                         override so the encrypted values can be read
 *   --sms on|off          Platform setting RegistrationMobileOtp (the SMS key stays empty: no SMS is sent)
 *   --local-db-server     LocalDB as the default database server (Windows sign-in), for company databases
 *   --provision <id>      build the company database of company <id> on LocalDB (then restart the API)
 *
 * Run the API against it (PowerShell):
 *   $env:ConnectionStrings__MainConnection = "Server=(localdb)\MSSQLLocalDB;Database=EZDEV_MainDB;Integrated Security=True;TrustServerCertificate=True;MultipleActiveResultSets=True"
 *   $env:ConnectionStrings__PersonalConnection = "Server=(localdb)\MSSQLLocalDB;Database=EZDEV_PersonalDB;Integrated Security=True;TrustServerCertificate=True;MultipleActiveResultSets=True"
 *   $env:Tenant__SecretKey = "<the dev key>"
 *   dotnet run --project EncryptzAPI
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const DB_DIR = path.join(ROOT, 'EncryptzAPI', 'Database');
const SERVER = '(localdb)\\MSSQLLocalDB';
const MAIN = 'EZDEV_MainDB';
const PERSONAL = 'EZDEV_PersonalDB';
const TMP = path.join(os.tmpdir(), 'ezdev-db');
// MainDB scripts that are not part of building the database (same list as tools/schema-doc)
const SKIP_MAIN = /^(15|16|17|18|39)_/;

const args = process.argv.slice(2);
const has = name => args.includes(name);
const value = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

// -f 65001: the scripts are UTF-8; without it sqlcmd reads them as Windows-1252 and stores "â€º" for "›"
function sqlcmd(a) {
  return execFileSync('sqlcmd', ['-S', SERVER, '-b', '-I', '-f', '65001', ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
const q = (db, text) => sqlcmd(['-d', db, '-Q', text]);
const lit = s => "N'" + String(s).replace(/'/g, "''") + "'";

const numbered = (dir, filter = () => true) =>
  fs.readdirSync(dir).filter(f => /^\d{2,3}_.*\.sql$/i.test(f) && filter(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b));

function ensureDb(db) {
  if (has('--fresh'))
    sqlcmd(['-Q', `IF DB_ID('${db}') IS NOT NULL BEGIN ALTER DATABASE [${db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${db}]; END;`]);
  sqlcmd(['-Q', `IF DB_ID('${db}') IS NULL CREATE DATABASE [${db}];`]);
}

function run(db, files, rewrite) {
  fs.mkdirSync(TMP, { recursive: true });
  const problems = [];
  for (const file of files) {
    const tmp = path.join(TMP, path.basename(file));
    fs.writeFileSync(tmp, rewrite(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')), 'utf8');
    try { sqlcmd(['-d', db, '-i', tmp]); }
    catch (e) {
      const out = String(e.stdout || '') + String(e.stderr || '');
      problems.push(path.basename(file) + ': ' + (out.split(/\r?\n/).filter(l => /Msg \d+|error/i.test(l)).slice(0, 2).join(' | ') || 'failed'));
    }
  }
  return problems;
}

/** The v1 format of AesTenantSecretProtector: base64(IV || AES-256-CBC). */
function protect(plain, raw) {
  let key;
  try { key = Buffer.from(raw, 'base64'); } catch { key = Buffer.alloc(0); }
  if (key.length !== 32) key = crypto.createHash('sha256').update(raw, 'utf8').digest();
  const iv = crypto.randomBytes(16);
  const c = crypto.createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([iv, c.update(plain, 'utf8'), c.final()]).toString('base64');
}

function setSetting(key, val) {
  q(MAIN, `IF EXISTS (SELECT 1 FROM dbo.PlatformSettings WHERE SettingKey = ${lit(key)})
             UPDATE dbo.PlatformSettings SET SettingValue = ${lit(val)} WHERE SettingKey = ${lit(key)};
           ELSE INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue) VALUES (${lit(key)}, ${lit(val)});`);
}

/**
 * Copies every Platform setting (SMTP, SMS key, Google client id, ...) from the database of
 * ConnectionStrings:MainConnection in EncryptzAPI/appsettings.json into EZDEV_MainDB. That
 * database is only READ (one SELECT). Encrypted values (SmtpPassword, SmsApiKey) stay as they are,
 * so the dev API must run with the same Tenant:SecretKey as appsettings.json (no override).
 */
function copySettingsFromMain() {
  const settingsFile = path.join(ROOT, 'EncryptzAPI', 'appsettings.json');
  const cfg = JSON.parse(fs.readFileSync(settingsFile, 'utf8').replace(/^﻿/, ''));
  const cs = String(cfg.ConnectionStrings && cfg.ConnectionStrings.MainConnection || '');
  const part = name => {
    const m = cs.match(new RegExp('(?:^|;)\\s*' + name + '\\s*=\\s*([^;]*)', 'i'));
    return m ? m[1].trim() : '';
  };
  const server = part('Server') || part('Data Source');
  const database = part('Database') || part('Initial Catalog');
  const user = part('User Id') || part('User ID') || part('UID');
  const password = part('Password') || part('PWD');
  if (!server || !database) throw new Error('MainConnection in appsettings.json has no Server / Database.');

  // one read-only query; every value hex-encoded so no text can break the output
  const out = execFileSync('sqlcmd', [
    '-S', server, '-d', database, ...(user ? ['-U', user] : ['-E']), '-C', '-b', '-h', '-1', '-W', '-s', '|',
    '-Q', 'SET NOCOUNT ON; SELECT CONVERT(VARCHAR(MAX), CAST(CAST(SettingKey AS NVARCHAR(MAX)) AS VARBINARY(MAX)), 2), ' +
          "ISNULL(CONVERT(VARCHAR(MAX), CAST(CAST(SettingValue AS NVARCHAR(MAX)) AS VARBINARY(MAX)), 2), '') FROM dbo.PlatformSettings;",
  ], { encoding: 'utf8', env: { ...process.env, SQLCMDPASSWORD: password }, maxBuffer: 16 * 1024 * 1024 });

  const fromHex = h => Buffer.from(h, 'hex').toString('utf16le');
  let copied = 0;
  for (const line of out.split(/\r?\n/)) {
    const m = line.trim().match(/^([0-9A-F]+)\|([0-9A-F]*)$/i);
    if (!m) continue;
    setSetting(fromHex(m[1]), fromHex(m[2]));
    copied++;
  }
  if (!copied) throw new Error('No Platform settings were read from ' + database + '.');
  console.log(`Copied ${copied} Platform settings from ${database} on ${server} (read only).`);
}

/**
 * DEV only: LocalDB itself as the default database server, with Windows sign-in (Integrated
 * Security in the options, which the console refuses on purpose; it is written here directly).
 * Company databases are then built on LocalDB by the API's own provisioning worker.
 */
function localDbServer() {
  // the worker needs a password; with Windows sign-in it is not used. Encrypted with the key the
  // dev API runs with: Tenant__SecretKey, or Tenant:SecretKey of appsettings.json (no override).
  const cfgFile = path.join(ROOT, 'EncryptzAPI', 'appsettings.json');
  const key = process.env.Tenant__SecretKey
    || (fs.existsSync(cfgFile) && (JSON.parse(fs.readFileSync(cfgFile, 'utf8').replace(/^\uFEFF/, '')).Tenant || {}).SecretKey);
  if (!key) throw new Error('--local-db-server needs Tenant__SecretKey or Tenant:SecretKey in EncryptzAPI/appsettings.json.');
  const pw = protect('dev', key);
  q(MAIN, `SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.DbServers WHERE ServerName = ${lit(SERVER)})
      INSERT INTO dbo.DbServers (ServerName, AdminUser, AdminPasswordEnc, ExtraOptions, IsDefault, IsActive)
      VALUES (${lit(SERVER)}, N'dev', ${lit(pw)}, N'Integrated Security=True', 0, 1);
    UPDATE dbo.DbServers SET AdminPasswordEnc = ${lit(pw)}, ExtraOptions = N'Integrated Security=True', IsActive = 1 WHERE ServerName = ${lit(SERVER)};
    UPDATE dbo.DbServers SET IsDefault = CASE WHEN ServerName = ${lit(SERVER)} THEN 1 ELSE 0 END;`);
  console.log(`Default database server: ${SERVER} (Windows sign-in).`);
}

/**
 * DEV only: asks the API's provisioning worker to build the company database of one company
 * (the same path as Retry in Tenants). The API worker picks waiting jobs up when it starts: restart the API after this.
 */
function provisionCompany(companyId) {
  if (!Number.isInteger(companyId) || companyId <= 0) throw new Error('--provision needs a company id.');
  q(MAIN, `SET NOCOUNT ON;
    UPDATE dbo.Companies SET ProvisionStatus = 'Failed', DbServerId = (SELECT DbServerId FROM dbo.DbServers WHERE IsDefault = 1)
      WHERE CompanyId = ${companyId} AND ProvisionStatus IN ('None', 'Failed') AND NULLIF(DatabaseName, '') IS NULL;
    -- the key every company gets at creation (sp_Company_Create); the dev seed has none
    UPDATE dbo.Companies SET TenantKey = 'T' + RIGHT('000000' + CAST(CompanyId AS VARCHAR(10)), 6)
      WHERE CompanyId = ${companyId} AND TenantKey IS NULL;
    EXEC dbo.sp_Provision_Retry @CompanyId = ${companyId}, @UserId = 0, @IsPlatformAdmin = 1;`);
  console.log(`Company ${companyId}: set-up asked; start (or restart) the API: its worker picks the job up at start and builds the database (Tenants shows Ready when done).`);
}

function main() {
  const mainDir = path.join(DB_DIR, 'MainDB');
  const personalDir = path.join(DB_DIR, 'PersonalDB');

  ensureDb(MAIN);
  const mainFiles = [
    ...numbered(mainDir, f => !SKIP_MAIN.test(f)),
    ...fs.readdirSync(mainDir).filter(f => /^Seed_.*\.sql$/i.test(f)).sort(),
  ].map(f => path.join(mainDir, f));
  // the scripts refuse to run anywhere but in a database named MainDBEncryptz
  const p1 = run(MAIN, mainFiles, t => t.replace(/MainDBEncryptz/g, MAIN));

  ensureDb(PERSONAL);
  const p2 = run(PERSONAL, numbered(personalDir).map(f => path.join(personalDir, f)), t => t);

  if (has('--mail-catcher')) {
    const secret = process.env.Tenant__SecretKey;
    if (!secret) throw new Error('--mail-catcher needs the environment variable Tenant__SecretKey (the key the API runs with).');
    setSetting('SmtpHost', '127.0.0.1');
    setSetting('SmtpPort', '2525');
    setSetting('SmtpEnableSsl', 'false');
    setSetting('SmtpUserName', 'dev');
    setSetting('SmtpPassword', protect('dev', secret));
    setSetting('SmtpFromEmail', 'noreply@example.invalid');
    setSetting('SmtpFromName', 'Encryptz DEV');
    setSetting('PublicUrl', 'http://localhost:4200');
  }
  if (has('--settings-from-main')) copySettingsFromMain();
  const sms = value('--sms');
  if (sms === 'on' || sms === 'off') setSetting('RegistrationMobileOtp', sms === 'on' ? 'true' : 'false');
  if (has('--local-db-server') || value('--provision')) localDbServer();
  const provision = value('--provision');
  if (provision) provisionCompany(Number(provision));

  console.log(`${MAIN}: ${mainFiles.length} scripts; ${PERSONAL}: ${numbered(personalDir).length} scripts.`);
  for (const p of [...p1, ...p2]) console.log('  ! ' + p);
}

main();
