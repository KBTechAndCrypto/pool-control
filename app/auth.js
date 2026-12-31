'use strict';
/*
 * Optional password for the web page of Pool Control.
 * It is set in the web settings and stored as a salted scrypt hash in data/auth.json.
 * UI_PASSWORD (environment) wins over it and then cannot be changed in the browser.
 * Without login the page can be viewed, but nothing can be changed.
 * A login is a signed cookie with the time of the last activity, so it survives a restart. It ends when nothing
 * was done for the chosen time; every password change ends all logins.
 * Forgotten password: delete data/auth.json and restart the container.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const COOKIE = 'poolcontrol';
const MAX_AGE = 30 * 24 * 3600;      // seconds the browser keeps the cookie; the server decides earlier
const TRIES = 5;                     // wrong passwords per address ...
const LOCK = 60000;                  // ... before it has to wait
let file, fixed = '', data = {}, broken = false, running = 0;
const wrong = new Map();             // address -> { n, until }

const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
const sha = s => crypto.createHash('sha256').update(s).digest();
const slow = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 32, (e, k) => (e ? no(e) : ok(k))));

// Returns false if the file is damaged. The page then stays locked, mining goes on.
function init(dir, envPassword) {
  file = path.join(dir, 'auth.json');
  fixed = envPassword;
  if (fs.existsSync(file)) {
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
      broken = !(data.secret && data.salt && data.hash);
    } catch { broken = true; }
  }
  if (broken) data = {};
  if (fixed) data = { secret: sha('poolcontrol:' + fixed).toString('hex') };
  return !broken || !!fixed;
}

const isOn = () => !!fixed || broken || !!data.hash;
const isFixed = () => !!fixed;

async function matches(pw) {
  if (fixed) return same(sha(pw), sha(fixed));
  return !broken && same(await slow(pw, Buffer.from(data.salt, 'hex')), Buffer.from(data.hash, 'hex'));
}

// 'ok', 'wrong' or 'wait'
async function check(pw, ip) {
  const now = Date.now();
  for (const [k, v] of wrong) if (v.until < now) wrong.delete(k);
  const w = wrong.get(ip) || { n: 0, until: 0 };
  if (w.n >= TRIES || running >= 3) return 'wait';
  wrong.set(ip, { n: w.n + 1, until: now + LOCK }); // counted first, so parallel tries do not get around it
  running++;
  try {
    if (!await matches(String(pw ?? '').slice(0, 200))) return 'wrong';
    wrong.delete(ip);
    return 'ok';
  } finally { running--; }
}

const sign = time => crypto.createHmac('sha256', data.secret).update('active:' + time).digest('hex');
function cookie(on = true) {
  if (!on || !data.secret) return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
  const time = String(Date.now());
  return `${COOKIE}=${time}.${sign(time)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${MAX_AGE}`;
}
function allowed(req, idleMinutes) {
  if (!isOn()) return true;
  if (!data.secret) return false;
  const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d{1,16})\\.([0-9a-f]{64})(?:;|$)`));
  if (!m) return false;
  const idle = Date.now() - Number(m[1]);
  return idle > -60000 && idle < idleMinutes * 60000 && same(Buffer.from(m[2]), Buffer.from(sign(m[1])));
}

// '' removes the password
async function set(pw) {
  if (!pw) {
    fs.rmSync(file, { force: true });
    data = {};
    return;
  }
  const salt = crypto.randomBytes(16);
  const next = { secret: crypto.randomBytes(32).toString('hex'), salt: salt.toString('hex'), hash: (await slow(pw, salt)).toString('hex') };
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 });
  fs.renameSync(tmp, file);
  data = next;
}

module.exports = { init, isOn, isFixed, check, cookie, allowed, set };
