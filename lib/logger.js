'use strict';

const LEVELS = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3
};

const LOG_LEVEL = (process.env.LOG_LEVEL || 'info').toLowerCase();

function formatTimestamp(date) {
  return date.toISOString();
}

function createLogger(meta = {}) {
  function log(level, event, data = {}) {
    if (LEVELS[level] < LEVELS[LOG_LEVEL]) return;

    const entry = {
      timestamp: formatTimestamp(new Date()),
      level,
      event,
      ...meta,
      ...data
    };

    const line = JSON.stringify(entry);

    if (level === 'error' || level === 'warn') {
      process.stderr.write(line + '\n');
    } else {
      process.stdout.write(line + '\n');
    }
  }

  return {
    debug: (event, data) => log('debug', event, data),
    info: (event, data) => log('info', event, data),
    warn: (event, data) => log('warn', event, data),
    error: (event, data) => log('error', event, data),
    child: (extraMeta) => createLogger({ ...meta, ...extraMeta })
  };
}

module.exports = createLogger;
