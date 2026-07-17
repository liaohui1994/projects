#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

function usage() {
  console.log('用法：node init-script-project.js --book <书目目录>');
}

function parseArgs(argv) {
  let book = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--book') book = argv[++i] || null;
    else if (argv[i] === '--help' || argv[i] === '-h') return { help: true };
    else throw new Error(`未知参数：${argv[i]}`);
  }
  return { book };
}

function atomicCreate(file, content) {
  if (fs.existsSync(file)) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(temporary, content, { encoding: 'utf8', flag: 'wx' });
    if (fs.existsSync(file)) return false;
    fs.renameSync(temporary, file);
    return true;
  } finally {
    if (fs.existsSync(temporary)) fs.rmSync(temporary);
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { usage(); return; }
  if (!args.book) { usage(); process.exitCode = 2; return; }

  const book = path.resolve(args.book);
  const prose = path.join(book, '正文');
  if (!fs.existsSync(prose) || !fs.statSync(prose).isDirectory()) throw new Error(`正文目录不存在：${prose}`);
  const episodes = fs.readdirSync(prose)
    .map((name) => name.match(/^第(\d+)集\.md$/u))
    .filter(Boolean)
    .map((match) => Number(match[1]))
    .filter((number) => Number.isInteger(number) && number > 0)
    .sort((left, right) => left - right);
  if (episodes.length === 0) throw new Error(`正文目录中没有第XX集.md：${prose}`);

  const directory = path.join(book, '剧本');
  const progress = path.join(directory, '00_剧本进度.txt');
  const state = path.join(directory, '00_剧本状态.md');
  const runLog = path.join(directory, '00_剧本运行日志.md');
  const progressContent = ['# 剧本进度', '', ...episodes.map((episode) => `第${String(episode).padStart(2, '0')}集：待写`), ''].join('\n');
  const stateContent = ['# 剧本状态', '', '## 分集审核与结尾衔接', ''].join('\n');
  const runLogContent = ['# 剧本运行日志', '', '> 记录草稿、检查、返修、发布和阻塞等过程状态；最终完成状态以 00_剧本进度.txt 和 00_剧本状态.md 为准。', ''].join('\n');
  const created = [];
  if (atomicCreate(progress, progressContent)) created.push(path.basename(progress));
  if (atomicCreate(state, stateContent)) created.push(path.basename(state));
  if (atomicCreate(runLog, runLogContent)) created.push(path.basename(runLog));
  console.log(created.length > 0 ? `PASS 已创建：${created.join('、')}` : 'PASS 状态文件已存在，未修改');
}

try {
  main();
} catch (error) {
  console.error(`ERROR ${error.message}`);
  process.exitCode = 1;
}
