#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const args = { root: '' };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--root') args.root = argv[++index] || '';
    else if (value === '--help' || value === '-h') args.help = true;
    else throw new Error(`未知参数：${value}`);
  }
  return args;
}

function findRoot(start) {
  let current = path.resolve(start || process.cwd());
  while (true) {
    if (fs.existsSync(path.join(current, '.claude', 'skills', 'story-board', 'SKILL.md')) || fs.existsSync(path.join(current, '分镜规范.md'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return '';
    current = parent;
  }
}

function readSettings(file) {
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  } catch (error) {
    throw new Error(`Claude settings JSON不可读：${error.message}`);
  }
}

function ensureHook(entries, matcher, command) {
  let entry = entries.find((item) => String(item?.matcher || '') === matcher);
  if (!entry) {
    entry = { matcher, hooks: [] };
    entries.push(entry);
  }
  if (!Array.isArray(entry.hooks)) entry.hooks = [];
  if (!entry.hooks.some((hook) => String(hook?.command || '').includes('guard-formal-artifacts.js'))) {
    entry.hooks.push({ type: 'command', command, timeout: 10 });
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法：node install-claude-hook.js [--root 项目根目录]');
    return;
  }
  const root = findRoot(args.root);
  if (!root) throw new Error('找不到包含分镜规范或story-board Skill的项目根目录');
  const guardSource = path.join(root, '.claude', 'skills', 'story-board', 'scripts', 'guard-formal-artifacts.js');
  if (!fs.existsSync(guardSource)) throw new Error(`门禁脚本不存在：${guardSource}`);
  const guard = path.join(root, '.claude', 'hooks', 'guard-formal-artifacts.js');
  fs.mkdirSync(path.dirname(guard), { recursive: true });
  if (!fs.existsSync(guard) || fs.readFileSync(guard, 'utf8') !== fs.readFileSync(guardSource, 'utf8')) {
    fs.copyFileSync(guardSource, guard);
  }

  const settingsFile = path.join(root, '.claude', 'settings.json');
  const settings = readSettings(settingsFile);
  if (!settings.hooks || typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)) settings.hooks = {};
  if (!Array.isArray(settings.hooks.PreToolUse)) settings.hooks.PreToolUse = [];
  const command = 'node "$CLAUDE_PROJECT_DIR"/.claude/hooks/guard-formal-artifacts.js';
  ensureHook(settings.hooks.PreToolUse, 'Bash', command);
  ensureHook(settings.hooks.PreToolUse, 'Write|Edit|MultiEdit', command);

  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  console.log(`PASS 已注册Claude Code正式稿门禁：${settingsFile}`);
  console.log('NEXT 新开Claude Code会话后再执行story-board批量任务');
}

try {
  main();
} catch (error) {
  console.error(`ERROR ${error.message}`);
  process.exit(1);
}
