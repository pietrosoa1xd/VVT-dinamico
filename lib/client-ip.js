'use strict';

const net = require('node:net');

function stripPort(value) {
  let ip = String(value).trim();
  if (!ip) return null;
  if (ip.startsWith('[')) {
    const end = ip.indexOf(']');
    return end === -1 ? null : ip.slice(1, end);
  }
  const ipv4Port = /^(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/u.exec(ip);
  if (ipv4Port) return ipv4Port[1];
  return ip;
}

function normalizeIp(value) {
  if (typeof value !== 'string') return null;
  let ip = stripPort(value);
  if (!ip) return null;
  ip = ip.split('%')[0].trim();
  // Node often reports IPv4 peers as ::ffff:a.b.c.d.
  if (/^::ffff:\d{1,3}(?:\.\d{1,3}){3}$/iu.test(ip)) ip = ip.slice(7);
  if (net.isIP(ip) === 0) return null;
  return ip.toLowerCase();
}

function isLoopback(value) {
  const ip = normalizeIp(value);
  if (!ip) return false;
  if (ip === '::1') return true;
  if (net.isIP(ip) === 4) return ip.startsWith('127.');
  return /^(?:0{1,4}:){7}0{0,3}1$/u.test(ip);
}

function headerValue(headers, name) {
  if (!headers) return null;
  const key = Object.keys(headers).find((item) => item.toLowerCase() === name.toLowerCase());
  if (!key) return null;
  const value = headers[key];
  return Array.isArray(value) ? value.join(',') : value;
}

function forwardedIp(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split(',').map((part) => normalizeIp(part)).filter(Boolean);
  // The closest hop is the last valid entry; earlier ones may be supplied by
  // the client and must not be trusted.
  return parts.length ? parts.at(-1) : null;
}

// Forwarded headers are trusted only when the TCP peer is the local tunnel
// (loopback). A remote peer is always identified by its observed address.
function clientIpFrom({ peer = null, headers = {} } = {}) {
  const peerIp = normalizeIp(peer);
  if (!peerIp) return 'unknown';
  if (!isLoopback(peerIp)) return peerIp;
  const cloudflare = normalizeIp(headerValue(headers, 'cf-connecting-ip'));
  if (cloudflare) return cloudflare;
  return forwardedIp(headerValue(headers, 'x-forwarded-for')) || peerIp;
}

module.exports = { clientIpFrom, forwardedIp, isLoopback, normalizeIp };
