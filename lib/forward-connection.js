'use strict';

const net = require('net');
const { PassThrough } = require('stream');
const { generateConnId, ipAllowed } = require('./utils');

class ForwardConnection {
  constructor(clientSocket, rule, stats, logger) {
    this.id = generateConnId();
    this.client = clientSocket;
    this.rule = rule;
    this.stats = stats;
    this.logger = logger.child({ connection_id: this.id, rule_name: rule.name });

    this.outbound = null;
    this.closed = false;
    this.bytesIn = 0;
    this.bytesOut = 0;
    this.createdAt = Date.now();
    this.lastActivity = Date.now();

    this.idleTimer = null;
    this.lifetimeTimer = null;

    this.clientReadDone = false;
    this.outboundReadDone = false;

    this._init();
  }

  _init() {
    const clientIp = this.client.remoteAddress;

    if (this.rule.allow_from && !ipAllowed(clientIp, this.rule.allow_from)) {
      this.logger.warn('connection_rejected_ip', { client_ip: clientIp, reason: 'not in allow_from' });
      this.client.destroy();
      this.closed = true;
      this.stats.incConnectionsFailed();
      return;
    }

    this.client.on('error', (err) => {
      if (!this.closed) {
        this.logger.warn('client_error', { error: err.message });
        this._closeBoth();
      }
    });

    this._setupTimers();
    this._connectTarget();
  }

  async _connectTarget() {
    const { host, port } = this._parseTarget(this.rule.target_addr);
    const retry = this.rule.retry || { attempts: 0 };

    let attempts = 0;
    const maxAttempts = Math.max(1, retry.attempts + 1);

    const tryConnect = () => {
      return new Promise((resolve, reject) => {
        const socket = net.createConnection({ host, port, allowHalfOpen: true }, () => {
          socket.setTimeout(0);
          resolve(socket);
        });

        socket.once('error', (err) => {
          socket.destroy();
          reject(err);
        });

        socket.setTimeout(10000);
        socket.once('timeout', () => {
          socket.destroy(new Error('Connection timeout'));
        });
      });
    };

    const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    const backoffMs = (attempt) => {
      if (retry.backoff === 'exponential') {
        return Math.min(1000 * Math.pow(2, attempt - 1), 10000);
      }
      return 1000;
    };

    for (attempts = 0; attempts < maxAttempts; attempts++) {
      try {
        this.outbound = await tryConnect();
        this.logger.debug('target_connected', { attempt: attempts + 1 });
        this._setupPipes();
        return;
      } catch (err) {
        this.logger.warn('target_connect_failed', { attempt: attempts + 1, error: err.message });
        if (attempts < maxAttempts - 1) {
          await delay(backoffMs(attempts + 1));
        }
      }
    }

    this.stats.incConnectionsFailed();
    this.stats.setLastError(new Error('Failed to connect to target after ' + maxAttempts + ' attempts'));
    this.logger.error('target_unreachable', { attempts: maxAttempts });
    this._closeBoth();
  }

  _parseTarget(targetAddr) {
    const lastColon = targetAddr.lastIndexOf(':');
    return {
      host: targetAddr.slice(0, lastColon),
      port: parseInt(targetAddr.slice(lastColon + 1), 10)
    };
  }

  _checkBothReadDone() {
    if (this.clientReadDone && this.outboundReadDone) {
      this._closeBoth();
    }
  }

  _setupPipes() {
    if (this.closed || !this.outbound || this.client.destroyed) {
      this._closeBoth();
      return;
    }

    const clientToTarget = new PassThrough();
    const targetToClient = new PassThrough();

    clientToTarget.on('data', (chunk) => {
      this.bytesIn += chunk.length;
      this.stats.addBytesIn(chunk.length);
      this._resetIdleTimer();
    });

    targetToClient.on('data', (chunk) => {
      this.bytesOut += chunk.length;
      this.stats.addBytesOut(chunk.length);
      this._resetIdleTimer();
    });

    this.client.pipe(clientToTarget, { end: false });
    clientToTarget.pipe(this.outbound, { end: false });

    this.outbound.pipe(targetToClient, { end: false });
    targetToClient.pipe(this.client, { end: false });

    this.client.on('end', () => {
      this.logger.debug('client_end');
      this.clientReadDone = true;
      if (this.outbound && !this.outbound.destroyed && !this.outbound.writableEnded) {
        this.outbound.end();
      }
      this._checkBothReadDone();
    });

    this.outbound.on('end', () => {
      this.logger.debug('outbound_end');
      this.outboundReadDone = true;
      if (this.client && !this.client.destroyed && !this.client.writableEnded) {
        this.client.end();
      }
      this._checkBothReadDone();
    });

    this.outbound.on('error', (err) => {
      if (!this.closed) {
        this.logger.warn('outbound_error', { error: err.message });
        this.stats.setLastError(err);
        this._closeBoth();
      }
    });

    if (this.client.isPaused()) {
      this.client.resume();
    }
  }

  _setupTimers() {
    const idleMs = this.rule.idle_timeout * 1000;
    const lifetimeMs = this.rule.max_lifetime * 1000;

    if (idleMs > 0) {
      this.idleTimer = setTimeout(() => {
        this.logger.info('idle_timeout');
        this._closeBoth();
      }, idleMs);
    }

    if (lifetimeMs > 0) {
      this.lifetimeTimer = setTimeout(() => {
        this.logger.info('lifetime_timeout');
        this._closeBoth();
      }, lifetimeMs);
    }
  }

  _resetIdleTimer() {
    this.lastActivity = Date.now();
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      const idleMs = this.rule.idle_timeout * 1000;
      this.idleTimer = setTimeout(() => {
        this.logger.info('idle_timeout');
        this._closeBoth();
      }, idleMs);
    }
  }

  _closeBoth() {
    if (this.closed) return;
    this.closed = true;

    this._clearTimers();

    if (this.client && !this.client.destroyed) {
      try {
        this.client.destroy();
      } catch (e) {}
    }

    if (this.outbound && !this.outbound.destroyed) {
      try {
        this.outbound.destroy();
      } catch (e) {}
    }

    this.stats.decConnectionsActive();
    this.logger.debug('connection_closed', {
      bytes_in: this.bytesIn,
      bytes_out: this.bytesOut,
      duration_ms: Date.now() - this.createdAt
    });

    if (this.onClose) {
      this.onClose(this);
    }
  }

  _clearTimers() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.lifetimeTimer) {
      clearTimeout(this.lifetimeTimer);
      this.lifetimeTimer = null;
    }
  }

  close() {
    this._closeBoth();
  }

  get isClosed() {
    return this.closed;
  }
}

module.exports = ForwardConnection;
