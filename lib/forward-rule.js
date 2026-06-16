'use strict';

const net = require('net');
const { parseAddr } = require('./utils');
const ForwardConnection = require('./forward-connection');
const { RuleStats } = require('./stats');

class ForwardRule {
  constructor(ruleConfig, stats, logger) {
    this.config = ruleConfig;
    this.name = ruleConfig.name;
    this.stats = stats;
    this.logger = logger.child({ rule_name: this.name });

    this.server = null;
    this.connections = new Map();
    this.connQueue = [];
    this.enabled = ruleConfig.enabled;

    this._closing = false;
  }

  get isListening() {
    return this.server !== null && this.server.listening;
  }

  get activeConnections() {
    return this.connections.size;
  }

  async start() {
    if (!this.enabled || this.server) return;

    const { host, port } = parseAddr(this.config.listen_addr);

    return new Promise((resolve, reject) => {
      this.server = net.createServer({ pauseOnConnect: true, allowHalfOpen: true });

      this.server.on('connection', (socket) => {
        this._handleConnection(socket);
      });

      this.server.on('error', (err) => {
        this.logger.error('server_error', { error: err.message, listen_addr: this.config.listen_addr });
        this.stats.setLastError(err);
        if (!this.server.listening) {
          reject(err);
        }
      });

      this.server.listen(port, host, () => {
        this.logger.info('server_listening', { listen_addr: this.config.listen_addr, target_addr: this.config.target_addr });
        resolve();
      });
    });
  }

  _handleConnection(clientSocket) {
    if (this._closing) {
      clientSocket.destroy();
      return;
    }

    const remoteAddr = clientSocket.remoteAddress + ':' + clientSocket.remotePort;
    this.logger.debug('new_connection', { client_addr: remoteAddr });

    this.stats.incConnectionsTotal();

    if (this.activeConnections >= this.config.max_connections) {
      if (this.config.reject_immediately) {
        this.logger.warn('connection_rejected_full', { client_addr: remoteAddr });
        this.stats.incConnectionsFailed();
        clientSocket.destroy();
        return;
      }

      this._enqueueConnection(clientSocket);
      return;
    }

    this._createForwardConnection(clientSocket);
  }

  _enqueueConnection(clientSocket) {
    const queueTimeout = this.config.queue_timeout * 1000;
    const queueItem = {
      socket: clientSocket,
      timer: setTimeout(() => {
        this.logger.warn('queue_timeout', { queue_size: this.connQueue.length });
        this._removeFromQueue(clientSocket);
        this.stats.incConnectionsFailed();
        clientSocket.destroy();
      }, queueTimeout),
      queuedAt: Date.now()
    };

    this.connQueue.push(queueItem);
    this.logger.debug('connection_queued', { queue_size: this.connQueue.length });
  }

  _removeFromQueue(socket) {
    const idx = this.connQueue.findIndex(item => item.socket === socket);
    if (idx !== -1) {
      const item = this.connQueue[idx];
      clearTimeout(item.timer);
      this.connQueue.splice(idx, 1);
    }
  }

  _processNextQueued() {
    if (this.connQueue.length === 0) return;
    if (this.activeConnections >= this.config.max_connections) return;

    const item = this.connQueue.shift();
    clearTimeout(item.timer);

    if (!item.socket.destroyed) {
      this._createForwardConnection(item.socket);
    }
  }

  _createForwardConnection(clientSocket) {
    const conn = new ForwardConnection(clientSocket, this.config, this.stats, this.logger);
    this.connections.set(conn.id, conn);
    this.stats.incConnectionsActive();

    conn.onClose = () => {
      this.connections.delete(conn.id);
      this._processNextQueued();
    };
  }

  async stop(gracePeriod = 5000) {
    if (this._closing) return;
    this._closing = true;

    this.logger.info('stopping_rule');

    if (this.server) {
      this.server.close(() => {
        this.logger.debug('server_closed');
      });
      this.server = null;
    }

    for (const item of this.connQueue) {
      clearTimeout(item.timer);
      item.socket.destroy();
    }
    this.connQueue = [];

    if (gracePeriod > 0 && this.connections.size > 0) {
      this.logger.info('graceful_shutdown', { active_connections: this.connections.size, grace_period_ms: gracePeriod });

      await new Promise(resolve => {
        const timeout = setTimeout(() => {
          this.logger.warn('grace_period_exceeded', { remaining: this.connections.size });
          resolve();
        }, gracePeriod);

        const checkInterval = setInterval(() => {
          if (this.connections.size === 0) {
            clearTimeout(timeout);
            clearInterval(checkInterval);
            resolve();
          }
        }, 100);
      });
    }

    for (const conn of this.connections.values()) {
      conn.close();
    }
    this.connections.clear();

    this.logger.info('rule_stopped');
    this._closing = false;
  }

  async updateConfig(newConfig) {
    const oldEnabled = this.config.enabled;
    const oldListenAddr = this.config.listen_addr;
    const listenAddrChanged = oldListenAddr !== newConfig.listen_addr;

    this.config = newConfig;

    if (!newConfig.enabled) {
      if (oldEnabled) {
        await this.stop(5000).catch(err => {
          this.logger.error('failed_to_stop_rule', { error: err.message });
        });
      }
      return;
    }

    if (listenAddrChanged) {
      this.logger.info('listen_addr_changed', { old: oldListenAddr, new: newConfig.listen_addr });
      if (this.server) {
        await this.stop(0).catch(() => {});
      }
      await this.start().catch(err => {
        this.logger.error('failed_to_start_rule', { error: err.message });
      });
      return;
    }

    if (!oldEnabled) {
      await this.start().catch(err => {
        this.logger.error('failed_to_start_rule', { error: err.message });
      });
    }
  }

  toJSON() {
    return {
      name: this.name,
      listen_addr: this.config.listen_addr,
      target_addr: this.config.target_addr,
      enabled: this.config.enabled,
      listening: this.isListening,
      active_connections: this.activeConnections,
      queued_connections: this.connQueue.length,
      max_connections: this.config.max_connections,
      stats: this.stats.toJSON()
    };
  }

  async checkTargetReachable() {
    const { host, port } = parseAddr(this.config.target_addr);
    return new Promise((resolve) => {
      const socket = net.createConnection({ host, port }, () => {
        socket.end();
        resolve(true);
      });

      socket.once('error', () => {
        socket.destroy();
        resolve(false);
      });

      socket.setTimeout(3000, () => {
        socket.destroy();
        resolve(false);
      });
    });
  }
}

module.exports = ForwardRule;
