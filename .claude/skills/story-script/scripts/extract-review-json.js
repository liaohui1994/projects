#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const args = { input: '', output: '', episode: null, type: 'script' };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--input') args.input = argv[++i] || '';
    else if (value === '--output') args.output = argv[++i] || '';
    else if (value === '--episode') args.episode = Number(argv[++i]);
    else if (value === '--type') args.type = argv[++i] || '';
    else if (value === '--help' || value === '-h') args.help = true;
    else throw new Error(`未知参数：${value}`);
  }
  return args;
}

function readInput(input) {
  if (!input || input === '-') return fs.readFileSync(0, 'utf8');
  const file = path.resolve(input);
  if (!fs.existsSync(file)) throw new Error(`Checker输出文件不存在：${file}`);
  return fs.readFileSync(file, 'utf8');
}

function findJsonEnd(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function extractReview(text) {
  const marker = 'REVIEW_ATTESTATION_JSON';
  const markerIndex = text.lastIndexOf(marker);
  if (markerIndex < 0) throw new Error('Checker输出缺少 REVIEW_ATTESTATION_JSON');
  const start = text.indexOf('{', markerIndex);
  if (start < 0) throw new Error('REVIEW_ATTESTATION_JSON 后缺少JSON对象');
  const end = findJsonEnd(text, start);
  if (end < 0) throw new Error('REVIEW_ATTESTATION_JSON JSON对象不完整');
  let review;
  try {
    review = JSON.parse(text.slice(start, end));
  } catch (error) {
    throw new Error(`REVIEW_ATTESTATION_JSON 不是合法JSON：${error.message}`);
  }
  return review;
}

function requireHash(review, field) {
  if (typeof review[field] !== 'string' || !/^[a-f0-9]{64}$/u.test(review[field])) throw new Error(`${field} 必须是64位小写SHA256`);
}

function requireSingleLine(value, label) {
  if (typeof value !== 'string' || value.trim() === '' || /[\r\n]/u.test(value)) {
    throw new Error(`${label} 必须是单行非空文本`);
  }
}

function verifyWarningShape(warnings) {
  if (!Array.isArray(warnings)) throw new Error('warnings 必须是数组');
  const ids = new Set();
  warnings.forEach((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || item.id.trim() === '') {
      throw new Error('warnings 项缺少合法 id');
    }
    if (ids.has(item.id)) throw new Error(`warnings 重复记录 ${item.id}`);
    if (!['ACCEPT', 'FALSE_POSITIVE'].includes(item.decision)) throw new Error(`warning ${item.id} 的 decision 无效`);
    requireSingleLine(item.reason, `warning ${item.id} 的 reason`);
    ids.add(item.id);
  });
}

function requiredSceneCounts(selected) {
  return [...new Set([4, 5, 6, selected])].sort((left, right) => left - right);
}

function verifySceneCountDecision(review) {
  requireHash(review, 'candidate_sha256');
  const decision = review.scene_count_decision;
  if (!decision || typeof decision !== 'object' || Array.isArray(decision)) throw new Error('缺少 scene_count_decision');
  if (!Number.isInteger(decision.selected) || decision.selected < 4) throw new Error('scene_count_decision.selected 必须是不小于4的整数');
  if (decision.minimum_executable !== true) throw new Error('scene_count_decision.minimum_executable 必须为 true');
  if (!Array.isArray(decision.options)) throw new Error('scene_count_decision.options 必须记录候选场数');
  const requiredCounts = requiredSceneCounts(decision.selected);
  const options = new Map();
  decision.options.forEach((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !Number.isInteger(item.scene_count) || item.scene_count < 4) {
      throw new Error('scene_count_decision.options 包含无效场数');
    }
    if (options.has(item.scene_count)) throw new Error(`scene_count_decision.options 重复记录${item.scene_count}场`);
    if (!['ACCEPT', 'REJECT'].includes(item.decision)) throw new Error(`scene_count_decision.options ${item.scene_count}场决定无效`);
    requireSingleLine(item.reason, `scene_count_decision.options ${item.scene_count}场理由`);
    options.set(item.scene_count, item);
  });
  requiredCounts.forEach((count) => {
    if (!options.has(count)) throw new Error(`scene_count_decision.options 缺少${count}场`);
    const expected = count === decision.selected ? 'ACCEPT' : 'REJECT';
    if (options.get(count).decision !== expected) throw new Error(`${count}场决定必须为 ${expected}`);
  });
  options.forEach((item, count) => {
    const expected = count === decision.selected ? 'ACCEPT' : 'REJECT';
    if (item.decision !== expected) throw new Error(`${count}场决定必须为 ${expected}`);
  });
  if (!Array.isArray(decision.boundary_audit) || decision.boundary_audit.length !== decision.selected - 1) {
    throw new Error(`scene_count_decision.boundary_audit 必须覆盖全部${decision.selected - 1}个场景边界`);
  }
  const boundaries = new Set();
  decision.boundary_audit.forEach((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !Number.isInteger(item.after_scene)) {
      throw new Error('scene_count_decision.boundary_audit 包含无效边界');
    }
    if (item.after_scene < 1 || item.after_scene >= decision.selected) throw new Error(`边界${item.after_scene}超出场景范围`);
    if (boundaries.has(item.after_scene)) throw new Error(`边界${item.after_scene}重复`);
    if (item.decision !== 'PASS') throw new Error(`边界${item.after_scene}未通过完整事件链复核`);
    requireSingleLine(item.reason, `边界${item.after_scene}复核理由`);
    boundaries.add(item.after_scene);
  });
  for (let scene = 1; scene < decision.selected; scene += 1) {
    if (!boundaries.has(scene)) throw new Error(`缺少场景${scene}与场景${scene + 1}之间的边界复核`);
  }
}

function verifyReviewShape(review, episode, type) {
  if (!review || typeof review !== 'object' || Array.isArray(review)) throw new Error('审查凭证必须是JSON对象');
  if (review.schema_version !== 1) throw new Error('审查凭证 schema_version 必须为 1');
  if (episode !== null && review.episode !== episode) throw new Error(`审查凭证集数${review.episode}与目标集数${episode}不一致`);
  if (review.verdict !== 'PASS') throw new Error('只有 PASS 凭证可以保存为 review.json');
  if (!Array.isArray(review.issues) || review.issues.length !== 0) throw new Error('PASS凭证 issues 必须为空数组');
  ['spec_sha256', 'checker_rules_sha256'].forEach((field) => requireHash(review, field));
  if (type === 'storyboard') {
    if (!['SCRIPT_MODE', 'PROSE_FALLBACK'].includes(review.mode)) throw new Error('分镜审查凭证 mode 必须是 SCRIPT_MODE 或 PROSE_FALLBACK');
    requireHash(review, 'storyboard_sha256');
    if (review.mode === 'SCRIPT_MODE') {
      requireHash(review, 'script_sha256');
      if (review.source_sha256 !== '') throw new Error('SCRIPT_MODE 的 source_sha256 必须为空字符串');
    } else {
      requireHash(review, 'source_sha256');
      if (review.script_sha256 !== '') throw new Error('PROSE_FALLBACK 的 script_sha256 必须为空字符串');
    }
  } else {
    if (Object.prototype.hasOwnProperty.call(review, 'draft_sha256')) {
      throw new Error('剧本 REVIEW_ATTESTATION_JSON 不得包含 draft_sha256；应由Checker根据本轮草稿生成 script_sha256，不得手动补改SHA字段');
    }
    requireHash(review, 'source_sha256');
    requireHash(review, 'script_sha256');
    verifySceneCountDecision(review);
  }
  verifyWarningShape(review.warnings);
  const state = review.semantic_state;
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('缺少 semantic_state');
  const fields = type === 'storyboard'
    ? ['视觉锚点', '人物/道具变化', '结尾镜头状态', '下一集约束']
    : ['确认事实', '人物/道具变化', '结尾状态', '下一集约束'];
  fields.forEach((field) => {
    if (typeof state[field] !== 'string' || state[field].trim() === '' || /[\r\n]/u.test(state[field])) {
      throw new Error(`semantic_state.${field} 必须是单行非空文本`);
    }
  });
}

function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, content, 'utf8');
  fs.renameSync(temporary, file);
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log('用法：node extract-review-json.js --input <checker输出.txt|-> --output <.第XX集.review.json> --episode N [--type script|storyboard]');
      return;
    }
    if (!args.output) throw new Error('缺少 --output');
    if (args.episode !== null && (!Number.isInteger(args.episode) || args.episode < 1)) throw new Error('--episode 必须是正整数');
    if (!['script', 'storyboard'].includes(args.type)) throw new Error('--type 必须是 script 或 storyboard');
    const review = extractReview(readInput(args.input));
    verifyReviewShape(review, args.episode, args.type);
    atomicWrite(path.resolve(args.output), `${JSON.stringify(review, null, 2)}\n`);
    console.log(`PASS 已提取审查凭证：${path.resolve(args.output)}`);
  } catch (error) {
    console.error(`ERROR ${error.message}`);
    process.exit(1);
  }
}

main();
