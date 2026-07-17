#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const args = { directory: '', episode: null, mode: '', apply: false, keepBackups: 2 };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--directory') args.directory = argv[++i] || '';
    else if (value === '--episode') args.episode = Number(argv[++i]);
    else if (value === '--backup-formal') args.mode = 'backup-formal';
    else if (value === '--finalize-episode') args.mode = 'finalize-episode';
    else if (value === '--cleanup') args.mode = 'cleanup';
    else if (value === '--apply') args.apply = true;
    else if (value === '--dry-run') args.apply = false;
    else if (value === '--keep-backups') args.keepBackups = Number(argv[++i]);
    else if (value === '--help' || value === '-h') args.help = true;
    else throw new Error(`未知参数：${value}`);
  }
  return args;
}

function pad(value) { return String(value).padStart(2, '0'); }
function hash(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function historyDir(directory, label) { return path.join(directory, '.history', `第${label}集`); }

function historyFiles(directory, label, prefix) {
  const target = historyDir(directory, label);
  if (!fs.existsSync(target)) return [];
  return fs.readdirSync(target, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.startsWith(prefix) && entry.name.endsWith('.txt'))
    .map((entry) => path.join(target, entry.name));
}

function stamp() { return new Date().toISOString().replace(/[-:T.Z]/gu, '').slice(0, 14); }

function backupFormal(directory, episode, output) {
  const label = pad(episode);
  const formal = path.join(directory, `第${label}集.txt`);
  if (!fs.existsSync(formal)) throw new Error(`正式分镜不存在：${formal}`);
  const digest = hash(formal);
  const duplicate = historyFiles(directory, label, '正式-').find((file) => hash(file) === digest);
  if (duplicate) {
    output.push(`SKIP 第${label}集正式分镜已有相同备份：${path.relative(directory, duplicate)}`);
    return;
  }
  fs.mkdirSync(historyDir(directory, label), { recursive: true });
  const target = path.join(historyDir(directory, label), `正式-${stamp()}-${digest.slice(0, 8)}.txt`);
  const temporary = `${target}.tmp-${process.pid}`;
  fs.copyFileSync(formal, temporary);
  fs.renameSync(temporary, target);
  output.push(`BACKUP 第${label}集正式分镜 → ${path.relative(directory, target)}`);
}

function prune(directory, label, keepBackups, apply, output) {
  const backups = historyFiles(directory, label, '正式-')
    .map((file) => ({ file, mtime: fs.statSync(file).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime || b.file.localeCompare(a.file, 'zh-CN'));
  backups.slice(keepBackups).forEach(({ file }) => {
    output.push(`PRUNE ${path.relative(directory, file)}`);
    if (apply) fs.rmSync(file, { force: true });
  });
  historyFiles(directory, label, '草稿-').forEach((file) => {
    output.push(`PRUNE ${path.relative(directory, file)}`);
    if (apply) fs.rmSync(file, { force: true });
  });
}

function archiveOrphanDrafts(directory, apply, output) {
  fs.readdirSync(directory, { withFileTypes: true }).forEach((entry) => {
    const match = entry.isFile() && entry.name.match(/^\.第(\d{2})集\.draft\.txt$/u);
    if (!match) return;
    const formal = path.join(directory, `第${match[1]}集.txt`);
    if (!fs.existsSync(formal)) return;
    const draft = path.join(directory, entry.name);
    if (hash(draft) === hash(formal)) {
      output.push(`DROP ${entry.name}（与正式分镜内容相同）`);
      if (apply) fs.rmSync(draft, { force: true });
    }
  });
}

function labelsWithHistory(directory) {
  const labels = new Set();
  const root = path.join(directory, '.history');
  if (fs.existsSync(root)) fs.readdirSync(root, { withFileTypes: true }).forEach((entry) => {
    const match = entry.isDirectory() && entry.name.match(/^第(\d{2})集$/u);
    if (match) labels.add(match[1]);
  });
  return labels;
}

function cleanup(directory, keepBackups, apply) {
  const output = [];
  archiveOrphanDrafts(directory, apply, output);
  labelsWithHistory(directory).forEach((label) => prune(directory, label, keepBackups, apply, output));
  if (output.length === 0) output.push('CLEAN 当前目录无需整理');
  return output;
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log('用法：node manage-storyboard-files.js --directory <分镜稿目录> <--backup-formal|--finalize-episode|--cleanup> [--episode N] [--keep-backups 1] [--apply|--dry-run]');
      return;
    }
    if (!args.directory || !args.mode) throw new Error('缺少 --directory 或操作模式');
    if (!Number.isInteger(args.keepBackups) || args.keepBackups < 1) throw new Error('--keep-backups 必须是正整数');
    const directory = path.resolve(args.directory);
    if (!fs.existsSync(directory)) throw new Error(`分镜目录不存在：${directory}`);
    if (args.mode === 'backup-formal') {
      if (!Number.isInteger(args.episode) || args.episode < 1) throw new Error('缺少有效 --episode');
      const output = [];
      backupFormal(directory, args.episode, output);
      prune(directory, pad(args.episode), args.keepBackups, true, output);
      output.forEach((line) => console.log(line));
    } else if (args.mode === 'finalize-episode') {
      if (!Number.isInteger(args.episode) || args.episode < 1) throw new Error('缺少有效 --episode');
      const output = [];
      prune(directory, pad(args.episode), args.keepBackups, true, output);
      (output.length ? output : [`CLEAN 第${pad(args.episode)}集无历史文件需要整理`]).forEach((line) => console.log(line));
    } else {
      console.log(args.apply ? 'MODE APPLY' : 'MODE DRY-RUN');
      cleanup(directory, args.keepBackups, args.apply).forEach((line) => console.log(line));
    }
  } catch (error) {
    console.error(`ERROR ${error.message}`);
    process.exit(1);
  }
}

main();
