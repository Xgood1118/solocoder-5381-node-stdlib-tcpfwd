'use strict';

const ForwardRule = require('./forward-rule');
const { StatsManager } = require('./stats');
const { ConfigWatcher } = require('./config');

class RuleManager {
  constructor(logger) {
    this.rules = new Map();
    this.stats = new StatsManager();
    this.logger = logger;
    this.configWatcher = null;
    this.configPath = null;
  }

  getRule(name) {
    return this.rules.get(name);
  }

  getRules() {
    return Array.from(this.rules.values());
  }

  getAllStats() {
    const result = {};
    for (const rule of this.rules.values()) {
      result[rule.name] = rule.stats.toJSON();
    }
    return result;
  }

  addRule(config) {
    if (this.rules.has(config.name)) {
      throw new Error(`Rule "${config.name}" already exists`);
    }

    const ruleStats = this.stats.getRuleStats(config.name);
    const rule = new ForwardRule(config, ruleStats, this.logger);
    this.rules.set(config.name, rule);

    if (config.enabled) {
      rule.start().catch(err => {
        this.logger.error('rule_start_failed', { rule_name: config.name, error: err.message });
      });
    }

    return rule;
  }

  removeRule(name, gracePeriod = 5000) {
    const rule = this.rules.get(name);
    if (!rule) return;

    rule.stop(gracePeriod).then(() => {
      this.rules.delete(name);
    });
  }

  async applyConfig(rules) {
    const newNames = new Set(rules.map(r => r.name));

    for (const existingName of this.rules.keys()) {
      if (!newNames.has(existingName)) {
        this.removeRule(existingName);
      }
    }

    for (const ruleConfig of rules) {
      if (this.rules.has(ruleConfig.name)) {
        const existingRule = this.rules.get(ruleConfig.name);
        existingRule.updateConfig(ruleConfig).catch(err => {
          this.logger.error('failed_to_update_rule', { rule_name: ruleConfig.name, error: err.message });
        });
      } else {
        try {
          this.addRule(ruleConfig);
        } catch (err) {
          this.logger.error('failed_to_add_rule', { rule_name: ruleConfig.name, error: err.message });
        }
      }
    }
  }

  async startWithConfig(rules) {
    for (const ruleConfig of rules) {
      try {
        this.addRule(ruleConfig);
      } catch (err) {
        this.logger.error('failed_to_start_rule', { rule_name: ruleConfig.name, error: err.message });
      }
    }
  }

  watchConfig(configPath) {
    this.configPath = configPath;
    this.configWatcher = new ConfigWatcher(configPath, (err, newRules) => {
      if (err) {
        this.logger.error('config_reload_failed', { error: err.message });
        return;
      }
      this.logger.info('config_reloaded', { rules_count: newRules.length });
      this.applyConfig(newRules);
    });
    this.configWatcher.start();
  }

  async stopAll(gracePeriod = 5000) {
    if (this.configWatcher) {
      this.configWatcher.stop();
      this.configWatcher = null;
    }

    const stops = [];
    for (const rule of this.rules.values()) {
      stops.push(rule.stop(gracePeriod));
    }

    await Promise.all(stops);
  }
}

module.exports = RuleManager;
