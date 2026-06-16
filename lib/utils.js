'use strict';

const net = require('net');

function parseAddr(addrStr) {
  const lastColon = addrStr.lastIndexOf(':');
  if (lastColon === -1) {
    throw new Error(`Invalid address: ${addrStr}`);
  }
  const host = addrStr.slice(0, lastColon);
  const port = parseInt(addrStr.slice(lastColon + 1), 10);
  if (isNaN(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port in address: ${addrStr}`);
  }
  return { host, port };
}

function isIP(str) {
  return net.isIP(str) !== 0;
}

function ipToInt(ipStr) {
  if (net.isIPv4(ipStr)) {
    const parts = ipStr.split('.').map(Number);
    return (parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3];
  }
  return null;
}

function cidrToRange(cidr) {
  const [ipStr, prefixStr] = cidr.split('/');
  const prefix = parseInt(prefixStr || '32', 10);
  if (!net.isIPv4(ipStr) || isNaN(prefix) || prefix < 0 || prefix > 32) {
    return null;
  }
  const ipInt = ipToInt(ipStr);
  const mask = prefix === 0 ? 0 : 0xffffffff << (32 - prefix);
  const network = ipInt & mask;
  const broadcast = network | (~mask >>> 0);
  return { start: network >>> 0, end: broadcast >>> 0 };
}

function ipInCidr(ipStr, cidr) {
  const range = cidrToRange(cidr);
  if (!range) return false;
  const ipInt = ipToInt(ipStr);
  if (ipInt === null) return false;
  const ip = ipInt >>> 0;
  return ip >= range.start && ip <= range.end;
}

function ipAllowed(ipStr, allowList) {
  if (!allowList || allowList.length === 0) return true;
  for (const cidr of allowList) {
    if (ipInCidr(ipStr, cidr)) return true;
  }
  return false;
}

function generateConnId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(2) + ' KB';
  if (bytes < 1073741824) return (bytes / 1048576).toFixed(2) + ' MB';
  return (bytes / 1073741824).toFixed(2) + ' GB';
}

module.exports = {
  parseAddr,
  isIP,
  ipToInt,
  cidrToRange,
  ipInCidr,
  ipAllowed,
  generateConnId,
  formatBytes
};
