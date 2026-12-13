#!/usr/bin/env node
/*
  Decrypts a backup copied to Google Drive (.bak.ezbk) back into a SQL Server backup (.bak).

    node tools/backup-drive/decrypt-backup.js <copy.bak.ezbk> <out.bak>

  The recovery key (EZBK-XXXX-…, from Backups › Settings › Show key, or the paper copy) is read from
  the EZBK_RECOVERY_KEY environment variable, or asked for when it is not set. It is never written
  anywhere. Then restore the .bak as usual (RESTORE DATABASE … FROM DISK).

  Format (EncryptzBL/Common/Platform/BackupDriveRules.cs, BackupCrypto): "EZBK", version 1, chunk size
  (int32 BE), nonce prefix (8 bytes), plain length (int64 BE); then per chunk AES-256-GCM cipher text
  and its 16-byte tag; nonce = prefix + chunk number (uint32 BE); additional data = header + chunk
  number + 1 for the last chunk. A wrong key or a changed file stops with an error and no output.
*/
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const readline = require('readline');

const HEADER = 25, TAG = 16;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function parseKey(text) {
  let t = String(text || '').toUpperCase().replace(/[\s-]/g, '');
  if (t.startsWith('EZBK')) t = t.slice(4);
  if (t.length !== 52) return null;
  const out = [];
  let buffer = 0, bits = 0;
  for (const c of t) {
    const v = B32.indexOf(c);
    if (v < 0) return null;
    buffer = ((buffer << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) { out.push((buffer >> (bits - 8)) & 0xff); bits -= 8; }
  }
  return out.length === 32 ? Buffer.from(out) : null;
}

function readExactly(fd, length, position) {
  const buf = Buffer.alloc(length);
  let got = 0;
  while (got < length) {
    const n = fs.readSync(fd, buf, got, length - got, position + got);
    if (n === 0) throw new Error('The copy is shorter than it says: it was cut off.');
    got += n;
  }
  return buf;
}

function decrypt(input, output, key) {
  const size = fs.statSync(input).size;
  const fd = fs.openSync(input, 'r');
  const temp = output + '.part';
  const out = fs.openSync(temp, 'w');
  try {
    const header = readExactly(fd, HEADER, 0);
    if (header.toString('ascii', 0, 4) !== 'EZBK' || header[4] !== 1) throw new Error('Not an Encryptz backup copy.');
    const chunk = header.readInt32BE(5);
    const plainLength = Number(header.readBigInt64BE(17));
    if (chunk <= 0 || chunk > 64 * 1024 * 1024 || plainLength < 0) throw new Error("The copy's header is not valid.");
    const count = Math.max(1, Math.ceil(plainLength / chunk));
    if (size !== HEADER + plainLength + count * TAG) throw new Error('The copy is not the size it says: it was cut off or added to.');
    let pos = HEADER, left = plainLength;
    for (let i = 0; i < count; i++) {
      const n = Math.min(chunk, left);
      const cipher = readExactly(fd, n, pos);
      const tag = readExactly(fd, TAG, pos + n);
      pos += n + TAG;
      const nonce = Buffer.alloc(12);
      header.copy(nonce, 0, 9, 17);
      nonce.writeUInt32BE(i, 8);
      const aad = Buffer.alloc(HEADER + 5);
      header.copy(aad, 0);
      aad.writeUInt32BE(i, HEADER);
      aad[HEADER + 4] = i === count - 1 ? 1 : 0;
      const d = crypto.createDecipheriv('aes-256-gcm', key, nonce);
      d.setAAD(aad);
      d.setAuthTag(tag);
      const plain = Buffer.concat([d.update(cipher), d.final()]);   // throws on a wrong key or a changed byte
      fs.writeSync(out, plain);
      left -= n;
    }
  } catch (e) {
    fs.closeSync(out);
    fs.rmSync(temp, { force: true });
    throw e.message && e.message.includes('authenticate') ? new Error('Wrong recovery key, or the copy was changed.') : e;
  } finally {
    fs.closeSync(fd);
  }
  fs.closeSync(out);
  fs.renameSync(temp, output);
}

async function main() {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error('Usage: node tools/backup-drive/decrypt-backup.js <copy.bak.ezbk> <out.bak>');
    process.exit(2);
  }
  let text = process.env.EZBK_RECOVERY_KEY;
  if (!text) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    text = await new Promise(resolve => rl.question('Recovery key (EZBK-…): ', a => { rl.close(); resolve(a); }));
  }
  const key = parseKey(text);
  if (!key) { console.error('That is not a recovery key (EZBK- and 13 groups of 4 letters and digits).'); process.exit(2); }
  decrypt(input, output, key);
  console.log('Decrypted: ' + output);
}

main().catch(e => { console.error(e.message || String(e)); process.exit(1); });
