#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

function parseArgs(argv) {
  const args = { directory: '', episode: null, provider: 'deepseek', candidateFile: '', output: '', review: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--directory') args.directory = argv[++i] || '';
    else if (value === '--episode') args.episode = Number(argv[++i]);
    else if (value === '--provider') args.provider = argv[++i] || '';
    else if (value === '--candidate-file') args.candidateFile = argv[++i] || '';
    else if (value === '--output') args.output = argv[++i] || '';
    else if (value === '--review') args.review = argv[++i] || '';
    else if (value === '--help' || value === '-h') args.help = true;
    else throw new Error(`未知参数：${value}`);
  }
  return args;
}

function pad(episode) {
  return String(episode).padStart(2, '0');
}

function read(file) {
  if (!fs.existsSync(file)) throw new Error(`文件不存在：${file}`);
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, '');
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, content, 'utf8');
  fs.renameSync(temporary, file);
}

function runNode(args) {
  return spawnSync(process.execPath, args, { encoding: 'utf8' });
}

function endpointFromBase(base) {
  const trimmed = base.replace(/\/+$/u, '');
  if (/\/chat\/completions$/u.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

function providerConfig(provider) {
  const upper = provider.toUpperCase().replace(/[^A-Z0-9]/gu, '_');
  const base = process.env[`${upper}_API_BASE`] || process.env.CHECKER_API_BASE || (provider === 'deepseek' ? 'https://api.deepseek.com/v1' : '');
  const key = process.env[`${upper}_API_KEY`] || process.env.CHECKER_API_KEY || '';
  const model = process.env[`${upper}_MODEL`] || process.env.CHECKER_MODEL || '';
  const timeoutMs = Number(process.env.CHECKER_API_TIMEOUT_MS || 600000);
  const maxTokens = Number(process.env.CHECKER_MAX_TOKENS || 8192);
  if (!base) throw new Error(`缺少 ${upper}_API_BASE 或 CHECKER_API_BASE`);
  if (!key) throw new Error(`缺少 ${upper}_API_KEY 或 CHECKER_API_KEY`);
  if (!model) throw new Error(`缺少 ${upper}_MODEL 或 CHECKER_MODEL`);
  return { provider, base, key, model, timeoutMs, maxTokens };
}

function requireCurrentWarnings(validation) {
  return (validation.reports || [])
    .filter((item) => item.level === 'WARNING')
    .map((item) => ({
      id: item.id,
      code: item.code,
      location: item.location || '',
      message: item.message || '',
    }));
}

function buildPrompt({ packet, specText, checkerRulesText, draftText, validation, candidateText, candidateSha256 }) {
  const warnings = requireCurrentWarnings(validation);
  return [
    '你是 script-checker 的外部备用审查器。你只审查，不改写，不补写剧本，不修改文件。',
    '',
    '硬性要求：',
    '- 必须完整执行语义审查，不能因为这是备用通道而降低标准。',
    '- 正文是唯一剧情事实源；剧本规范和 script-checker 规则必须同时遵守。',
    '- 必须逐条判断调用方提交的全部 WARNING id；PASS 凭证中的 warnings 数量和 id 必须逐字匹配。',
    '- 五个 SHA 字段必须逐字回显调用方给出的值。',
    '- 只有 VERDICT: PASS 时才输出 REVIEW_ATTESTATION_JSON；FAIL/BLOCKED 不得输出 PASS 凭证。',
    '- PASS 时 JSON 后不得追加任何文字。',
    '',
    '目标：',
    `书目：${packet.book}`,
    `集数：第${pad(packet.episode)}集`,
    `正文SHA256：${packet.source.sha256}`,
    `待检剧本SHA256：${packet.current.draft_sha256}`,
    `规范SHA256：${packet.spec_sha256}`,
    `Checker规则SHA256：${packet.checker_rules_sha256}`,
    `候选切场表SHA256：${candidateSha256}`,
    '',
    '当前 WARNING：',
    JSON.stringify(warnings, null, 2),
    '',
    '上一集必要状态：',
    JSON.stringify(packet.previous || null, null, 2),
    '',
    'Writer内部候选切场表：',
    candidateText,
    '',
    '剧本规范：',
    specText,
    '',
    'script-checker 规则：',
    checkerRulesText,
    '',
    '正文全文：',
    packet.source.text,
    '',
    '待检整集临时剧本：',
    draftText,
  ].join('\n');
}

async function callOpenAiCompatible(config, prompt) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetch(endpointFromBase(config.base), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: '你是严格的只读审查器。输出必须遵守用户给出的协议。' },
          { role: 'user', content: prompt },
        ],
        temperature: 0,
        max_tokens: config.maxTokens,
        stream: false,
      }),
      signal: controller.signal,
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`API ${response.status} ${response.statusText}: ${body.slice(0, 2000)}`);
    let payload;
    try {
      payload = JSON.parse(body);
    } catch (error) {
      throw new Error(`API响应不是合法JSON：${error.message}：${body.slice(0, 2000)}`);
    }
    const text = payload.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || text.trim() === '') throw new Error('API响应缺少 choices[0].message.content');
    return text;
  } finally {
    clearTimeout(timeout);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法：node external-checker.js --directory <剧本目录> --episode N [--provider deepseek] [--candidate-file <file>] [--output <checker.txt>] [--review <review.json>]');
    return;
  }
  if (!args.directory || !Number.isInteger(args.episode) || args.episode < 1) throw new Error('必须提供有效的 --directory 和 --episode');
  const directory = path.resolve(args.directory);
  const label = pad(args.episode);
  const packetFile = path.join(directory, `.第${label}集.packet.json`);
  const draftFile = path.join(directory, `.第${label}集.draft.md`);
  const candidateFile = args.candidateFile ? path.resolve(args.candidateFile) : path.join(directory, `.第${label}集.candidates.md`);
  const outputFile = args.output ? path.resolve(args.output) : path.join(directory, `.第${label}集.checker.txt`);
  const reviewFile = args.review ? path.resolve(args.review) : path.join(directory, `.第${label}集.review.json`);
  const packet = JSON.parse(read(packetFile));
  if (packet.episode !== args.episode) throw new Error(`packet集数${packet.episode}与目标集数${args.episode}不一致`);
  if (!packet.paths?.spec || !packet.paths?.checker_rules) throw new Error('packet缺少规范或Checker规则路径');
  const draftText = read(draftFile);
  const candidateText = read(candidateFile).trim();
  if (!candidateText) throw new Error(`候选切场表为空：${candidateFile}`);
  const validationResult = runNode([path.join(__dirname, 'validate-script.js'), '--content-only', '--json', draftFile]);
  let validation;
  try {
    validation = JSON.parse(validationResult.stdout);
  } catch (error) {
    throw new Error(`无法解析内容校验输出：${error.message}`);
  }
  if (validationResult.status !== 0 || !validation.ok) throw new Error('草稿确定性校验未通过，不能调用外部Checker');
  const specText = read(packet.paths.spec);
  const checkerRulesText = read(packet.paths.checker_rules);
  packet.spec_sha256 = packet.spec_sha256 || requireHashFromPacket(packet, 'spec');
  packet.checker_rules_sha256 = packet.checker_rules_sha256 || requireHashFromPacket(packet, 'checker_rules');
  const config = providerConfig(args.provider || 'deepseek');
  const prompt = buildPrompt({
    packet,
    specText,
    checkerRulesText,
    draftText,
    validation,
    candidateText,
    candidateSha256: sha256File(candidateFile),
  });
  const text = await callOpenAiCompatible(config, prompt);
  atomicWrite(outputFile, text.replace(/\s*$/u, '\n'));
  const extraction = runNode([path.join(__dirname, 'extract-review-json.js'), '--input', outputFile, '--output', reviewFile, '--episode', String(args.episode)]);
  process.stdout.write(extraction.stdout);
  process.stderr.write(extraction.stderr);
  if (extraction.status !== 0) {
    process.exitCode = extraction.status;
    return;
  }
  console.log(`PASS 外部Checker已保存原始输出：${outputFile}`);
}

function requireHashFromPacket(packet, name) {
  const field = name === 'spec' ? 'spec_sha256' : 'checker_rules_sha256';
  if (!packet[field]) throw new Error(`packet缺少 ${field}；请重新运行 write 刷新packet`);
  return packet[field];
}

main().catch((error) => {
  console.error(`ERROR ${error.message}`);
  process.exitCode = 1;
});
