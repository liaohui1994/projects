#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { assertRequestMatches, buildScriptRequest } = require('./review-contract');

const SCRIPT_DIR = __dirname;
const INIT = path.join(SCRIPT_DIR, 'init-script-project.js');
const VALIDATOR = path.join(SCRIPT_DIR, 'validate-script.js');
const PUBLISHER = path.join(SCRIPT_DIR, 'publish-script.js');
const MANAGER = path.join(SCRIPT_DIR, 'manage-script-files.js');
const REVIEW_EXTRACTOR = path.join(SCRIPT_DIR, 'extract-review-json.js');
const EXTERNAL_CHECKER = path.join(SCRIPT_DIR, 'external-checker.js');
const REVIEW_MODE_FILE = 'story-script.review-mode.json';

const VALID_STATUSES = new Set(['待写', '已完成', '跳过', '阻塞']);
const MAX_BATCH_SIZE = 3;
const REPLACE_REPAIRABLE_CODES = new Set(['FORMAL_CONTENT_INVALID', 'COMPLETED_WITHOUT_LOCK', 'FORMAL_WITH_PENDING_STATUS', 'MANIFEST_MISSING', 'UNPUBLISHED_FORMAL_FILE']);

function usage() {
  console.log('Repair handoff: adopt-repair --book <book> --from N --to M [--apply]; write --repair; publish');
  console.log([
    '用法：node story-script.js <init|status|doctor|repair|adopt-repair|repair-reconcile|reconcile-locks|write|check|review-mode|review-status|external-check|publish|recover-draft|resume-publish|skip|unskip|block|unblock|resume-check|plan|range-plan|next-batch|batch-status|prepare|cleanup> --book <书目目录> [--episode N] [--from N --to N --batch-size 3] [--scope batch|range] [--apply] [--reason 文本]',
    '',
    '示例：',
    '  node story-script.js init --book "书名"',
    '  node story-script.js status --book "书名"',
    '  node story-script.js doctor --book "书名"',
    '  node story-script.js repair --book "书名" --apply',
    '  node story-script.js reconcile-locks --book "书名" --apply',
    '  node story-script.js repair-reconcile --book "书名" --apply',
    '  node story-script.js plan --book "书名" --from 1 --to 60 --batch-size 3',
    '  node story-script.js range-plan --book "书名" --from 1 --to 60 --batch-size 3',
    '  node story-script.js next-batch --book "书名"',
    '  node story-script.js batch-status --book "书名"',
    '  node story-script.js prepare --book "书名" --episode 8',
    '  node story-script.js write --book "书名" --episode 8',
    '  node story-script.js review-mode --book "书名" --provider deepseek',
    '  node story-script.js review-status --book "书名"',
    '  node story-script.js external-check --book "书名" --episode 8 --provider deepseek',
    '  node story-script.js unblock --book "书名" --episode 8 --reason "恢复被中断的Checker流程"',
    '  node story-script.js resume-check --book "书名" --episode 8 --reason "恢复被中断的Checker流程"',
    '  node story-script.js skip --book "书名" --episode 5 --reason "本集不转剧本"',
    '  node story-script.js publish --book "书名" --episode 1',
    '  node story-script.js publish --book "书名" --episode 1 --checker-output ".第01集.checker.txt"',
    '  node story-script.js recover-draft --book "书名" --episode 1',
    '  node story-script.js resume-publish --book "书名" --episode 1',
    '  node story-script.js publish --book "书名" --episode 1 --replace',
    '  node story-script.js range-plan --book "书名" --from 1 --to 20 --batch-size 3 --replace',
    '  node story-script.js cleanup --book "书名" --scope batch',
    '  node story-script.js cleanup --book "书名" --scope range --apply',
  ].join('\n'));
}

function parseArgs(argv) {
  const args = { command: '', book: '', episode: null, apply: false, repair: false, reason: '', review: '', checkerOutput: '', replace: false, force: false, resumeDraft: false, from: null, to: null, batchSize: MAX_BATCH_SIZE, scope: 'batch', json: false, provider: '', candidateFile: '' };
  args.command = argv[0] || '';
  for (let i = 1; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--book') args.book = argv[++i] || '';
    else if (value === '--episode') args.episode = Number(argv[++i]);
    else if (value === '--from') args.from = Number(argv[++i]);
    else if (value === '--to') args.to = Number(argv[++i]);
    else if (value === '--batch-size') args.batchSize = Number(argv[++i]);
    else if (value === '--scope') args.scope = argv[++i] || '';
    else if (value === '--apply') args.apply = true;
    else if (value === '--repair') args.repair = true;
    else if (value === '--reason') args.reason = argv[++i] || '';
    else if (value === '--review') args.review = argv[++i] || '';
    else if (value === '--checker-output') args.checkerOutput = argv[++i] || '';
    else if (value === '--provider') args.provider = argv[++i] || '';
    else if (value === '--candidate-file') args.candidateFile = argv[++i] || '';
    else if (value === '--replace') args.replace = true;
    else if (value === '--force') args.force = true;
    else if (value === '--resume-draft') args.resumeDraft = true;
    else if (value === '--json') args.json = true;
    else if (value === '--help' || value === '-h') args.help = true;
    else throw new Error(`未知参数：${value}`);
  }
  return args;
}

function runNode(args, expected = null) {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  if (expected !== null && result.status !== expected) {
    throw new Error(`${args.join(' ')}\n${result.stdout}${result.stderr}`.trim());
  }
  return result;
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

function requireBook(book) {
  if (!book) throw new Error('缺少 --book');
  const full = path.resolve(book);
  if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new Error(`书目目录不存在：${full}`);
  return full;
}

function paths(book) {
  const scriptDir = path.join(book, '剧本');
  return {
    book,
    sourceDir: path.join(book, '正文'),
    scriptDir,
    progress: path.join(scriptDir, '00_剧本进度.txt'),
    state: path.join(scriptDir, '00_剧本状态.md'),
    summary: path.join(scriptDir, '00_剧本完成总结.md'),
    runLog: path.join(scriptDir, '00_剧本运行日志.md'),
    batchPlan: path.join(scriptDir, '00_剧本批量调度.json'),
    rangePlanMd: path.join(scriptDir, '00_剧本范围规划.md'),
    rangePlanJson: path.join(scriptDir, '00_剧本范围规划.json'),
    repairPlan: path.join(scriptDir, '00_剧本修复计划.json'),
  };
}

function projectClaudeDir(bookPaths) {
  const settings = findUp(bookPaths.book, path.join('.claude', 'settings.local.json'))
    || findUp(bookPaths.book, path.join('.claude', 'settings.json'));
  if (settings) return path.dirname(settings);
  return path.join(path.resolve(bookPaths.book), '.claude');
}

function reviewModePath(bookPaths) {
  return path.join(projectClaudeDir(bookPaths), REVIEW_MODE_FILE);
}

function normalizeReviewProvider(provider) {
  const value = String(provider || '').trim().toLowerCase();
  if (!value || value === 'default' || value === 'script-checker') return 'script-checker';
  if (value === 'deepseek') return 'deepseek';
  throw new Error(`无效审查模式：${provider}`);
}

function readReviewProvider(bookPaths) {
  const file = reviewModePath(bookPaths);
  if (!fs.existsSync(file)) return 'script-checker';
  try {
    const payload = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
    return normalizeReviewProvider(payload.review_provider || payload.provider || payload.mode);
  } catch (_) {
    return 'script-checker';
  }
}

function writeReviewProvider(bookPaths, provider) {
  const file = reviewModePath(bookPaths);
  const reviewProvider = normalizeReviewProvider(provider);
  atomicWrite(file, `${JSON.stringify({
    schema_version: 1,
    review_provider: reviewProvider,
    updated_at: new Date().toISOString(),
  }, null, 2)}\n`);
  return file;
}

function ensureInitialized(book) {
  runNode([INIT, '--book', book], 0);
}

function commandInit(book) {
  const result = runNode([INIT, '--book', book]);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.status;
}

function readProgress(progressFile) {
  const statuses = new Map();
  const lines = fs.existsSync(progressFile) ? fs.readFileSync(progressFile, 'utf8').replace(/^\uFEFF/u, '').split(/\r?\n/u) : [];
  lines.forEach((line, index) => {
    const match = line.trim().match(/^第(\d{2})集[：:]\s*(待写|已完成|跳过|阻塞)\s*$/u);
    if (match) statuses.set(Number(match[1]), { label: match[1], status: match[2], index });
  });
  return { lines, statuses };
}

function writeProgress(progressFile, parsed) {
  atomicWrite(progressFile, parsed.lines.join('\n'));
}

function setProgress(progressFile, episode, status) {
  if (!VALID_STATUSES.has(status)) throw new Error(`无效状态：${status}`);
  const parsed = readProgress(progressFile);
  const label = pad(episode);
  const row = `第${label}集：${status}`;
  const existing = parsed.statuses.get(episode);
  if (existing) parsed.lines[existing.index] = row;
  else {
    if (parsed.lines.length === 0) parsed.lines.push('# 剧本进度', '');
    parsed.lines.push(row);
  }
  writeProgress(progressFile, parsed);
}

function appendRunLog(runLog, episode, status, message) {
  const now = new Date().toISOString();
  const label = Number.isInteger(episode) ? `第${pad(episode)}集` : '全局';
  const line = `- ${now}｜${label}｜${status}${message ? `｜${message}` : ''}`;
  if (!fs.existsSync(runLog)) {
  atomicWrite(runLog, ['# 剧本运行日志', '', '> 记录草稿、检查、返修、发布和阻塞等过程状态；最终完成状态以 00_剧本进度.txt、00_剧本状态.md、00_剧本完成总结.md 和 manifest 为准。', '', line, ''].join('\n'));
    return;
  }
  const text = fs.readFileSync(runLog, 'utf8').replace(/\s*$/u, '');
  atomicWrite(runLog, `${text}\n${line}\n`);
}

function latestBlockedReason(runLog, episode) {
  if (!fs.existsSync(runLog)) return '';
  const lines = fs.readFileSync(runLog, 'utf8').replace(/^\uFEFF/u, '').split(/\r?\n/u);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    const parts = line.split('｜');
    if (parts[1] !== `第${pad(episode)}集` || !['BLOCKED', 'PUBLISH_BLOCKED'].includes(parts[2])) continue;
    return parts.slice(3).join('｜').trim();
  }
  return '';
}

function isRecoverableCheckerBlock(reason) {
  return /script-checker unavailable or non-returning|Checker.*(中断|不可用|无响应|超时|失败)|CHECKER_(?:OUTPUT_INVALID|AUTH_FAILED|CONFIG_INVALID|PACKET_STALE|INPUT_CHANGED|UNAVAILABLE|API_FAILED|REVIEW_(?:STALE|JSON_MISSING))|review.*(?:作废|缺少|过期)|被中断|用户中断|会话中断|流程中断|恢复被中断/i.test(reason || '');
}

function checkerFailureCode(output) {
  const text = String(output || '');
  const match = text.match(/\b(CHECKER_AUTH_FAILED|CHECKER_CONFIG_INVALID|CHECKER_PACKET_STALE|CHECKER_INPUT_CHANGED|CHECKER_OUTPUT_INVALID|CHECKER_UNAVAILABLE|CHECKER_API_FAILED)\b/u);
  return match ? match[1] : 'CHECKER_FAILED';
}

function listEpisodes(bookPaths) {
  const episodes = new Set();
  if (fs.existsSync(bookPaths.sourceDir)) {
    fs.readdirSync(bookPaths.sourceDir)
      .map((name) => name.match(/^第(\d+)集\.md$/u))
      .filter(Boolean)
      .forEach((match) => episodes.add(Number(match[1])));
  }
  if (fs.existsSync(bookPaths.scriptDir)) {
    fs.readdirSync(bookPaths.scriptDir)
      .map((name) => name.match(/^\.?第(\d{2})集(?:\.draft|\.review)?\.md|^第(\d{2})集\.md$/u))
      .filter(Boolean)
      .forEach((match) => episodes.add(Number(match[1] || match[2])));
  }
  return [...episodes].filter((episode) => Number.isInteger(episode) && episode > 0).sort((a, b) => a - b);
}

function runValidatorJson(args) {
  const result = runNode([VALIDATOR, ...args, '--json']);
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`无法解析校验器输出：${error.message}\n${result.stdout}${result.stderr}`);
  }
}

function lockOk(scriptDir, episode) {
  const result = runNode([VALIDATOR, '--lock-only', '--episode', String(episode), '--json', scriptDir]);
  if (result.status === 0) return true;
  return false;
}

function contentErrors(file) {
  const result = runNode([VALIDATOR, '--content-only', '--json', file]);
  try {
    const payload = JSON.parse(result.stdout);
    return Array.isArray(payload.reports) ? payload.reports.filter((item) => item.level === 'ERROR') : [];
  } catch {
    return [{ code: 'VALIDATOR_OUTPUT_INVALID', message: '内容校验输出不可解析' }];
  }
}

function reportEpisode(report) {
  const text = [path.basename(report.file || ''), report.location || '', report.message || ''].join(' ');
  const match = text.match(/\u7b2c(\d{1,3})\u96c6/u);
  return match ? Number(match[1]) : null;
}

function batchValidation(scriptDir) {
  const content = runValidatorJson(['--content-batch', scriptDir]);
  const lock = runValidatorJson(['--lock-all', scriptDir]);
  const contentErrorsByEpisode = new Map();
  (content.reports || []).filter((item) => item.level === 'ERROR').forEach((item) => {
    const match = path.basename(item.file || '').match(/^\u7b2c(\d{2})\u96c6\.md$/u);
    if (!match) return;
    const episode = Number(match[1]);
    contentErrorsByEpisode.set(episode, (contentErrorsByEpisode.get(episode) || 0) + 1);
  });
  const lockErrorEpisodes = new Set();
  let globalLockError = false;
  (lock.reports || []).filter((item) => item.level === 'ERROR').forEach((item) => {
    const episode = reportEpisode(item);
    if (episode === null) globalLockError = true;
    else lockErrorEpisodes.add(episode);
  });
  return { contentErrorsByEpisode, lockErrorEpisodes, globalLockError };
}

function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readTextIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, '') : '';
}

function readJsonFile(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
}

function safeSha256File(file) {
  return fs.existsSync(file) ? sha256File(file) : '';
}

function repairArtifactFiles(bookPaths, episode) {
  const label = pad(episode);
  const prefix = `\u7b2c${label}\u96c6`;
  return {
    formal: path.join(bookPaths.scriptDir, `${prefix}.md`),
    draft: path.join(bookPaths.scriptDir, `.${prefix}.draft.md`),
    review: path.join(bookPaths.scriptDir, `.${prefix}.review.json`),
    checker: path.join(bookPaths.scriptDir, `.${prefix}.checker.txt`),
    packet: path.join(bookPaths.scriptDir, `.${prefix}.packet.json`),
    candidates: path.join(bookPaths.scriptDir, `.${prefix}.candidates.md`),
  };
}

function readRepairPlan(bookPaths) {
  if (!fs.existsSync(bookPaths.repairPlan)) return { schema_version: 1, type: 'script-repair-plan', episodes: [] };
  const plan = readJsonFile(bookPaths.repairPlan);
  if (plan.schema_version !== 1 || plan.type !== 'script-repair-plan' || !Array.isArray(plan.episodes)) {
    throw new Error(`修复计划格式无效：${bookPaths.repairPlan}`);
  }
  return plan;
}

function saveRepairPlan(bookPaths, plan) {
  plan.updated_at = new Date().toISOString();
  atomicWrite(bookPaths.repairPlan, `${JSON.stringify(plan, null, 2)}\n`);
}

function repairPlanEntry(bookPaths, episode) {
  return readRepairPlan(bookPaths).episodes.find((item) => item.episode === episode && !['PUBLISHED', 'RESTORED'].includes(item.status)) || null;
}

function nextRepairEpisode(bookPaths) {
  return readRepairPlan(bookPaths).episodes
    .filter((item) => !['PUBLISHED', 'RESTORED'].includes(item.status))
    .sort((a, b) => a.episode - b.episode)[0] || null;
}

function processIsRunning(pid) {
  if (!Number.isInteger(pid) || pid < 1) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

function recoverStaleLock(lockFile, minimumAgeMs = 10 * 60 * 1000) {
  let text;
  try {
    text = fs.readFileSync(lockFile, 'utf8').replace(/^\uFEFF/u, '');
  } catch (_) {
    return false;
  }
  const [pidText, createdText] = text.split(/\r?\n/u);
  const pid = Number(pidText);
  const createdAt = Date.parse(createdText);
  if (!Number.isInteger(pid) || !Number.isFinite(createdAt)) return false;
  if (Date.now() - createdAt < minimumAgeMs || processIsRunning(pid)) return false;
  fs.rmSync(lockFile, { force: true });
  console.warn(`WARNING 已回收过期修复锁：${lockFile}`);
  return true;
}

function withRepairLock(bookPaths, callback) {
  const lockFile = path.join(bookPaths.scriptDir, '.story-repair.lock');
  let handle;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      handle = fs.openSync(lockFile, 'wx');
      fs.writeFileSync(handle, `${process.pid}\n${new Date().toISOString()}\n`, 'utf8');
      break;
    } catch (error) {
      if (error.code === 'EEXIST' && attempt === 0 && recoverStaleLock(lockFile)) continue;
      if (error.code === 'EEXIST') throw new Error(`REPAIR_LOCKED：已有修复或发布操作正在运行；确认无进程后再处理 ${lockFile}`);
      throw error;
    }
  }
  try {
    return callback();
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
    if (handle !== undefined && fs.existsSync(lockFile)) fs.rmSync(lockFile, { force: true });
  }
}

function archiveRepairArtifact(file, bookPaths, episode, stamp) {
  if (!fs.existsSync(file)) return '';
  const history = path.join(bookPaths.scriptDir, '.history', `第${pad(episode)}集`);
  fs.mkdirSync(history, { recursive: true });
  const base = `修复-${stamp}-${path.basename(file)}`;
  let target = path.join(history, base);
  let suffix = 1;
  while (fs.existsSync(target)) {
    target = path.join(history, `修复-${stamp}-${suffix}-${path.basename(file)}`);
    suffix += 1;
  }
  fs.renameSync(file, target);
  return target;
}

function normalizeWrappedReview(reviewFile) {
  if (!fs.existsSync(reviewFile)) return false;
  try {
    const payload = readJsonFile(reviewFile);
    const nested = payload.REVIEW_ATTESTATION_JSON;
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) return false;
    atomicWrite(reviewFile, `${JSON.stringify(nested, null, 2)}\n`);
    return true;
  } catch (_) {
    return false;
  }
}

function scriptReviewPreflight(bookPaths, episode, draftFile) {
  const label = pad(episode);
  const packetFile = path.join(bookPaths.scriptDir, `.第${label}集.packet.json`);
  if (!fs.existsSync(packetFile)) return { ok: false, code: 'CHECKER_PACKET_STALE', reason: `缺少${path.basename(packetFile)}，请先执行write或resume-check` };
  let packet;
  try { packet = readJsonFile(packetFile); } catch (error) { return { ok: false, code: 'CHECKER_PACKET_STALE', reason: `packet不是合法JSON：${error.message}` }; }
  if (!packet.review_request) return { ok: true, legacy: true, packet };
  const spec = findUp(bookPaths.book, '剧本规范.md');
  const checker = spec ? path.join(path.dirname(spec), '.claude', 'agents', 'script-checker.md') : '';
  const source = episodeSourcePath(bookPaths, episode);
  const candidate = path.join(bookPaths.scriptDir, `.第${label}集.candidates.md`);
  if (![draftFile, source, spec, checker, candidate].every((file) => file && fs.existsSync(file))) {
    return { ok: false, code: 'CHECKER_PACKET_STALE', reason: '当前审核输入文件不完整，请先执行write或resume-check' };
  }
  let validation;
  try { validation = runValidatorJson(['--content-only', draftFile]); } catch (error) {
    return { ok: false, code: 'CHECKER_PACKET_STALE', reason: `当前草稿无法完成确定性校验：${error.message}` };
  }
  if (!validation.ok || (validation.errors || 0) > 0) return { ok: false, code: 'CHECKER_INPUT_INVALID', reason: `当前草稿存在${validation.errors || 0}个确定性错误` };
  const expected = buildScriptRequest({
    episode,
    source_sha256: sha256File(source),
    script_sha256: sha256File(draftFile),
    spec_sha256: sha256File(spec),
    checker_rules_sha256: sha256File(checker),
    candidate_sha256: sha256File(candidate),
    warning_ids: (validation.reports || []).filter((item) => item.level === 'WARNING').map((item) => item.id),
    selected_scene_count: (readTextIfExists(draftFile).match(/^【场景\d+】（约15秒）$/gmu) || []).length,
  });
  try { assertRequestMatches(packet.review_request, expected, `${path.basename(packetFile)} review_request`); }
  catch (error) { return { ok: false, code: 'CHECKER_PACKET_STALE', reason: error.message }; }
  return { ok: true, packet, request: packet.review_request, validation };
}

function reviewPublishBlocker(bookPaths, episode, reviewFile, draftFile) {
  const label = pad(episode);
  let review;
  try {
    const payload = readJsonFile(reviewFile);
    const nested = payload && payload.REVIEW_ATTESTATION_JSON;
    review = nested && typeof nested === 'object' && !Array.isArray(nested) ? nested : payload;
  } catch (error) {
    return `第${label}集review.json不是合法JSON：${error.message}`;
  }
  if (!review || typeof review !== 'object' || Array.isArray(review)) return `第${label}集review.json不是合法审查凭证`;
  if (review.schema_version !== 1) return `第${label}集review.json不是正式 REVIEW_ATTESTATION_JSON：schema_version 必须为 1`;
  if (review.episode !== episode) return `第${label}集review.json集数与草稿不一致`;
  if (review.verdict !== 'PASS') return `第${label}集review.json verdict 不是 PASS`;
  if (!Array.isArray(review.issues) || review.issues.length !== 0) return `第${label}集review.json仍包含未解决 issues`;
  const packetFile = path.join(bookPaths.scriptDir, `.第${label}集.packet.json`);
  if (fs.existsSync(packetFile)) {
    let packet;
    try { packet = readJsonFile(packetFile); } catch (error) { return `第${label}集packet不是合法JSON：${error.message}`; }
    if (packet?.review_request && review.review_request_sha256 !== packet.review_request.request_sha256) {
      return `第${label}集review.json未绑定当前review_request；请勿手写旧版REVIEW_ATTESTATION_JSON，必须让Checker输出REVIEW_DECISION_JSON后使用 --checker-output 组装`;
    }
  }
  if (Object.prototype.hasOwnProperty.call(review, 'draft_sha256')) {
    return `第${label}集review.json使用了无效字段draft_sha256；正式凭证只认Checker生成的script_sha256，旧review已作废，必须重新调用Checker，不得手动补改SHA`;
  }

  const spec = findUp(bookPaths.book, '剧本规范.md');
  const root = spec ? path.dirname(spec) : '';
  const files = [
    ['source_sha256', episodeSourcePath(bookPaths, episode), '正文'],
    ['script_sha256', draftFile, '草稿'],
    ['spec_sha256', spec, '剧本规范'],
    ['checker_rules_sha256', root ? path.join(root, '.claude', 'agents', 'script-checker.md') : '', 'Checker规则'],
    ['candidate_sha256', path.join(bookPaths.scriptDir, `.第${label}集.candidates.md`), '候选切场表'],
  ];
  for (const [field, file, name] of files) {
    if (!file || !fs.existsSync(file)) return `第${label}集review.json对应${name}不存在`;
    if (!/^[a-f0-9]{64}$/iu.test(review[field] || '')) return `第${label}集review.json缺少合法${field}；必须重新调用Checker生成正式凭证，不得手动补改SHA`;
    if (review[field].toLowerCase() !== sha256File(file)) {
      return `第${label}集review.json的${name}SHA与当前文件不匹配；${name === '草稿' ? '草稿在审核后发生了变化，' : ''}旧review已作废，必须重新调用Checker，不得手动补改SHA`;
    }
  }

  let validation;
  try {
    validation = runValidatorJson(['--content-only', draftFile]);
  } catch (error) {
    return `第${label}集草稿无法完成review一致性诊断：${error.message}`;
  }
  if (!validation.ok || (validation.errors || 0) > 0) return `第${label}集当前草稿未通过确定性校验，review不能发布`;
  const expectedWarnings = (validation.reports || []).filter((item) => item.level === 'WARNING').map((item) => item.id);
  const actualWarnings = Array.isArray(review.warnings) ? review.warnings.map((item) => item && item.id) : [];
  if (expectedWarnings.length !== actualWarnings.length || expectedWarnings.some((id) => !actualWarnings.includes(id))) {
    const missing = expectedWarnings.filter((id) => !actualWarnings.includes(id));
    const extra = actualWarnings.filter((id) => !expectedWarnings.includes(id));
    return `第${label}集review.json的warning决定与当前草稿校验结果不一致（缺失：${missing.join('、') || '无'}；多余：${extra.join('、') || '无'}）`;
  }
  const warningIds = new Set();
  for (const item of review.warnings) {
    if (!item || typeof item.id !== 'string' || warningIds.has(item.id)) return `第${label}集review.json包含缺失或重复的warning id`;
    if (!['ACCEPT', 'FALSE_POSITIVE'].includes(item.decision) || typeof item.reason !== 'string' || !item.reason.trim()) {
      return `第${label}集review.json的warning ${item.id} 缺少合法决定或理由`;
    }
    warningIds.add(item.id);
  }

  const actualSceneCount = (readTextIfExists(draftFile).match(/^【场景\d+】（约15秒）$/gmu) || []).length;
  const decision = review.scene_count_decision;
  if (!decision || typeof decision !== 'object' || Array.isArray(decision)) return `第${label}集review.json缺少scene_count_decision`;
  if (decision.selected !== actualSceneCount || decision.minimum_executable !== true) {
    return `第${label}集review.json切分结论与当前草稿实际场数不一致`;
  }
  const requiredCounts = [...new Set([4, 5, 6, actualSceneCount])].sort((left, right) => left - right);
  const options = new Map();
  if (Array.isArray(decision.options)) {
    for (const item of decision.options) {
      if (!item || !Number.isInteger(item.scene_count) || options.has(item.scene_count)) return `第${label}集review.json包含无效或重复候选场数`;
      if (typeof item.reason !== 'string' || !item.reason.trim() || /[\r\n]/u.test(item.reason)) return `第${label}集review.json候选场数理由无效`;
      options.set(item.scene_count, item);
    }
  }
  if (!Array.isArray(decision.options) || !requiredCounts.every((count) => options.has(count))) {
    return `第${label}集review.json切分候选未覆盖4-6推荐区间和实际采用场数`;
  }
  for (const count of options.keys()) {
    if (!Number.isInteger(count) || count < 4) return `第${label}集review.json包含无效候选场数`;
    const expected = count === actualSceneCount ? 'ACCEPT' : 'REJECT';
    if (options.get(count).decision !== expected) return `第${label}集review.json候选场数决定与实际采用场数不一致`;
  }
  if (!Array.isArray(decision.boundary_audit) || decision.boundary_audit.length !== actualSceneCount - 1) {
    return `第${label}集review.json缺少完整场景边界复核`;
  }
  const boundaries = new Set();
  for (const item of decision.boundary_audit) {
    if (!item || !Number.isInteger(item.after_scene) || item.after_scene < 1 || item.after_scene >= actualSceneCount || boundaries.has(item.after_scene)) {
      return `第${label}集review.json包含无效或重复场景边界`;
    }
    if (item.decision !== 'PASS' || typeof item.reason !== 'string' || !item.reason.trim() || /[\r\n]/u.test(item.reason)) {
      return `第${label}集review.json场景边界复核决定或理由无效`;
    }
    boundaries.add(item.after_scene);
  }
  const semantic = review.semantic_state;
  if (!semantic || typeof semantic !== 'object' || Array.isArray(semantic)) return `第${label}集review.json缺少semantic_state`;
  for (const field of ['确认事实', '人物/道具变化', '结尾状态', '下一集约束']) {
    if (typeof semantic[field] !== 'string' || !semantic[field].trim() || /[\r\n]/u.test(semantic[field])) {
      return `第${label}集review.json的semantic_state.${field}无效`;
    }
  }
  return '';
}

function extractLatestReview(bookPaths, args, reviewFile) {
  const temporary = `${reviewFile}.next-${process.pid}`;
  const packetFile = path.join(bookPaths.scriptDir, `.第${pad(args.episode)}集.packet.json`);
  const draft = path.join(bookPaths.scriptDir, `.第${pad(args.episode)}集.draft.md`);
  const preflight = scriptReviewPreflight(bookPaths, args.episode, draft);
  if (!preflight.ok) {
    const rejected = { status: 1, stdout: '', stderr: `ERROR ${preflight.code}：${preflight.reason}\n` };
    process.stderr.write(rejected.stderr);
    return rejected;
  }
  fs.rmSync(temporary, { force: true });
  const extraction = runNode([REVIEW_EXTRACTOR, '--input', path.resolve(args.checkerOutput), '--output', temporary, '--episode', String(args.episode), '--request', packetFile]);
  if (extraction.status !== 0) {
    process.stdout.write(extraction.stdout);
    process.stderr.write(extraction.stderr);
    fs.rmSync(temporary, { force: true });
    return extraction;
  }
  const blocker = reviewPublishBlocker(bookPaths, args.episode, temporary, draft);
  if (blocker) {
    fs.rmSync(temporary, { force: true });
    const rejected = { ...extraction, status: 1, stdout: '', stderr: `ERROR CHECKER_REVIEW_JSON_INVALID：${blocker}\n` };
    process.stderr.write(rejected.stderr);
    return rejected;
  }
  process.stdout.write(extraction.stdout);
  process.stderr.write(extraction.stderr);
  if (fs.existsSync(reviewFile)) archiveRepairArtifact(reviewFile, bookPaths, args.episode, timestamp());
  fs.renameSync(temporary, reviewFile);
  return extraction;
}

function reviewMatchesCurrentInputs(bookPaths, episode, draftSha) {
  const files = repairArtifactFiles(bookPaths, episode);
  if (!fs.existsSync(files.review) || !fs.existsSync(files.draft) || sha256File(files.draft) !== draftSha) return false;
  return reviewPublishBlocker(bookPaths, episode, files.review, files.draft) === '';
}

function invalidateRepairCredentials(bookPaths, episode, draftSha, archiveDraftArtifacts = true, preserveCandidates = false) {
  const files = repairArtifactFiles(bookPaths, episode);
  const stamp = timestamp();
  const archived = [];
  const reusable = reviewMatchesCurrentInputs(bookPaths, episode, draftSha);
  if (reusable) return archived;
  if (fs.existsSync(files.review)) archived.push(archiveRepairArtifact(files.review, bookPaths, episode, stamp));
  if (archiveDraftArtifacts) {
    [files.checker, files.packet, ...(preserveCandidates ? [] : [files.candidates])].forEach((file) => {
      const target = archiveRepairArtifact(file, bookPaths, episode, stamp);
      if (target) archived.push(target);
    });
  }
  return archived.filter(Boolean);
}

function expireStaleReview(bookPaths, episode, draftFile) {
  const files = repairArtifactFiles(bookPaths, episode);
  if (!fs.existsSync(files.review)) return false;
  const draftSha = fs.existsSync(draftFile) ? sha256File(draftFile) : '';
  if (draftSha && reviewMatchesCurrentInputs(bookPaths, episode, draftSha)) return false;
  invalidateRepairCredentials(bookPaths, episode, draftSha, false);
  appendRunLog(bookPaths.runLog, episode, 'CHECKER_REVIEW_EXPIRED', '草稿或审查输入已变化，旧review已归档；必须重新调用Checker，不得手动补改SHA');
  return true;
}

function restoreTrustedRepairLock(bookPaths, episode, draft = '') {
  if (draft && fs.existsSync(draft)) fs.rmSync(draft, { force: true });
  const files = repairArtifactFiles(bookPaths, episode);
  [files.review, files.checker, files.packet, files.candidates].forEach((file) => {
    if (fs.existsSync(file)) archiveRepairArtifact(file, bookPaths, episode, timestamp());
  });
  setProgress(bookPaths.progress, episode, '已完成');
  appendRunLog(bookPaths.runLog, episode, 'REPAIR_RESTORED', '正式剧本与当前规范锁定一致，已恢复为已完成');
}

function commandAdoptRepair(bookPaths, args) {
  return args.apply ? withRepairLock(bookPaths, () => commandAdoptRepairUnlocked(bookPaths, args)) : commandAdoptRepairUnlocked(bookPaths, args);
}

function commandAdoptRepairUnlocked(bookPaths, args) {
  requireRangeForRepair(args);
  const episodes = listEpisodes(bookPaths).filter((episode) => episode >= args.from && episode <= args.to);
  const actions = [];
  const plan = readRepairPlan(bookPaths);
  const existing = new Map(plan.episodes.map((item) => [item.episode, item]));
  const progress = readProgress(bookPaths.progress);
  episodes.forEach((episode) => {
    const files = repairArtifactFiles(bookPaths, episode);
    if (progress.statuses.get(episode)?.status === '跳过') {
      actions.push({ episode, status: 'SKIP_PROTECTED', message: '本集已标记跳过；必须先显式unskip' });
      return;
    }
    if (!fs.existsSync(files.formal)) {
      actions.push({ episode, status: 'SKIP_NO_FORMAL', message: '没有可替换的正式稿' });
      return;
    }
    if (!fs.existsSync(files.draft)) {
      if (trustedLockReport(bookPaths, episode).ok) {
        const action = { episode, status: 'RESTORED', message: '正式稿与当前规范锁定一致，可恢复完成' };
        actions.push(action);
        if (args.apply) {
          restoreTrustedRepairLock(bookPaths, episode);
          existing.set(episode, action);
        }
        return;
      }
      if (!args.apply) {
        actions.push({ episode, status: 'REVALIDATION_REQUIRED', message: '正式稿锁已失效，需要从正式稿复制草稿后重新Checker' });
        return;
      }
      atomicWrite(files.draft, readTextIfExists(files.formal));
    }
    const formalSha = sha256File(files.formal);
    const draftSha = sha256File(files.draft);
    if (formalSha === draftSha) {
      if (trustedLockReport(bookPaths, episode).ok) {
        const action = { episode, status: 'RESTORED', message: '草稿与正式稿相同且当前锁可信，已恢复完成' };
        actions.push(action);
        if (args.apply) {
          restoreTrustedRepairLock(bookPaths, episode, files.draft);
          existing.set(episode, action);
        }
        return;
      }
    }
    const action = {
      episode,
      status: 'CHECKER_PENDING',
      publish_mode: 'REPLACE',
      base_formal_sha256: formalSha,
      draft_sha256: draftSha,
      source_sha256: safeSha256File(path.join(bookPaths.sourceDir, `第${pad(episode)}集.md`)),
      spec_sha256: safeSha256File(findUp(bookPaths.book, '剧本规范.md')),
      checker_rules_sha256: (() => {
        const spec = findUp(bookPaths.book, '剧本规范.md');
        return safeSha256File(spec ? path.join(path.dirname(spec), '.claude', 'agents', 'script-checker.md') : '');
      })(),
      adopted_at: new Date().toISOString(),
    };
    actions.push(action);
    if (args.apply) {
      invalidateRepairCredentials(bookPaths, episode, draftSha);
      setProgress(bookPaths.progress, episode, '阻塞');
      existing.set(episode, action);
      appendRunLog(bookPaths.runLog, episode, 'REPAIR_DRAFT_READY', `修复草稿已接管；旧Checker凭证按SHA失效；等待script-checker后publish --replace`);
      appendRunLog(bookPaths.runLog, episode, 'REPAIR_PENDING_CHECKER', `修复计划已登记：${path.basename(bookPaths.repairPlan)}`);
    }
  });
  actions.forEach((action) => console.log(`${args.apply ? 'APPLY' : 'DRY-RUN'} 第${pad(action.episode)}集 ${action.status} ${action.message || ''}`.trim()));
  if (!args.apply) {
    console.log('提示：加 --apply 才会接管草稿、归档过期凭证并写入修复计划');
    return;
  }
  plan.schema_version = 1;
  plan.type = 'script-repair-plan';
  plan.created_at = plan.created_at || new Date().toISOString();
  plan.episodes = [...existing.values()].sort((a, b) => a.episode - b.episode);
  saveRepairPlan(bookPaths, plan);
  console.log(`PASS 修复计划已写入：${bookPaths.repairPlan}`);
}

function repairPublishEvidence(bookPaths, entry) {
  const files = repairArtifactFiles(bookPaths, entry.episode);
  const manifestFile = path.join(bookPaths.scriptDir, `.第${pad(entry.episode)}集.manifest.json`);
  if (fs.existsSync(files.draft) || fs.existsSync(files.review)) return { ok: false, reason: '草稿或review仍存在，发布事务尚未完整结束' };
  if (!fs.existsSync(files.formal) || !fs.existsSync(manifestFile)) return { ok: false, reason: '缺少正式稿或manifest' };
  let manifest;
  try {
    manifest = readJsonFile(manifestFile);
  } catch (error) {
    return { ok: false, reason: `manifest不可读：${error.message}` };
  }
  const formalSha = sha256File(files.formal);
  if (manifest.schema_version !== 1 || manifest.type !== 'script' || manifest.episode !== entry.episode || manifest.status !== 'locked') {
    return { ok: false, reason: 'manifest身份或锁定状态不匹配' };
  }
  if (manifest.draft_sha256 !== entry.draft_sha256 || manifest.final_sha256 !== formalSha) {
    return { ok: false, reason: 'manifest未证明当前正式稿来自该修复草稿' };
  }
  if (entry.adopted_at && manifest.published_at && Date.parse(manifest.published_at) < Date.parse(entry.adopted_at)) {
    return { ok: false, reason: 'manifest发布时间早于修复接管时间' };
  }
  const lockReport = trustedLockReport(bookPaths, entry.episode);
  if (!lockReport.ok) return { ok: false, reason: `正式稿锁定复验失败：${lockReport.errors.join('；')}` };
  return {
    ok: true,
    formalSha,
    publishedAt: manifest.published_at || new Date().toISOString(),
    cleanup: [files.checker, files.packet, files.candidates].filter((file) => fs.existsSync(file)),
  };
}

function commandRepairReconcile(bookPaths, args) {
  return args.apply
    ? withRepairLock(bookPaths, () => commandRepairReconcileUnlocked(bookPaths, args))
    : commandRepairReconcileUnlocked(bookPaths, args);
}

function commandRepairReconcileUnlocked(bookPaths, args) {
  const plan = readRepairPlan(bookPaths);
  const active = plan.episodes
    .filter((item) => !['PUBLISHED', 'RESTORED'].includes(item.status))
    .filter((item) => !Number.isInteger(args.episode) || item.episode === args.episode)
    .sort((a, b) => a.episode - b.episode);
  const ready = [];
  active.forEach((entry) => {
    const evidence = repairPublishEvidence(bookPaths, entry);
    if (evidence.ok) {
      ready.push({ entry, evidence });
      console.log(`${args.apply ? 'APPLY' : 'DRY-RUN'} 第${pad(entry.episode)}集：修复发布证据完整，可补记PUBLISHED`);
    } else {
      console.log(`SKIP 第${pad(entry.episode)}集：${evidence.reason}`);
    }
  });
  if (ready.length === 0) {
    console.log(active.length === 0 ? 'PASS 没有活动修复计划需要对账' : 'PASS 没有可安全补记的修复发布');
    return;
  }
  if (!args.apply) {
    console.log('提示：加 --apply 才会更新修复计划并清理已发布集的临时文件。');
    return;
  }
  ready.forEach(({ entry, evidence }) => {
    entry.status = 'PUBLISHED';
    entry.published_at = evidence.publishedAt;
    entry.published_sha256 = evidence.formalSha;
    entry.reconciled_at = new Date().toISOString();
    evidence.cleanup.forEach((file) => fs.rmSync(file, { force: true }));
    appendRunLog(bookPaths.runLog, entry.episode, 'REPAIR_PUBLISH_RECONCILED', '已按可信manifest和SHA证据补记修复发布完成');
  });
  saveRepairPlan(bookPaths, plan);
  console.log(`PASS 已补记${ready.length}集修复发布状态`);
}

function findUp(start, name) {
  let current = path.resolve(start);
  while (true) {
    const candidate = path.join(current, name);
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(current);
    if (parent === current) return '';
    current = parent;
  }
}

function claudeGuardStatus(bookPaths) {
  const guardFile = findUp(bookPaths.book, path.join('.claude', 'hooks', 'guard-formal-artifacts.js'))
    || findUp(bookPaths.book, path.join('.claude', 'skills', 'story-board', 'scripts', 'guard-formal-artifacts.js'));
  if (!guardFile) return { ok: false, message: '缺少.claude/hooks/guard-formal-artifacts.js' };
  const settingsFiles = [
    findUp(bookPaths.book, path.join('.claude', 'settings.json')),
    findUp(bookPaths.book, path.join('.claude', 'settings.local.json')),
  ].filter(Boolean);
  if (settingsFiles.length === 0) return { ok: false, message: '缺少Claude Code settings.json/settings.local.json Hook配置' };
  let bashRegistered = false;
  let fileRegistered = false;
  for (const settingsFile of settingsFiles) {
    let settings;
    try {
      settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8').replace(/^\uFEFF/u, ''));
    } catch (_) {
      continue;
    }
    const entries = settings?.hooks?.PreToolUse;
    if (!Array.isArray(entries)) continue;
    entries.forEach((entry) => {
      const commands = Array.isArray(entry?.hooks) ? entry.hooks.map((hook) => String(hook?.command || '')) : [];
      if (!commands.some((command) => command.includes('guard-formal-artifacts.js'))) return;
      const matcher = String(entry.matcher || '').split('|');
      if (matcher.includes('Bash')) bashRegistered = true;
      if (['Write', 'Edit', 'MultiEdit'].every((name) => matcher.includes(name))) fileRegistered = true;
    });
  }
  if (!bashRegistered || !fileRegistered) return { ok: false, message: 'PreToolUse必须分别覆盖Bash和Write|Edit|MultiEdit并调用guard-formal-artifacts.js' };
  return { ok: true, message: '' };
}

function requireClaudeGuard(bookPaths) {
  const status = claudeGuardStatus(bookPaths);
  if (!status.ok) throw new Error(`CLAUDE_HOOK_MISSING：${status.message}；运行 node .claude/skills/story-board/scripts/install-claude-hook.js 后新开Claude Code会话`);
}

function episodeSourcePath(bookPaths, episode) {
  const padded = path.join(bookPaths.sourceDir, `第${pad(episode)}集.md`);
  if (fs.existsSync(padded)) return padded;
  const unpadded = path.join(bookPaths.sourceDir, `第${episode}集.md`);
  if (fs.existsSync(unpadded)) return unpadded;
  return padded;
}

function statusForEpisode(bookPaths, progressParsed, episode) {
  const label = pad(episode);
  const formal = path.join(bookPaths.scriptDir, `第${label}集.md`);
  const draft = path.join(bookPaths.scriptDir, `.第${label}集.draft.md`);
  const review = path.join(bookPaths.scriptDir, `.第${label}集.review.json`);
  const manifest = path.join(bookPaths.scriptDir, `.第${label}集.manifest.json`);
  const source = episodeSourcePath(bookPaths, episode);
  const status = progressParsed.statuses.get(episode)?.status || '待写';
  return {
    episode,
    label,
    status,
    source,
    source_exists: fs.existsSync(source),
    formal,
    formal_exists: fs.existsSync(formal),
    draft,
    draft_exists: fs.existsSync(draft),
    review,
    review_exists: fs.existsSync(review),
    manifest,
    manifest_exists: fs.existsSync(manifest),
  };
}

function sourceMetrics(text) {
  const compact = text.replace(/\s+/gu, '');
  const paragraphs = text.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  const dialogueMarks = (text.match(/[“”"：:]/gu) || []).length;
  const risk_tags = [];
  if (compact.length > 2600) risk_tags.push('SOURCE_LONG');
  if (dialogueMarks > 80) risk_tags.push('DIALOGUE_DENSE');
  if (paragraphs.length > 45) risk_tags.push('MANY_PARAGRAPHS');
  if (/回忆|闪回|梦|幻觉|心声|内心/u.test(text)) risk_tags.push('VOICE_OR_FLASHBACK');
  if (/同时|众人|所有人|人群|围观/u.test(text)) risk_tags.push('MULTI_PERSON_REACTION');
  if (/递给|交给|接过|拿出|收起|令牌|书|剑|药|符/u.test(text)) risk_tags.push('PROP_TRANSFER');
  return {
    chars: compact.length,
    paragraphs: paragraphs.length,
    dialogue_marks: dialogueMarks,
    risk_tags,
  };
}

function extractStateEntry(stateText, episode) {
  const label = pad(episode);
  const marker = `### 第${label}集审核`;
  const start = stateText.indexOf(marker);
  if (start < 0) return '';
  const rest = stateText.slice(start + marker.length);
  const next = rest.search(/^### 第\d{2}集审核/mu);
  const body = next >= 0 ? rest.slice(0, next) : rest;
  return `${marker}${body}`.trim();
}

function extractLastScene(scriptText) {
  if (!scriptText) return '';
  const headings = [...scriptText.matchAll(/^【场景\d+】/gmu)];
  const last = headings.length > 0 ? scriptText.slice(headings[headings.length - 1].index) : scriptText.slice(-1200);
  return last.replace(/\n---[\s\S]*$/u, '').replace(/\n\*\*【本集完】\*\*[\s\S]*$/u, '').trim().slice(-2000);
}

function diagnose(bookPaths) {
  const issues = [];
  const guard = claudeGuardStatus(bookPaths);
  if (!guard.ok) issues.push({ level: 'ERROR', code: 'CLAUDE_HOOK_MISSING', episode: null, message: `${guard.message}；运行install-claude-hook.js后新开Claude Code会话` });
  const progressParsed = readProgress(bookPaths.progress);
  let repairEpisodes = new Set();
  try {
    repairEpisodes = new Set((readRepairPlan(bookPaths).episodes || [])
      .filter((item) => !['PUBLISHED', 'RESTORED'].includes(item.status))
      .map((item) => item.episode));
  } catch (error) {
    issues.push({ level: 'ERROR', code: 'REPAIR_PLAN_INVALID', episode: null, message: error.message });
  }
  if (!fs.existsSync(bookPaths.progress)) issues.push({ level: 'ERROR', code: 'PROGRESS_MISSING', episode: null, message: '缺少00_剧本进度.txt' });
  if (!fs.existsSync(bookPaths.state)) issues.push({ level: 'ERROR', code: 'STATE_MISSING', episode: null, message: '缺少00_剧本状态.md' });
  if (!fs.existsSync(bookPaths.runLog)) issues.push({ level: 'WARNING', code: 'RUN_LOG_MISSING', episode: null, message: '缺少00_剧本运行日志.md' });
  if ([...progressParsed.statuses.values()].some((item) => item.status === '已完成') && !fs.existsSync(bookPaths.summary)) {
    issues.push({ level: 'WARNING', code: 'SUMMARY_MISSING', episode: null, message: '存在已完成剧本但缺少00_剧本完成总结.md' });
  }

  if (!fs.existsSync(bookPaths.scriptDir)) return issues;
  const episodes = listEpisodes(bookPaths);
  const validation = batchValidation(bookPaths.scriptDir);
  episodes.forEach((episode) => {
    const label = pad(episode);
    const status = progressParsed.statuses.get(episode)?.status;
    const formal = path.join(bookPaths.scriptDir, `第${label}集.md`);
    const draft = path.join(bookPaths.scriptDir, `.第${label}集.draft.md`);
    const review = path.join(bookPaths.scriptDir, `.第${label}集.review.json`);
    const manifest = path.join(bookPaths.scriptDir, `.第${label}集.manifest.json`);
    if (status === '已完成') {
      if (!fs.existsSync(formal)) issues.push({ level: 'ERROR', code: 'COMPLETED_WITHOUT_FORMAL', episode, message: `第${label}集标记已完成但正式剧本不存在` });
      else if (validation.globalLockError || validation.lockErrorEpisodes.has(episode)) issues.push({ level: 'ERROR', code: 'COMPLETED_WITHOUT_LOCK', episode, message: `第${label}集已完成但锁定校验失败` });
    }
    if (fs.existsSync(formal)) {
      const errorCount = validation.contentErrorsByEpisode.get(episode) || 0;
      if (errorCount > 0) {
        issues.push({ level: 'ERROR', code: 'FORMAL_CONTENT_INVALID', episode, message: `第${label}集正式剧本内容校验失败：${errorCount}项错误；不能发布或视为完成` });
      }
      if (!fs.existsSync(manifest)) {
        issues.push({ level: 'ERROR', code: status === '已完成' ? 'MANIFEST_MISSING' : 'UNPUBLISHED_FORMAL_FILE', episode, message: `第${label}集正式剧本缺少发布manifest，疑似未通过发布器落盘` });
      }
    }
    if (fs.existsSync(formal) && (!status || status === '待写')) {
      issues.push(repairEpisodes.has(episode)
        ? { level: 'NOTE', code: 'REPAIR_PENDING_CHECKER', episode, message: `第${label}集修复草稿已登记，正式剧本等待Checker后覆盖发布` }
        : { level: 'ERROR', code: 'FORMAL_WITH_PENDING_STATUS', episode, message: `第${label}集正式剧本存在但进度为${status || '缺失'}` });
    }
    if (fs.existsSync(draft) && !fs.existsSync(formal)) issues.push({ level: 'NOTE', code: 'DRAFT_ONLY', episode, message: `第${label}集存在草稿，尚未发布` });
    if (fs.existsSync(draft) && fs.existsSync(formal)) issues.push(repairEpisodes.has(episode)
      ? { level: 'NOTE', code: 'REPAIR_DRAFT_ACTIVE', episode, message: `第${label}集活动修复草稿等待Checker` }
      : { level: 'WARNING', code: 'ORPHAN_DRAFT', episode, message: `第${label}集正式剧本与草稿并存` });
    if (fs.existsSync(draft) && fs.existsSync(review)) {
      const blocker = reviewPublishBlocker(bookPaths, episode, review, draft);
      if (blocker) issues.push({ level: 'WARNING', code: 'CHECKER_REVIEW_JSON_INVALID', episode, message: blocker });
    }
    if (fs.existsSync(review) && !fs.existsSync(draft)) issues.push({ level: 'WARNING', code: 'REVIEW_WITHOUT_DRAFT', episode, message: `第${label}集存在review但缺少草稿` });
  });
  return issues;
}

function timestamp(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
    String(date.getHours()).padStart(2, '0'),
    String(date.getMinutes()).padStart(2, '0'),
    String(date.getSeconds()).padStart(2, '0'),
  ].join('');
}

function trustedLockReport(bookPaths, episode) {
  const label = pad(episode);
  const specPath = findUp(bookPaths.book, '剧本规范.md');
  const root = specPath ? path.dirname(specPath) : '';
  const files = {
    formal: path.join(bookPaths.scriptDir, `第${label}集.md`),
    source: path.join(bookPaths.sourceDir, `第${label}集.md`),
    manifest: path.join(bookPaths.scriptDir, `.第${label}集.manifest.json`),
    spec: specPath,
    checker: root ? path.join(root, '.claude', 'agents', 'script-checker.md') : '',
  };
  const errors = [];
  Object.entries(files).forEach(([name, file]) => {
    if (!file || !fs.existsSync(file)) errors.push(`${name}不存在`);
  });
  if (errors.length > 0) return { ok: false, episode, label, errors, files };
  const content = contentErrors(files.formal);
  if (content.length > 0) errors.push(`正式稿内容校验失败${content.length}项`);
  let manifest = null;
  try {
    manifest = readJsonFile(files.manifest);
  } catch (error) {
    errors.push(`manifest不是合法JSON：${error.message}`);
  }
  if (manifest) {
    if (manifest.schema_version !== 1 || manifest.type !== 'script' || manifest.status !== 'locked' || manifest.episode !== episode) {
      errors.push('manifest基础字段不是已锁剧本凭证');
    }
    [
      ['source_sha256', files.source, true],
      ['final_sha256', files.formal, true],
      ['spec_sha256', files.spec, false],
      ['checker_rules_sha256', files.checker, false],
    ].forEach(([field, file, mustMatchCurrent]) => {
      const recorded = String(manifest[field] || '').toLowerCase();
      if (!/^[a-f0-9]{64}$/u.test(recorded)) errors.push(`manifest缺少合法${field}`);
      else if (mustMatchCurrent && recorded !== sha256File(file)) errors.push(`${field}与当前文件不一致`);
    });
  }
  return { ok: errors.length === 0, episode, label, errors, files, manifest };
}

function archiveReconciledDraft(bookPaths, episode) {
  const label = pad(episode);
  const draft = path.join(bookPaths.scriptDir, `.第${label}集.draft.md`);
  const formal = path.join(bookPaths.scriptDir, `第${label}集.md`);
  if (!fs.existsSync(draft)) return null;
  if (fs.existsSync(formal) && sha256File(draft) === sha256File(formal)) {
    fs.rmSync(draft, { force: true });
    return `DROP .第${label}集.draft.md（与正式剧本内容相同）`;
  }
  const history = path.join(bookPaths.scriptDir, '.history', `第${label}集`);
  fs.mkdirSync(history, { recursive: true });
  const digest = sha256File(draft);
  const duplicate = fs.readdirSync(history, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.startsWith('草稿-') && entry.name.endsWith('.md'))
    .map((entry) => path.join(history, entry.name))
    .find((file) => sha256File(file) === digest);
  if (duplicate) {
    fs.rmSync(draft, { force: true });
    return `DEDUP .第${label}集.draft.md → ${path.relative(bookPaths.scriptDir, duplicate)}`;
  }
  const target = path.join(history, `草稿-${timestamp()}-${digest.slice(0, 8)}.md`);
  fs.renameSync(draft, target);
  return `MOVE .第${label}集.draft.md → ${path.relative(bookPaths.scriptDir, target)}`;
}

function commandReconcileLocks(bookPaths, args) {
  const progressParsed = readProgress(bookPaths.progress);
  const episodes = (Number.isInteger(args.episode) && args.episode > 0 ? [args.episode] : listEpisodes(bookPaths))
    .filter((episode) => (!Number.isInteger(args.from) || episode >= args.from) && (!Number.isInteger(args.to) || episode <= args.to));
  const actions = [];
  const skipped = [];
  episodes.forEach((episode) => {
    if (repairPlanEntry(bookPaths, episode)) {
      skipped.push(`SKIP 第${pad(episode)}集：存在活动修复计划，禁止用旧锁对账覆盖修复流程`);
      return;
    }
    const report = trustedLockReport(bookPaths, episode);
    if (!report.ok) {
      const hasFormalOrManifest = fs.existsSync(path.join(bookPaths.scriptDir, `第${report.label}集.md`))
        || fs.existsSync(path.join(bookPaths.scriptDir, `.第${report.label}集.manifest.json`));
      if (hasFormalOrManifest) skipped.push(`SKIP 第${report.label}集：${report.errors.join('；')}`);
      return;
    }
    const status = progressParsed.statuses.get(episode)?.status || '缺失';
    const temporaryFiles = [
      `.第${report.label}集.packet.json`,
      `.第${report.label}集.candidates.md`,
      `.第${report.label}集.checker.txt`,
      `.第${report.label}集.review.json`,
    ].map((name) => path.join(bookPaths.scriptDir, name)).filter((file) => fs.existsSync(file));
    const draft = path.join(bookPaths.scriptDir, `.第${report.label}集.draft.md`);
    if (status !== '已完成' || fs.existsSync(draft) || temporaryFiles.length > 0) {
      actions.push({ episode, label: report.label, status, draft, temporaryFiles });
    }
  });

  [...skipped, ...actions.map((action) => {
    const clean = [
      fs.existsSync(action.draft) ? '草稿归档/去重' : '',
      action.temporaryFiles.length ? `清理${action.temporaryFiles.length}个临时文件` : '',
    ].filter(Boolean).join('，') || '仅恢复进度';
    return `${args.apply ? 'APPLY' : 'DRY-RUN'} 第${action.label}集：${action.status} → 已完成；${clean}`;
  })].forEach((line) => console.log(line));

  if (actions.length === 0) {
    console.log(skipped.length > 0 ? 'PASS 没有可对账恢复的锁定剧本' : 'PASS 锁定状态已经干净');
    return;
  }
  if (!args.apply) {
    console.log('提示：加 --apply 才会写入进度并清理临时文件。');
    return;
  }

  const backupDir = path.join(bookPaths.scriptDir, '.history', '状态对账');
  fs.mkdirSync(backupDir, { recursive: true });
  fs.copyFileSync(bookPaths.progress, path.join(backupDir, `00_剧本进度-${timestamp()}.txt`));
  actions.forEach((action) => {
    const originalProgress = readTextIfExists(bookPaths.progress);
    setProgress(bookPaths.progress, action.episode, '已完成');
    if (!lockOk(bookPaths.scriptDir, action.episode)) {
      atomicWrite(bookPaths.progress, originalProgress);
      appendRunLog(bookPaths.runLog, action.episode, 'RECONCILE_LOCK_FAILED', 'manifest可信校验通过，但恢复进度后锁定复验失败，已回滚进度');
      console.log(`SKIP 第${action.label}集：恢复进度后锁定复验失败，已回滚`);
      return;
    }
    const draftResult = archiveReconciledDraft(bookPaths, action.episode);
    if (draftResult) console.log(draftResult);
    action.temporaryFiles.forEach((file) => {
      if (fs.existsSync(file)) {
        fs.rmSync(file, { force: true });
        console.log(`DROP ${path.basename(file)}`);
      }
    });
    appendRunLog(bookPaths.runLog, action.episode, 'RECONCILED_LOCK', '已按可信manifest恢复已完成状态并清理临时文件');
  });
  console.log('PASS 锁定对账完成');
}

function printIssues(issues) {
  if (issues.length === 0) {
    console.log('PASS 未发现状态问题');
    return 0;
  }
  issues.forEach((issue) => {
    const episode = issue.episode ? ` 第${pad(issue.episode)}集` : '';
    console.log(`[${issue.level}][${issue.code}]${episode} ${issue.message}`);
  });
  const errors = issues.filter((issue) => issue.level === 'ERROR').length;
  const warnings = issues.filter((issue) => issue.level === 'WARNING').length;
  const notes = issues.filter((issue) => issue.level === 'NOTE').length;
  console.log(`汇总：${errors}错误，${warnings}警告，${notes}提示`);
  return errors;
}

function requireRange(args) {
  if (!Number.isInteger(args.from) || args.from < 1) throw new Error('缺少有效 --from N');
  if (!Number.isInteger(args.to) || args.to < args.from) throw new Error('缺少有效 --to N，且必须大于等于 --from');
  if (!Number.isInteger(args.batchSize) || args.batchSize < 1 || args.batchSize > MAX_BATCH_SIZE) {
    throw new Error(`--batch-size 必须是1-${MAX_BATCH_SIZE}之间的整数`);
  }
}

function requireRangeForRepair(args) {
  if (!Number.isInteger(args.from) || args.from < 1) throw new Error('缺少有效 --from N');
  if (!Number.isInteger(args.to) || args.to < args.from) throw new Error('缺少有效 --to N，且必须大于等于 --from');
}

function loadBatchPlan(bookPaths) {
  if (!fs.existsSync(bookPaths.batchPlan)) throw new Error('缺少批量调度计划，请先运行 plan --from N --to N');
  try {
    const plan = JSON.parse(fs.readFileSync(bookPaths.batchPlan, 'utf8'));
    if (!Number.isInteger(plan.from) || !Number.isInteger(plan.to) || !Number.isInteger(plan.batch_size)) throw new Error('字段不完整');
    if (plan.from < 1 || plan.to < plan.from || plan.batch_size < 1 || plan.batch_size > MAX_BATCH_SIZE) throw new Error('字段范围非法');
    if (!Array.isArray(plan.completed_episodes)) plan.completed_episodes = [];
    plan.completed_episodes = [...new Set(plan.completed_episodes.map((episode) => Number(episode)).filter((episode) => Number.isInteger(episode) && episode >= plan.from && episode <= plan.to))];
    plan.replace = Boolean(plan.replace);
    return plan;
  } catch (error) {
    throw new Error(`批量调度计划不可读：${error.message}`);
  }
}

function saveBatchPlan(bookPaths, plan) {
  atomicWrite(bookPaths.batchPlan, `${JSON.stringify(plan, null, 2)}\n`);
}

function planEpisodes(from, to) {
  const episodes = [];
  for (let episode = from; episode <= to; episode += 1) episodes.push(episode);
  return episodes;
}

function blockingIssuesForRange(bookPaths, from, to, replace = false) {
  const issues = diagnose(bookPaths).filter((issue) => {
    if (issue.level !== 'ERROR') return false;
    if (replace && REPLACE_REPAIRABLE_CODES.has(issue.code)) return false;
    if (!Number.isInteger(issue.episode)) return true;
    return issue.episode >= from && issue.episode <= to;
  });
  for (let episode = from; episode <= to; episode += 1) {
    const source = episodeSourcePath(bookPaths, episode);
    if (!fs.existsSync(source)) {
      issues.push({ level: 'ERROR', code: 'SOURCE_MISSING', episode, message: `第${pad(episode)}集正文不存在：${source}` });
    }
  }
  return issues;
}

function summarizePlan(bookPaths, plan) {
  const parsed = readProgress(bookPaths.progress);
  const summary = { 待写: 0, 已完成: 0, 跳过: 0, 阻塞: 0, 缺失: 0 };
  const details = planEpisodes(plan.from, plan.to).map((episode) => {
    const status = parsed.statuses.get(episode)?.status || '缺失';
    summary[status] += 1;
    return { episode, status };
  });
  return { summary, details };
}

function computeNextBatch(bookPaths, plan, verifyRange = true) {
  if (verifyRange) {
    const blockers = blockingIssuesForRange(bookPaths, plan.from, plan.to, Boolean(plan.replace));
    if (blockers.length > 0) return { blocked: true, blockers, episodes: [] };
  }
  const parsed = readProgress(bookPaths.progress);
  const completedRewrite = new Set(Array.isArray(plan.completed_episodes) ? plan.completed_episodes : []);
  for (let batchFrom = plan.from; batchFrom <= plan.to; batchFrom += plan.batch_size) {
    const batchTo = Math.min(plan.to, batchFrom + plan.batch_size - 1);
    const candidates = [];
    for (let episode = batchFrom; episode <= batchTo; episode += 1) {
      const status = parsed.statuses.get(episode)?.status || '待写';
      if (status === '阻塞') {
        return {
          blocked: true,
          blockers: [{ level: 'ERROR', code: 'BLOCKED_EPISODE_IN_PLAN', episode, message: `第${pad(episode)}集处于阻塞状态` }],
          episodes: [],
          batch: { from: batchFrom, to: batchTo },
          current_episode: candidates.length > 0 ? candidates[0] : episode,
        };
      }
      if (status === '待写' || (plan.replace && status === '已完成' && !completedRewrite.has(episode))) candidates.push(episode);
    }
    if (candidates.length > 0) {
      return {
        blocked: false,
        blockers: [],
        episodes: candidates,
        batch: { from: batchFrom, to: batchTo },
        current_episode: candidates[0],
      };
    }
  }
  return { blocked: false, blockers: [], episodes: [], batch: null, current_episode: null };
}

function requireSequentialTurn(bookPaths, episode, allowRepair = false) {
  if (allowRepair && repairPlanEntry(bookPaths, episode)) return;
  if (!fs.existsSync(bookPaths.batchPlan)) return;
  const plan = loadBatchPlan(bookPaths);
  if (episode < plan.from || episode > plan.to) return;
  const next = computeNextBatch(bookPaths, plan, false);
  if (next.blocked) {
    const first = next.blockers[0];
    if (first?.code === 'BLOCKED_EPISODE_IN_PLAN' && first.episode === episode && next.current_episode === episode) return;
    throw new Error(`BATCH_BLOCKED：${first ? first.message : '当前批次存在阻塞问题'}`);
  }
  if (!Number.isInteger(next.current_episode)) throw new Error(`BATCH_COMPLETE：第${pad(plan.from)}-${pad(plan.to)}集批量调度已经完成`);
  if (next.current_episode !== episode) {
    throw new Error(`SEQUENTIAL_GATE：当前只能处理第${pad(next.current_episode)}集；必须完成 Writer→校验→Checker→修复→发布锁定后，才能进入第${pad(episode)}集`);
  }
}

function commandPlan(bookPaths, args) {
  requireRange(args);
  const plan = {
    schema_version: 1,
    book: path.basename(bookPaths.book),
    from: args.from,
    to: args.to,
    batch_size: args.batchSize,
    replace: args.replace,
    completed_episodes: [],
    created_at: new Date().toISOString(),
  };
  atomicWrite(bookPaths.batchPlan, `${JSON.stringify(plan, null, 2)}\n`);
  appendRunLog(bookPaths.runLog, null, 'BATCH_PLAN', `第${pad(args.from)}-${pad(args.to)}集，每批${args.batchSize}集${args.replace ? '，REPLACE' : ''}`);
  const result = computeNextBatch(bookPaths, plan);
  if (args.json) {
    console.log(JSON.stringify({ plan, next: result }, null, 2));
    return;
  }
  console.log(`PASS 已创建批量调度：第${pad(args.from)}-${pad(args.to)}集，每批${args.batchSize}集${args.replace ? '，重写模式' : ''}`);
  if (result.blocked) {
    console.log('当前不可开始，存在阻塞问题：');
    printIssues(result.blockers);
  } else if (result.episodes.length > 0) {
    console.log(`下一批：第${pad(result.episodes[0])}-${pad(result.episodes[result.episodes.length - 1])}集（${result.episodes.map((episode) => `第${pad(episode)}集`).join('、')}）`);
  } else {
    console.log('范围内没有待写集。');
  }
}

function buildRangePlan(bookPaths, args) {
  requireRange(args);
  const parsed = readProgress(bookPaths.progress);
  const issues = diagnose(bookPaths);
  const rows = planEpisodes(args.from, args.to).map((episode) => {
    const item = statusForEpisode(bookPaths, parsed, episode);
    const sourceText = item.source_exists ? readTextIfExists(item.source) : '';
    const metrics = item.source_exists ? sourceMetrics(sourceText) : { chars: 0, paragraphs: 0, dialogue_marks: 0, risk_tags: ['SOURCE_MISSING'] };
    const episodeIssues = issues
      .filter((issue) => issue.episode === episode)
      .map((issue) => (args.replace && REPLACE_REPAIRABLE_CODES.has(issue.code) ? `REWRITE:${issue.code}` : `${issue.level}:${issue.code}`));
    if (!item.source_exists) episodeIssues.push('ERROR:SOURCE_MISSING');
    if (item.status === '阻塞') episodeIssues.push('ERROR:BLOCKED_STATUS');
    return {
      episode,
      status: item.status,
      source_exists: item.source_exists,
      formal_exists: item.formal_exists,
      draft_exists: item.draft_exists,
      chars: metrics.chars,
      paragraphs: metrics.paragraphs,
      dialogue_marks: metrics.dialogue_marks,
      risk_tags: metrics.risk_tags,
      issues: episodeIssues,
    };
  });
  const batches = [];
  let current = [];
  rows.forEach((row) => {
    if ((row.status === '待写' || (args.replace && row.status === '已完成')) && row.source_exists && !row.issues.some((issue) => issue.startsWith('ERROR:'))) current.push(row.episode);
    if (current.length === args.batchSize) {
      batches.push(current);
      current = [];
    }
  });
  if (current.length > 0) batches.push(current);
  return {
    schema_version: 1,
    book: path.basename(bookPaths.book),
    from: args.from,
    to: args.to,
    batch_size: args.batchSize,
    replace: args.replace,
    created_at: new Date().toISOString(),
    summary: rows.reduce((acc, row) => {
      acc[row.status] = (acc[row.status] || 0) + 1;
      if (!row.source_exists) acc.缺正文 += 1;
      if (row.issues.some((issue) => issue.startsWith('ERROR:'))) acc.硬问题 += 1;
      return acc;
    }, { 待写: 0, 已完成: 0, 跳过: 0, 阻塞: 0, 缺正文: 0, 硬问题: 0 }),
    recommended_batches: batches,
    episodes: rows,
  };
}

function rangePlanMarkdown(plan) {
  const lines = [
    '# 剧本范围规划',
    '',
    `- 书目：${plan.book}`,
    `- 范围：第${pad(plan.from)}-${pad(plan.to)}集`,
    `- 模式：${plan.replace ? 'REPLACE' : 'NORMAL'}`,
    `- 批大小：${plan.batch_size}`,
    `- 生成时间：${plan.created_at}`,
    `- 汇总：待写${plan.summary.待写}，已完成${plan.summary.已完成}，跳过${plan.summary.跳过}，阻塞${plan.summary.阻塞}，缺正文${plan.summary.缺正文}，硬问题${plan.summary.硬问题}`,
    '',
    '## 建议批次',
    '',
  ];
  if (plan.recommended_batches.length === 0) lines.push('- 无可直接处理批次');
  plan.recommended_batches.forEach((batch, index) => {
    lines.push(`- 批次${index + 1}：第${pad(batch[0])}-${pad(batch[batch.length - 1])}集（${batch.map((episode) => `第${pad(episode)}集`).join('、')}）`);
  });
  lines.push('', '## 分集侦察表', '', '| 集数 | 状态 | 正文 | 正式 | 草稿 | 字数 | 段落 | 风险 | 问题 |', '|---|---|---|---|---|---:|---:|---|---|');
  plan.episodes.forEach((row) => {
    lines.push([
      `第${pad(row.episode)}集`,
      row.status,
      row.source_exists ? '有' : '缺',
      row.formal_exists ? '有' : '无',
      row.draft_exists ? '有' : '无',
      row.chars,
      row.paragraphs,
      row.risk_tags.length ? row.risk_tags.join('、') : '无',
      row.issues.length ? row.issues.join('、') : '无',
    ].join(' | ').replace(/^/u, '| ').replace(/$/u, ' |'));
  });
  lines.push('', '> 范围规划只做侦察和拆批，不是完成凭证；正式完成仍以进度、状态审核和SHA锁为准。', '');
  return lines.join('\n');
}

function commandRangePlan(bookPaths, args) {
  const plan = buildRangePlan(bookPaths, args);
  const batchPlan = {
    schema_version: 1,
    book: plan.book,
    from: plan.from,
    to: plan.to,
    batch_size: plan.batch_size,
    replace: plan.replace,
    completed_episodes: [],
    created_at: plan.created_at,
  };
  atomicWrite(bookPaths.rangePlanJson, `${JSON.stringify(plan, null, 2)}\n`);
  atomicWrite(bookPaths.rangePlanMd, rangePlanMarkdown(plan));
  atomicWrite(bookPaths.batchPlan, `${JSON.stringify(batchPlan, null, 2)}\n`);
  appendRunLog(bookPaths.runLog, null, 'RANGE_PLAN', `第${pad(plan.from)}-${pad(plan.to)}集，每批${plan.batch_size}集${plan.replace ? '，REPLACE' : ''}`);
  if (args.json) {
    console.log(JSON.stringify(plan, null, 2));
    process.exitCode = plan.summary.硬问题 > 0 ? 1 : 0;
    return;
  }
  console.log(`PASS 已生成范围规划：${bookPaths.rangePlanMd}`);
  console.log(`调度计划：第${pad(plan.from)}-${pad(plan.to)}集，每批${plan.batch_size}集${plan.replace ? '，重写模式' : ''}`);
  console.log(`汇总：待写${plan.summary.待写}，已完成${plan.summary.已完成}，跳过${plan.summary.跳过}，阻塞${plan.summary.阻塞}，缺正文${plan.summary.缺正文}，硬问题${plan.summary.硬问题}`);
  if (plan.summary.硬问题 > 0) process.exitCode = 1;
}

function validationSnapshot(draftFile, payload) {
  const warnings = (payload.reports || [])
    .filter((item) => item.level === 'WARNING')
    .map((item) => ({
      id: item.id,
      code: item.code,
      location: item.location || '',
      message: item.message || '',
    }));
  return {
    validator_sha256: sha256File(VALIDATOR),
    draft_sha256: sha256File(draftFile),
    ok: payload.ok === true,
    errors: payload.errors || 0,
    warning_count: warnings.length,
    warnings,
  };
}

function buildPacket(bookPaths, episode, options = {}) {
  const parsed = readProgress(bookPaths.progress);
  const item = statusForEpisode(bookPaths, parsed, episode);
  if (!item.source_exists) throw new Error(`第${pad(episode)}集正文不存在：${item.source}`);
  const sourceText = readTextIfExists(item.source);
  const previous = episode > 1 ? statusForEpisode(bookPaths, parsed, episode - 1) : null;
  const stateText = readTextIfExists(bookPaths.state);
  const previousScript = previous && previous.formal_exists ? readTextIfExists(previous.formal) : '';
  const currentDraft = item.draft_exists ? readTextIfExists(item.draft) : '';
  const candidateFile = path.join(bookPaths.scriptDir, `.第${pad(episode)}集.candidates.md`);
  const spec = findUp(bookPaths.book, '剧本规范.md');
  const checker = findUp(bookPaths.book, path.join('.claude', 'agents', 'script-checker.md'));
  const specText = readTextIfExists(spec);
  const checkerText = readTextIfExists(checker);
  const acceptedSplit = publishedSceneSplitLock(bookPaths, episode);
  const validation = item.draft_exists
    ? (options.validation || validationSnapshot(item.draft, runValidatorJson(['--content-only', item.draft])))
    : null;
  const packet = {
    schema_version: 1,
    book: path.basename(bookPaths.book),
    episode,
    created_at: new Date().toISOString(),
    status: item.status,
    paths: {
      book: bookPaths.book,
      source: item.source,
      script_dir: bookPaths.scriptDir,
      formal: item.formal,
      draft: item.draft,
      review: item.review,
      candidates: candidateFile,
      state: bookPaths.state,
      progress: bookPaths.progress,
      spec,
      checker_rules: checker,
    },
    source: {
      sha256: sha256Text(sourceText),
      metrics: sourceMetrics(sourceText),
      text: sourceText,
    },
    spec_sha256: specText ? sha256Text(specText) : '',
    checker_rules_sha256: checkerText ? sha256Text(checkerText) : '',
    previous: previous ? {
      episode: episode - 1,
      status: previous.status,
      formal_exists: previous.formal_exists,
      audit_entry: extractStateEntry(stateText, episode - 1),
      last_scene_excerpt: extractLastScene(previousScript),
    } : null,
    current: {
      formal_exists: item.formal_exists,
      draft_exists: item.draft_exists,
      draft_sha256: item.draft_exists ? sha256Text(currentDraft) : '',
      candidates_exists: fs.existsSync(candidateFile),
      candidate_sha256: fs.existsSync(candidateFile) ? sha256File(candidateFile) : '',
      validation,
      accepted_scene_split: acceptedSplit,
      audit_entry: extractStateEntry(stateText, episode),
    },
    instructions: [
      '正文是唯一剧情事实源。',
      '影响对白、动作、决定或后续剧情的情绪变化，必须依据正文写清触发、真实变化、必要掩饰和行为后果；不得新增人物态度或关系。',
      '情绪逻辑直接融入场景描述和必要对白，不输出“情绪起点、触发信息、真实情绪、外在伪装、情绪锚点”等固定字段，不提前锁定非剧情必要的分镜细节。',
      '写作前如packet的source.sha256与当前正文不一致，必须重新prepare。',
      '提交Checker前如packet.current.draft_sha256与当前草稿不一致，必须重新运行write刷新packet。',
      'packet.review_request由程序绑定五个输入SHA、warning索引、实际场数和边界；Checker只输出REVIEW_DECISION_JSON，以request_sha256绑定当前版本，不复制SHA和长warning id。',
      'packet.current.validation.warnings是当前草稿确定性校验的权威warning清单；Checker按review_request.warning_ids索引逐项输出index/decision/reason，不得依据候选表猜warning、不得使用disposition字段。',
      'current.accepted_scene_split是上一正式版本经Checker采纳的切分锁；当前候选表应明确继续采用或说明修订理由，Checker独立核对当前草稿是否落实，不得把历史结论当作自动PASS。',
      '每集仍必须执行Writer→Checker→修复→Checker复检→publish，packet不能替代Checker。',
      '正式发布只能通过story-script.js publish。',
    ],
  };
  if (item.draft_exists && fs.existsSync(candidateFile) && validation) {
    const selectedSceneCount = (currentDraft.match(/^【场景\d+】（约15秒）$/gmu) || []).length;
    packet.review_request = buildScriptRequest({
      episode,
      source_sha256: packet.source.sha256,
      script_sha256: packet.current.draft_sha256,
      spec_sha256: packet.spec_sha256,
      checker_rules_sha256: packet.checker_rules_sha256,
      candidate_sha256: packet.current.candidate_sha256,
      warning_ids: (validation.warnings || []).map((item) => item.id),
      selected_scene_count: selectedSceneCount,
    });
  }
  return packet;
}

function publishedSceneSplitLock(bookPaths, episode) {
  const label = pad(episode);
  const formal = path.join(bookPaths.scriptDir, `第${label}集.md`);
  const manifestFile = path.join(bookPaths.scriptDir, `.第${label}集.manifest.json`);
  if (!fs.existsSync(formal) || !fs.existsSync(manifestFile)) return null;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  } catch (_) {
    return null;
  }
  const decision = manifest && manifest.scene_count_decision;
  if (manifest.status !== 'locked' || manifest.episode !== episode
    || manifest.final_sha256 !== sha256File(formal)
    || !decision || typeof decision !== 'object' || Array.isArray(decision)) return null;
  return {
    status: 'CHECKER_ACCEPTED',
    final_sha256: manifest.final_sha256,
    candidate_sha256: manifest.candidate_sha256 || '',
    decision_sha256: sha256Text(JSON.stringify(decision)),
    decision,
  };
}

function refreshPacket(bookPaths, episode, options = {}) {
  const packet = buildPacket(bookPaths, episode, options);
  const packetFile = path.join(bookPaths.scriptDir, `.第${pad(episode)}集.packet.json`);
  atomicWrite(packetFile, `${JSON.stringify(packet, null, 2)}\n`);
  return packetFile;
}

function commandPrepare(bookPaths, args) {
  requireEpisode(args);
  requireClaudeGuard(bookPaths);
  requireSequentialTurn(bookPaths, args.episode);
  const packetFile = refreshPacket(bookPaths, args.episode);
  const packet = JSON.parse(fs.readFileSync(packetFile, 'utf8'));
  appendRunLog(bookPaths.runLog, args.episode, 'PREPARED', `生成写作任务包 ${path.basename(packetFile)}`);
  if (args.json) {
    console.log(JSON.stringify(packet, null, 2));
    return;
  }
  console.log(`PASS 已生成写作任务包：${packetFile}`);
  console.log(`正文：${packet.source.metrics.chars}字，风险：${packet.source.metrics.risk_tags.length ? packet.source.metrics.risk_tags.join('、') : '无'}`);
}

function commandWrite(bookPaths, args) {
  requireEpisode(args);
  requireClaudeGuard(bookPaths);
  requireSequentialTurn(bookPaths, args.episode, args.repair);
  const label = pad(args.episode);
  const parsed = readProgress(bookPaths.progress);
  const status = parsed.statuses.get(args.episode)?.status || '待写';
  if (status === '跳过') throw new Error(`第${label}集已标记跳过；必须先 unskip，不能 write 或 --force`);
  const repairEntry = args.repair ? repairPlanEntry(bookPaths, args.episode) : null;
  if (args.repair && !repairEntry) throw new Error(`第${label}集没有活动修复计划；先执行 adopt-repair --apply`);
  if (status === '阻塞' && !args.force && !args.replace && !args.repair) throw new Error(`第${label}集处于阻塞状态；确认重写时使用 --force 或创建 --replace 调度`);

  let plan = null;
  let replaceFromPlan = false;
  if (fs.existsSync(bookPaths.batchPlan)) {
    plan = loadBatchPlan(bookPaths);
    replaceFromPlan = Boolean(plan.replace && args.episode >= plan.from && args.episode <= plan.to);
  }

  const formal = path.join(bookPaths.scriptDir, `第${label}集.md`);
  const draft = path.join(bookPaths.scriptDir, `.第${label}集.draft.md`);
  const review = path.join(bookPaths.scriptDir, `.第${label}集.review.json`);
  const reviewExpired = expireStaleReview(bookPaths, args.episode, draft);
  if (reviewExpired) console.log(`NOTICE CHECKER_REVIEW_EXPIRED：第${label}集旧review已归档，当前草稿必须重新提交Checker`);

  if (args.force && !args.repair && fs.existsSync(formal)) {
    const result = runNode([MANAGER, '--directory', bookPaths.scriptDir, '--prepare-force', '--episode', String(args.episode)]);
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    if (result.status !== 0) {
      appendRunLog(bookPaths.runLog, args.episode, 'FORCE_PREPARE_FAILED', '重写前归档失败');
      process.exitCode = result.status;
      return;
    }
    appendRunLog(bookPaths.runLog, args.episode, 'FORCE_PREPARED', '重写前已备份正式稿并归档孤立草稿');
  }

  if (fs.existsSync(formal) && fs.existsSync(draft) && !(args.replace || args.resumeDraft || replaceFromPlan || args.force || args.repair)) {
    throw new Error(`第${label}集正式剧本与草稿并存；确认重做时使用 --replace 调度、--force 或 --resume-draft`);
  }

  if (!fs.existsSync(draft)) {
    const packetFile = refreshPacket(bookPaths, args.episode);
    appendRunLog(bookPaths.runLog, args.episode, 'WRITE_READY', `已生成任务包 ${path.basename(packetFile)}；请写入 ${path.basename(draft)}`);
    console.log(`READY 第${label}集请写入草稿：${draft}`);
    console.log(`任务包：${packetFile}`);
    return;
  }

  if (args.repair && repairEntry && repairEntry.draft_sha256 !== sha256File(draft)) {
    const currentDraftSha = sha256File(draft);
    invalidateRepairCredentials(bookPaths, args.episode, currentDraftSha, true, true);
    withRepairLock(bookPaths, () => {
      const currentPlan = readRepairPlan(bookPaths);
      const currentEntry = currentPlan.episodes.find((item) => item.episode === args.episode);
      if (currentEntry) {
        currentEntry.draft_sha256 = currentDraftSha;
        currentEntry.updated_at = new Date().toISOString();
        saveRepairPlan(bookPaths, currentPlan);
      }
    });
  }

  const result = runNode([VALIDATOR, '--content-only', '--json', draft]);
  let payload;
  try {
    payload = JSON.parse(result.stdout);
  } catch (error) {
    appendRunLog(bookPaths.runLog, args.episode, 'DRAFT_INVALID', `内容校验输出不可解析：${error.message}`);
    throw new Error(`无法解析内容校验输出：${error.message}`);
  }
  if (result.status !== 0 || !payload.ok) {
    appendRunLog(bookPaths.runLog, args.episode, 'DRAFT_INVALID', `草稿内容校验失败：${payload.errors || 0}错误，${payload.warnings || 0}警告`);
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    process.exitCode = result.status || 1;
    return;
  }
  const capacityWarnings = (payload.reports || []).filter((item) => item.level === 'WARNING' && item.code === 'DIALOGUE_HIGH_LOAD');
  if (capacityWarnings.length > 0) {
    const locations = capacityWarnings.map((item) => item.location).join('、');
    appendRunLog(bookPaths.runLog, args.episode, 'CAPACITY_WARNING_FOR_CHECKER', `${capacityWarnings.length}处高负载场景：${locations}；保留原稿并交由script-checker判断`);
    console.log(`WARNING CAPACITY_FOR_CHECKER：第${label}集存在${capacityWarnings.length}处56-67字符高负载场景（${locations}）`);
    console.log('ACTION 保留当前草稿；script-checker必须结合动作、停顿、说话人数和道具/情绪负载判断。不得为了清零提示强行压缩或拆场。');
  }
  const candidates = path.join(bookPaths.scriptDir, `.第${label}集.candidates.md`);
  if (!fs.existsSync(candidates) || fs.statSync(candidates).size === 0) {
    appendRunLog(bookPaths.runLog, args.episode, 'CANDIDATE_REQUIRED', `缺少非空候选切场表 ${path.basename(candidates)}`);
    console.log(`REVISION_REQUIRED CANDIDATE：第${label}集缺少候选切场表 ${candidates}`);
    console.log('ACTION Writer补齐4-6推荐区间及实际采用场数的取舍、最终方案各场事件链和全部相邻边界说明，再重新执行 write。');
    process.exitCode = 2;
    return;
  }
  if (reviewMatchesCurrentInputs(bookPaths, args.episode, sha256File(draft))) {
    appendRunLog(bookPaths.runLog, args.episode, 'REVIEW_READY', '当前review完整指纹有效，可直接publish');
    console.log(`READY 第${label}集已有与当前草稿完整匹配的PASS凭证`);
    console.log(`NEXT 执行 publish${args.repair ? '；修复队列会自动检查前集顺序' : ''}`);
    return;
  }
  const packetFile = refreshPacket(bookPaths, args.episode, { validation: validationSnapshot(draft, payload) });
  appendRunLog(bookPaths.runLog, args.episode, 'DRAFT_READY', `草稿内容校验通过：${payload.warnings || 0}警告；已刷新${path.basename(packetFile)}；下一步调用 script-checker 保存原始checker.txt，再用 publish --checker-output 组装review.json`);
  console.log(`PASS 第${label}集草稿已通过确定性内容校验`);
  console.log(`PACKET 已刷新：${packetFile}`);
  console.log(`NEXT 调用 script-checker，仅输出 REVIEW_DECISION_JSON 并保存原始checker.txt，再用 publish --checker-output 组装 ${review}`);
}

function commandExternalCheck(bookPaths, args) {
  requireEpisode(args);
  requireSequentialTurn(bookPaths, args.episode, args.repair);
  const label = pad(args.episode);
  const draft = path.join(bookPaths.scriptDir, `.第${label}集.draft.md`);
  const review = path.join(bookPaths.scriptDir, `.第${label}集.review.json`);
  if (!fs.existsSync(draft)) throw new Error(`第${label}集缺少草稿：${draft}`);
  if (reviewMatchesCurrentInputs(bookPaths, args.episode, sha256File(draft))) {
    console.log(`READY 第${label}集已有与当前草稿完整匹配的PASS凭证`);
    console.log('NEXT 直接执行 publish，无需重复Checker');
    return;
  }
  if (expireStaleReview(bookPaths, args.episode, draft)) {
    console.log(`NOTICE CHECKER_REVIEW_EXPIRED：第${label}集旧review已归档，正在对当前草稿重新执行Checker`);
  }
  const packetFile = refreshPacket(bookPaths, args.episode);
  const candidateFile = args.candidateFile ? path.resolve(args.candidateFile) : path.join(bookPaths.scriptDir, `.第${label}集.candidates.md`);
  if (!fs.existsSync(candidateFile)) {
    appendRunLog(bookPaths.runLog, args.episode, 'EXTERNAL_CHECKER_BLOCKED', `缺少候选切场表 ${path.basename(candidateFile)}`);
    throw new Error(`EXTERNAL_CHECKER_INPUT_MISSING：缺少候选切场表 ${candidateFile}；请先写入 Writer 内部候选切场表，覆盖4-6推荐区间及实际采用场数，或使用 --candidate-file`);
  }
  const provider = normalizeReviewProvider(args.provider || readReviewProvider(bookPaths));
  if (provider === 'script-checker') {
    throw new Error('当前审查模式是默认 script-checker；external-check 只用于外部备用审查，请先切到 deepseek');
  }
  appendRunLog(bookPaths.runLog, args.episode, 'EXTERNAL_CHECKER_START', `${provider}；packet=${path.basename(packetFile)}；candidate=${path.basename(candidateFile)}`);
  const externalArgs = [EXTERNAL_CHECKER, '--directory', bookPaths.scriptDir, '--episode', String(args.episode), '--provider', provider, '--candidate-file', candidateFile];
  const result = runNode(externalArgs);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (result.status !== 0) {
    const failureCode = checkerFailureCode(`${result.stdout}\n${result.stderr}`);
    const failureMessage = (result.stderr || result.stdout || '')
      .trim()
      .replace(/^ERROR\s*/u, '')
      .replace(new RegExp(`^${failureCode}[：:]?\\s*`, 'u'), '');
    appendRunLog(bookPaths.runLog, args.episode, failureCode, `${provider}${failureMessage ? `：${failureMessage}` : ''}`);
    process.exitCode = result.status || 1;
    return;
  }
  appendRunLog(bookPaths.runLog, args.episode, 'EXTERNAL_REVIEW_SAVED', `外部Checker已生成 ${path.basename(review)}`);
  console.log(`NEXT 执行 publish 发布：node ${path.relative(process.cwd(), __filename)} publish --book "${bookPaths.book}" --episode ${args.episode}`);
}

function commandReviewMode(bookPaths, args) {
  const provider = normalizeReviewProvider(args.provider);
  const file = writeReviewProvider(bookPaths, provider);
  appendRunLog(bookPaths.runLog, null, 'REVIEW_MODE_SET', `审查模式切换为${provider}`);
  console.log(`PASS 审查模式已切换为：${provider}`);
  console.log(`配置文件：${file}`);
}

function commandReviewStatus(bookPaths) {
  const provider = readReviewProvider(bookPaths);
  const file = reviewModePath(bookPaths);
  console.log(`PASS 当前审查模式：${provider}`);
  console.log(`配置文件：${file}${fs.existsSync(file) ? '' : '（未设置，使用默认）'}`);
}

function commandNextBatch(bookPaths, args) {
  const plan = loadBatchPlan(bookPaths);
  const result = computeNextBatch(bookPaths, plan);
  if (args.json) {
    console.log(JSON.stringify({ plan, next: result }, null, 2));
    process.exitCode = result.blocked ? 1 : 0;
    return;
  }
  if (result.blocked) {
    console.log('BLOCKED 批量调度暂停，需先处理以下问题：');
    printIssues(result.blockers);
    process.exitCode = 1;
    return;
  }
  if (result.episodes.length === 0) {
    console.log(`PASS 批量调度已完成：第${pad(plan.from)}-${pad(plan.to)}集范围内没有待写集`);
    return;
  }
  console.log(`BATCH 第${pad(result.batch.from)}-${pad(result.batch.to)}集（本批待处理：${result.episodes.map((episode) => `第${pad(episode)}集`).join('、')}）`);
  console.log(`NEXT 第${pad(result.current_episode)}集`);
  console.log(`episodes=${result.episodes.join(',')}`);
}

function commandBatchStatus(bookPaths, args) {
  const plan = loadBatchPlan(bookPaths);
  const { summary, details } = summarizePlan(bookPaths, plan);
  const next = computeNextBatch(bookPaths, plan);
  if (args.json) {
    console.log(JSON.stringify({ plan, summary, details, next }, null, 2));
    process.exitCode = next.blocked ? 1 : 0;
    return;
  }
  console.log(`批量调度：第${pad(plan.from)}-${pad(plan.to)}集，每批${plan.batch_size}集`);
  console.log(`进度：待写${summary.待写 + summary.缺失}，已完成${summary.已完成}，跳过${summary.跳过}，阻塞${summary.阻塞}`);
  if (next.blocked) {
    console.log('状态：BLOCKED');
    printIssues(next.blockers);
    process.exitCode = 1;
  } else if (next.episodes.length > 0) {
    console.log(`当前批次：第${pad(next.batch.from)}-${pad(next.batch.to)}集`);
    console.log(`下一集：第${pad(next.current_episode)}集；该集发布锁定后再进入后续集`);
  } else {
    console.log('状态：PASS 全部完成或跳过');
  }
}

function commandStatus(bookPaths) {
  const parsed = readProgress(bookPaths.progress);
  const counts = { 待写: 0, 已完成: 0, 跳过: 0, 阻塞: 0 };
  parsed.statuses.forEach((item) => { counts[item.status] += 1; });
  console.log(`书目：${bookPaths.book}`);
  console.log(`剧本目录：${bookPaths.scriptDir}`);
  console.log(`进度：待写${counts.待写}，已完成${counts.已完成}，跳过${counts.跳过}，阻塞${counts.阻塞}`);
  const errors = printIssues(diagnose(bookPaths));
  if (errors > 0) process.exitCode = 1;
}

function commandRepair(bookPaths, apply) {
  const issues = diagnose(bookPaths);
  const actions = [];
  issues.forEach((issue) => {
    if (issue.code === 'RUN_LOG_MISSING') actions.push({ episode: null, status: 'INIT', message: '创建运行日志' });
    if (['COMPLETED_WITHOUT_FORMAL', 'COMPLETED_WITHOUT_LOCK', 'FORMAL_WITH_PENDING_STATUS', 'MANIFEST_MISSING', 'UNPUBLISHED_FORMAL_FILE'].includes(issue.code)) {
      actions.push({ episode: issue.episode, progress: '阻塞', status: 'BLOCKED', message: `${issue.code}：${issue.message}` });
    }
    if (issue.code === 'DRAFT_ONLY') actions.push({ episode: issue.episode, status: 'DRAFT_READY', message: '检测到未发布草稿' });
  });
  if (actions.length === 0) {
    console.log('PASS 无需修复');
    return;
  }
  actions.forEach((action) => {
    const label = Number.isInteger(action.episode) ? `第${pad(action.episode)}集` : '全局';
    console.log(`${apply ? 'APPLY' : 'DRY-RUN'} ${label} ${action.progress ? `进度→${action.progress} ` : ''}${action.status} ${action.message}`);
  });
  if (!apply) {
    console.log('提示：加 --apply 才会写入修复。');
    return;
  }
  actions.forEach((action) => {
    if (Number.isInteger(action.episode) && action.progress) setProgress(bookPaths.progress, action.episode, action.progress);
    appendRunLog(bookPaths.runLog, action.episode, action.status, action.message);
  });
  console.log('PASS 修复已写入');
}

function requireEpisode(args) {
  if (!Number.isInteger(args.episode) || args.episode < 1) throw new Error('缺少有效 --episode N');
}

function commandSkip(bookPaths, episode, reason) {
  setProgress(bookPaths.progress, episode, '跳过');
  appendRunLog(bookPaths.runLog, episode, 'SKIPPED', reason || '用户标记跳过');
  console.log(`PASS 第${pad(episode)}集已标记跳过`);
}

function lockOkAfterUnskip(bookPaths, episode) {
  const originalProgress = fs.existsSync(bookPaths.progress) ? fs.readFileSync(bookPaths.progress, 'utf8') : '';
  try {
    setProgress(bookPaths.progress, episode, '已完成');
    return lockOk(bookPaths.scriptDir, episode);
  } finally {
    atomicWrite(bookPaths.progress, originalProgress);
  }
}

function commandUnskip(bookPaths, episode, reason) {
  const formal = path.join(bookPaths.scriptDir, `第${pad(episode)}集.md`);
  const next = fs.existsSync(formal) && lockOkAfterUnskip(bookPaths, episode) ? '已完成' : '待写';
  setProgress(bookPaths.progress, episode, next);
  appendRunLog(bookPaths.runLog, episode, 'UNSKIPPED', reason || `取消跳过，进度设为${next}`);
  console.log(`PASS 第${pad(episode)}集已取消跳过，进度为${next}`);
}

function commandBlock(bookPaths, episode, reason) {
  setProgress(bookPaths.progress, episode, '阻塞');
  appendRunLog(bookPaths.runLog, episode, 'BLOCKED', reason || '用户标记阻塞');
  console.log(`PASS 第${pad(episode)}集已标记阻塞`);
}

function commandUnblock(bookPaths, episode, reason) {
  const parsed = readProgress(bookPaths.progress);
  const current = parsed.statuses.get(episode)?.status || '待写';
  if (current !== '阻塞') throw new Error(`第${pad(episode)}集当前状态为${current}，无需解除阻塞`);
  if (repairPlanEntry(bookPaths, episode)) {
    throw new Error(`ACTIVE_REPAIR：第${pad(episode)}集存在活动修复计划；请使用 write --repair、Checker 和 publish`);
  }
  const formal = path.join(bookPaths.scriptDir, `第${pad(episode)}集.md`);
  const next = fs.existsSync(formal) && lockOkAfterUnskip(bookPaths, episode) ? '已完成' : '待写';
  setProgress(bookPaths.progress, episode, next);
  appendRunLog(bookPaths.runLog, episode, 'UNBLOCKED', reason || `解除流程阻塞，进度恢复为${next}`);
  console.log(`PASS 第${pad(episode)}集已解除阻塞，进度为${next}`);
}

function commandResumeCheck(bookPaths, args) {
  requireEpisode(args);
  requireClaudeGuard(bookPaths);
  const label = pad(args.episode);
  const parsed = readProgress(bookPaths.progress);
  const current = parsed.statuses.get(args.episode)?.status || '待写';
  if (current !== '阻塞') throw new Error(`第${label}集当前状态为${current}，无需恢复Checker流程`);
  if (repairPlanEntry(bookPaths, args.episode)) {
    commandWrite(bookPaths, { ...args, repair: true, force: false, replace: false, resumeDraft: false });
    return;
  }
  const formal = path.join(bookPaths.scriptDir, `第${label}集.md`);
  if (fs.existsSync(formal) && lockOkAfterUnskip(bookPaths, args.episode)) {
    setProgress(bookPaths.progress, args.episode, '已完成');
    appendRunLog(bookPaths.runLog, args.episode, 'RESUME_CHECK_SKIPPED', '正式稿已锁定有效，恢复为已完成');
    console.log(`PASS 第${label}集正式稿已锁定有效，进度恢复为已完成`);
    return;
  }
  const draft = path.join(bookPaths.scriptDir, `.第${label}集.draft.md`);
  if (!fs.existsSync(draft)) throw new Error(`第${label}集没有可恢复草稿：${draft}`);
  const review = path.join(bookPaths.scriptDir, `.第${label}集.review.json`);
  if (fs.existsSync(review) && reviewMatchesCurrentInputs(bookPaths, args.episode, sha256File(draft))) {
    console.log(`READY 第${label}集已有审查凭证：${review}`);
    console.log(`NEXT 执行 publish 发布，不要重新Checker：node ${path.relative(process.cwd(), __filename)} publish --book "${bookPaths.book}" --episode ${args.episode}`);
    return;
  }
  if (expireStaleReview(bookPaths, args.episode, draft)) {
    console.log(`NOTICE CHECKER_REVIEW_EXPIRED：第${label}集旧review已归档，继续恢复当前草稿的Checker流程`);
  }
  const latestReason = latestBlockedReason(bookPaths.runLog, args.episode);
  const reason = args.reason || latestReason;
  if (!args.force && !isRecoverableCheckerBlock(reason)) {
    throw new Error(`第${label}集最近阻塞原因不是可自动恢复的Checker流程阻塞：${latestReason || '未找到BLOCKED日志'}；确认后可加 --force`);
  }
  setProgress(bookPaths.progress, args.episode, '待写');
  appendRunLog(bookPaths.runLog, args.episode, 'RESUME_CHECK', reason || '恢复Checker流程，重新校验草稿并刷新packet');
  commandWrite(bookPaths, { ...args, force: false, replace: false, resumeDraft: false });
}

function commandCheck(bookPaths, episode) {
  if (Number.isInteger(episode) && episode > 0) {
    const formal = path.join(bookPaths.scriptDir, `第${pad(episode)}集.md`);
    const draft = path.join(bookPaths.scriptDir, `.第${pad(episode)}集.draft.md`);
    if (repairPlanEntry(bookPaths, episode)) {
      if (!fs.existsSync(draft)) throw new Error(`ACTIVE_REPAIR：第${pad(episode)}集缺少活动修复草稿`);
      const result = runNode([VALIDATOR, '--content-only', '--json', draft]);
      process.stdout.write(result.stdout);
      process.stderr.write(result.stderr);
      if (result.status !== 0) {
        process.exitCode = result.status;
        return;
      }
      console.error(`BLOCKED CHECKER_REQUIRED：请调用script-checker检查第${pad(episode)}集活动修复草稿`);
      process.exitCode = 2;
      return;
    }
    if (fs.existsSync(formal)) {
      const result = runNode([VALIDATOR, '--lock-only', '--episode', String(episode), bookPaths.scriptDir]);
      process.stdout.write(result.stdout);
      process.stderr.write(result.stderr);
      if (result.status !== 0) {
        process.exitCode = result.status;
        return;
      }
      console.error(`BLOCKED CHECKER_REQUIRED：锁定校验已通过；Claude Code 必须调用 Agent(subagent_type: "script-checker") 复核第${pad(episode)}集，不能把本命令当作语义PASS`);
      process.exitCode = 2;
      return;
    }
    if (fs.existsSync(draft)) {
      const result = runNode([VALIDATOR, '--content-only', draft]);
      process.stdout.write(result.stdout);
      process.stderr.write(result.stderr);
      if (result.status !== 0) {
        process.exitCode = result.status;
        return;
      }
      console.error(`BLOCKED CHECKER_REQUIRED：草稿确定性校验已通过；Claude Code 必须调用 Agent(subagent_type: "script-checker") 检查第${pad(episode)}集`);
      process.exitCode = 2;
      return;
    }
    throw new Error(`第${pad(episode)}集没有正式剧本或草稿`);
  }
  const result = runNode([VALIDATOR, '--all', bookPaths.scriptDir]);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (result.status !== 0) {
    process.exitCode = result.status;
    return;
  }
  console.error('BLOCKED CHECKER_REQUIRED：确定性全量校验已通过；Claude Code 必须逐集调用 script-checker，不能把本命令当作语义PASS');
  process.exitCode = 2;
}

function commandPublish(bookPaths, args) {
  return withRepairLock(bookPaths, () => commandPublishUnlocked(bookPaths, args));
}

function commandPublishUnlocked(bookPaths, args) {
  requireEpisode(args);
  const repairEntryForTurn = repairPlanEntry(bookPaths, args.episode);
  const nextRepair = nextRepairEpisode(bookPaths);
  if (nextRepair && args.episode > nextRepair.episode) {
    throw new Error(`REPAIR_PUBLISH_SEQUENCE：必须先发布第${pad(nextRepair.episode)}集修复稿，不能先发布第${pad(args.episode)}集`);
  }
  requireSequentialTurn(bookPaths, args.episode, Boolean(repairEntryForTurn));
  const label = pad(args.episode);
  const review = args.review ? path.resolve(args.review) : path.join(bookPaths.scriptDir, `.第${label}集.review.json`);
  const draft = path.join(bookPaths.scriptDir, `.第${label}集.draft.md`);
  const packetFile = path.join(bookPaths.scriptDir, `.第${label}集.packet.json`);
  if (fs.existsSync(packetFile) && fs.existsSync(draft)) {
    const preflight = scriptReviewPreflight(bookPaths, args.episode, draft);
    if (!preflight.ok) {
      const message = `${preflight.code}：${preflight.reason}`;
      setProgress(bookPaths.progress, args.episode, '阻塞');
      appendRunLog(bookPaths.runLog, args.episode, 'PUBLISH_BLOCKED', message);
      console.error(`ERROR ${message}`);
      process.exitCode = 1;
      return;
    }
  }
  if (args.checkerOutput) {
    const extraction = extractLatestReview(bookPaths, args, review);
    if (extraction.status !== 0) {
      setProgress(bookPaths.progress, args.episode, '阻塞');
      appendRunLog(bookPaths.runLog, args.episode, 'PUBLISH_BLOCKED', `CHECKER_REVIEW_JSON_INVALID：${path.resolve(args.checkerOutput)}`);
      process.exitCode = extraction.status;
      return;
    }
    appendRunLog(bookPaths.runLog, args.episode, 'REVIEW_SAVED', `已优先从最新Checker输出提取 ${path.basename(review)}`);
  } else if (normalizeWrappedReview(review)) {
    appendRunLog(bookPaths.runLog, args.episode, 'REVIEW_NORMALIZED', `已将外层REVIEW_ATTESTATION_JSON规范化为 ${path.basename(review)}`);
  }
  if (!args.checkerOutput && fs.existsSync(review)) {
    const blocker = fs.existsSync(draft) ? reviewPublishBlocker(bookPaths, args.episode, review, draft) : '';
    if (blocker) {
      expireStaleReview(bookPaths, args.episode, draft);
      const message = `CHECKER_REVIEW_STALE：${blocker}；旧review已归档，请执行 resume-check 刷新packet（活动修复会自动使用 write --repair），再调用 script-checker 生成新的 REVIEW_DECISION_JSON`;
      setProgress(bookPaths.progress, args.episode, '阻塞');
      appendRunLog(bookPaths.runLog, args.episode, 'PUBLISH_BLOCKED', message);
      console.error(`ERROR ${message}`);
      process.exitCode = 1;
      return;
    }
  }
  if (!fs.existsSync(review)) {
    const message = `CHECKER_REVIEW_JSON_MISSING：缺少 ${path.basename(review)}；请执行 resume-check 刷新packet并完成Checker，保存 REVIEW_DECISION_JSON，或使用 --checker-output 指向Checker原始输出`;
    setProgress(bookPaths.progress, args.episode, '阻塞');
    appendRunLog(bookPaths.runLog, args.episode, 'PUBLISH_BLOCKED', message);
    console.error(`ERROR ${message}`);
    process.exitCode = 1;
    return;
  }
  let plan = null;
  let replaceFromPlan = false;
  if (fs.existsSync(bookPaths.batchPlan)) {
    plan = loadBatchPlan(bookPaths);
    replaceFromPlan = Boolean(plan.replace && args.episode >= plan.from && args.episode <= plan.to);
  }
  const repairPlan = readRepairPlan(bookPaths);
  const repairEntry = repairPlan.episodes.find((item) => item.episode === args.episode && !['PUBLISHED', 'RESTORED'].includes(item.status));
  if (repairEntry) replaceFromPlan = true;
  if (repairEntry && (!fs.existsSync(path.join(bookPaths.scriptDir, `第${label}集.md`))
    || sha256File(path.join(bookPaths.scriptDir, `第${label}集.md`)) !== repairEntry.base_formal_sha256)) {
    throw new Error(`REPAIR_BASE_CHANGED：第${label}集正式稿在接管后已变化，请重新执行 adopt-repair`);
  }
  const publishArgs = [PUBLISHER, '--directory', bookPaths.scriptDir, '--episode', String(args.episode), '--review', review];
  if (args.replace || replaceFromPlan) publishArgs.push('--replace');
  const result = runNode(publishArgs);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (result.status === 0) {
    if (replaceFromPlan && plan) {
      plan.completed_episodes = [...new Set([...(plan.completed_episodes || []), args.episode])].sort((a, b) => a - b);
      saveBatchPlan(bookPaths, plan);
    }
    appendRunLog(bookPaths.runLog, args.episode, 'PUBLISHED', replaceFromPlan ? '重写发布成功' : '发布成功');
    const packet = path.join(bookPaths.scriptDir, `.第${label}集.packet.json`);
    if (fs.existsSync(packet)) {
      fs.rmSync(packet, { force: true });
      appendRunLog(bookPaths.runLog, args.episode, 'PACKET_CLEANED', '发布事务已完成，已清理临时任务包');
    }
    const candidates = path.join(bookPaths.scriptDir, `.第${label}集.candidates.md`);
    if (fs.existsSync(candidates)) {
      fs.rmSync(candidates, { force: true });
      appendRunLog(bookPaths.runLog, args.episode, 'CANDIDATES_CLEANED', '发布事务已完成，已清理候选切场表');
    }
    if (args.checkerOutput) {
      const checkerOutput = path.resolve(args.checkerOutput);
      const expectedName = `.第${label}集.checker.txt`;
      if (path.dirname(checkerOutput) === path.resolve(bookPaths.scriptDir) && path.basename(checkerOutput) === expectedName && fs.existsSync(checkerOutput)) {
        fs.rmSync(checkerOutput, { force: true });
        appendRunLog(bookPaths.runLog, args.episode, 'CHECKER_OUTPUT_CLEANED', '发布成功，已清理Checker原始临时输出');
      }
    }
    if (plan) {
      const next = computeNextBatch(bookPaths, plan, false);
      if (!next.blocked && next.episodes.length === 0) {
        [bookPaths.batchPlan, bookPaths.rangePlanMd, bookPaths.rangePlanJson].forEach((file) => fs.rmSync(file, { force: true }));
        appendRunLog(bookPaths.runLog, null, 'RANGE_COMPLETE', `第${pad(plan.from)}-${pad(plan.to)}集完成；已清理范围规划和调度文件`);
      }
    }
    if (repairEntry) {
      const currentRepairPlan = readRepairPlan(bookPaths);
      const currentEntry = currentRepairPlan.episodes.find((item) => item.episode === args.episode);
      if (currentEntry) {
        currentEntry.status = 'PUBLISHED';
        currentEntry.published_at = new Date().toISOString();
        currentEntry.published_sha256 = safeSha256File(path.join(bookPaths.scriptDir, `第${label}集.md`));
        saveRepairPlan(bookPaths, currentRepairPlan);
      }
      appendRunLog(bookPaths.runLog, args.episode, 'REPAIR_PUBLISHED', '修复稿已通过Checker并替换正式剧本');
    }
  } else {
    appendRunLog(bookPaths.runLog, args.episode, 'PUBLISH_BLOCKED', '发布器返回失败；正式文件、进度和状态未完成发布事务');
    const current = readProgress(bookPaths.progress).statuses.get(args.episode);
    if (!current || current.status === '待写') setProgress(bookPaths.progress, args.episode, '阻塞');
  }
  process.exitCode = result.status;
}

function removablePacketEpisodes(bookPaths) {
  const parsed = readProgress(bookPaths.progress);
  return fs.readdirSync(bookPaths.scriptDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => ({ entry, match: entry.name.match(/^\.第(\d{2})集\.packet\.json$/u) }))
    .filter(({ match }) => match)
    .map(({ entry, match }) => ({ file: path.join(bookPaths.scriptDir, entry.name), episode: Number(match[1]), status: parsed.statuses.get(Number(match[1]))?.status || '待写' }))
    .filter((item) => item.status === '跳过' || (item.status === '已完成' && lockOk(bookPaths.scriptDir, item.episode)));
}

function removableCheckerOutputs(bookPaths) {
  const parsed = readProgress(bookPaths.progress);
  return fs.readdirSync(bookPaths.scriptDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => ({ entry, match: entry.name.match(/^\.第(\d{2})集\.checker\.txt$/u) }))
    .filter(({ match }) => match)
    .map(({ entry, match }) => ({ file: path.join(bookPaths.scriptDir, entry.name), episode: Number(match[1]) }))
    .filter((item) => parsed.statuses.get(item.episode)?.status === '已完成' && lockOk(bookPaths.scriptDir, item.episode));
}

function commandCleanup(bookPaths, args) {
  const activeRepairs = readRepairPlan(bookPaths).episodes.filter((item) => !['PUBLISHED', 'RESTORED'].includes(item.status));
  if (activeRepairs.length > 0) {
    throw new Error(`ACTIVE_REPAIR_PROTECTED：存在活动修复集（${activeRepairs.map((item) => pad(item.episode)).join(',')}），完成发布后再 cleanup`);
  }
  if (!['batch', 'range'].includes(args.scope)) throw new Error('--scope 只允许 batch 或 range');
  let completedPlan = null;
  if (args.scope === 'range') {
    if (!fs.existsSync(bookPaths.batchPlan)) throw new Error('RANGE_PLAN_MISSING：缺少批量调度计划，无法确认整个规划范围已经完成');
    completedPlan = loadBatchPlan(bookPaths);
    const next = computeNextBatch(bookPaths, completedPlan);
    if (next.blocked || next.episodes.length > 0) {
      throw new Error('RANGE_NOT_COMPLETE：整个规划范围尚未完成，拒绝清理范围规划和批量调度文件');
    }
  }
  const output = [];
  removablePacketEpisodes(bookPaths).forEach((item) => {
    output.push(`DROP ${path.basename(item.file)}（第${pad(item.episode)}集${item.status === '跳过' ? '已跳过' : '已锁定完成'}）`);
    if (args.apply) fs.rmSync(item.file, { force: true });
  });
  removableCheckerOutputs(bookPaths).forEach((item) => {
    output.push(`DROP ${path.basename(item.file)}（第${pad(item.episode)}集已锁定完成）`);
    if (args.apply) fs.rmSync(item.file, { force: true });
  });

  const managed = runNode([MANAGER, '--directory', bookPaths.scriptDir, '--cleanup', args.apply ? '--apply' : '--dry-run', '--keep-backups', '1']);
  managed.stdout.split(/\r?\n/u).filter((line) => line && !line.startsWith('MODE ')).forEach((line) => output.push(line));
  if (managed.status !== 0) throw new Error(`${managed.stdout}${managed.stderr}`.trim());

  if (args.scope === 'range') {
    [bookPaths.batchPlan, bookPaths.rangePlanMd, bookPaths.rangePlanJson].forEach((file) => {
      if (!fs.existsSync(file)) return;
      output.push(`DROP ${path.basename(file)}（整个规划范围已完成）`);
      if (args.apply) fs.rmSync(file, { force: true });
    });
  }
  console.log(args.apply ? 'MODE APPLY' : 'MODE DRY-RUN');
  (output.length > 0 ? output : ['CLEAN 当前目录无需整理']).forEach((line) => console.log(line));
}

function commandRecoverDraft(bookPaths, args) {
  requireEpisode(args);
  const label = pad(args.episode);
  const parsed = readProgress(bookPaths.progress);
  const status = parsed.statuses.get(args.episode)?.status || '待写';
  if (status === '跳过') throw new Error(`第${label}集已标记跳过；必须先 unskip，不能恢复草稿`);
  const formal = path.join(bookPaths.scriptDir, `第${label}集.md`);
  const draft = path.join(bookPaths.scriptDir, `.第${label}集.draft.md`);
  if (!fs.existsSync(formal)) throw new Error(`第${label}集没有正式剧本，无法恢复草稿`);
  if (fs.existsSync(draft)) throw new Error(`第${label}集草稿已存在，拒绝覆盖：${draft}`);
  const errors = contentErrors(formal);
  atomicWrite(draft, readTextIfExists(formal));
  setProgress(bookPaths.progress, args.episode, '阻塞');
  appendRunLog(bookPaths.runLog, args.episode, 'DRAFT_RECOVERED', errors.length > 0 ? `从未锁正式稿恢复为草稿；正式稿仍有${errors.length}项格式错误` : '从未锁正式稿恢复为草稿；请重新审查后发布');
  console.log(`PASS 第${label}集已复制为草稿：${draft}`);
  console.log('NEXT 修复草稿后运行 write → Checker → publish --replace');
}

function commandResumePublish(bookPaths, args) {
  requireEpisode(args);
  const label = pad(args.episode);
  const draft = path.join(bookPaths.scriptDir, `.第${label}集.draft.md`);
  const review = args.review ? path.resolve(args.review) : path.join(bookPaths.scriptDir, `.第${label}集.review.json`);
  if (!fs.existsSync(draft)) throw new Error(`第${label}集缺少草稿，不能恢复发布`);
  if (!fs.existsSync(review) && !args.checkerOutput) throw new Error(`第${label}集缺少review；可使用 --checker-output 提取后恢复发布`);
  commandPublish(bookPaths, { ...args, replace: true });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.command || args.command === '--help' || args.command === '-h') { usage(); return; }
  const commands = new Set(['init', 'status', 'doctor', 'repair', 'adopt-repair', 'repair-reconcile', 'reconcile-locks', 'write', 'check', 'review-mode', 'review-status', 'external-check', 'publish', 'recover-draft', 'resume-publish', 'skip', 'unskip', 'block', 'unblock', 'resume-check', 'plan', 'range-plan', 'next-batch', 'batch-status', 'prepare', 'cleanup']);
  if (!commands.has(args.command)) throw new Error(`未知命令：${args.command}`);
  const book = requireBook(args.book);
  if (args.command === 'init') {
    commandInit(book);
    return;
  }
  const bookPaths = paths(book);
  if (args.command === 'repair' && args.apply) ensureInitialized(book);
  if (['skip', 'unskip', 'block', 'unblock', 'resume-check', 'write', 'external-check', 'publish', 'recover-draft', 'resume-publish', 'plan', 'range-plan', 'next-batch', 'batch-status', 'prepare', 'cleanup', 'reconcile-locks'].includes(args.command)
    || (args.command === 'adopt-repair' && args.apply)) ensureInitialized(book);
  if (args.command === 'status') commandStatus(bookPaths);
  else if (args.command === 'doctor') {
    const errors = printIssues(diagnose(bookPaths));
    if (errors > 0) process.exitCode = 1;
  }
  else if (args.command === 'repair') commandRepair(bookPaths, args.apply);
  else if (args.command === 'adopt-repair') commandAdoptRepair(bookPaths, args);
  else if (args.command === 'repair-reconcile') commandRepairReconcile(bookPaths, args);
  else if (args.command === 'reconcile-locks') commandReconcileLocks(bookPaths, args);
  else if (args.command === 'write') commandWrite(bookPaths, args);
  else if (args.command === 'check') commandCheck(bookPaths, args.episode);
  else if (args.command === 'review-mode') commandReviewMode(bookPaths, args);
  else if (args.command === 'review-status') commandReviewStatus(bookPaths);
  else if (args.command === 'external-check') commandExternalCheck(bookPaths, args);
  else if (args.command === 'publish') commandPublish(bookPaths, args);
  else if (args.command === 'recover-draft') commandRecoverDraft(bookPaths, args);
  else if (args.command === 'resume-publish') commandResumePublish(bookPaths, args);
  else if (args.command === 'skip') { requireEpisode(args); commandSkip(bookPaths, args.episode, args.reason); }
  else if (args.command === 'unskip') { requireEpisode(args); commandUnskip(bookPaths, args.episode, args.reason); }
  else if (args.command === 'block') { requireEpisode(args); commandBlock(bookPaths, args.episode, args.reason); }
  else if (args.command === 'unblock') { requireEpisode(args); commandUnblock(bookPaths, args.episode, args.reason); }
  else if (args.command === 'resume-check') commandResumeCheck(bookPaths, args);
  else if (args.command === 'plan') commandPlan(bookPaths, args);
  else if (args.command === 'range-plan') commandRangePlan(bookPaths, args);
  else if (args.command === 'next-batch') commandNextBatch(bookPaths, args);
  else if (args.command === 'batch-status') commandBatchStatus(bookPaths, args);
  else if (args.command === 'prepare') commandPrepare(bookPaths, args);
  else if (args.command === 'cleanup') commandCleanup(bookPaths, args);
}

try {
  main();
} catch (error) {
  console.error(`ERROR ${error.message}`);
  process.exitCode = 1;
}
