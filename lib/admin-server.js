'use strict';

const http = require('http');
const { parseAddr } = require('./utils');

class AdminServer {
  constructor(addr, ruleManager, logger) {
    this.addr = addr;
    this.ruleManager = ruleManager;
    this.logger = logger.child({ component: 'admin' });
    this.server = null;
  }

  async start() {
    const { host, port } = parseAddr(this.addr);

    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        this._handleRequest(req, res);
      });

      this.server.on('error', (err) => {
        this.logger.error('admin_server_error', { error: err.message });
        reject(err);
      });

      this.server.listen(port, host, () => {
        this.logger.info('admin_server_listening', { addr: this.addr });
        resolve();
      });
    });
  }

  _handleRequest(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;

    res.setHeader('Content-Type', 'application/json');

    switch (path) {
      case '/health':
        this._handleHealth(req, res);
        break;
      case '/ready':
        this._handleReady(req, res);
        break;
      case '/metrics':
      case '/stats':
        this._handleStats(req, res);
        break;
      case '/connections':
        this._handleConnections(req, res);
        break;
      default:
        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'Not Found', path }));
    }
  }

  _handleHealth(req, res) {
    res.statusCode = 200;
    res.end(JSON.stringify({
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString()
    }));
  }

  async _handleReady(req, res) {
    const rules = this.ruleManager.getRules();
    const results = {};
    let allReady = true;

    const checks = rules.map(async (rule) => {
      const reachable = await rule.checkTargetReachable();
      results[rule.name] = {
        listening: rule.isListening,
        target_reachable: reachable
      };
      if (!rule.isListening || !reachable) {
        allReady = false;
      }
    });

    await Promise.all(checks);

    res.statusCode = allReady ? 200 : 503;
    res.end(JSON.stringify({
      ready: allReady,
      rules: results
    }));
  }

  _handleStats(req, res) {
    const stats = this.ruleManager.getAllStats();
    res.statusCode = 200;
    res.end(JSON.stringify({
      timestamp: new Date().toISOString(),
      rules: stats
    }, null, 2));
  }

  _handleConnections(req, res) {
    const rules = this.ruleManager.getRules();
    const result = {};

    for (const rule of rules) {
      result[rule.name] = {
        active: rule.activeConnections,
        queued: rule.connQueue ? rule.connQueue.length : 0,
        max_connections: rule.config.max_connections
      };
    }

    res.statusCode = 200;
    res.end(JSON.stringify({
      timestamp: new Date().toISOString(),
      connections: result
    }));
  }

  async stop() {
    if (this.server) {
      return new Promise((resolve) => {
        this.server.close(() => {
          this.logger.info('admin_server_stopped');
          resolve();
        });
      });
    }
  }
}

module.exports = AdminServer;
