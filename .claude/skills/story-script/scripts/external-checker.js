#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { assertRequestMatches, buildScriptRequest } = require('./review-contract');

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

function codedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function safeApiDetail(body) {
  return String(body || '')
    .replace(/Bearer\s+\S+/giu, 'Bearer [redacted]')
    .slice(0, 500);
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
  if (!base) throw codedError('CHECKER_CONFIG_INVALID', `缺少 ${upper}_API_BASE 或 CHECKER_API_BASE`);
  if (!key) throw codedError('CHECKER_CONFIG_INVALID', `缺少 ${upper}_API_KEY 或 CHECKER_API_KEY`);
  if (!model) throw codedError('CHECKER_CONFIG_INVALID', `缺少 ${upper}_MODEL 或 CHECKER_MODEL`);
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
    '- 必须逐条判断review_request中的全部WARNING；warning_decisions只填写index、decision和reason，不复制长warning id。',
    '- 不要复制五个SHA；它们由本地工具根据request_sha256绑定的review_request机械注入。',
    '- 只有 VERDICT: PASS 时才输出 REVIEW_DECISION_JSON；FAIL/BLOCKED 不得输出 PASS decision。',
    '- PASS 时最终输出必须严格从 REVIEW_DECISION_JSON: 开始，不能有前置审查表、Markdown围栏或JSON后的任何文字。',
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
    '机器生成review_request（最终decision必须逐字回显request_sha256）：',
    JSON.stringify(packet.review_request, null, 2),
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
    if (!response.ok) {
      const code = response.status === 401 || response.status === 403
        ? 'CHECKER_AUTH_FAILED'
        : (response.status === 408 || response.status === 429 || response.status >= 500
          ? 'CHECKER_UNAVAILABLE'
          : 'CHECKER_API_FAILED');
      throw codedError(code, `API ${response.status} ${response.statusText}${safeApiDetail(body) ? `: ${safeApiDetail(body)}` : ''}`);
    }
    let payload;
    try {
      payload = JSON.parse(body);
    } catch (error) {
      throw codedError('CHECKER_API_FAILED', `API响应不是合法JSON：${error.message}：${safeApiDetail(body)}`);
    }
    const text = payload.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || text.trim() === '') throw codedError('CHECKER_API_FAILED', 'API响应缺少 choices[0].message.content');
    return text;
  } catch (error) {
    if (error.code) throw error;
    if (error.name === 'AbortError') throw codedError('CHECKER_UNAVAILABLE', `API请求超过${config.timeoutMs}毫秒未返回`);
    throw codedError('CHECKER_UNAVAILABLE', `API请求失败：${error.message}`);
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
  const config = providerConfig(args.provider || 'deepseek');
  const packet = JSON.parse(read(packetFile));
  if (packet.episode !== args.episode) throw new Error(`packet集数${packet.episode}与目标集数${args.episode}不一致`);
  if (!packet.review_request) throw codedError('CHECKER_PACKET_STALE', 'packet缺少review_request，请先执行resume-check或write刷新packet');
  if (!packet.paths?.spec || !packet.paths?.checker_rules) throw new Error('packet缺少规范或Checker规则路径');
  const draftText = read(draftFile);
  const submittedDraftSha = sha256File(draftFile);
  if (packet.current?.draft_sha256 !== submittedDraftSha) {
    throw codedError('CHECKER_PACKET_STALE', 'packet中的草稿SHA与当前草稿不一致，请先执行resume-check或write刷新packet');
  }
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
  const packetWarningIds = (packet.current?.validation?.warnings || []).map((item) => item.id);
  const currentWarningIds = requireCurrentWarnings(validation).map((item) => item.id);
  if (packet.current?.validation?.draft_sha256 !== submittedDraftSha
    || packetWarningIds.length !== currentWarningIds.length
    || packetWarningIds.some((id) => !currentWarningIds.includes(id))) {
    throw codedError('CHECKER_PACKET_STALE', 'packet中的草稿SHA或warning快照与当前草稿不一致，请先执行resume-check或write刷新packet');
  }
  const sourceFile = path.join(path.dirname(directory), '正文', `第${label}集.md`);
  const specFile = packet.paths.spec;
  const checkerFile = packet.paths.checker_rules;
  const expectedRequest = buildScriptRequest({
    episode: args.episode,
    source_sha256: sha256File(sourceFile),
    script_sha256: submittedDraftSha,
    spec_sha256: sha256File(specFile),
    checker_rules_sha256: sha256File(checkerFile),
    candidate_sha256: sha256File(candidateFile),
    warning_ids: currentWarningIds,
    selected_scene_count: (draftText.match(/^【场景\d+】（约15秒）$/gmu) || []).length,
  });
  try { assertRequestMatches(packet.review_request, expectedRequest, 'packet.review_request'); }
  catch (error) { throw codedError('CHECKER_PACKET_STALE', `${error.message}；请先执行resume-check或write刷新packet`); }
  const specText = read(packet.paths.spec);
  const checkerRulesText = read(packet.paths.checker_rules);
  packet.spec_sha256 = packet.spec_sha256 || requireHashFromPacket(packet, 'spec');
  packet.checker_rules_sha256 = packet.checker_rules_sha256 || requireHashFromPacket(packet, 'checker_rules');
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
  if (sha256File(draftFile) !== submittedDraftSha) {
    throw codedError('CHECKER_INPUT_CHANGED', 'Checker审查期间草稿发生变化，当前输出不得生成review');
  }
  atomicWrite(outputFile, text.replace(/\s*$/u, '\n'));
  const extraction = runNode([path.join(__dirname, 'extract-review-json.js'), '--input', outputFile, '--output', reviewFile, '--episode', String(args.episode), '--request', packetFile]);
  if (extraction.status !== 0) {
    const detail = (extraction.stderr || extraction.stdout || 'Checker输出未生成合法凭证').trim().replace(/^ERROR\s*/u, '');
    throw codedError('CHECKER_OUTPUT_INVALID', detail);
  }
  process.stdout.write(extraction.stdout);
  process.stderr.write(extraction.stderr);
  console.log(`PASS 外部Checker已保存原始输出：${outputFile}`);
}

function requireHashFromPacket(packet, name) {
  const field = name === 'spec' ? 'spec_sha256' : 'checker_rules_sha256';
  if (!packet[field]) throw new Error(`packet缺少 ${field}；请重新运行 write 刷新packet`);
  return packet[field];
}

main().catch((error) => {
  console.error(`ERROR ${error.code || 'CHECKER_FAILED'}：${error.message}`);
  process.exitCode = 1;
});
