'use strict';
/*
 * Pool Control - small Stratum V1 proxy with a web UI.
 * Every miner gets its own port. The pool behind a port is chosen in the UI.
 * No npm packages needed, only Node.js 22.
 */
const net = require('net');
const tls = require('tls');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const scan = require('./scan');
const i18n = require('./i18n');
const auth = require('./auth');
const schedule = require('./schedule');

const APP_VERSION = '1.4.3';

const WEB_PORT = Number(process.env.WEB_PORT || 18091);
const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

const CONNECT_TIMEOUT = 6000;        // TCP/TLS connect to the pool
const REPLY_TIMEOUT = 8000;          // first answer from the pool
const POOL_SILENCE = 5 * 60000;      // pool sends nothing at all -> treat as dead
const RETURN_INTERVAL = Number(process.env.RETURN_INTERVAL || 60000); // check main pool while on backup
const RETURN_OKS = 3;                // successful checks before going back
const SCHEDULE_TICK = Number(process.env.SCHEDULE_TICK || 5000); // how often schedules are checked
const HASH_WINDOW = 10 * 60000;      // hashrate estimate window
const MAX_LINE = 1024 * 1024;

// ---------- config ----------
const LOGOUT_MINUTES = [15, 60, 1440, 43200]; // choices for the automatic logout
let config = { version: 1, pools: [], miners: [], logoutMinutes: 60 };

function loadConfig() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(CONFIG_FILE)) return;
  // A broken file must stop the start, otherwise it would be overwritten with an empty one.
  const c = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  config = { version: c.version || 1, pools: c.pools || [], miners: (c.miners || []).map(m => ({ ...m, lan: m.lan || '', wlan: m.wlan || '' })) };
  config.logoutMinutes = LOGOUT_MINUTES.includes(c.logoutMinutes) ? c.logoutMinutes : 60;
  if (c.timeZone && zoneOk(c.timeZone)) setZone(config, c.timeZone);
}

// The container often does not know the local time zone, so it is taken from the browser that saves a schedule.
function zoneOk(z) {
  try { return typeof z === 'string' && !!new Intl.DateTimeFormat('en', { timeZone: z }); } catch { return false; }
}
function setZone(cfg, zone) { cfg.timeZone = zone; process.env.TZ = zone; }

function commit(next) {
  next.version = config.version + 1;
  const tmp = CONFIG_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
  fs.renameSync(tmp, CONFIG_FILE);
  config = next; // only after the file was written successfully
}

const clone = o => JSON.parse(JSON.stringify(o));
const poolById = id => config.pools.find(p => p.id === id);
const minerById = id => config.miners.find(m => m.id === id);

// ---------- events ----------
const events = [];
// k = key in i18n.js, a = values. The browser translates; the container log is always English.
function log(k, a = {}, level = 'info') {
  const text = i18n.tr('en', k, a);
  events.unshift({ t: Date.now(), k, a, text, level });
  if (events.length > 100) events.pop();
  console.log(new Date().toISOString(), level.toUpperCase(), text);
}

// ---------- helpers ----------
function isLocalAddress(addr) {
  if (!addr) return false;
  const a = addr.toLowerCase().replace(/^::ffff:/, '');
  if (net.isIPv4(a)) {
    const [x, y] = a.split('.').map(Number);
    return x === 10 || x === 127 || (x === 192 && y === 168) || (x === 172 && y >= 16 && y <= 31) ||
      (x === 169 && y === 254) || (x === 100 && y >= 64 && y <= 127); // last one: Tailscale
  }
  return a === '::1' || /^f[cd]/.test(a) || /^fe[89ab]/.test(a);
}

const workerName = name => name.trim().replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 32) || 'miner';
const loginFor = (pool, name) => pool.appendWorker ? `${pool.user}.${workerName(name)}` : pool.user;

function openPool(pool) {
  const s = pool.tls
    ? tls.connect({ host: pool.host, port: pool.port, servername: net.isIP(pool.host) ? undefined : pool.host })
    : net.connect({ host: pool.host, port: pool.port });
  s.readyEvent = pool.tls ? 'secureConnect' : 'connect';
  s.setNoDelay(true);
  s.setKeepAlive(true, 30000);
  return s;
}

// Calls onMessage for every complete JSON line.
function readLines(socket, onMessage) {
  let buf = '';
  socket.setEncoding('utf8');
  socket.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg && typeof msg === 'object' && !Array.isArray(msg)) onMessage(msg);
      if (socket.destroyed) return;
    }
    if (buf.length > MAX_LINE) socket.destroy();
  });
}

const send = (socket, msg) => { if (!socket.destroyed && socket.writable) socket.write(JSON.stringify(msg) + '\n'); };

function errorText(e) {
  if (!e) return 'rejected';
  if (Array.isArray(e)) return String(e[1] || e[0]).slice(0, 120);
  return String(e.message || JSON.stringify(e)).slice(0, 120);
}

// Connects, subscribes and logs in. Used by the test button and the return check.
function probePool(pool, name) {
  return new Promise(resolve => {
    const start = Date.now();
    let ms = null, done = false;
    const s = openPool(pool);
    const finish = (ok, k, a = {}) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      s.destroy();
      resolve({ ok, k, a, message: i18n.tr('en', k, a), ms });
    };
    const timer = setTimeout(() => finish(false, ms === null ? 'test.timeout' : 'test.noStratum'), CONNECT_TIMEOUT + REPLY_TIMEOUT);
    s.on('error', e => finish(false, 'test.failed', { err: e.code || e.message }));
    s.on('close', () => finish(false, 'test.closed'));
    s.once(s.readyEvent, () => {
      ms = Date.now() - start;
      send(s, { id: 1, method: 'mining.subscribe', params: ['PoolControl/1.0'] });
    });
    readLines(s, m => {
      if (m.method) return;
      if (m.id === 1) {
        if (m.error || !m.result) return finish(false, 'test.subscribe', { err: errorText(m.error) });
        send(s, { id: 2, method: 'mining.authorize', params: [loginFor(pool, name), pool.pass || 'x'] });
      } else if (m.id === 2) {
        if (m.result === true) finish(true, 'test.ok');
        else finish(false, 'test.login', { err: errorText(m.error) });
      }
    });
  });
}

// ---------- one port per miner ----------
const ports = new Map(); // miner id -> MinerPort

class MinerPort {
  constructor(id) {
    this.id = id;
    this.sessions = new Set();
    this.bad = new Map(); // pool id -> blocked until
    this.returnOks = 0;
    this.checking = false;
    this.error = null;
    this.current = this.target();
    this.resetStats();
  }
  get cfg() { return minerById(this.id); }
  // the pool that should run now: chosen by hand, by the schedule, or the normal pool
  target() { return schedule.target(this.cfg, Date.now()); }
  // Runs the backup pool as scheduled pool, then the normal pool is the way out.
  candidateIds() {
    const { poolId, backupId } = this.cfg;
    return [...new Set([this.current, backupId === this.current ? poolId : backupId].filter(Boolean))];
  }

  // Switches if another pool is due. The miner reconnects by itself.
  apply(byClock) {
    const want = this.target();
    if (want !== this.current) {
      this.current = want;
      this.bad.clear();
      this.returnOks = 0;
      const pool = poolById(want);
      log(!pool ? 'ev.switchedNone' : byClock ? 'ev.scheduled' : 'ev.switched', { miner: this.cfg.name, pool: pool ? pool.name : '' });
      this.resetStats();
      this.drop();
    } else {
      const active = [...this.sessions].find(s => s.pool);
      if (active && !this.candidateIds().includes(active.pool.id)) { this.resetStats(); this.drop(); }
    }
  }

  resetStats() {
    this.stats = { since: Date.now(), accepted: 0, rejected: 0, lastReject: null, lastShare: null, replyMs: null, shares: [] };
  }

  listen() {
    const { port } = this.cfg;
    this.port = port;
    this.error = null;
    this.server = net.createServer(c => {
      if (!isLocalAddress(c.remoteAddress)) {
        log('ev.outside', { port }, 'warn');
        return c.destroy();
      }
      if (this.sessions.size >= 32) return c.destroy();
      new Session(this, c);
    });
    this.server.on('error', e => {
      this.error = { k: e.code === 'EADDRINUSE' ? 'ev.portUsed' : 'ev.portError', a: { port, err: e.code || e.message } };
      log(this.error.k, this.error.a, 'error');
    });
    this.server.listen(port);
  }

  close() {
    this.drop();
    if (this.server) this.server.close();
  }

  // The miner reconnects on its own and then gets the currently selected pool.
  drop() { for (const s of [...this.sessions]) s.end(); }

  isBad(id) { return (this.bad.get(id) || 0) > Date.now(); }
  markBad(id, ms) { this.bad.set(id, Date.now() + ms); }

  candidates() {
    const list = this.candidateIds().map(poolById).filter(Boolean);
    const good = list.filter(p => !this.isBad(p.id));
    return good.length ? good : list;
  }

  async checkReturn() {
    const cfg = this.cfg;
    const main = poolById(this.current);
    const onBackup = [...this.sessions].some(s => s.pool && s.pool.id !== this.current);
    if (!main || !onBackup || this.isBad(main.id)) { this.returnOks = 0; return; }
    if (this.checking) return;
    this.checking = true;
    const r = await probePool(main, cfg.name);
    this.checking = false;
    if (!this.cfg || this.current !== main.id) return;
    this.returnOks = r.ok ? this.returnOks + 1 : 0;
    if (this.returnOks >= RETURN_OKS) {
      this.returnOks = 0;
      log('ev.mainBack', { miner: cfg.name, pool: main.name });
      this.resetStats();
      this.drop();
    }
  }

  hashrate() {
    const now = Date.now();
    const st = this.stats;
    while (st.shares.length && st.shares[0].t < now - HASH_WINDOW) st.shares.shift();
    const span = Math.min(HASH_WINDOW, now - st.since);
    if (span < 60000 || !st.shares.length) return null;
    return st.shares.reduce((a, s) => a + s.d * s.w, 0) / (span / 1000);
  }
}

// ---------- one connected miner ----------
class Session {
  constructor(port, client) {
    this.port = port;
    this.client = client;
    this.ip = (client.remoteAddress || '').replace(/^::ffff:/, '');
    this.start = Date.now();
    this.queue = [];        // messages kept until the pool answered once
    this.answered = false;
    this.requests = new Map();
    this.diff = null;
    this.authorized = null;
    this.authError = null;
    this.pool = null;
    this.upstream = null;
    this.ended = false;
    this.tries = port.candidates();
    port.sessions.add(this);
    client.setNoDelay(true);
    client.setKeepAlive(true, 30000);
    client.on('error', () => {});
    client.on('close', () => this.end());
    readLines(client, m => this.fromMiner(m));
    if (!this.tries.length) {
      log('ev.noPool', { miner: port.cfg.name }, 'warn');
      return this.end();
    }
    this.nextPool();
  }

  nextPool() {
    if (this.ended) return;
    const pool = this.tries.shift();
    // No pool left: close, so the fallback inside the miner can take over.
    if (!pool) return this.end();
    const cfg = this.port.cfg;
    const up = openPool(pool);
    this.upstream = up;
    this.pool = null;
    let failed = false;
    const fail = reason => {
      if (failed || this.ended || this.upstream !== up) return;
      failed = true;
      clearTimeout(this.timer);
      up.destroy();
      if (!this.answered) {
        this.port.markBad(pool.id, 30000);
        log('ev.unreachable', { miner: cfg.name, pool: pool.name, err: reason }, 'warn');
        return this.nextPool();
      }
      // A pool that throws us out right after the login should not be retried at once.
      if (Date.now() - this.start < 30000) this.port.markBad(pool.id, 30000);
      log('ev.lost', { miner: cfg.name, pool: pool.name, err: reason }, 'warn');
      this.end();
    };
    this.timer = setTimeout(() => fail('timeout'), CONNECT_TIMEOUT);
    up.on('error', e => fail(e.code || e.message));
    up.on('close', () => fail('closed'));
    up.once(up.readyEvent, () => {
      this.pool = pool;
      clearTimeout(this.timer);
      this.waitReply = () => {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => fail('noReply'), REPLY_TIMEOUT);
      };
      this.requests.clear();
      if (this.queue.length) this.waitReply();
      for (const m of this.queue) this.toPool(m);
    });
    readLines(up, m => {
      if (this.ended || this.upstream !== up) return;
      if (!this.answered) {
        this.answered = true;
        this.queue = [];
        const backup = pool.id !== this.port.current;
        log(backup ? 'ev.connectedBackup' : 'ev.connected', { miner: cfg.name, pool: pool.name }, backup ? 'warn' : 'info');
      }
      clearTimeout(this.timer);
      this.timer = setTimeout(() => fail('silent'), POOL_SILENCE);
      this.fromPool(m, pool);
    });
  }

  fromMiner(m) {
    if (this.ended) return;
    if (!this.answered) {
      if (this.queue.length >= 50) return this.end();
      this.queue.push(m);
      if (!this.pool) return; // sent as soon as the pool is connected
      if (this.queue.length === 1) this.waitReply();
    }
    this.toPool(m);
  }

  toPool(m) {
    let out = m;
    if (Array.isArray(m.params) && (m.method === 'mining.authorize' || m.method === 'mining.submit')) {
      const params = [...m.params];
      params[0] = loginFor(this.pool, this.port.cfg.name);
      if (m.method === 'mining.authorize') params[1] = this.pool.pass || 'x';
      out = { ...m, params };
    }
    if (m.method && m.id !== undefined && m.id !== null) {
      this.requests.set(m.id, { method: m.method, t: Date.now(), diff: this.diff });
      if (this.requests.size > 500) this.requests.delete(this.requests.keys().next().value);
    }
    send(this.upstream, out);
  }

  fromPool(m, pool) {
    const st = this.port.stats;
    const cfg = this.port.cfg;
    if (m.method === 'client.reconnect') {
      // Never forward this: it could send the miner to a foreign address, past the proxy.
      log('ev.reconnect', { miner: cfg.name, pool: pool.name }, 'warn');
      return this.end();
    }
    if (m.method === 'mining.set_difficulty' && Array.isArray(m.params)) this.diff = Number(m.params[0]) || null;
    if (!m.method && this.requests.has(m.id)) {
      const req = this.requests.get(m.id);
      this.requests.delete(m.id);
      if (req.method === 'mining.submit') {
        st.replyMs = Date.now() - req.t;
        if (m.result === true) {
          st.accepted++;
          st.lastShare = Date.now();
          if (req.diff) st.shares.push({ t: Date.now(), d: req.diff, w: pool.algo === 'scrypt' ? 65536 : 4294967296 }); // w: hashes per difficulty 1
        } else {
          st.rejected++;
          st.lastReject = errorText(m.error);
        }
      } else if (req.method === 'mining.authorize') {
        this.authorized = m.result === true;
        this.authError = this.authorized ? null : errorText(m.error);
        if (!this.authorized) {
          log('ev.authFailed', { miner: cfg.name, pool: pool.name, err: this.authError }, 'error');
          const other = this.port.candidateIds().find(id => id !== pool.id);
          if (other && !this.port.isBad(other)) {
            this.port.markBad(pool.id, 5 * 60000);
            return this.end();
          }
        }
      }
    }
    send(this.client, m);
  }

  end() {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.timer);
    this.port.sessions.delete(this);
    if (this.upstream) this.upstream.destroy();
    this.client.destroy();
  }
}

// ---------- validation ----------
class UserError extends Error {
  constructor(k, a = {}) { super(i18n.tr('en', k, a)); this.k = k; this.a = a; }
}
const need = (cond, k, a) => { if (!cond) throw new UserError(k, a); };
const text = (v, max) => String(v ?? '').trim().slice(0, max);

function parsePool(b) {
  let host = text(b.host, 255), port = b.port, useTls = !!b.tls;
  const m = host.match(/^([a-z0-9+]+):\/\/(.*)$/i); // full URLs may be pasted
  if (m) {
    need(!/stratum2/i.test(m[1]), 'e.sv2');
    if (/ssl|tls/i.test(m[1])) useTls = true;
    host = m[2];
  }
  host = host.replace(/\/.*$/, '');
  const hp = host.match(/^([^:]+):(\d+)$/);
  if (hp) { host = hp[1]; port = hp[2]; }
  port = Number(port);
  need(/^[A-Za-z0-9._-]+$/.test(host), 'e.poolHost');
  need(Number.isInteger(port) && port > 0 && port < 65536, 'e.poolPort');
  need(!(/^(localhost|127\..*)$/i.test(host) && config.miners.some(x => x.port === port)), 'e.poolSelf');
  // Never cut a login silently: merged mining puts several payout addresses into the password.
  need(String(b.user ?? '').trim().length <= 1000, 'e.userLong');
  need(String(b.pass ?? '').trim().length <= 1000, 'e.passLong');
  const pool = {
    name: text(b.name, 60), coin: text(b.coin, 12).toUpperCase(), host, port, tls: useTls,
    user: text(b.user, 1000), pass: text(b.pass, 1000) || 'x', appendWorker: b.appendWorker !== false,
    algo: b.algo === 'scrypt' ? 'scrypt' : 'sha256',
  };
  need(pool.name, 'e.poolName');
  need(pool.user && !/\s/.test(pool.user), 'e.user');
  return pool;
}

// Optional address of the miner itself, only for display and for matching. Mining works without it.
function parseAddress(v, which) {
  const a = text(v, 100).replace(/^https?:\/\//i, '').replace(/\/.*$/, '').replace(/:80$/, '');
  need(!a || (net.isIPv4(a) && isLocalAddress(a)), 'e.address', { which });
  return a;
}

function parseMiner(b, id) {
  const old = minerById(id) || {};
  const m = { name: text(b.name, 40), port: Number(b.port), 
    poolId: (b.poolId === undefined ? old.poolId : b.poolId) || null, backupId: (b.backupId === undefined ? old.backupId : b.backupId) || null,
    lan: parseAddress(b.lan ?? old.lan, 'LAN'), wlan: parseAddress(b.wlan ?? old.wlan, 'WLAN') };
  need(!m.lan || m.lan !== m.wlan, 'e.sameAddress');
  need(m.name, 'e.minerName');
  need(Number.isInteger(m.port) && m.port >= 1024 && m.port < 65536, 'e.portRange');
  need(m.port !== WEB_PORT, 'e.portWeb');
  need(!config.miners.some(x => x.port === m.port && x.id !== id), 'e.portTaken');
  if (old.schedule) { m.schedule = old.schedule; m.manual = old.manual; }
  checkSelection(m);
  return m;
}

function checkSelection(m) {
  need(!m.poolId || poolById(m.poolId), 'e.noPool');
  need(!m.backupId || poolById(m.backupId), 'e.noBackup');
  if (m.backupId === m.poolId && !schedule.isOn(m)) m.backupId = null;
}

// ---------- API ----------
function state() {
  return {
    app: 'poolcontrol', appVersion: APP_VERSION, password: auth.isFixed() ? 'fixed' : auth.isOn() ? 'on' : 'off',
    logoutMinutes: config.logoutMinutes, version: config.version, pools: config.pools, events: events.slice(0, 30),
    miners: config.miners.map(m => {
      const p = ports.get(m.id);
      const sess = [...p.sessions];
      const active = sess.find(s => s.answered);
      const { shares, ...stats } = p.stats;
      const now = Date.now();
      return {
        // poolId is the pool that should run now; normalPoolId is the one used without a schedule
        ...m, poolId: p.current, normalPoolId: m.poolId, byHand: schedule.byHand(m, now), nextChange: schedule.next(m, now), addresses: [m.lan, m.wlan].filter(Boolean), error: p.error && i18n.tr('en', p.error.k, p.error.a), errorKey: p.error, connections: sess.length, ips: [...new Set(sess.map(s => s.ip))],
        activePoolId: active ? active.pool.id : null, authorized: active ? active.authorized : null, authError: active ? active.authError : null,
        diff: active ? active.diff : null, hashrate: p.hashrate(), stats,
      };
    }),
  };
}

// Without login the page is view-only: wallets are shortened, pool passwords are left out.
const shorten = s => (s.length > 14 ? `${s.slice(0, 6)}…${s.slice(-4)}` : `${s.slice(0, 2)}…`);
function publicState() {
  const s = state();
  // Messages of a pool may repeat the login, so it is removed from every text.
  const secrets = new Set();
  for (const p of s.pools) for (const x of [p.user, p.pass, ...`${p.user},${p.pass}`.split(/[.,;=\s]+/)]) if (x.length >= 6) secrets.add(x);
  const list = [...secrets].sort((a, b) => b.length - a.length);
  const clean = v => (typeof v === 'string' ? list.reduce((t, x) => t.split(x).join('…'), v) : v);
  return {
    ...s, locked: true,
    events: s.events.map(e => ({ ...e, text: clean(e.text), a: { ...e.a, err: clean(e.a.err) } })),
    pools: s.pools.map(({ pass, ...p }) => ({ ...p, user: shorten(p.user) })),
    miners: s.miners.map(m => ({ ...m, authError: clean(m.authError), stats: { ...m.stats, lastReject: clean(m.stats.lastReject) } })),
  };
}

async function authApi(kind, body, req, res) {
  const ip = req.socket.remoteAddress;
  const verify = async () => {
    const r = await auth.check(body.password, ip);
    if (r === 'wrong') log('ev.wrongPassword', { ip: ip.replace(/^::ffff:/, '') }, 'warn');
    need(r !== 'wait', 'e.wait');
    need(r === 'ok', 'e.wrongPassword');
  };
  if (kind === 'login') {
    if (auth.isOn()) await verify();
    res.setHeader('Set-Cookie', auth.cookie());
  } else if (kind === 'logout') {
    res.setHeader('Set-Cookie', auth.cookie(false));
  } else {
    need(!auth.isFixed(), 'e.fixedPassword');
    const next = String(body.next ?? '');
    need(!next || (next.length >= 6 && next.length <= 200), 'e.shortPassword');
    if (auth.isOn()) await verify();
    await auth.set(next);
    log(next ? 'ev.passwordSet' : 'ev.passwordOff');
    res.setHeader('Set-Cookie', auth.cookie(!!next));
  }
  return { ok: true };
}

function applySelection(id, before) {
  const p = ports.get(id), now = minerById(id);
  if (before.poolId !== now.poolId || before.backupId !== now.backupId) {
    p.bad.clear();
    p.returnOks = 0;
  }
  p.apply(false);
}

async function api(method, url, body) {
  const [, , kind, id, action] = url.split('/');
  const next = clone(config);

  if (method === 'GET' && kind === 'state') return state();
  if (method === 'POST' && kind === 'active') return { ok: true }; // only renews the login
  if (method === 'POST' && kind === 'logoutTime') {
    need(LOGOUT_MINUTES.includes(body.minutes), 'e.invalid');
    next.logoutMinutes = body.minutes;
    commit(next);
    return { ok: true };
  }
  if (method === 'POST' && kind === 'test') return probePool(parsePool(body), 'poolcontrol');
  if (method === 'POST' && kind === 'scan') {
    try { return await scan.run(body.range); } catch (e) { throw e instanceof scan.ScanError ? new UserError(e.k) : e; }
  }

  if (kind === 'pools') {
    if (method === 'POST' && !id) {
      next.pools.push({ id: crypto.randomUUID(), ...parsePool(body) });
      commit(next);
      return { ok: true };
    }
    need(poolById(id), 'e.noPool');
    if (method === 'PUT') {
      const i = next.pools.findIndex(p => p.id === id);
      const old = next.pools[i];
      next.pools[i] = { id, ...parsePool(body) };
      commit(next);
      const key = p => JSON.stringify([p.host, p.port, p.tls, p.user, p.pass, p.appendWorker, p.algo || 'sha256']);
      if (key(old) !== key(next.pools[i])) {
        for (const p of ports.values()) {
          p.bad.delete(id);
          const hit = [...p.sessions].filter(s => s.pool && s.pool.id === id);
          if (hit.length) { p.resetStats(); hit.forEach(s => s.end()); }
        }
      }
      return { ok: true };
    }
    if (method === 'DELETE') {
      const used = config.miners.filter(m => m.poolId === id || m.backupId === id || schedule.poolIds(m).includes(id) || ports.get(m.id).current === id).map(m => m.name);
      need(!used.length, 'e.poolUsed', { names: used.join(', ') });
      next.pools = next.pools.filter(p => p.id !== id);
      commit(next);
      return { ok: true };
    }
  }

  if (kind === 'miners') {
    if (method === 'POST' && !id) {
      const m = { id: crypto.randomUUID(), ...parseMiner(body) };
      next.miners.push(m);
      commit(next);
      const p = new MinerPort(m.id);
      ports.set(m.id, p);
      p.listen();
      return { ok: true };
    }
    const before = minerById(id);
    need(before, 'e.noMiner');
    const i = next.miners.findIndex(m => m.id === id);
    if (method === 'POST' && action === 'select') {
      const m = { ...before }, now = Date.now();
      if (body.backupId !== undefined) m.backupId = body.backupId || null;
      if (body.poolId !== undefined) {
        const want = body.poolId || null;
        need(!want || poolById(want), 'e.noPool');
        if (!schedule.isOn(m)) m.poolId = want;
        // with a schedule the choice holds until its next change; choosing the scheduled pool ends it
        else m.manual = want === schedule.planned(m, now) ? null : { poolId: want, until: schedule.next(m, now)?.at ?? null };
      }
      checkSelection(m);
      next.miners[i] = m;
      commit(next);
      applySelection(id, before);
      return { ok: true };
    }
    if (method === 'POST' && action === 'schedule') {
      const m = { ...before, manual: null, schedule: schedule.parse(body, before.schedule, Date.now(), need, x => !!poolById(x)) };
      if (body.normalPoolId !== undefined) m.poolId = body.normalPoolId || null;
      checkSelection(m);
      if (schedule.isOn(m)) {
        need(zoneOk(body.timeZone), 'e.timeZone');
        setZone(next, body.timeZone);
      }
      next.miners[i] = m;
      commit(next);
      applySelection(id, before);
      return { ok: true };
    }
    if (method === 'PUT') {
      next.miners[i] = { id, ...parseMiner(body, id) };
      commit(next);
      const p = ports.get(id);
      applySelection(id, before);
      if (before.port !== next.miners[i].port || p.error) { p.close(); p.listen(); }
      else if (before.name !== next.miners[i].name) p.drop(); // worker name changed
      return { ok: true };
    }
    if (method === 'DELETE') {
      next.miners.splice(i, 1);
      const p = ports.get(id);
      p.close();
      ports.delete(id);
      commit(next);
      return { ok: true };
    }
  }
  throw new UserError('e.unknown');
}

// ---------- web server ----------
const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff: 'font/woff', woff2: 'font/woff2', png: 'image/png' };
const PRIVATE_FILE = /^private\/(fonts\/)?[\w-]+(\.[\w-]+)*$/; // optional own themes, not part of the release

// Blocks foreign websites from reaching the UI through the browser (DNS rebinding).
function hostAllowed(header) {
  const h = String(header || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return !!h && (net.isIP(h) > 0 || !h.includes('.') || /\.(local|lan|fritz\.box|ts\.net|home\.arpa)$/.test(h) || ALLOWED_HOSTS.includes(h));
}

const web = http.createServer(async (req, res) => {
  const json = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  };
  const fail = (code, k, a = {}) => json(code, { error: i18n.tr('en', k, a), k, a });
  try {
    if (!isLocalAddress(req.socket.remoteAddress) || !hostAllowed(req.headers.host)) return fail(403, 'e.homeOnly');
    const url = req.url.split('?')[0];
    if (url.startsWith('/api/')) {
      let body = {};
      if (req.method !== 'GET') {
        // Other websites cannot set this header without permission.
        if (req.headers['x-pool-control'] !== '1') return fail(403, 'e.forbidden');
        let raw = '';
        for await (const c of req) { raw += c; if (raw.length > 20000) return fail(413, 'e.tooBig'); }
        try { body = raw ? JSON.parse(raw) : {}; } catch { throw new UserError('e.invalid'); }
        need(body && typeof body === 'object', 'e.invalid');
      }
      const kind = url.slice(5), open = auth.allowed(req, config.logoutMinutes);
      if (req.method === 'GET' && kind === 'state' && !open) return json(200, publicState());
      if (req.method === 'POST' && (kind === 'login' || kind === 'logout')) return json(200, await authApi(kind, body, req, res));
      if (!open) return fail(401, 'e.password');
      // Changes count as activity, the regular refresh of the page (GET) does not.
      if (req.method !== 'GET' && auth.isOn()) res.setHeader('Set-Cookie', auth.cookie());
      if (req.method === 'POST' && kind === 'password') return json(200, await authApi(kind, body, req, res));
      return json(200, await api(req.method, url, body));
    }
    if (req.method === 'GET' && url === '/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
      });
      return res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
    }
    if (req.method === 'GET') {
      const name = url.slice(1), type = TYPES[path.extname(name).slice(1)];
      if (type && (name === 'theme.js' || name === 'i18n.js' || PRIVATE_FILE.test(name))) {
        const file = path.join(__dirname, name);
        const found = fs.existsSync(file);
        // Without private themes an empty script is sent, so the page loads without errors.
        if (found || name === 'private/themes.js') {
          res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
          return res.end(found ? fs.readFileSync(file) : '');
        }
      }
    }
    fail(404, 'e.notFound');
  } catch (e) {
    if (e instanceof UserError) return fail(400, e.k, e.a);
    console.error(e);
    fail(500, 'e.internal', { err: e.code || e.message });
  }
});

// ---------- start ----------
loadConfig();
if (!auth.init(DATA_DIR, process.env.UI_PASSWORD || '')) log('ev.authBroken', {}, 'error');
for (const m of config.miners) {
  const p = new MinerPort(m.id);
  ports.set(m.id, p);
  p.listen();
}
setInterval(() => { for (const p of ports.values()) p.checkReturn(); }, RETURN_INTERVAL);
setInterval(() => { for (const p of ports.values()) p.apply(true); }, SCHEDULE_TICK);
web.listen(WEB_PORT, () => log('ev.start', { port: WEB_PORT }));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
