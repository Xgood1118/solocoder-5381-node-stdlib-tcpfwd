#!/usr/bin/env node
'use strict';

const createLogger = require('../lib/logger');
const { parseArgs, loadConfigFile, argsToRule, DEFAULT_CONFIG } = require('../lib/config');
const RuleManager = require('../lib/rule-manager');
const AdminServer = require('../lib/admin-server');
const { formatBytes } = require('../lib/utils');

const logger = createLogger();

function printHelp() {
  console.log(`
tcpfwd - TCP Port Forwarding Tool

Usage:
  tcpfwd --listen <port> --target <host:port>
  tcpfwd --config <rules.json>
  tcpfwd --list --admin <addr>
  tcpfwd --help

Options:
  --listen <port>          Local port to listen on (or host:port)
  --target <host:port>     Target address to forward to
  --config <file>          JSON config file with multiple rules
  --list                   Show active connections and stats
  --admin <addr>           Admin HTTP server address (default: 127.0.0.1:9090)
  --help, -h               Show this help message

Environment Variables:
  LOG_LEVEL                Log level: debug, info, warn, error (default: info)
`);
}

function checkUlimit() {
  if (process.platform !== 'win32') {
    try {
      const { execSync } = require('child_process');
      const result = execSync('ulimit -n', { encoding: 'utf8' }).trim();
      const limit = parseInt(result, 10);
      if (limit < 1024) {
        process.stderr.write(
          JSON.stringify({
            timestamp: new Date().toISOString(),
            level: 'warn',
            event: 'low_ulimit_warning',
            current_limit: limit,
            message: 'File descriptor limit is low. Consider increasing with "ulimit -n 65535" for high concurrency.'
          }) + '\n'
        );
      }
    } catch (e) {
    }
  }
}

async function runListCommand(adminAddr) {
  const http = require('http');
  const addr = adminAddr || DEFAULT_CONFIG.admin_addr;

  return new Promise((resolve, reject) => {
    const { host, port } = (() => {
      const lastColon = addr.lastIndexOf(':');
      return { host: addr.slice(0, lastColon), port: parseInt(addr.slice(lastColon + 1), 10) };
    })();

    const req = http.get(`http://${host}:${port}/stats`, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const result = JSON.parse(data);
          printStatsTable(result.rules);
          resolve();
        } catch (e) {
          reject(new Error('Failed to parse stats response'));
        }
      });
    });

    req.on('error', (err) => {
      reject(new Error(`Cannot connect to admin server at ${addr}: ${err.message}`));
    });

    req.setTimeout(3000, () => {
      req.destroy();
      reject(new Error(`Connection to admin server ${addr} timed out`));
    });
  });
}

function printStatsTable(rules) {
  console.log('\n=== TCP Forward Status ===\n');

  for (const [name, stats] of Object.entries(rules)) {
    console.log(`Rule: ${name}`);
    console.log(`  Active Connections:  ${stats.connections_active}`);
    console.log(`  Total Connections:   ${stats.connections_total}`);
    console.log(`  Failed Connections:  ${stats.connections_failed}`);
    console.log(`  Bytes In:            ${formatBytes(stats.bytes_in)}`);
    console.log(`  Bytes Out:           ${formatBytes(stats.bytes_out)}`);
    if (stats.last_error) {
      console.log(`  Last Error:          ${stats.last_error} (at ${stats.last_error_time})`);
    }
    console.log(`  Uptime:              ${Math.floor(stats.uptime_ms / 1000)}s`);
    console.log('');
  }
}

async function main() {
  const args = parseArgs(process.argv);

  if (args.mode === 'help') {
    printHelp();
    return;
  }

  if (args.mode === 'list') {
    try {
      await runListCommand(args.admin);
    } catch (err) {
      console.error('Error:', err.message);
      console.error('\nMake sure tcpfwd is running with an admin server enabled.');
      process.exit(1);
    }
    return;
  }

  checkUlimit();

  const ruleManager = new RuleManager(logger);

  let rules = [];

  if (args.config) {
    try {
      rules = loadConfigFile(args.config);
      ruleManager.watchConfig(args.config);
    } catch (err) {
      logger.error('config_load_failed', { error: err.message, file: args.config });
      process.exit(1);
    }
  } else if (args.listen && args.target) {
    try {
      const rule = argsToRule(args.listen, args.target);
      rules = [rule];
    } catch (err) {
      logger.error('invalid_args', { error: err.message });
      process.exit(1);
    }
  } else {
    printHelp();
    process.exit(1);
  }

  await ruleManager.startWithConfig(rules);

  const adminAddr = args.admin || DEFAULT_CONFIG.admin_addr;
  const adminServer = new AdminServer(adminAddr, ruleManager, logger);

  try {
    await adminServer.start();
  } catch (err) {
    logger.error('admin_server_failed', { error: err.message, addr: adminAddr });
  }

  let shuttingDown = false;

  const handleShutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;

    logger.info('shutdown_started', { signal });

    await adminServer.stop();
    await ruleManager.stopAll(5000);

    const finalStats = ruleManager.getAllStats();
    logger.info('final_stats', { stats: finalStats });

    logger.info('shutdown_complete');
    process.exit(0);
  };

  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));

  process.on('uncaughtException', (err) => {
    logger.error('uncaught_exception', { error: err.message, stack: err.stack });
  });

  process.on('unhandledRejection', (reason) => {
    logger.error('unhandled_rejection', { reason: String(reason) });
  });

  logger.info('tcpfwd_started', {
    rules_count: rules.length,
    admin_addr: adminAddr,
    pid: process.pid
  });
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
