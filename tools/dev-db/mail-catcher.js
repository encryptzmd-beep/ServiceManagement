#!/usr/bin/env node
/**
 * DEVELOPMENT mail catcher: a minimal SMTP server on 127.0.0.1:2525 that delivers nothing.
 * Every message is written to tools/dev-db/mail/<time>.eml (git-ignored), and its subject,
 * recipient and any six-digit code are printed. Used with build-dev-db.js --mail-catcher so
 * verification codes can be read while testing, without sending real e-mail.
 *
 *   node tools/dev-db/mail-catcher.js            (stop with Ctrl+C)
 */
'use strict';
const fs = require('fs');
const net = require('net');
const path = require('path');

const PORT = Number(process.env.MAIL_CATCHER_PORT || 2525);
const OUT = path.join(__dirname, 'mail');
fs.mkdirSync(OUT, { recursive: true });

/** The readable text of a message: base64 and quoted-printable parts decoded. */
function readable(raw) {
  let text = raw.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  for (const block of raw.match(/(?:^[A-Za-z0-9+/=]{40,}\r?\n?)+/gm) || []) {
    try { text += '\n' + Buffer.from(block.replace(/\s+/g, ''), 'base64').toString('utf8'); } catch { /* not base64 */ }
  }
  return text;
}

net.createServer(socket => {
  socket.setEncoding('utf8');
  let buffer = '', inData = false, data = '', rcpt = [], authStep = 0;
  const say = line => socket.write(line + '\r\n');
  say('220 localhost dev mail catcher');

  socket.on('data', chunk => {
    buffer += chunk;
    if (inData) {
      data += buffer; buffer = '';
      const end = data.indexOf('\r\n.\r\n');
      if (end < 0) return;
      const raw = data.slice(0, end);
      buffer = data.slice(end + 5); data = ''; inData = false;
      const file = path.join(OUT, new Date().toISOString().replace(/[:.]/g, '-') + '.eml');
      fs.writeFileSync(file, raw, 'utf8');
      const text = readable(raw);
      const subject = (raw.match(/^Subject: (.*)$/mi) || [])[1] || '';
      const code = (text.match(/>\s*(\d{6})\s*</) || text.match(/\b(\d{6})\b/) || [])[1] || '-';
      console.log(`[mail] to ${rcpt.join(', ')} | ${subject} | code ${code} | ${path.basename(file)}`);
      say('250 OK');
    }
    let i;
    while (!inData && (i = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0, i); buffer = buffer.slice(i + 2);
      const cmd = line.toUpperCase();
      if (authStep === 1) { authStep = 2; say('334 UGFzc3dvcmQ6'); continue; }
      if (authStep === 2) { authStep = 0; say('235 Authenticated'); continue; }
      if (cmd.startsWith('EHLO')) { say('250-localhost'); say('250-AUTH LOGIN PLAIN'); say('250 OK'); }
      else if (cmd.startsWith('HELO')) say('250 localhost');
      // "AUTH LOGIN <user>" (as .NET sends it) asks for the password next; plain "AUTH LOGIN" for the user first
      else if (cmd.startsWith('AUTH LOGIN')) {
        if (line.trim().split(/\s+/).length > 2) { authStep = 2; say('334 UGFzc3dvcmQ6'); }
        else { authStep = 1; say('334 VXNlcm5hbWU6'); }
      }
      else if (cmd.startsWith('AUTH PLAIN')) say('235 Authenticated');
      else if (cmd.startsWith('MAIL FROM')) { rcpt = []; say('250 OK'); }
      else if (cmd.startsWith('RCPT TO')) { rcpt.push(line.slice(8).replace(/[<>]/g, '').trim()); say('250 OK'); }
      else if (cmd === 'DATA') {
        inData = true; say('354 End data with <CR><LF>.<CR><LF>');
        if (buffer) { const rest = buffer; buffer = ''; socket.emit('data', rest); }
      }
      else if (cmd === 'QUIT') { say('221 Bye'); socket.end(); }
      else if (cmd === 'RSET' || cmd === 'NOOP') say('250 OK');
      else say('250 OK');
    }
  });
  socket.on('error', () => {});
}).listen(PORT, '127.0.0.1', () => console.log(`Dev mail catcher on 127.0.0.1:${PORT}; messages in ${OUT}`));
