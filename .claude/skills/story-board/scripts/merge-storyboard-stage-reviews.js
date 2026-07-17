#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const VALIDATOR = path.join(__dirname, 'validate-storyboard.js');

function parseArgs(argv) {
  const args = { directory: '', episode: null, mapping: '', visual: '', output: '', fromProse: false };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--directory') args.directory = argv[++i] || '';
    else if (value === '--episode') args.episode = Number(argv[++i]);
    else if (value === '--mapping-output') args.mapping = argv[++i] || '';
    else if (value === '--visual-output') args.visual = argv[++i] || '';
    else if (value === '--output') args.output = argv[++i] || '';
    else if (value === '--from-prose') args.fromProse = true;
    else if (value === '--help' || value === '-h') args.help = true;
    else throw new Error(`未知参数：${value}`);
  }
  return args;
}

function read(file) {
  const target = path.resolve(file);
  if (!fs.existsSync(target)) throw new Error(`阶段输出不存在：${target}`);
  return fs.readFileSync(target, 'utf8').replace(/^\uFEFF/u, '');
}

function hash(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

function findRoot(start) {
  let current = path.resolve(start);
  while (true) {
    if (fs.existsSync(path.join(current, '分镜规范.md'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function jsonObject(text, marker) {
  const markerIndex = text.lastIndexOf(marker);
  if (markerIndex < 0) throw new Error(`阶段输出缺少 ${marker}`);
  const start = text.indexOf('{', markerIndex);
  if (start < 0) throw new Error(`${marker} 后缺少JSON对象`);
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
      if (depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); }
        catch (error) { throw new Error(`${marker} 不是合法JSON：${error.message}`); }
      }
    }
  }
  throw new Error(`${marker} JSON对象不完整`);
}

function assertHash(actual, expected, label) {
  if (typeof actual !== 'string' || !/^[a-f0-9]{64}$/u.test(actual) || actual !== expected) throw new Error(`${label}与当前文件不一致`);
}

function verifyStage(stage, expectedStage, context) {
  if (!stage || stage.schema_version !== 1 || stage.type !== 'storyboard-stage') throw new Error(`${expectedStage}阶段凭证基础字段无效`);
  if (stage.stage !== expectedStage || stage.episode !== context.episode || stage.mode !== context.mode) throw new Error(`${expectedStage}阶段范围或模式不一致`);
  if (stage.verdict !== 'PASS' || !Array.isArray(stage.issues) || stage.issues.length !== 0) throw new Error(`${expectedStage}阶段未PASS`);
  assertHash(stage.storyboard_sha256, context.storyboardHash, `${expectedStage}分镜SHA256`);
  assertHash(stage.spec_sha256, context.specHash, `${expectedStage}规范SHA256`);
  assertHash(stage.checker_rules_sha256, context.checkerHash, `${expectedStage}Checker规则SHA256`);
  if (context.mode === 'SCRIPT_MODE') {
    if (stage.source_sha256 !== '') throw new Error(`${expectedStage}阶段SCRIPT_MODE的source_sha256必须为空`);
    assertHash(stage.script_sha256, context.scriptHash, `${expectedStage}剧本SHA256`);
  } else {
    if (stage.script_sha256 !== '') throw new Error(`${expectedStage}阶段PROSE_FALLBACK的script_sha256必须为空`);
    assertHash(stage.source_sha256, context.sourceHash, `${expectedStage}正文SHA256`);
  }
  if (!Array.isArray(stage.warnings)) throw new Error(`${expectedStage}阶段warnings必须是数组`);
  if (!stage.semantic_state || typeof stage.semantic_state !== 'object' || Array.isArray(stage.semantic_state)) throw new Error(`${expectedStage}阶段缺少semantic_state`);
}

function validationWarnings(draft, mode, scriptDir) {
  const args = [VALIDATOR, draft, ...(mode === 'SCRIPT_MODE' ? ['--script', scriptDir] : ['--from-prose']), '--json'];
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  let payload;
  try { payload = JSON.parse(result.stdout || ''); }
  catch (error) { throw new Error(`分镜校验输出不可解析：${error.message}`); }
  if (result.status !== 0 || !payload.ok) throw new Error('当前分镜未通过确定性校验');
  return (payload.reports || []).filter((item) => item.level === 'WARNING');
}

function verifyWarningDecisions(current, decisions) {
  const byId = new Map();
  decisions.forEach((item) => {
    if (!item || typeof item.id !== 'string' || byId.has(item.id)) throw new Error('VISUAL阶段warning id缺失或重复');
    if (!['ACCEPT', 'FALSE_POSITIVE'].includes(item.decision) || typeof item.reason !== 'string' || !item.reason.trim()) throw new Error(`VISUAL阶段warning判断无效：${item.id}`);
    byId.set(item.id, item);
  });
  current.forEach((warning) => {
    if (!byId.has(warning.id)) throw new Error(`VISUAL阶段未判断警告：${warning.id}`);
  });
  const ids = new Set(current.map((item) => item.id));
  decisions.forEach((item) => { if (!ids.has(item.id)) throw new Error(`VISUAL阶段包含过期警告：${item.id}`); });
}

function field(state, name, stage) {
  const value = state[name];
  if (typeof value !== 'string' || !value.trim() || /[\r\n]/u.test(value)) throw new Error(`${stage}阶段semantic_state.${name}必须是单行非空文本`);
  return value.trim();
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
      console.log('用法：node merge-storyboard-stage-reviews.js --directory <分镜稿目录> --episode N --mapping-output <txt> --visual-output <txt> --output <review.json> [--from-prose]');
      return;
    }
    if (!args.directory || !args.mapping || !args.visual || !args.output || !Number.isInteger(args.episode) || args.episode < 1) throw new Error('参数不完整');
    const directory = path.resolve(args.directory);
    const label = String(args.episode).padStart(2, '0');
    const book = path.dirname(directory);
    const root = findRoot(directory);
    if (!root) throw new Error('无法定位项目根目录');
    const mode = args.fromProse ? 'PROSE_FALLBACK' : 'SCRIPT_MODE';
    const draft = path.join(directory, `.第${label}集.draft.txt`);
    const script = path.join(book, '剧本', `第${label}集.md`);
    const source = path.join(book, '正文', `第${label}集.md`);
    const spec = path.join(root, '分镜规范.md');
    const checker = path.join(root, '.claude', 'agents', 'storyboard-checker.md');
    [draft, spec, checker, mode === 'SCRIPT_MODE' ? script : source].forEach((file) => { if (!fs.existsSync(file)) throw new Error(`依赖不存在：${file}`); });
    const context = {
      episode: args.episode,
      mode,
      storyboardHash: hash(draft),
      scriptHash: mode === 'SCRIPT_MODE' ? hash(script) : '',
      sourceHash: mode === 'PROSE_FALLBACK' ? hash(source) : '',
      specHash: hash(spec),
      checkerHash: hash(checker),
    };
    const mapping = jsonObject(read(args.mapping), 'STAGE_ATTESTATION_JSON');
    const visual = jsonObject(read(args.visual), 'STAGE_ATTESTATION_JSON');
    verifyStage(mapping, 'MAPPING', context);
    verifyStage(visual, 'VISUAL', context);
    if (mapping.warnings.length !== 0) throw new Error('MAPPING阶段不得承载机械warning判断');
    const warnings = validationWarnings(draft, mode, path.join(book, '剧本'));
    verifyWarningDecisions(warnings, visual.warnings);
    const review = {
      schema_version: 1,
      episode: args.episode,
      mode,
      verdict: 'PASS',
      source_sha256: context.sourceHash,
      script_sha256: context.scriptHash,
      storyboard_sha256: context.storyboardHash,
      spec_sha256: context.specHash,
      checker_rules_sha256: context.checkerHash,
      issues: [],
      warnings: visual.warnings,
      semantic_state: {
        视觉锚点: field(visual.semantic_state, '视觉锚点', 'VISUAL'),
        '人物/道具变化': field(mapping.semantic_state, '人物/道具变化', 'MAPPING'),
        结尾镜头状态: field(mapping.semantic_state, '结尾镜头状态', 'MAPPING'),
        下一集约束: field(mapping.semantic_state, '下一集约束', 'MAPPING'),
      },
      stages: {
        mapping_sha256: hash(path.resolve(args.mapping)),
        visual_sha256: hash(path.resolve(args.visual)),
      },
    };
    atomicWrite(path.resolve(args.output), `${JSON.stringify(review, null, 2)}\n`);
    console.log(`PASS 双阶段分镜审查凭证已合并：${path.resolve(args.output)}`);
  } catch (error) {
    console.error(`ERROR ${error.message}`);
    process.exit(1);
  }
}

main();
