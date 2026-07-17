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
    else if (value === '--prepare-force') args.mode = 'prepare-force';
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

function pad(value) {
  return String(value).padStart(2, '0');
}

function hash(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function timestamp(date = new Date()) {
  const values = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
    String(date.getHours()).padStart(2, '0'),
    String(date.getMinutes()).padStart(2, '0'),
    String(date.getSeconds()).padStart(2, '0'),
  ];
  return `${values[0]}${values[1]}${values[2]}-${values[3]}${values[4]}${values[5]}`;
}

function episodeDirectory(directory, label) {
  return path.join(directory, '.history', `第${label}集`);
}

function historyFiles(directory, label, prefix) {
  const target = episodeDirectory(directory, label);
  if (!fs.existsSync(target)) return [];
  return fs.readdirSync(target, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.startsWith(prefix) && entry.name.endsWith('.md'))
    .map((entry) => path.join(target, entry.name));
}

function uniqueHistoryPath(directory, label, prefix, source, date = fs.statSync(source).mtime) {
  const digest = hash(source);
  const duplicate = historyFiles(directory, label, prefix)
    .find((file) => hash(file) === digest);
  if (duplicate) return { duplicate, target: duplicate, digest };
  const target = path.join(episodeDirectory(directory, label), `${prefix}${timestamp(date)}-${digest.slice(0, 8)}.md`);
  return { duplicate: null, target, digest };
}

function ensureHistory(directory, label) {
  fs.mkdirSync(episodeDirectory(directory, label), { recursive: true });
}

function archiveMove(directory, label, prefix, source, apply, output, seen = null) {
  const result = uniqueHistoryPath(directory, label, prefix, source);
  const key = `${label}:${prefix}:${result.digest}`;
  if (!result.duplicate && seen && seen.has(key)) {
    output.push(`DEDUP ${path.basename(source)} → ${path.relative(directory, seen.get(key))}`);
    if (apply) fs.rmSync(source);
    return seen.get(key);
  }
  if (result.duplicate) {
    output.push(`DEDUP ${path.basename(source)} → ${path.relative(directory, result.duplicate)}`);
    if (apply) fs.rmSync(source);
    return result.duplicate;
  }
  output.push(`MOVE ${path.basename(source)} → ${path.relative(directory, result.target)}`);
  if (seen) seen.set(key, result.target);
  if (apply) {
    ensureHistory(directory, label);
    fs.renameSync(source, result.target);
  }
  return result.target;
}

function backupFormal(directory, episode, output) {
  const label = pad(episode);
  const source = path.join(directory, `第${label}集.md`);
  if (!fs.existsSync(source)) throw new Error(`正式剧本不存在：${source}`);
  const result = uniqueHistoryPath(directory, label, '正式-', source, new Date());
  if (result.duplicate) {
    output.push(`SKIP 第${label}集正式剧本已有相同备份：${path.relative(directory, result.duplicate)}`);
    return result.duplicate;
  }
  ensureHistory(directory, label);
  const temporary = `${result.target}.tmp-${process.pid}`;
  fs.copyFileSync(source, temporary);
  fs.renameSync(temporary, result.target);
  output.push(`BACKUP 第${label}集正式剧本 → ${path.relative(directory, result.target)}`);
  return result.target;
}

function pruneBackups(directory, label, keepBackups, apply, output) {
  const backups = historyFiles(directory, label, '正式-')
    .map((file) => ({ file, mtime: fs.statSync(file).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime || b.file.localeCompare(a.file, 'zh-CN'));
  backups.slice(keepBackups).forEach(({ file }) => {
    output.push(`PRUNE ${path.relative(directory, file)}`);
    if (apply) fs.rmSync(file);
  });
}

function pruneDraftHistory(directory, label, apply, output) {
  historyFiles(directory, label, '草稿-').forEach((file) => {
    output.push(`PRUNE ${path.relative(directory, file)}`);
    if (apply) fs.rmSync(file);
  });
}

function removeEmptyHistoryDirectory(directory, label, apply, output) {
  const episodeHistory = episodeDirectory(directory, label);
  if (!fs.existsSync(episodeHistory) || fs.readdirSync(episodeHistory).length > 0) return;
  output.push(`RMDIR ${path.relative(directory, episodeHistory)}`);
  if (apply) fs.rmdirSync(episodeHistory);
}

function migrateLegacyBackups(directory, apply, output) {
  const labels = new Set();
  const seen = new Map();
  fs.readdirSync(directory, { withFileTypes: true }).forEach((entry) => {
    if (!entry.isFile()) return;
    const match = entry.name.match(/^第(\d{2})集\.md\.bak-.+$/u);
    if (!match) return;
    labels.add(match[1]);
    archiveMove(directory, match[1], '正式-', path.join(directory, entry.name), apply, output, seen);
  });
  return labels;
}

function archiveOrphanDrafts(directory, apply, output, onlyEpisode = null) {
  const labels = new Set();
  fs.readdirSync(directory, { withFileTypes: true }).forEach((entry) => {
    if (!entry.isFile()) return;
    const match = entry.name.match(/^\.第(\d{2})集\.draft\.md$/u);
    if (!match || (onlyEpisode !== null && Number(match[1]) !== onlyEpisode)) return;
    const formal = path.join(directory, `第${match[1]}集.md`);
    if (!fs.existsSync(formal)) return;
    const draft = path.join(directory, entry.name);
    labels.add(match[1]);
    if (hash(draft) === hash(formal)) {
      output.push(`DROP ${entry.name}（与正式剧本内容相同）`);
      if (apply) fs.rmSync(draft);
      return;
    }
    archiveMove(directory, match[1], '草稿-', draft, apply, output);
  });
  return labels;
}

function cleanup(directory, keepBackups, apply) {
  const output = [];
  const labels = migrateLegacyBackups(directory, apply, output);
  archiveOrphanDrafts(directory, apply, output).forEach((label) => labels.add(label));
  const history = path.join(directory, '.history');
  if (fs.existsSync(history)) {
    fs.readdirSync(history, { withFileTypes: true }).forEach((entry) => {
      const match = entry.isDirectory() && entry.name.match(/^第(\d{2})集$/u);
      if (match) labels.add(match[1]);
    });
  }
  labels.forEach((label) => {
    pruneBackups(directory, label, keepBackups, apply, output);
    pruneDraftHistory(directory, label, apply, output);
    removeEmptyHistoryDirectory(directory, label, apply, output);
  });
  if (output.length === 0) output.push('CLEAN 当前目录无需整理');
  return output;
}

function prepareForce(directory, episode, keepBackups) {
  const output = [];
  const label = pad(episode);
  backupFormal(directory, episode, output);
  archiveOrphanDrafts(directory, true, output, episode);
  pruneBackups(directory, label, keepBackups, true, output);
  return output;
}

function finalizeEpisode(directory, episode, keepBackups) {
  const output = [];
  const label = pad(episode);
  pruneBackups(directory, label, keepBackups, true, output);
  pruneDraftHistory(directory, label, true, output);
  removeEmptyHistoryDirectory(directory, label, true, output);
  if (output.length === 0) output.push(`CLEAN 第${label}集无历史文件需要整理`);
  return output;
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log([
        '用法：',
        '  node manage-script-files.js --directory <剧本目录> --prepare-force --episode N [--keep-backups 2]',
        '  node manage-script-files.js --directory <剧本目录> --backup-formal --episode N [--keep-backups 2]',
        '  node manage-script-files.js --directory <剧本目录> --finalize-episode --episode N [--keep-backups 1]',
        '  node manage-script-files.js --directory <剧本目录> --cleanup [--dry-run|--apply] [--keep-backups 2]',
      ].join('\n'));
      return;
    }
    if (!args.directory || !args.mode) throw new Error('缺少 --directory 或操作模式');
    if (!Number.isInteger(args.keepBackups) || args.keepBackups < 1) throw new Error('--keep-backups 必须是大于0的整数');
    const directory = path.resolve(args.directory);
    if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) throw new Error(`剧本目录不存在：${directory}`);
    if (args.mode === 'prepare-force' || args.mode === 'backup-formal' || args.mode === 'finalize-episode') {
      if (!Number.isInteger(args.episode) || args.episode < 1) throw new Error(`${args.mode} 必须提供有效 --episode`);
      if (args.mode === 'backup-formal') {
        const output = [];
        backupFormal(directory, args.episode, output);
        pruneBackups(directory, pad(args.episode), args.keepBackups, true, output);
        output.forEach((line) => console.log(line));
        return;
      }
      if (args.mode === 'finalize-episode') {
        finalizeEpisode(directory, args.episode, args.keepBackups).forEach((line) => console.log(line));
        return;
      }
      prepareForce(directory, args.episode, args.keepBackups).forEach((line) => console.log(line));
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
