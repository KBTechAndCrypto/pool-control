'use strict';
/*
 * Network scan for Pool Control: finds miners (AxeOS, or firmware that answers on /api/overview).
 * Read-only: it only sends GET requests to private addresses, at most 1024 per scan, one scan at a time.
 */
const os = require('os');

const PROBE_TIMEOUT = 1500;
const CONCURRENCY = 64;
const MIN_PREFIX = 22;               // /22 = 1024 addresses
const MAX_BODY = 200000;
const VIRTUAL = /^(lo|docker|br-|veth|virbr|tailscale|ts\d|utun|tun|wg|zt|vEthernet|VMware|VirtualBox|Loopback)/i;
let busy = false;

const toInt = ip => ip.split('.').reduce((a, b) => a * 256 + Number(b), 0);
const toIp = n => [24, 16, 8, 0].map(s => Math.floor(n / 2 ** s) % 256).join('.');
const inNet = (n, base, prefix) => Math.floor(n / 2 ** (32 - prefix)) === Math.floor(toInt(base) / 2 ** (32 - prefix));
const isPrivate = n => inNet(n, '10.0.0.0', 8) || inNet(n, '172.16.0.0', 12) || inNet(n, '192.168.0.0', 16) || inNet(n, '127.0.0.0', 8);

class ScanError extends Error {
  constructor(k) { super(k); this.k = k; } // key in i18n.js
}

// "192.168.1.0/24"; a plain "192.168.1" is taken as /24
function parseRange(text) {
  let s = String(text).trim();
  if (/^\d+\.\d+\.\d+$/.test(s)) s += '.0/24';
  const m = s.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
  const prefix = m && Number(m[2]);
  if (!m || m[1].split('.').some(o => Number(o) > 255) || prefix > 32) throw new ScanError('scan.range');
  if (prefix < MIN_PREFIX) throw new ScanError('scan.big');
  const size = 2 ** (32 - prefix);
  const base = Math.floor(toInt(m[1]) / size) * size;
  if (!isPrivate(base)) throw new ScanError('scan.private');
  return { base, size, label: `${toIp(base)}/${prefix}` };
}

// the networks this server is connected to, each as /24
function autoRanges() {
  const out = new Map();
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL.test(name)) continue;
    for (const i of list || []) {
      if (i.internal || i.family !== 'IPv4' || !isPrivate(toInt(i.address))) continue;
      const r = parseRange(i.address.split('.').slice(0, 3).join('.'));
      out.set(r.label, r);
    }
  }
  return [...out.values()].slice(0, 3);
}

async function getJson(ip, path) {
  const res = await fetch(`http://${ip}${path}`, { signal: AbortSignal.timeout(PROBE_TIMEOUT), redirect: 'manual' });
  if (!res.ok || !res.body) { if (res.body) res.body.cancel().catch(() => {}); return null; }
  const parts = [];
  let size = 0;
  for await (const c of res.body) {
    size += c.length;
    if (size > MAX_BODY) return null;
    parts.push(c);
  }
  try {
    const j = JSON.parse(Buffer.concat(parts).toString());
    return j && typeof j === 'object' ? j : null;
  } catch { return null; }
}

const str = (v, max) => (typeof v === 'string' ? v : '').trim().slice(0, max);
const number = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

async function probe(ip) {
  try {
    const a = await getJson(ip, '/api/system/info');
    if (a && (typeof a.hashRate === 'number' || typeof a.ASICModel === 'string')) {
      return {
        ip, mac: str(a.macAddr, 20).toLowerCase(), hostname: str(a.hostname, 40), model: str(a.ASICModel, 20),
        hashrate: number(a.hashRate) === null ? null : a.hashRate * 1e9, uptime: number(a.uptimeSeconds), rssi: number(a.wifiRSSI),
      };
    }
    const o = await getJson(ip, '/api/overview');
    if (!o || typeof o.model_name !== 'string') return null;
    return {
      ip, mac: str(o.mac_addr || o.mac, 20).toLowerCase(), hostname: str(o.hostname, 40), model: str(o.model_name, 20),
      hashrate: number(o.hashrate_ghs) === null ? null : o.hashrate_ghs * 1e9, uptime: number(o.uptime_sec), rssi: number(o.wifi_rssi),
    };
  } catch { return null; }
}

// LAN and Wi-Fi of one device give the same answer. Default hostnames are not unique, so the name alone is not enough.
function sameDevice(a, b) {
  if (a.mac && b.mac) return a.mac === b.mac;
  return !!a.hostname && a.hostname === b.hostname && a.model === b.model &&
    a.uptime !== null && b.uptime !== null && Math.abs(a.uptime - b.uptime) <= 5;
}

async function run(rangeText) {
  if (busy) throw new ScanError('scan.busy');
  busy = true;
  try {
    const text = String(rangeText || '').trim();
    const ranges = text ? text.split(',').slice(0, 3).map(parseRange) : autoRanges();
    if (!ranges.length) throw new ScanError('scan.none');
    const hosts = new Set();
    for (const r of ranges) {
      const edge = r.size > 2 ? 1 : 0; // skip network and broadcast address
      for (let k = edge; k < r.size - edge; k++) hosts.add(toIp(r.base + k));
    }
    if (hosts.size > 1024) throw new ScanError('scan.many');
    const queue = [...hosts], hits = [];
    const worker = async () => {
      while (queue.length) {
        const r = await probe(queue.shift());
        if (r) hits.push(r);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    hits.sort((a, b) => toInt(a.ip) - toInt(b.ip));
    const found = [];
    for (const { ip, ...h } of hits) {
      const same = found.find(f => f.ips.length < 2 && sameDevice(f, h));
      if (same) same.ips.push(ip); else found.push({ ...h, ips: [ip] });
    }
    return { ranges: ranges.map(r => r.label), scanned: hosts.size, found };
  } finally { busy = false; }
}

module.exports = { run, ScanError };
