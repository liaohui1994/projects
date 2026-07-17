#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const STAGES = new Set(['facts', 'baseline', 'mapping', 'outline', 'prose']);
const MODES = new Set(['忠实改编', '受启发原创', '现有版本基准']);

function parseArgs(argv) {
  const out = { project: '.', episode: null, stage: 'prose' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--project') out.project = argv[++i];
    else if (argv[i] === '--episode') out.episode = Number(argv[++i]);
    else if (argv[i] === '--stage') out.stage = String(argv[++i] || '').toLowerCase();
    else if (argv[i] === '--help' || argv[i] === '-h') out.help = true;
    else throw new Error(`未知参数：${argv[i]}`);
  }
  return out;
}

function read(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

function exists(file) {
  return fs.existsSync(file) && fs.statSync(file).isFile();
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function field(text, name) {
  const match = text.match(new RegExp(`^\\s*-\\s*${escapeRegex(name)}[：:]\\s*(.+?)\\s*$`, 'm'));
  return match ? match[1].trim() : '';
}

function isPlaceholder(value) {
  return !value || /[{}]|待填|TODO|TBD/.test(value);
}

function safeResolve(root, relativePath) {
  if (!relativePath || path.isAbsolute(relativePath)) return null;
  const resolved = path.resolve(root, relativePath.replace(/[\\/]+/g, path.sep));
  const prefix = `${path.resolve(root)}${path.sep}`.toLowerCase();
  if (resolved.toLowerCase() !== path.resolve(root).toLowerCase() && !resolved.toLowerCase().startsWith(prefix)) return null;
  return resolved;
}

function episodePattern(n) {
  return new RegExp(`第0*${n}集`);
}

function findEpisodeFile(dir, prefix, n) {
  if (!fs.existsSync(dir)) return null;
  const re = new RegExp(`^${escapeRegex(prefix)}第0*${n}集(?:[_\\- ].*)?\\.md$`);
  return fs.readdirSync(dir).find((name) => re.test(name)) || null;
}

function sectionForEpisode(text, n, suffix = '') {
  const lines = text.split(/\r?\n/);
  const re = new RegExp(`^#{2,4}\\s*第0*${n}集${escapeRegex(suffix)}\\s*$`);
  const start = lines.findIndex((line) => re.test(line.trim()));
  if (start < 0) return '';
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^#{2,4}\s+/.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join('\n');
}

function mappingRow(text, n) {
  return text.split(/\r?\n/).find((line) => {
    if (!line.includes('|') || !episodePattern(n).test(line)) return false;
    const cells = line.split('|').map((item) => item.trim()).filter(Boolean);
    return cells[0] && episodePattern(n).test(cells[0]);
  }) || '';
}

function mappingCells(row) {
  const cells = row.split('|').map((item) => item.trim());
  if (cells[0] === '') cells.shift();
  if (cells[cells.length - 1] === '') cells.pop();
  return cells;
}

function authorityIds(text) {
  return [...new Set(text.match(/[FB]\d{4,}/g) || [])];
}

function sameSet(left, right) {
  return left.length === right.length && left.every((item) => right.includes(item));
}

function ledgerBlocks(text) {
  const blocks = new Map();
  const duplicates = [];
  const headings = [...text.matchAll(/^###\s+([FB]\d{4,})\s*$/gm)];
  for (let i = 0; i < headings.length; i += 1) {
    const id = headings[i][1];
    const start = headings[i].index;
    const end = i + 1 < headings.length ? headings[i + 1].index : text.length;
    if (blocks.has(id)) duplicates.push(id);
    else blocks.set(id, text.slice(start, end));
  }
  return { blocks, duplicates };
}

function normalizeEvidence(value) {
  return value.replace(/[`*_>#「」“”"']/g, '').replace(/\s+/g, '');
}

function finish(errors, warnings, stage) {
  for (const item of errors) console.error(`ERROR ${item}`);
  for (const item of warnings) console.warn(`WARNING ${item}`);
  if (errors.length) process.exit(1);
  console.log(`PASS stage=${stage}${warnings.length ? ` warnings=${warnings.length}` : ''}`);
}

function validateHashField(text, name, expected, errors, label) {
  const actual = field(text, name);
  if (!/^[a-fA-F0-9]{64}$/.test(actual)) errors.push(`${label}缺少合法${name}`);
  else if (actual.toLowerCase() !== expected.toLowerCase()) errors.push(`${label}${name}不匹配`);
}

function validateLedgerBlock(id, block, root, expectedPrefix, errors) {
  if (!id.startsWith(expectedPrefix)) errors.push(`${id} 与当前模式要求的 ${expectedPrefix}xxxx 不一致`);
  const status = field(block, '状态');
  if (status !== 'VERIFIED') errors.push(`${id} 状态不是 VERIFIED`);

  const source = field(block, '来源');
  const match = source.match(/^(.*):L(\d+)(?:-L?(\d+))?$/);
  if (!match) {
    errors.push(`${id} 缺少合法来源路径和行号`);
    return;
  }

  const sourceFile = safeResolve(root, match[1]);
  if (!sourceFile) {
    errors.push(`${id} 来源必须是书目目录内的相对路径`);
    return;
  }
  if (!exists(sourceFile)) {
    errors.push(`${id} 来源文件不存在：${match[1]}`);
    return;
  }

  const start = Number(match[2]);
  const end = Number(match[3] || match[2]);
  const lines = read(sourceFile).split(/\r?\n/);
  if (start < 1 || end < start || end > lines.length) {
    errors.push(`${id} 来源行号越界：L${start}-L${end}，文件共 ${lines.length} 行`);
    return;
  }

  validateHashField(block, '来源SHA256', sha256(sourceFile), errors, `${id} `);
  const evidence = field(block, '证据');
  if (isPlaceholder(evidence)) errors.push(`${id} 缺少可核对的短证据`);
  else {
    const selected = normalizeEvidence(lines.slice(start - 1, end).join('\n'));
    const expected = normalizeEvidence(evidence);
    if (!expected || !selected.includes(expected)) errors.push(`${id} 证据不在声明的来源行范围内`);
  }

  const required = expectedPrefix === 'F'
    ? ['类型', '角色', '时间地点', '前置', '触发', '动作', '结果', '后果', '不可变项', '可变项']
    : ['类型', '适用起始集', '不可变项', '允许演化项', '冲突裁决'];
  for (const name of required) {
    if (isPlaceholder(field(block, name))) errors.push(`${id} 缺少有效字段：${name}`);
  }
}

function mappingSnapshot(mapping, n, mode) {
  const row = mappingRow(mapping, n);
  const authorization = mode === '受启发原创' ? sectionForEpisode(mapping, n, '授权映射') : '';
  return crypto.createHash('sha256').update(`${row.trim()}\n${authorization.trim()}`, 'utf8').digest('hex');
}

function authoritySnapshot(ids, blocks) {
  const payload = [...ids].sort().map((id) => (blocks.get(id) || '').trim()).join('\n');
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); }
  catch (error) { console.error(`ERROR 参数：${error.message}`); process.exit(2); }

  if (args.help) {
    console.log('用法：node validate-adaptation.js --project <书目目录> --stage <facts|baseline|mapping|outline|prose> [--episode <集数>]');
    process.exit(0);
  }
  if (!STAGES.has(args.stage)) {
    console.error(`ERROR 非法 stage：${args.stage}`);
    process.exit(2);
  }
  if (!['facts', 'baseline'].includes(args.stage) && (!Number.isInteger(args.episode) || args.episode < 1)) {
    console.error('ERROR mapping/outline/prose 阶段必须提供正整数 --episode');
    process.exit(2);
  }

  const root = path.resolve(args.project);
  const errors = [];
  const warnings = [];
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    errors.push(`书目目录不存在：${root}`);
    return finish(errors, warnings, args.stage);
  }

  const contractFile = path.join(root, '设定', '改编契约.md');
  if (!exists(contractFile)) {
    errors.push('缺少文件：设定/改编契约.md');
    return finish(errors, warnings, args.stage);
  }

  const contract = read(contractFile);
  const mode = field(contract, '模式');
  if (!MODES.has(mode)) errors.push('改编契约缺少合法模式：忠实改编、受启发原创或现有版本基准');
  if (field(contract, '契约状态') !== '已锁定') errors.push('改编契约尚未锁定');

  const authorityPath = field(contract, '权威事实库');
  const authorityFile = safeResolve(root, authorityPath);
  if (!authorityFile) errors.push('权威事实库必须是书目目录内的相对路径');
  else if (!exists(authorityFile)) errors.push(`权威事实库不存在：${authorityPath}`);

  const sourceDeclaration = field(contract, '来源声明');
  let sourceFile = null;
  if (mode === '现有版本基准') {
    if (field(contract, '原作路径') !== '不适用' || field(contract, '来源SHA256') !== '不适用') {
      errors.push('现有版本基准的原作路径和来源SHA256必须写“不适用”');
    }
    if (sourceDeclaration !== '只保证后续不偏离当前基准，不声明忠于原作') {
      errors.push('现有版本基准缺少规定的来源声明');
    }
  } else if (MODES.has(mode)) {
    const sourcePath = field(contract, '原作路径');
    sourceFile = safeResolve(root, sourcePath);
    if (!sourceFile) errors.push('原作路径必须是书目目录内的相对路径');
    else if (!exists(sourceFile)) errors.push(`原作文件不存在：${sourcePath}`);
    else validateHashField(contract, '来源SHA256', sha256(sourceFile), errors, '契约');
    if (mode === '忠实改编' && sourceDeclaration !== '忠于已核对的原作范围') errors.push('忠实改编来源声明不正确');
    if (mode === '受启发原创') {
      if (sourceDeclaration !== '受原作启发，不声明情节忠实') errors.push('受启发原创来源声明不正确');
      if (!/^##\s+替换授权表\s*$/m.test(contract) || !(contract.match(/A\d{4,}/g) || []).length) {
        errors.push('受启发原创缺少有效替换授权表和授权ID');
      }
    }
  }

  if (!authorityFile || !exists(authorityFile)) return finish(errors, warnings, args.stage);

  const ledger = read(authorityFile);
  const parsedLedger = ledgerBlocks(ledger);
  const blocks = parsedLedger.blocks;
  const expectedPrefix = mode === '现有版本基准' ? 'B' : 'F';
  if (blocks.size === 0) errors.push('权威事实库没有 Fxxxx/Bxxxx 条目');
  for (const id of parsedLedger.duplicates) errors.push(`权威事实库存在重复ID：${id}`);

  if (args.stage === 'facts' || args.stage === 'baseline') {
    if (args.stage === 'baseline' && mode !== '现有版本基准') errors.push('baseline 阶段只适用于现有版本基准模式');
    if (args.stage === 'facts' && mode === '现有版本基准') errors.push('现有版本基准模式应使用 --stage baseline');
    for (const [id, block] of blocks) {
      const status = field(block, '状态');
      if (status === 'VERIFIED') validateLedgerBlock(id, block, root, expectedPrefix, errors);
      else warnings.push(`${id} 状态为 ${status || '缺失'}，不会进入映射`);
    }
    return finish(errors, warnings, args.stage);
  }

  const n = args.episode;
  const mappingFile = path.join(root, '大纲', '改编映射.md');
  const stateFile = path.join(root, '追踪', '改编状态.md');
  if (!exists(mappingFile)) errors.push('缺少文件：大纲/改编映射.md');
  if (!exists(stateFile)) errors.push('缺少文件：追踪/改编状态.md');
  if (!exists(mappingFile) || !exists(stateFile)) return finish(errors, warnings, args.stage);

  const mapping = read(mappingFile);
  const row = mappingRow(mapping, n);
  const cells = row ? mappingCells(row) : [];
  if (!row) errors.push(`改编映射缺少第${n}集`);
  else {
    if (cells.length !== 11) errors.push(`第${n}集映射列数应为11，实际为${cells.length}`);
    if (cells.some(isPlaceholder)) errors.push(`第${n}集映射含空值或占位符`);
    if (cells[10] !== '已锁定') errors.push(`第${n}集映射尚未锁定`);
  }

  const mappedIds = authorityIds(cells[2] || '');
  if (mappedIds.length === 0) errors.push(`第${n}集映射没有事实ID`);
  for (const id of mappedIds) {
    const block = blocks.get(id);
    if (!block) errors.push(`权威事实库缺少 ${id}`);
    else validateLedgerBlock(id, block, root, expectedPrefix, errors);
  }

  if (mode === '受启发原创') {
    const authorization = sectionForEpisode(mapping, n, '授权映射');
    if (!authorization) errors.push(`第${n}集缺少授权映射`);
    else {
      for (const name of ['原作功能位', '新素材', '保留情绪', '保留因果', '契约授权项']) {
        if (isPlaceholder(field(authorization, name))) errors.push(`第${n}集授权映射缺少${name}`);
      }
      const allowed = new Set(contract.match(/A\d{4,}/g) || []);
      for (const id of authorization.match(/A\d{4,}/g) || []) {
        if (!allowed.has(id)) errors.push(`第${n}集使用未授权契约项 ${id}`);
      }
    }
  }

  const state = sectionForEpisode(read(stateFile), n);
  if (!state) errors.push(`改编状态缺少第${n}集条目`);
  else {
    const expectedMode = field(state, '模式');
    if (expectedMode !== mode) errors.push(`第${n}集状态模式与契约不一致`);
    const stateIds = authorityIds(field(state, '事实ID'));
    if (!sameSet(mappedIds, stateIds)) errors.push(`第${n}集状态事实ID与映射不一致`);
    if (field(state, 'MAPPING_CHECK') !== 'PASS') errors.push(`第${n}集 MAPPING_CHECK 未 PASS`);
    validateHashField(state, '契约SHA256', sha256(contractFile), errors, `第${n}集状态`);
    validateHashField(state, '事实快照SHA256', authoritySnapshot(mappedIds, blocks), errors, `第${n}集状态`);
    validateHashField(state, '映射SHA256', mappingSnapshot(mapping, n, mode), errors, `第${n}集状态`);
    if (mode === '现有版本基准') {
      if (field(state, 'BASELINE_CHECK') !== 'PASS') errors.push(`第${n}集 BASELINE_CHECK 未 PASS`);
      if (field(state, '来源声明') !== '只保证后续不偏离当前基准，不声明忠于原作') errors.push(`第${n}集状态来源声明不正确`);
    } else {
      if (field(state, 'FACT_CHECK') !== 'PASS') errors.push(`第${n}集 FACT_CHECK 未 PASS`);
      if (sourceFile) validateHashField(state, '来源SHA256', sha256(sourceFile), errors, `第${n}集状态`);
    }
  }

  if (args.stage === 'mapping') return finish(errors, warnings, args.stage);

  const outlineName = findEpisodeFile(path.join(root, '大纲'), '细纲_', n);
  const outlineFile = outlineName ? path.join(root, '大纲', outlineName) : null;
  if (!outlineFile) errors.push(`缺少第${n}集细纲`);
  else {
    const outline = read(outlineFile);
    if (!sameSet(mappedIds, authorityIds(field(outline, '事实ID')))) errors.push(`第${n}集细纲事实ID与映射不一致`);
    validateHashField(outline, '映射SHA256', mappingSnapshot(mapping, n, mode), errors, `第${n}集细纲`);
    if (state) {
      if (field(state, 'OUTLINE_CHECK') !== 'PASS') errors.push(`第${n}集 OUTLINE_CHECK 未 PASS`);
      validateHashField(state, '细纲SHA256', sha256(outlineFile), errors, `第${n}集状态`);
    }
  }

  if (args.stage === 'outline') return finish(errors, warnings, args.stage);

  const proseName = findEpisodeFile(path.join(root, '正文'), '', n);
  const proseFile = proseName ? path.join(root, '正文', proseName) : null;
  if (!proseFile) errors.push(`缺少第${n}集正式正文`);
  if (state) {
    if (field(state, '阶段') !== 'FINAL') errors.push(`第${n}集状态不是 FINAL`);
    if (field(state, 'FIDELITY_CHECK') !== 'PASS') errors.push(`第${n}集 FIDELITY_CHECK 未 PASS`);
    if (!/^PASS(?:_WITH_NOTES)?$/.test(field(state, 'QUALITY_CHECK'))) errors.push(`第${n}集 QUALITY_CHECK 未 PASS`);
    if (proseFile) {
      const proseHash = sha256(proseFile);
      validateHashField(state, 'FIDELITY正文SHA256', proseHash, errors, `第${n}集状态`);
      validateHashField(state, 'QUALITY正文SHA256', proseHash, errors, `第${n}集状态`);
      validateHashField(state, '正文SHA256', proseHash, errors, `第${n}集状态`);
      const recordedPath = field(state, '正文').replace(/[\\/]+/g, path.sep);
      if (recordedPath !== path.join('正文', proseName)) errors.push(`第${n}集状态正文路径不匹配`);
    }
  }

  finish(errors, warnings, args.stage);
}

main();
