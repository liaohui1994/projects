#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

function parseArgs(argv) {
  const out = { directory: null, episode: null, mode: null, note: '', checkerSha: '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--directory') out.directory = argv[++i];
    else if (argv[i] === '--episode') out.episode = Number(argv[++i]);
    else if (argv[i] === '--finalize') out.mode = 'finalize';
    else if (argv[i] === '--normalize-legacy') out.mode = 'normalize';
    else if (argv[i] === '--note') out.note = argv[++i] || '';
    else if (argv[i] === '--checker-sha') out.checkerSha = argv[++i] || '';
    else if (argv[i] === '--help' || argv[i] === '-h') out.help = true;
    else throw new Error(`未知参数：${argv[i]}`);
  }
  return out;
}

function read(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, '');
}

function hash(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function atomicWrite(file, content) {
  const temp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temp, content, 'utf8');
  fs.renameSync(temp, file);
}

function findRoot(start) {
  let current = path.resolve(start);
  while (true) {
    if (fs.existsSync(path.join(current, '剧本规范.md'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function setField(lines, name, value) {
  const re = new RegExp(`^- ${name}：`);
  const matches = [];
  lines.forEach((line, index) => { if (re.test(line.trim())) matches.push(index); });
  if (matches.length > 1) throw new Error(`${name}字段重复`);
  const row = `- ${name}：${value}`;
  if (matches.length === 1) lines[matches[0]] = row;
  else lines.unshift(row);
}

function normalizeLegacy(progressText, stateText) {
  const notes = new Map();
  const progress = progressText.split(/\r?\n/u).map((line) => {
    const match = line.trim().match(/^第(\d{2})集[：:]\s*(待写|已完成|跳过|阻塞)(?:（(.+)）)?$/u);
    if (!match) return line;
    if (match[3]) notes.set(Number(match[1]), match[3]);
    return `第${match[1]}集：${match[2]}`;
  }).join('\n');

  const stateLines = stateText.split(/\r?\n/u);
  const starts = [];
  stateLines.forEach((line, index) => {
    const match = line.trim().match(/^### 第(\d{2})集审核$/u);
    if (match) starts.push({ episode: Number(match[1]), index });
  });
  for (let i = starts.length - 1; i >= 0; i -= 1) {
    const start = starts[i].index;
    const end = i + 1 < starts.length ? starts[i + 1].index : stateLines.length;
    const block = stateLines.slice(start + 1, end);
    let checkerNote = '';
    block.forEach((line, index) => {
      const match = line.trim().match(/^- Checker：PASS（(.+)）$/u);
      if (match) { block[index] = '- Checker：PASS'; checkerNote = match[1]; }
    });
    const combined = [checkerNote, notes.get(starts[i].episode)].filter(Boolean).filter((item, index, all) => all.indexOf(item) === index).join('；');
    if (combined) setField(block, '复检说明', combined);
    stateLines.splice(start + 1, end - start - 1, ...block);
  }
  return { progress, state: stateLines.join('\n') };
}

function auditRange(lines, episode) {
  const heading = `### 第${pad(episode)}集审核`;
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start < 0) throw new Error(`缺少${heading}`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^### 第\d{2}集审核$/u.test(lines[i].trim())) { end = i; break; }
  }
  return { start, end };
}

function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); }
  catch (error) { console.error(`ERROR ${error.message}`); process.exit(2); }
  if (args.help) {
    console.log('用法：node update-script-state.js --directory <剧本目录> --normalize-legacy（--finalize 仅供 publish-script.js 内部调用）');
    process.exit(0);
  }
  if (!args.directory || !args.mode) { console.error('ERROR 缺少 --directory 或操作模式'); process.exit(2); }

  const directory = path.resolve(args.directory);
  const progressFile = path.join(directory, '00_剧本进度.txt');
  const stateFile = path.join(directory, '00_剧本状态.md');
  if (!fs.existsSync(progressFile) || !fs.existsSync(stateFile)) { console.error('ERROR 缺少进度或状态文件'); process.exit(1); }
  const originalProgress = read(progressFile);
  const originalState = read(stateFile);

  try {
    if (args.mode === 'normalize') {
      const normalized = normalizeLegacy(originalProgress, originalState);
      atomicWrite(progressFile, normalized.progress);
      atomicWrite(stateFile, normalized.state);
      console.log('PASS 已规范化旧版进度与Checker说明字段');
      return;
    }

    if (process.env.STORY_SCRIPT_PUBLISH_TRANSACTION !== '1') {
      throw new Error('--finalize 仅供 publish-script.js 的发布事务内部调用');
    }

    if (!Number.isInteger(args.episode) || args.episode < 1) throw new Error('--finalize 必须提供有效 --episode');
    const label = pad(args.episode);
    const scriptFile = path.join(directory, `第${label}集.md`);
    const bodyFile = path.join(path.dirname(directory), '正文', `第${label}集.md`);
    const root = findRoot(directory);
    const specFile = root && path.join(root, '剧本规范.md');
    const checkerFile = root && path.join(root, '.claude', 'agents', 'script-checker.md');
    for (const file of [scriptFile, bodyFile, specFile, checkerFile]) if (!file || !fs.existsSync(file)) throw new Error(`锁定所需文件不存在：${file || '项目根'}`);
    if (!/^[a-fA-F0-9]{64}$/u.test(args.checkerSha) || args.checkerSha.toLowerCase() !== hash(scriptFile)) throw new Error('Checker审查对象SHA256与当前正式剧本不一致');

    const validator = path.join(__dirname, 'validate-script.js');
    const checked = spawnSync(process.execPath, [validator, '--content-only', scriptFile], { encoding: 'utf8' });
    if (checked.status !== 0) throw new Error(`剧本内容校验未通过\n${checked.stdout}${checked.stderr}`);

    const progressLines = originalProgress.split(/\r?\n/u);
    const progressRe = new RegExp(`^第${label}集[：:]`);
    const progressIndexes = [];
    progressLines.forEach((line, index) => { if (progressRe.test(line.trim())) progressIndexes.push(index); });
    if (progressIndexes.length > 1) throw new Error(`第${label}集进度重复`);
    if (progressIndexes.length === 1) progressLines[progressIndexes[0]] = `第${label}集：已完成`;
    else progressLines.push(`第${label}集：已完成`);

    const stateLines = originalState.split(/\r?\n/u);
    const range = auditRange(stateLines, args.episode);
    const block = stateLines.slice(range.start + 1, range.end);
    setField(block, 'Checker', 'PASS');
    const sceneTotal = (read(scriptFile).match(/^【场景\d+】（约15秒）$/gmu) || []).length;
    setField(block, '场景数', String(sceneTotal));
    setField(block, '预计总时长', `${sceneTotal * 15}秒`);
    if (args.note) setField(block, '复检说明', args.note);
    const readableBlock = block.filter((line) => !/^- (?:锁定版本|正文SHA256|剧本SHA256|规范SHA256|Checker规则SHA256)：/u.test(line.trim()));
    stateLines.splice(range.start + 1, range.end - range.start - 1, ...readableBlock);

    atomicWrite(progressFile, progressLines.join('\n'));
    atomicWrite(stateFile, stateLines.join('\n'));
    const locked = spawnSync(process.execPath, [validator, '--lock-only', '--episode', String(args.episode), directory], { encoding: 'utf8' });
    if (locked.status !== 0) throw new Error(`锁定校验失败\n${locked.stdout}${locked.stderr}`);
    console.log(`PASS 第${label}集状态已原子更新并锁定`);
  } catch (error) {
    atomicWrite(progressFile, originalProgress);
    atomicWrite(stateFile, originalState);
    console.error(`ERROR ${error.message}`);
    process.exit(1);
  }
}

main();
