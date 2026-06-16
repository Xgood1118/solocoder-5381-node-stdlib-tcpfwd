'use strict';

class RuleStats {
  constructor() {
    this.bytes_in = 0;
    this.bytes_out = 0;
    this.connections_total = 0;
    this.connections_active = 0;
    this.connections_failed = 0;
    this.last_error = null;
    this.last_error_time = null;
    this.start_time = Date.now();
  }

  addBytesIn(n) { this.bytes_in += n; }
  addBytesOut(n) { this.bytes_out += n; }

  incConnectionsTotal() { this.connections_total++; }
  incConnectionsActive() { this.connections_active++; }
  decConnectionsActive() {
    if (this.connections_active > 0) this.connections_active--;
  }
  incConnectionsFailed() { this.connections_failed++; }

  setLastError(err) {
    this.last_error = err.message || String(err);
    this.last_error_time = Date.now();
  }

  toJSON() {
    return {
      bytes_in: this.bytes_in,
      bytes_out: this.bytes_out,
      connections_total: this.connections_total,
      connections_active: this.connections_active,
      connections_failed: this.connections_failed,
      last_error: this.last_error,
      last_error_time: this.last_error_time ? new Date(this.last_error_time).toISOString() : null,
      uptime_ms: Date.now() - this.start_time
    };
  }
}

class StatsManager {
  constructor() {
    this.rules = new Map();
  }

  getRuleStats(ruleName) {
    if (!this.rules.has(ruleName)) {
      this.rules.set(ruleName, new RuleStats());
    }
    return this.rules.get(ruleName);
  }

  toJSON() {
    const result = {};
    for (const [name, stats] of this.rules) {
      result[name] = stats.toJSON();
    }
    return result;
  }
}

module.exports = { StatsManager, RuleStats };
