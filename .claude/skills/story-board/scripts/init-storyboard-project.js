#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

function usage() {
  console.error('用法：node init-storyboard-project.js --book <书目目录>');
}

function parseArgs(argv) {
  const args = { book: '' };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--book') args.book = argv[++index] || '';
    else if (argv[index] === '--help' || argv[index] === '-h') args.help = true;
    else throw new Error(`未知参数：${argv[index]}`);
  }
  return args;
}

function pad(episode) {
  return String(episode).padStart(2, '0');
}

function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, content, 'utf8');
  fs.renameSync(temporary, file);
}

function listEpisodes(book) {
  const episodes = new Set();
  const sourceDir = path.join(book, '正文');
  if (fs.existsSync(sourceDir)) {
    fs.readdirSync(sourceDir)
      .map((name) => name.match(/^第(\d+)集\.md$/u))
      .filter(Boolean)
      .forEach((match) => episodes.add(Number(match[1])));
  }
  const scriptDir = path.join(book, '剧本');
  if (fs.existsSync(scriptDir)) {
    fs.readdirSync(scriptDir)
      .map((name) => name.match(/^第(\d+)集\.md$/u))
      .filter(Boolean)
      .forEach((match) => episodes.add(Number(match[1])));
  }
  return [...episodes].filter((episode) => Number.isInteger(episode) && episode > 0).sort((a, b) => a - b);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { usage(); return; }
  if (!args.book) throw new Error('缺少 --book');
  const book = path.resolve(args.book);
  if (!fs.existsSync(book) || !fs.statSync(book).isDirectory()) throw new Error(`书目目录不存在：${book}`);

  const storyboardDir = path.join(book, '分镜稿');
  fs.mkdirSync(storyboardDir, { recursive: true });

  const progress = path.join(storyboardDir, '00_分镜进度.txt');
  if (!fs.existsSync(progress)) {
    const rows = ['# 分镜进度', ''];
    listEpisodes(book).forEach((episode) => rows.push(`第${pad(episode)}集：待写`));
    rows.push('');
    atomicWrite(progress, rows.join('\n'));
  }

  const state = path.join(storyboardDir, '00_分镜状态.md');
  if (!fs.existsSync(state)) {
    atomicWrite(state, [
      '# 分镜状态',
      '',
      '## 全局视觉锚点',
      '',
      '## 分集审核与结尾衔接',
      '',
    ].join('\n'));
  }

  const runLog = path.join(storyboardDir, '00_分镜运行日志.md');
  if (!fs.existsSync(runLog)) {
    atomicWrite(runLog, [
      '# 分镜运行日志',
      '',
      '> 记录草稿、检查、返修、发布、阻塞和修复动作；最终完成状态以 00_分镜进度.txt、00_分镜状态.md、00_分镜完成总结.md 和 manifest 为准。',
      '',
    ].join('\n'));
  }

  console.log(`PASS 初始化完成：${storyboardDir}`);
}

try {
  main();
} catch (error) {
  console.error(`ERROR ${error.message}`);
  process.exitCode = 1;
}
