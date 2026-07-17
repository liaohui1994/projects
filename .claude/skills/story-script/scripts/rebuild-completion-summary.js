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
  const temp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temp, content, 'utf8');
  fs.renameSync(temp, file);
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

function parsePublishedEpisodes(text) {
  const episodes = new Set();
  text.split(/\r?\n/u).forEach((line) => {
    const match = line.match(/｜第(\d{2})集｜PUBLISHED｜/u);
    if (match) episodes.add(Number(match[1]));
  });
  return episodes;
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
  const machineFields = /- (?:锁定版本|正文SHA256|剧本SHA256|规范SHA256|Checker规则SHA256)：/u;
  return `${text.split(/\r?\n/u).filter((line) => !machineFields.test(line.trim())).join('\n').replace(/\s+$/u, '')}\n`;
}

function episodeTitle(text, episode) {
  const first = text.split(/\r?\n/u).find((line) => line.trim()) || '';
  const match = first.trim().match(new RegExp(`^# 第${String(episode).padStart(2, '0')}集(?:：(.+))?$`, 'u'));
  return match && match[1] ? match[1].trim() : '未命名';
}

function ranges(episodes) {
  if (episodes.length === 0) return '无';
  const out = [];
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
    out.push(start === previous ? left : `${left}-${right}`);
    start = current;
    previous = current;
  }
  return out.join('、');
}

function requireField(fields, field, episode) {
  const value = fields.get(field);
  if (!value) throw new Error(`第${String(episode).padStart(2, '0')}集状态缺少“${field}”`);
  return value;
}

function buildSummary(directory, progressText, stateText) {
  const statuses = parseProgress(progressText);
  const audits = parseAudits(stateText);
  const runLog = path.join(directory, '00_剧本运行日志.md');
  const published = fs.existsSync(runLog) ? parsePublishedEpisodes(read(runLog)) : new Set();
  fs.readdirSync(directory).filter((name) => /^\.第\d{2}集\.manifest\.json$/u.test(name)).forEach((name) => {
    try {
      const manifest = JSON.parse(read(path.join(directory, name)));
      if (manifest.status === 'locked' && Number.isInteger(manifest.episode)) published.add(manifest.episode);
    } catch (error) {
      // Invalid manifests are reported by validate-script.js; they cannot contribute to the summary.
    }
  });
  const episodes = [...new Set([
    ...[...statuses.entries()].filter(([, status]) => status === '已完成').map(([episode]) => episode),
    ...published,
  ])].sort((a, b) => a - b);
  const rows = episodes.map((episode) => {
    const label = String(episode).padStart(2, '0');
    const formal = path.join(directory, `第${label}集.md`);
    const manifestFile = path.join(directory, `.第${label}集.manifest.json`);
    if (!fs.existsSync(formal) || !fs.existsSync(manifestFile)) throw new Error(`第${label}集缺少正式剧本或manifest`);
    const manifest = JSON.parse(read(manifestFile));
    if (manifest.status !== 'locked' || manifest.episode !== episode || manifest.final_sha256 !== sha256(formal)) {
      throw new Error(`第${label}集manifest锁定无效`);
    }
    const fields = audits.get(episode);
    if (!fields) throw new Error(`第${label}集缺少状态审核条目`);
    return {
      episode,
      label,
      title: episodeTitle(read(formal), episode),
      scenes: Number(requireField(fields, '场景数', episode)),
      duration: Number(requireField(fields, '预计总时长', episode).replace(/秒$/u, '')),
      facts: requireField(fields, '确认事实', episode),
      changes: requireField(fields, '人物/道具变化', episode),
      ending: requireField(fields, '结尾状态', episode),
      next: requireField(fields, '下一集约束', episode),
      sceneDecision: fields.get('切分结论') || '旧版未留档，需专项复审',
      sceneBasis: fields.get('切分依据') || '旧版候选表已清理，无法证明切分取舍',
      boundaryAudit: fields.get('边界复核') || '旧版未留档',
      publishedAt: manifest.published_at || '',
    };
  });
  const totalScenes = rows.reduce((sum, row) => sum + row.scenes, 0);
  const totalDuration = rows.reduce((sum, row) => sum + row.duration, 0);
  const latest = rows.map((row) => row.publishedAt).filter(Boolean).sort().at(-1) || '无';
  const lines = [
    '# 剧本完成总结',
    '',
    '> 自动根据已发布并锁定的正式剧本重建。新集累计加入；重写旧集时原位更新，不保留过期条目。若后续重写暂时阻塞，保留最后一次已发布版本的总结记录。',
    '',
    '## 总览',
    '',
    `- 已完成集数：${rows.length}`,
    `- 已完成范围：${ranges(episodes)}`,
    `- 总场景数：${totalScenes}`,
    `- 预计总时长：${totalDuration}秒`,
    `- 最近发布：${latest}`,
    '',
  ];
  rows.forEach((row) => {
    lines.push(
      '---',
      '',
      `### 第${row.label}集：${row.title}`,
      '',
      `- 场景数：${row.scenes}`,
      `- 预计总时长：${row.duration}秒`,
      `- 切分结论：${row.sceneDecision}`,
      `- 切分依据：${row.sceneBasis}`,
      `- 边界复核：${row.boundaryAudit}`,
      `- 确认事实：${row.facts}`,
      `- 人物/道具变化：${row.changes}`,
      `- 结尾状态：${row.ending}`,
      `- 下一集约束：${row.next}`,
      '',
    );
  });
  return `${lines.join('\n').replace(/\s+$/u, '')}\n`;
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log('用法：node rebuild-completion-summary.js --directory <剧本目录> [--compact-state]');
      return;
    }
    if (!args.directory) throw new Error('缺少 --directory');
    const directory = path.resolve(args.directory);
    const progress = path.join(directory, '00_剧本进度.txt');
    const state = path.join(directory, '00_剧本状态.md');
    const summary = path.join(directory, '00_剧本完成总结.md');
    if (!fs.existsSync(progress) || !fs.existsSync(state)) throw new Error('缺少进度或状态文件');
    let stateText = read(state);
    if (args.compactState) {
      stateText = compactState(stateText);
      atomicWrite(state, stateText);
    }
    atomicWrite(summary, buildSummary(directory, read(progress), stateText));
    console.log(`PASS 已重建累计完成总结：${summary}`);
  } catch (error) {
    console.error(`ERROR ${error.message}`);
    process.exit(1);
  }
}

main();
