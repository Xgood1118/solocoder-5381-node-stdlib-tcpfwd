'use strict';

const fs = require('fs');
const path = require('path');
const { parseAddr } = require('./utils');

const DEFAULT_CONFIG = {
  idle_timeout: 60,
  max_lifetime: 86400,
  max_connections: 100,
  reject_immediately: false,
  queue_timeout: 5,
  admin_addr: '127.0.0.1:9090',
  retry: {
    attempts: 0,
    backoff: 'exponential'
  }
};

function parseArgs(argv) {
  const args = {
    mode: 'forward',
    listen: null,
    target: null,
    config: null,
    list: false,
    admin: null
  };

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '--listen':
        args.listen = argv[++i];
        break;
      case '--target':
        args.target = argv[++i];
        break;
      case '--config':
        args.config = argv[++i];
        break;
      case '--list':
        args.list = true;
        args.mode = 'list';
        break;
      case '--admin':
        args.admin = argv[++i];
        break;
      case '--help':
      case '-h':
        args.mode = 'help';
        break;
      default:
        break;
    }
  }

  return args;
}

function validateRule(rule, index) {
  if (!rule.name) {
    throw new Error(`Rule #${index}: name is required`);
  }
  if (!rule.listen_addr) {
    throw new Error(`Rule "${rule.name}": listen_addr is required`);
  }
  if (!rule.target_addr) {
    throw new Error(`Rule "${rule.name}": target_addr is required`);
  }
  parseAddr(rule.listen_addr);
  parseAddr(rule.target_addr);
  return true;
}

function normalizeRule(rule) {
  return {
    name: rule.name,
    listen_addr: rule.listen_addr,
    target_addr: rule.target_addr,
    max_connections: rule.max_connections ?? DEFAULT_CONFIG.max_connections,
    idle_timeout: rule.idle_timeout ?? DEFAULT_CONFIG.idle_timeout,
    max_lifetime: rule.max_lifetime ?? DEFAULT_CONFIG.max_lifetime,
    reject_immediately: rule.reject_immediately ?? DEFAULT_CONFIG.reject_immediately,
    queue_timeout: rule.queue_timeout ?? DEFAULT_CONFIG.queue_timeout,
    enabled: rule.enabled !== false,
    allow_from: rule.allow_from || null,
    retry: rule.retry || { ...DEFAULT_CONFIG.retry }
  };
}

function loadConfigFile(configPath) {
  const absolutePath = path.resolve(configPath);
  const raw = fs.readFileSync(absolutePath, 'utf8');
  const rules = JSON.parse(raw);

  if (!Array.isArray(rules)) {
    throw new Error('Config file must contain an array of rules');
  }

  return rules.map((rule, i) => {
    validateRule(rule, i);
    return normalizeRule(rule);
  });
}

function argsToRule(listenArg, targetArg) {
  let listenAddr = listenArg;
  if (!listenAddr.includes(':')) {
    listenAddr = '0.0.0.0:' + listenArg;
  }

  const rule = {
    name: `forward-${listenAddr}`,
    listen_addr: listenAddr,
    target_addr: targetArg
  };

  validateRule(rule, 0);
  return normalizeRule(rule);
}

class ConfigWatcher {
  constructor(configPath, onChange) {
    this.configPath = path.resolve(configPath);
    this.onChange = onChange;
    this.watcher = null;
    this.lastMtime = 0;
    this.debounceTimer = null;
  }

  start() {
    this.lastMtime = this._getMtime();

    this.watcher = fs.watch(this.configPath, { persistent: false }, (eventType) => {
      if (eventType === 'change') {
        this._debounceCheck();
      }
    });

    this.watcher.on('error', (err) => {
      console.error('Config watcher error:', err.message);
    });
  }

  _getMtime() {
    try {
      return fs.statSync(this.configPath).mtimeMs;
    } catch (e) {
      return 0;
    }
  }

  _debounceCheck() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      const currentMtime = this._getMtime();
      if (currentMtime > this.lastMtime) {
        this.lastMtime = currentMtime;
        try {
          const rules = loadConfigFile(this.configPath);
          this.onChange(null, rules);
        } catch (err) {
          this.onChange(err, null);
        }
      }
    }, 500);
  }

  stop() {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }
}

module.exports = {
  parseArgs,
  loadConfigFile,
  argsToRule,
  validateRule,
  normalizeRule,
  ConfigWatcher,
  DEFAULT_CONFIG
};
