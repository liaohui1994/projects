#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const args = { directory: '', compactState: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--directory') args.directory = argv[++i] || '';
    else if (argv[i] === '--compact-state') args.compactState = true;
    else if (argv[i] === '--help' || argv[i] === '-h') args.help = true;
    else throw new Error(`未知参数：${argv[i]}`);
  }
  return args;
}

function read(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, '');
}

function atomicWrite(file, content) {
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, content, 'utf8');
  fs.renameSync(temporary, file);
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function parseProgress(text) {
  const statuses = new Map();
  text.split(/\r?\n/u).forEach((line) => {
    const match = line.trim().match(/^第(\d{2})集：[ \t]*(待写|已完成|跳过|阻塞)$/u);
    if (match) statuses.set(Number(match[1]), match[2]);
  });
  return statuses;
}

function parseAudits(text) {
  const lines = text.split(/\r?\n/u);
  const starts = [];
  lines.forEach((line, index) => {
    const match = line.trim().match(/^### 第(\d{2})集审核$/u);
    if (match) starts.push({ episode: Number(match[1]), index });
  });
  const audits = new Map();
  starts.forEach((item, index) => {
    const end = index + 1 < starts.length ? starts[index + 1].index : lines.length;
    const fields = new Map();
    lines.slice(item.index + 1, end).forEach((line) => {
      const match = line.trim().match(/^- ([^：]+)：(.*)$/u);
      if (match) fields.set(match[1], match[2].trim());
    });
    audits.set(item.episode, fields);
  });
  return audits;
}

function compactState(text) {
  const machineFields = /- (?:分镜SHA256|源剧本路径|源剧本SHA256|正文SHA256|规范SHA256|Checker规则SHA256|锁定版本)：/u;
  return `${text.split(/\r?\n/u).filter((line) => !machineFields.test(line.trim())).join('\n').replace(/\s+$/u, '')}\n`;
}

function ranges(episodes) {
  if (episodes.length === 0) return '无';
  const output = [];
  let start = episodes[0];
  let previous = episodes[0];
  for (let i = 1; i <= episodes.length; i += 1) {
    const current = episodes[i];
    if (current === previous + 1) {
      previous = current;
      continue;
    }
    const left = `第${String(start).padStart(2, '0')}集`;
    const right = `第${String(previous).padStart(2, '0')}集`;
    output.push(start === previous ? left : `${left}-${right}`);
    start = current;
    previous = current;
  }
  return output.join('、');
}

function requireField(fields, field, episode) {
  const value = fields.get(field);
  if (!value) throw new Error(`第${String(episode).padStart(2, '0')}集状态缺少“${field}”`);
  return value;
}

function metrics(text) {
  const scenes = (text.match(/^第\d+集场景\d+\s*$/gmu) || []).length;
  const shots = (text.match(/^\[\d+(?:\.\d+)?-\d+(?:\.\d+)?s\]/gmu) || []).length;
  return { scenes, shots, duration: scenes * 15 };
}

function buildSummary(directory, progressText, stateText) {
  const statuses = parseProgress(progressText);
  const audits = parseAudits(stateText);
  const episodes = [...statuses.entries()].filter(([, status]) => status === '已完成').map(([episode]) => episode).sort((a, b) => a - b);
  const rows = episodes.map((episode) => {
    const label = String(episode).padStart(2, '0');
    const formal = path.join(directory, `第${label}集.txt`);
    const manifestFile = path.join(directory, `.第${label}集.manifest.json`);
    if (!fs.existsSync(formal) || !fs.existsSync(manifestFile)) throw new Error(`第${label}集缺少正式分镜或manifest`);
    const manifest = JSON.parse(read(manifestFile));
    if (manifest.status !== 'locked' || manifest.episode !== episode || manifest.final_sha256 !== sha256(formal)) throw new Error(`第${label}集manifest锁定无效`);
    const fields = audits.get(episode);
    if (!fields) throw new Error(`第${label}集缺少状态审核条目`);
    return {
      episode,
      label,
      mode: requireField(fields, '模式', episode),
      ...metrics(read(formal)),
      anchor: requireField(fields, '视觉锚点', episode),
      changes: requireField(fields, '人物/道具变化', episode),
      ending: requireField(fields, '结尾镜头状态', episode),
      next: requireField(fields, '下一集约束', episode),
      publishedAt: manifest.published_at || '',
    };
  });
  const latest = rows.map((row) => row.publishedAt).filter(Boolean).sort().at(-1) || '无';
  const lines = [
    '# 分镜完成总结', '',
    '> 自动根据已发布并锁定的正式分镜重建。新集累计加入；重写旧集时原位更新，不保留过期条目。', '',
    '## 总览', '',
    `- 已完成集数：${rows.length}`,
    `- 已完成范围：${ranges(episodes)}`,
    `- 总场景数：${rows.reduce((sum, row) => sum + row.scenes, 0)}`,
    `- 总镜头数：${rows.reduce((sum, row) => sum + row.shots, 0)}`,
    `- 预计总时长：${rows.reduce((sum, row) => sum + row.duration, 0)}秒`,
    `- 最近发布：${latest}`, '',
  ];
  rows.forEach((row) => lines.push(
    '---', '', `### 第${row.label}集`, '',
    `- 模式：${row.mode}`,
    `- 场景数：${row.scenes}`,
    `- 镜头数：${row.shots}`,
    `- 预计总时长：${row.duration}秒`,
    `- 视觉锚点：${row.anchor}`,
    `- 人物/道具变化：${row.changes}`,
    `- 结尾镜头状态：${row.ending}`,
    `- 下一集约束：${row.next}`, '',
  ));
  return `${lines.join('\n').replace(/\s+$/u, '')}\n`;
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log('用法：node rebuild-storyboard-summary.js --directory <分镜稿目录> [--compact-state]');
      return;
    }
    if (!args.directory) throw new Error('缺少 --directory');
    const directory = path.resolve(args.directory);
    const progress = path.join(directory, '00_分镜进度.txt');
    const state = path.join(directory, '00_分镜状态.md');
    const summary = path.join(directory, '00_分镜完成总结.md');
    if (!fs.existsSync(progress) || !fs.existsSync(state)) throw new Error('缺少进度或状态文件');
    let stateText = read(state);
    if (args.compactState) {
      stateText = compactState(stateText);
      atomicWrite(state, stateText);
    }
    atomicWrite(summary, buildSummary(directory, read(progress), stateText));
    console.log(`PASS 已重建累计分镜完成总结：${summary}`);
  } catch (error) {
    console.error(`ERROR ${error.message}`);
    process.exit(1);
  }
}

main();
