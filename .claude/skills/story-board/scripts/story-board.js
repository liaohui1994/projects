#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { assembleStoryboardStage, buildStoryboardRequest, extractJson } = require('../../story-script/scripts/review-contract');

const SCRIPT_DIR = __dirname;
const INIT = path.join(SCRIPT_DIR, 'init-storyboard-project.js');
const VALIDATOR = path.join(SCRIPT_DIR, 'validate-storyboard.js');
const PUBLISHER = path.join(SCRIPT_DIR, 'publish-storyboard.js');
const SUMMARY_BUILDER = path.join(SCRIPT_DIR, 'rebuild-storyboard-summary.js');
const FILE_MANAGER = path.join(SCRIPT_DIR, 'manage-storyboard-files.js');
const STAGE_MERGER = path.join(SCRIPT_DIR, 'merge-storyboard-stage-reviews.js');
const SCRIPT_VALIDATOR = path.resolve(SCRIPT_DIR, '../../story-script/scripts/validate-script.js');
const REVIEW_EXTRACTOR = path.resolve(SCRIPT_DIR, '../../story-script/scripts/extract-review-json.js');

const VALID_STATUSES = new Set(['待写', '已完成', '跳过', '阻塞']);
const MAX_BATCH_SIZE = 3;
const REPLACE_REPAIRABLE_CODES = new Set(['COMPLETED_WITHOUT_FORMAL', 'COMPLETED_WITHOUT_LOCK', 'FORMAL_WITH_PENDING_STATUS', 'MANIFEST_MISSING', 'UNPUBLISHED_FORMAL_FILE']);

function usage() {
  console.log('Repair handoff: adopt-repair --book <book> --from N --to M [--apply]; write --repair; publish');
  console.log([
    '用法：node story-board.js <init|status|doctor|repair|adopt-repair|repair-reconcile|write|check|publish|recover-draft|resume-publish|resume-check|skip|unskip|block|unblock|plan|range-plan|next-batch|batch-status|prepare|cleanup> --book <书目目录> [--episode N] [--from N --to N --batch-size 3] [--scope batch|range] [--review file] [--checker-output file] [--mapping-output file --visual-output file] [--replace] [--force] [--from-prose] [--apply] [--reason 文本]',
    '',
    '示例：',
    '  node story-board.js init --book "书名"',
    '  node story-board.js status --book "书名"',
    '  node story-board.js doctor --book "书名"',
    '  node story-board.js repair --book "书名" --apply',
    '  node story-board.js check --book "书名" --episode 1',
    '  node story-board.js publish --book "书名" --episode 1',
    '  node story-board.js publish --book "书名" --episode 1 --checker-output ".第01集.checker.txt"',
    '  node story-board.js publish --book "书名" --episode 1 --mapping-output ".第01集.mapping-checker.txt" --visual-output ".第01集.visual-checker.txt"',
    '  node story-board.js publish --book "书名" --episode 1 --replace',
    '  node story-board.js repair-reconcile --book "书名" --apply',
    '  node story-board.js recover-draft --book "书名" --episode 1',
    '  node story-board.js resume-publish --book "书名" --episode 1',
    '  node story-board.js range-plan --book "书名" --from 1 --to 20 --batch-size 3',
    '  node story-board.js next-batch --book "书名"',
    '  node story-board.js prepare --book "书名" --episode 8',
    '  node story-board.js write --book "书名" --episode 8',
    '  node story-board.js write --book "书名" --episode 8 --force',
    '  node story-board.js skip --book "书名" --episode 5 --reason "本集不做分镜"',
    '  node story-board.js cleanup --book "书名" --scope batch',
    '  node story-board.js cleanup --book "书名" --scope range --apply',
  ].join('\n'));
}

function parseArgs(argv) {
  const args = { command: argv[0] || '', book: '', episode: null, from: null, to: null, batchSize: MAX_BATCH_SIZE, scope: 'batch', apply: false, repair: false, reason: '', review: '', checkerOutput: '', mappingOutput: '', visualOutput: '', replace: false, force: false, fromProse: false, json: false };
  for (let index = 1; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--book') args.book = argv[++index] || '';
    else if (value === '--episode') args.episode = Number(argv[++index]);
    else if (value === '--from') args.from = Number(argv[++index]);
    else if (value === '--to') args.to = Number(argv[++index]);
    else if (value === '--batch-size') args.batchSize = Number(argv[++index]);
    else if (value === '--scope') args.scope = argv[++index] || '';
    else if (value === '--apply') args.apply = true;
    else if (value === '--repair') args.repair = true;
    else if (value === '--reason') args.reason = argv[++index] || '';
    else if (value === '--review') args.review = argv[++index] || '';
    else if (value === '--checker-output') args.checkerOutput = argv[++index] || '';
    else if (value === '--mapping-output') args.mappingOutput = argv[++index] || '';
    else if (value === '--visual-output') args.visualOutput = argv[++index] || '';
    else if (value === '--replace') args.replace = true;
    else if (value === '--force') args.force = true;
    else if (value === '--from-prose') args.fromProse = true;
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

function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readJsonIfExists(file) {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  } catch (_) {
    return null;
  }
}

function safeSha256File(file) {
  return fs.existsSync(file) ? sha256File(file) : '';
}

function repairArtifactFiles(bookPaths, episode) {
  const label = pad(episode);
  const prefix = `\u7b2c${label}\u96c6`;
  return {
    formal: path.join(bookPaths.storyboardDir, `${prefix}.txt`),
    draft: path.join(bookPaths.storyboardDir, `.${prefix}.draft.txt`),
    review: path.join(bookPaths.storyboardDir, `.${prefix}.review.json`),
    checker: path.join(bookPaths.storyboardDir, `.${prefix}.checker.txt`),
    mapping: path.join(bookPaths.storyboardDir, `.${prefix}.mapping-checker.txt`),
    visual: path.join(bookPaths.storyboardDir, `.${prefix}.visual-checker.txt`),
    packet: path.join(bookPaths.storyboardDir, `.${prefix}.packet.json`),
  };
}

function readRepairPlan(bookPaths) {
  if (!fs.existsSync(bookPaths.repairPlan)) return { schema_version: 1, type: 'storyboard-repair-plan', episodes: [] };
  const plan = readJsonIfExists(bookPaths.repairPlan);
  if (!plan || plan.schema_version !== 1 || plan.type !== 'storyboard-repair-plan' || !Array.isArray(plan.episodes)) {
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
  const lockFile = path.join(bookPaths.storyboardDir, '.story-repair.lock');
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

function repairTimestamp(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
    String(date.getHours()).padStart(2, '0'),
    String(date.getMinutes()).padStart(2, '0'),
    String(date.getSeconds()).padStart(2, '0'),
  ].join('');
}

function archiveRepairArtifact(file, bookPaths, episode, stamp) {
  if (!fs.existsSync(file)) return '';
  const history = path.join(bookPaths.storyboardDir, '.history', `第${pad(episode)}集`);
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
    const payload = readJsonIfExists(reviewFile);
    const nested = payload?.REVIEW_ATTESTATION_JSON;
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) return false;
    atomicWrite(reviewFile, `${JSON.stringify(nested, null, 2)}\n`);
    return true;
  } catch (_) {
    return false;
  }
}

function installLatestReview(bookPaths, args, reviewFile, sourceFiles) {
  const temporary = `${reviewFile}.next-${process.pid}`;
  fs.rmSync(temporary, { force: true });
  let result;
  if (sourceFiles.mapping && sourceFiles.visual) {
    result = runNode([STAGE_MERGER, '--directory', bookPaths.storyboardDir, '--episode', String(args.episode), '--mapping-output', path.resolve(sourceFiles.mapping), '--visual-output', path.resolve(sourceFiles.visual), '--output', temporary, ...(args.fromProse ? ['--from-prose'] : [])]);
  } else {
    result = runNode([REVIEW_EXTRACTOR, '--input', path.resolve(sourceFiles.checker), '--output', temporary, '--episode', String(args.episode), '--type', 'storyboard']);
  }
  if (result.status !== 0) {
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    fs.rmSync(temporary, { force: true });
    return result;
  }
  const draft = path.join(bookPaths.storyboardDir, `.第${pad(args.episode)}集.draft.txt`);
  const mode = args.fromProse ? 'PROSE_FALLBACK' : 'SCRIPT_MODE';
  const blocker = storyboardReviewBlocker(bookPaths, args.episode, temporary, draft, mode, Boolean(sourceFiles.checker));
  if (blocker) {
    fs.rmSync(temporary, { force: true });
    const rejected = { ...result, status: 1, stdout: '', stderr: `ERROR STORYBOARD_REVIEW_INVALID：${blocker}\n` };
    process.stderr.write(rejected.stderr);
    return rejected;
  }
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (fs.existsSync(reviewFile)) archiveRepairArtifact(reviewFile, bookPaths, args.episode, repairTimestamp());
  fs.renameSync(temporary, reviewFile);
  return result;
}

function storyboardReviewBlocker(bookPaths, episode, reviewFile, draftFile, expectedMode = '', allowLegacy = false) {
  const label = pad(episode);
  let review;
  try {
    const payload = readJsonIfExists(reviewFile);
    const nested = payload && payload.REVIEW_ATTESTATION_JSON;
    review = nested && typeof nested === 'object' && !Array.isArray(nested) ? nested : payload;
  } catch (error) {
    return `第${label}集review.json不是合法JSON：${error.message}`;
  }
  if (!review || review.schema_version !== 1 || review.episode !== episode || review.verdict !== 'PASS') return `第${label}集review.json不是当前集正式PASS凭证`;
  if (!Array.isArray(review.issues) || review.issues.length !== 0) return `第${label}集review.json仍包含未解决issues`;
  const packetFile = path.join(bookPaths.storyboardDir, `.第${label}集.packet.json`);
  const packet = readJsonIfExists(packetFile);
  if (packet?.review_request && review.review_request_sha256 !== packet.review_request.request_sha256) {
    return `第${label}集review.json未绑定当前review_request；必须重新执行MAPPING/VISUAL并由合并器生成正式凭证`;
  }
  const mode = review.mode;
  if (!['SCRIPT_MODE', 'PROSE_FALLBACK'].includes(mode) || (expectedMode && mode !== expectedMode)) return `第${label}集review.json模式与当前流程不一致`;
  const spec = findUp(bookPaths.book, '分镜规范.md');
  const checker = spec ? path.join(path.dirname(spec), '.claude', 'agents', 'storyboard-checker.md') : '';
  const input = mode === 'PROSE_FALLBACK' ? episodeSourcePath(bookPaths, episode) : episodeScriptPath(bookPaths, episode);
  const hashes = [
    ['storyboard_sha256', draftFile, '分镜草稿'],
    ['spec_sha256', spec, '分镜规范'],
    ['checker_rules_sha256', checker, 'Checker规则'],
    [mode === 'PROSE_FALLBACK' ? 'source_sha256' : 'script_sha256', input, mode === 'PROSE_FALLBACK' ? '正文' : '正式剧本'],
  ];
  for (const [field, file, name] of hashes) {
    if (!file || !fs.existsSync(file)) return `第${label}集review.json对应${name}不存在`;
    if (!/^[a-f0-9]{64}$/u.test(review[field] || '')) return `第${label}集review.json缺少合法${field}`;
    if (review[field] !== sha256File(file)) return `第${label}集review.json的${name}SHA与当前文件不匹配，旧review已作废`;
  }
  if (mode === 'SCRIPT_MODE' ? review.source_sha256 !== '' : review.script_sha256 !== '') return `第${label}集review.json包含当前模式不应绑定的上游SHA`;
  if (!allowLegacy) {
    if (!/^[a-f0-9]{64}$/u.test(review.stages?.mapping_sha256 || '') || !/^[a-f0-9]{64}$/u.test(review.stages?.visual_sha256 || '')) {
      return `第${label}集review.json缺少MAPPING/VISUAL双阶段凭证`;
    }
  }
  const validation = runNode([VALIDATOR, draftFile, ...(mode === 'PROSE_FALLBACK' ? ['--from-prose'] : ['--script', bookPaths.scriptDir]), '--json']);
  let payload;
  try { payload = JSON.parse(validation.stdout || ''); }
  catch (error) { return `第${label}集分镜校验结果无法解析：${error.message}`; }
  if (validation.status !== 0 || !payload.ok) return `第${label}集当前分镜草稿未通过确定性校验`;
  const expectedWarnings = (payload.reports || []).filter((item) => item.level === 'WARNING').map((item) => item.id);
  const warnings = Array.isArray(review.warnings) ? review.warnings : [];
  const warningIds = new Set();
  for (const item of warnings) {
    if (!item || typeof item.id !== 'string' || warningIds.has(item.id)) return `第${label}集review.json包含缺失或重复的warning id`;
    if (!['ACCEPT', 'FALSE_POSITIVE'].includes(item.decision) || typeof item.reason !== 'string' || !item.reason.trim()) return `第${label}集review.json的warning ${item.id}决定或理由无效`;
    warningIds.add(item.id);
  }
  if (expectedWarnings.length !== warningIds.size || expectedWarnings.some((id) => !warningIds.has(id))) return `第${label}集review.json的warning决定与当前分镜不一致`;
  const semantic = review.semantic_state;
  if (!semantic || typeof semantic !== 'object' || Array.isArray(semantic)) return `第${label}集review.json缺少semantic_state`;
  for (const field of ['视觉锚点', '人物/道具变化', '结尾镜头状态', '下一集约束']) {
    if (typeof semantic[field] !== 'string' || !semantic[field].trim() || /[\r\n]/u.test(semantic[field])) return `第${label}集review.json的semantic_state.${field}无效`;
  }
  return '';
}

function reviewMatchesCurrentInputs(bookPaths, episode, draftSha, expectedMode = '') {
  const files = repairArtifactFiles(bookPaths, episode);
  if (!fs.existsSync(files.review) || !fs.existsSync(files.draft) || sha256File(files.draft) !== draftSha) return false;
  return storyboardReviewBlocker(bookPaths, episode, files.review, files.draft, expectedMode) === '';
}

function invalidateRepairCredentials(bookPaths, episode, draftSha, archiveDraftArtifacts = true) {
  const files = repairArtifactFiles(bookPaths, episode);
  const stamp = repairTimestamp();
  const archived = [];
  const reusable = reviewMatchesCurrentInputs(bookPaths, episode, draftSha);
  if (reusable) return archived;
  if (fs.existsSync(files.review)) {
    const target = archiveRepairArtifact(files.review, bookPaths, episode, stamp);
    if (target) archived.push(target);
  }
  if (archiveDraftArtifacts) {
    [files.checker, files.mapping, files.visual, files.packet].forEach((file) => {
      const target = archiveRepairArtifact(file, bookPaths, episode, stamp);
      if (target) archived.push(target);
    });
  }
  return archived;
}

function expireStaleReview(bookPaths, episode, draftFile, expectedMode = '') {
  const files = repairArtifactFiles(bookPaths, episode);
  if (!fs.existsSync(files.review)) return false;
  const draftSha = fs.existsSync(draftFile) ? sha256File(draftFile) : '';
  if (draftSha && reviewMatchesCurrentInputs(bookPaths, episode, draftSha, expectedMode)) return false;
  invalidateRepairCredentials(bookPaths, episode, draftSha, false);
  appendRunLog(bookPaths.runLog, episode, 'STORYBOARD_REVIEW_EXPIRED', '分镜草稿、模式或上游输入已变化，旧review已归档；重新运行受影响Checker阶段');
  return true;
}

function inferStoryboardMode(bookPaths, episode, args) {
  const manifest = readJsonIfExists(path.join(bookPaths.storyboardDir, `.第${pad(episode)}集.manifest.json`));
  if (manifest?.mode === 'SCRIPT_MODE' || manifest?.mode === 'PROSE_FALLBACK') return manifest.mode;
  return args.fromProse ? 'PROSE_FALLBACK' : 'SCRIPT_MODE';
}

function restoreTrustedRepairLock(bookPaths, episode, draft = '') {
  if (draft && fs.existsSync(draft)) fs.rmSync(draft, { force: true });
  const files = repairArtifactFiles(bookPaths, episode);
  [files.review, files.checker, files.mapping, files.visual, files.packet].forEach((file) => {
    if (fs.existsSync(file)) archiveRepairArtifact(file, bookPaths, episode, repairTimestamp());
  });
  setProgress(bookPaths.progress, episode, '已完成');
  appendRunLog(bookPaths.runLog, episode, 'REPAIR_RESTORED', '正式分镜与当前输入锁定一致，已恢复为已完成');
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
      actions.push({ episode, status: 'SKIP_NO_FORMAL', message: '没有可替换的正式分镜' });
      return;
    }
    if (!fs.existsSync(files.draft)) {
      if (lockOkWithCompletedProgress(bookPaths, episode)) {
        const action = { episode, status: 'RESTORED', message: '正式分镜与当前输入锁定一致，可恢复完成' };
        actions.push(action);
        if (args.apply) {
          restoreTrustedRepairLock(bookPaths, episode);
          existing.set(episode, action);
        }
        return;
      }
      if (!args.apply) {
        actions.push({ episode, status: 'REVALIDATION_REQUIRED', message: '正式分镜锁已失效，需要从正式分镜复制草稿后重新Checker' });
        return;
      }
      atomicWrite(files.draft, readTextIfExists(files.formal));
    }
    const formalSha = sha256File(files.formal);
    const draftSha = sha256File(files.draft);
    if (formalSha === draftSha) {
      if (lockOkWithCompletedProgress(bookPaths, episode)) {
        const action = { episode, status: 'RESTORED', message: '草稿与正式分镜相同且当前锁可信，已恢复完成' };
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
      mode: inferStoryboardMode(bookPaths, episode, args),
      script_sha256: safeSha256File(episodeScriptPath(bookPaths, episode)),
      source_sha256: safeSha256File(episodeSourcePath(bookPaths, episode)),
      spec_sha256: safeSha256File(findUp(bookPaths.book, '分镜规范.md')),
      checker_rules_sha256: (() => {
        const spec = findUp(bookPaths.book, '分镜规范.md');
        return safeSha256File(spec ? path.join(path.dirname(spec), '.claude', 'agents', 'storyboard-checker.md') : '');
      })(),
      adopted_at: new Date().toISOString(),
    };
    actions.push(action);
    if (args.apply) {
      invalidateRepairCredentials(bookPaths, episode, draftSha);
      setProgress(bookPaths.progress, episode, '阻塞');
      existing.set(episode, action);
      appendRunLog(bookPaths.runLog, episode, 'REPAIR_DRAFT_READY', '分镜修复草稿已接管；旧Checker凭证按SHA失效；等待MAPPING/VISUAL Checker后publish --replace');
      appendRunLog(bookPaths.runLog, episode, 'REPAIR_PENDING_CHECKER', `修复计划已登记：${path.basename(bookPaths.repairPlan)}`);
    }
  });
  actions.forEach((action) => console.log(`${args.apply ? 'APPLY' : 'DRY-RUN'} 第${pad(action.episode)}集 ${action.status} ${action.message || ''}`.trim()));
  if (!args.apply) {
    console.log('提示：加 --apply 才会接管草稿、归档过期凭证并写入修复计划');
    return;
  }
  plan.schema_version = 1;
  plan.type = 'storyboard-repair-plan';
  plan.created_at = plan.created_at || new Date().toISOString();
  plan.episodes = [...existing.values()].sort((a, b) => a.episode - b.episode);
  saveRepairPlan(bookPaths, plan);
  console.log(`PASS 修复计划已写入：${bookPaths.repairPlan}`);
}

function repairPublishEvidence(bookPaths, entry) {
  const files = repairArtifactFiles(bookPaths, entry.episode);
  const manifestFile = path.join(bookPaths.storyboardDir, `.第${pad(entry.episode)}集.manifest.json`);
  if (fs.existsSync(files.draft) || fs.existsSync(files.review)) return { ok: false, reason: '草稿或review仍存在，发布事务尚未完整结束' };
  if (!fs.existsSync(files.formal) || !fs.existsSync(manifestFile)) return { ok: false, reason: '缺少正式分镜或manifest' };
  const manifest = readJsonIfExists(manifestFile);
  if (!manifest) return { ok: false, reason: 'manifest不可读' };
  const formalSha = sha256File(files.formal);
  if (manifest.schema_version !== 1 || manifest.type !== 'storyboard' || manifest.episode !== entry.episode || manifest.status !== 'locked') {
    return { ok: false, reason: 'manifest身份或锁定状态不匹配' };
  }
  if (manifest.draft_sha256 !== entry.draft_sha256 || manifest.final_sha256 !== formalSha) {
    return { ok: false, reason: 'manifest未证明当前正式分镜来自该修复草稿' };
  }
  if (entry.mode && ['SCRIPT_MODE', 'PROSE_FALLBACK'].includes(entry.mode) && manifest.mode !== entry.mode) {
    return { ok: false, reason: 'manifest模式与修复计划不一致' };
  }
  if (entry.adopted_at && manifest.published_at && Date.parse(manifest.published_at) < Date.parse(entry.adopted_at)) {
    return { ok: false, reason: 'manifest发布时间早于修复接管时间' };
  }
  if (!lockOk(bookPaths, entry.episode)) return { ok: false, reason: '正式分镜锁定复验失败' };
  return {
    ok: true,
    formalSha,
    publishedAt: manifest.published_at || new Date().toISOString(),
    mode: manifest.mode,
    cleanup: [files.checker, files.mapping, files.visual, files.packet].filter((file) => fs.existsSync(file)),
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
    entry.mode = evidence.mode;
    entry.published_at = evidence.publishedAt;
    entry.published_sha256 = evidence.formalSha;
    entry.reconciled_at = new Date().toISOString();
    evidence.cleanup.forEach((file) => fs.rmSync(file, { force: true }));
    appendRunLog(bookPaths.runLog, entry.episode, 'REPAIR_PUBLISH_RECONCILED', '已按可信manifest和SHA证据补记修复发布完成');
  });
  saveRepairPlan(bookPaths, plan);
  console.log(`PASS 已补记${ready.length}集修复发布状态`);
}

function upstreamScriptFiles(bookPaths, episode) {
  const label = pad(episode);
  const rootSpec = findUp(bookPaths.book, '剧本规范.md');
  const root = rootSpec ? path.dirname(rootSpec) : '';
  return {
    script: episodeScriptPath(bookPaths, episode),
    source: episodeSourcePath(bookPaths, episode),
    manifest: path.join(bookPaths.scriptDir, `.第${label}集.manifest.json`),
    progress: path.join(bookPaths.scriptDir, '00_剧本进度.txt'),
    state: path.join(bookPaths.scriptDir, '00_剧本状态.md'),
    spec: rootSpec,
    checker: root ? path.join(root, '.claude', 'agents', 'script-checker.md') : '',
  };
}

function upstreamScriptStateEvidence(files, episode) {
  const label = pad(episode);
  const progressRows = readTextIfExists(files.progress).split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => new RegExp(`^第${label}集[：:]`).test(line));
  if (progressRows.length !== 1 || !new RegExp(`^第${label}集[：:]\s*已完成$`).test(progressRows[0])) return null;
  const stateText = readTextIfExists(files.state);
  const sections = [...stateText.matchAll(new RegExp(`^### 第${label}集审核\s*$([\s\S]*?)(?=^### |^## |(?![\s\S]))`, 'gmu'))];
  if (sections.length !== 1) return null;
  return {
    progress_entry_sha256: sha256Text(progressRows[0]),
    state_entry_sha256: sha256Text(sections[0][0].trim()),
  };
}

function upstreamScriptSnapshot(bookPaths, episode) {
  const files = upstreamScriptFiles(bookPaths, episode);
  if (Object.values(files).some((file) => !file || !fs.existsSync(file))) return null;
  const manifest = readJsonIfExists(files.manifest);
  if (!manifest || manifest.status !== 'locked' || manifest.episode !== episode) return null;
  const stateEvidence = upstreamScriptStateEvidence(files, episode);
  if (!stateEvidence) return null;
  const sceneCountDecision = manifest.scene_count_decision && typeof manifest.scene_count_decision === 'object'
    && !Array.isArray(manifest.scene_count_decision) ? manifest.scene_count_decision : null;
  return {
    episode,
    script_sha256: sha256File(files.script),
    source_sha256: sha256File(files.source),
    manifest_sha256: sha256File(files.manifest),
    scene_count_decision_sha256: sceneCountDecision ? sha256Text(JSON.stringify(sceneCountDecision)) : '',
    accepted_scene_split: sceneCountDecision ? {
      status: 'CHECKER_ACCEPTED',
      candidate_sha256: manifest.candidate_sha256 || '',
      decision: sceneCountDecision,
    } : null,
    ...stateEvidence,
  };
}

function upstreamScriptSnapshotMatches(bookPaths, episode, snapshot) {
  if (!snapshot || snapshot.episode !== episode) return false;
  const current = upstreamScriptSnapshot(bookPaths, episode);
  if (!current) return false;
  return [
    'script_sha256',
    'source_sha256',
    'manifest_sha256',
    'scene_count_decision_sha256',
    'progress_entry_sha256',
    'state_entry_sha256',
  ].every((field) => current[field] === snapshot[field]);
}

function readTextIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, '') : '';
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

function inspectStageOutput(bookPaths, args, file, stage, expectedWarningIds = null) {
  if (!fs.existsSync(file)) return { stage, status: 'MISSING', reason: '文件不存在' };
  try {
    const label = pad(args.episode);
    const mode = args.fromProse ? 'PROSE_FALLBACK' : 'SCRIPT_MODE';
    const draft = path.join(bookPaths.storyboardDir, `.第${label}集.draft.txt`);
    const spec = findUp(bookPaths.book, '分镜规范.md');
    const checker = spec ? path.join(path.dirname(spec), '.claude', 'agents', 'storyboard-checker.md') : '';
    const source = episodeSourcePath(bookPaths, args.episode);
    const script = episodeScriptPath(bookPaths, args.episode);
    const parsedStage = extractJson(readTextIfExists(file), ['STAGE_DECISION_JSON', 'STAGE_ATTESTATION_JSON']);
    let review = parsedStage.value;
    if (review?.type === 'storyboard-stage-decision') {
      const packetFile = path.join(bookPaths.storyboardDir, `.第${label}集.packet.json`);
      const packet = readJsonIfExists(packetFile);
      if (!packet?.review_request) throw new Error('packet缺少review_request');
      review = assembleStoryboardStage(packet.review_request, review, stage);
    }
    if (review.schema_version !== 1 || review.type !== 'storyboard-stage') throw new Error('基础字段无效');
    if (review.stage !== stage || review.episode !== args.episode || review.mode !== mode) throw new Error('阶段、集号或模式不一致');
    if (review.verdict !== 'PASS' || !Array.isArray(review.issues) || review.issues.length !== 0) throw new Error('阶段未PASS');
    if (!fs.existsSync(draft) || review.storyboard_sha256 !== sha256File(draft)) throw new Error('分镜草稿SHA已变化');
    if (!spec || review.spec_sha256 !== sha256File(spec)) throw new Error('分镜规范SHA已变化');
    if (!checker || !fs.existsSync(checker) || review.checker_rules_sha256 !== sha256File(checker)) throw new Error('Checker规则SHA已变化');
    if (mode === 'SCRIPT_MODE') {
      if (!fs.existsSync(script) || review.script_sha256 !== sha256File(script) || review.source_sha256 !== '') throw new Error('源剧本SHA或SCRIPT_MODE字段无效');
    } else if (!fs.existsSync(source) || review.source_sha256 !== sha256File(source) || review.script_sha256 !== '') {
      throw new Error('正文SHA或PROSE_FALLBACK字段无效');
    }
    if (!Array.isArray(review.warnings)) throw new Error('warnings不是数组');
    const semantic = review.semantic_state;
    if (!semantic || typeof semantic !== 'object' || Array.isArray(semantic)) throw new Error('缺少semantic_state');
    const requiredFields = stage === 'MAPPING'
      ? ['人物/道具变化', '结尾镜头状态', '下一集约束']
      : ['视觉锚点'];
    requiredFields.forEach((field) => {
      if (typeof semantic[field] !== 'string' || !semantic[field].trim() || /[\r\n]/u.test(semantic[field])) throw new Error(`semantic_state.${field}无效`);
    });
    if (stage === 'MAPPING' && review.warnings.length !== 0) throw new Error('MAPPING阶段不得承载机械warning判断');
    if (stage === 'VISUAL') {
      const ids = new Set();
      review.warnings.forEach((item) => {
        if (!item || typeof item.id !== 'string' || ids.has(item.id)) throw new Error('warning id缺失或重复');
        if (!['ACCEPT', 'FALSE_POSITIVE'].includes(item.decision) || typeof item.reason !== 'string' || !item.reason.trim()) throw new Error(`warning ${item.id}决定或理由无效`);
        ids.add(item.id);
      });
      if (expectedWarningIds && (ids.size !== expectedWarningIds.length || expectedWarningIds.some((id) => !ids.has(id)))) {
        throw new Error('warning判断与当前分镜校验结果不一致');
      }
    }
    return { stage, status: 'PASS', reason: '当前输入指纹匹配' };
  } catch (error) {
    return { stage, status: 'INVALID', reason: error.message };
  }
}

function requireBook(book) {
  if (!book) throw new Error('缺少 --book');
  const full = path.resolve(book);
  if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new Error(`书目目录不存在：${full}`);
  return full;
}

function paths(book) {
  const storyboardDir = path.join(book, '分镜稿');
  return {
    book,
    sourceDir: path.join(book, '正文'),
    scriptDir: path.join(book, '剧本'),
    storyboardDir,
    progress: path.join(storyboardDir, '00_分镜进度.txt'),
    state: path.join(storyboardDir, '00_分镜状态.md'),
    runLog: path.join(storyboardDir, '00_分镜运行日志.md'),
    batchPlan: path.join(storyboardDir, '00_分镜批量调度.json'),
    rangePlanMd: path.join(storyboardDir, '00_分镜范围规划.md'),
    rangePlanJson: path.join(storyboardDir, '00_分镜范围规划.json'),
    summary: path.join(storyboardDir, '00_分镜完成总结.md'),
    repairPlan: path.join(storyboardDir, '00_分镜修复计划.json'),
  };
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
  const row = `第${pad(episode)}集：${status}`;
  const existing = parsed.statuses.get(episode);
  if (existing) parsed.lines[existing.index] = row;
  else {
    if (parsed.lines.length === 0) parsed.lines.push('# 分镜进度', '');
    parsed.lines.push(row);
  }
  writeProgress(progressFile, parsed);
}

function appendRunLog(runLog, episode, status, message) {
  const now = new Date().toISOString();
  const label = Number.isInteger(episode) ? `第${pad(episode)}集` : '全局';
  const line = `- ${now}｜${label}｜${status}${message ? `｜${message}` : ''}`;
  if (!fs.existsSync(runLog)) {
    atomicWrite(runLog, ['# 分镜运行日志', '', '> 记录草稿、检查、返修、发布、阻塞和修复动作；最终完成状态以 00_分镜进度.txt、00_分镜状态.md、00_分镜完成总结.md 和 manifest 为准。', '', line, ''].join('\n'));
    return;
  }
  const text = fs.readFileSync(runLog, 'utf8').replace(/\s*$/u, '');
  atomicWrite(runLog, `${text}\n${line}\n`);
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
      .map((name) => name.match(/^第(\d+)集\.md$/u))
      .filter(Boolean)
      .forEach((match) => episodes.add(Number(match[1])));
  }
  if (fs.existsSync(bookPaths.storyboardDir)) {
    fs.readdirSync(bookPaths.storyboardDir)
      .map((name) => name.match(/^\.?第(\d{2})集(?:\.draft)?\.txt$|^第(\d{2})集\.txt$/u))
      .filter(Boolean)
      .forEach((match) => episodes.add(Number(match[1] || match[2])));
  }
  return [...episodes].filter((episode) => Number.isInteger(episode) && episode > 0).sort((a, b) => a - b);
}

function episodeSourcePath(bookPaths, episode) {
  const padded = path.join(bookPaths.sourceDir, `第${pad(episode)}集.md`);
  if (fs.existsSync(padded)) return padded;
  const unpadded = path.join(bookPaths.sourceDir, `第${episode}集.md`);
  if (fs.existsSync(unpadded)) return unpadded;
  return padded;
}

function episodeScriptPath(bookPaths, episode) {
  return path.join(bookPaths.scriptDir, `第${pad(episode)}集.md`);
}

function statusForEpisode(bookPaths, progressParsed, episode) {
  const label = pad(episode);
  const source = episodeSourcePath(bookPaths, episode);
  const script = episodeScriptPath(bookPaths, episode);
  const formal = path.join(bookPaths.storyboardDir, `第${label}集.txt`);
  const draft = path.join(bookPaths.storyboardDir, `.第${label}集.draft.txt`);
  const review = path.join(bookPaths.storyboardDir, `.第${label}集.review.json`);
  const manifest = path.join(bookPaths.storyboardDir, `.第${label}集.manifest.json`);
  const status = progressParsed.statuses.get(episode)?.status || '待写';
  return {
    episode,
    label,
    status,
    source,
    source_exists: fs.existsSync(source),
    script,
    script_exists: fs.existsSync(script),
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

function scriptLockOk(bookPaths, episode, snapshot = null) {
  const script = episodeScriptPath(bookPaths, episode);
  if (!fs.existsSync(script)) return false;
  if (upstreamScriptSnapshotMatches(bookPaths, episode, snapshot)) return true;
  if (fs.existsSync(SCRIPT_VALIDATOR)) {
    const result = runNode([SCRIPT_VALIDATOR, '--lock-only', '--episode', String(episode), bookPaths.scriptDir]);
    return result.status === 0;
  }
  return false;
}

function sourceMetrics(text) {
  const compact = text.replace(/\s+/gu, '');
  const risk_tags = [];
  if (compact.length > 2600) risk_tags.push('SOURCE_LONG');
  if ((text.match(/[“”"：:]/gu) || []).length > 80) risk_tags.push('DIALOGUE_DENSE');
  if (/回忆|闪回|梦|幻觉|心声|内心/u.test(text)) risk_tags.push('VOICE_OR_FLASHBACK');
  if (/同时|众人|所有人|人群|围观/u.test(text)) risk_tags.push('MULTI_PERSON_REACTION');
  if (/打|杀|劈|斩|撞|爆|飞|倒地|吐血/u.test(text)) risk_tags.push('ACTION_OR_FX');
  if (/递给|交给|接过|拿出|收起|令牌|书|剑|药|符/u.test(text)) risk_tags.push('PROP_TRANSFER');
  return { chars: compact.length, risk_tags };
}

function scriptMetrics(text) {
  const scenes = [...text.matchAll(/^【场景(\d+)】（约15秒）\s*$/gmu)].map((match) => Number(match[1]));
  const dialogueChars = [...text.matchAll(/^@[^：:]+[：:][“"](.+?)[”"]/gmu)]
    .reduce((sum, match) => sum + [...match[1].replace(/[^\p{L}\p{N}]/gu, '')].length, 0);
  const risk_tags = [];
  if (scenes.length < 4 || scenes.length > 6) risk_tags.push('SCENE_COUNT_OUTSIDE_RECOMMENDED');
  if (dialogueChars > scenes.length * 180) risk_tags.push('DIALOGUE_HEAVY');
  if (/众人|所有人|围观|三人|四人/u.test(text)) risk_tags.push('MULTI_CHARACTER_BLOCKING');
  if (/剑|刀|符|法术|爆|飞|血|伤/u.test(text)) risk_tags.push('ACTION_OR_FX');
  return { scenes: scenes.length, dialogue_chars: dialogueChars, risk_tags };
}

function extractStateEntry(stateText, episode) {
  const marker = `### 第${pad(episode)}集审核`;
  const start = stateText.indexOf(marker);
  if (start < 0) return '';
  const rest = stateText.slice(start + marker.length);
  const next = rest.search(/^### 第\d{2}集审核/mu);
  const body = next >= 0 ? rest.slice(0, next) : rest;
  return `${marker}${body}`.trim();
}

function extractLastStoryboardScene(text) {
  if (!text) return '';
  const headings = [...text.matchAll(/^第\d+集场景\d+\s*$/gmu)];
  const last = headings.length > 0 ? text.slice(headings[headings.length - 1].index) : text.slice(-1600);
  return last.trim().slice(-2200);
}

function lockOk(bookPaths, episode) {
  const formal = path.join(bookPaths.storyboardDir, `第${pad(episode)}集.txt`);
  if (!fs.existsSync(formal)) return false;
  const scriptMode = runNode([VALIDATOR, formal, '--script', bookPaths.scriptDir]);
  if (scriptMode.status === 0) return true;
  const proseMode = runNode([VALIDATOR, formal, '--from-prose']);
  return proseMode.status === 0;
}

function storyboardReportEpisode(report) {
  const text = [path.basename(report.file || ''), report.location || '', report.message || ''].join(' ');
  const match = text.match(/\u7b2c(\d{1,3})\u96c6/u);
  return match ? Number(match[1]) : null;
}

function storyboardValidationMode(bookPaths, args) {
  const result = runNode([VALIDATOR, bookPaths.storyboardDir, ...args, '--json']);
  let payload;
  try {
    payload = JSON.parse(result.stdout);
  } catch (_) {
    return { globalError: true, errorEpisodes: new Set() };
  }
  const errorEpisodes = new Set();
  let globalError = false;
  (payload.reports || []).filter((item) => item.level === 'ERROR').forEach((item) => {
    const episode = storyboardReportEpisode(item);
    if (episode === null) globalError = true;
    else errorEpisodes.add(episode);
  });
  return { globalError, errorEpisodes };
}

function batchStoryboardLockStatus(bookPaths) {
  const formalPattern = /^\u7b2c\d{2}\u96c6\.txt$/u;
  if (!fs.readdirSync(bookPaths.storyboardDir).some((name) => formalPattern.test(name))) {
    return { isValid: () => false };
  }
  const scriptMode = storyboardValidationMode(bookPaths, ['--script', bookPaths.scriptDir]);
  const proseMode = storyboardValidationMode(bookPaths, ['--from-prose']);
  return {
    isValid(episode) {
      const scriptValid = !scriptMode.globalError && !scriptMode.errorEpisodes.has(episode);
      const proseValid = !proseMode.globalError && !proseMode.errorEpisodes.has(episode);
      return scriptValid || proseValid;
    },
  };
}

function claudeGuardStatus(bookPaths) {
  const guardFile = findUp(bookPaths.book, path.join('.claude', 'hooks', 'guard-formal-artifacts.js'))
    || findUp(bookPaths.book, path.join('.claude', 'skills', 'story-board', 'scripts', 'guard-formal-artifacts.js'));
  if (!guardFile) return { ok: false, message: '缺少.claude/hooks/guard-formal-artifacts.js' };
  const settingsFiles = [
    findUp(bookPaths.book, path.join('.claude', 'settings.local.json')),
    findUp(bookPaths.book, path.join('.claude', 'settings.json')),
  ].filter(Boolean);
  if (settingsFiles.length === 0) return { ok: false, message: '缺少Claude Code settings.local.json/settings.json Hook配置' };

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
      const matcher = String(entry.matcher || '');
      if (matcher.split('|').includes('Bash')) bashRegistered = true;
      if (['Write', 'Edit', 'MultiEdit'].every((name) => matcher.split('|').includes(name))) fileRegistered = true;
    });
  }
  if (!bashRegistered || !fileRegistered) return { ok: false, message: 'PreToolUse必须分别覆盖Bash和Write|Edit|MultiEdit并调用guard-formal-artifacts.js' };
  return { ok: true, message: '' };
}

function requireClaudeGuard(bookPaths) {
  const status = claudeGuardStatus(bookPaths);
  if (!status.ok) throw new Error(`CLAUDE_HOOK_MISSING：${status.message}；运行 node .claude/skills/story-board/scripts/install-claude-hook.js 后新开Claude Code会话`);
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
  if (!fs.existsSync(bookPaths.progress)) issues.push({ level: 'ERROR', code: 'PROGRESS_MISSING', episode: null, message: '缺少00_分镜进度.txt' });
  if (!fs.existsSync(bookPaths.state)) issues.push({ level: 'ERROR', code: 'STATE_MISSING', episode: null, message: '缺少00_分镜状态.md' });
  if (!fs.existsSync(bookPaths.runLog)) issues.push({ level: 'WARNING', code: 'RUN_LOG_MISSING', episode: null, message: '缺少00_分镜运行日志.md' });
  if ([...progressParsed.statuses.values()].some((item) => item.status === '已完成') && !fs.existsSync(bookPaths.summary)) {
    issues.push({ level: 'WARNING', code: 'SUMMARY_MISSING', episode: null, message: '存在已完成分镜但缺少00_分镜完成总结.md' });
  }
  if (!fs.existsSync(bookPaths.storyboardDir)) return issues;
  const batchLock = batchStoryboardLockStatus(bookPaths);

  listEpisodes(bookPaths).forEach((episode) => {
    const label = pad(episode);
    const status = progressParsed.statuses.get(episode)?.status;
    const formal = path.join(bookPaths.storyboardDir, `第${label}集.txt`);
    const draft = path.join(bookPaths.storyboardDir, `.第${label}集.draft.txt`);
    const review = path.join(bookPaths.storyboardDir, `.第${label}集.review.json`);
    const manifest = path.join(bookPaths.storyboardDir, `.第${label}集.manifest.json`);
    if (status === '已完成') {
      if (!fs.existsSync(formal)) issues.push({ level: 'ERROR', code: 'COMPLETED_WITHOUT_FORMAL', episode, message: `第${label}集标记已完成但正式分镜不存在` });
      else if (!batchLock.isValid(episode)) issues.push({ level: 'ERROR', code: 'COMPLETED_WITHOUT_LOCK', episode, message: `第${label}集已完成但锁定校验失败` });
    }
    if (fs.existsSync(formal) && !fs.existsSync(manifest)) {
      issues.push({ level: 'ERROR', code: status === '已完成' ? 'MANIFEST_MISSING' : 'UNPUBLISHED_FORMAL_FILE', episode, message: `第${label}集正式分镜缺少发布manifest，疑似未通过发布器落盘` });
    }
    if (fs.existsSync(formal) && (!status || status === '待写')) {
      issues.push(repairEpisodes.has(episode)
        ? { level: 'NOTE', code: 'REPAIR_PENDING_CHECKER', episode, message: `第${label}集修复草稿已登记，正式分镜等待Checker后覆盖发布` }
        : { level: 'ERROR', code: 'FORMAL_WITH_PENDING_STATUS', episode, message: `第${label}集正式分镜存在但进度为${status || '缺失'}` });
    }
    if (fs.existsSync(draft) && !fs.existsSync(formal)) issues.push({ level: 'NOTE', code: 'DRAFT_ONLY', episode, message: `第${label}集存在分镜草稿，尚未发布` });
    if (fs.existsSync(draft) && fs.existsSync(formal)) issues.push(repairEpisodes.has(episode)
      ? { level: 'NOTE', code: 'REPAIR_DRAFT_ACTIVE', episode, message: `第${label}集活动修复草稿等待Checker` }
      : { level: 'WARNING', code: 'ORPHAN_DRAFT', episode, message: `第${label}集正式分镜与草稿并存` });
    if (fs.existsSync(draft) && fs.existsSync(review)) {
      const blocker = storyboardReviewBlocker(bookPaths, episode, review, draft);
      if (blocker) issues.push({ level: 'WARNING', code: 'STORYBOARD_REVIEW_JSON_INVALID', episode, message: blocker });
    }
    if (fs.existsSync(review) && !fs.existsSync(draft)) issues.push({ level: 'WARNING', code: 'REVIEW_WITHOUT_DRAFT', episode, message: `第${label}集存在review但缺少分镜草稿` });
  });
  return issues;
}

function printIssues(issues) {
  if (issues.length === 0) {
    console.log('PASS 未发现分镜状态问题');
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

function planEpisodes(from, to) {
  const episodes = [];
  for (let episode = from; episode <= to; episode += 1) episodes.push(episode);
  return episodes;
}

function captureUpstreamLocks(bookPaths, from, to, fromProse) {
  if (fromProse) return {};
  const snapshots = {};
  planEpisodes(from, to).forEach((episode) => {
    if (!scriptLockOk(bookPaths, episode)) return;
    const snapshot = upstreamScriptSnapshot(bookPaths, episode);
    if (snapshot) snapshots[String(episode)] = snapshot;
  });
  return snapshots;
}

function loadBatchPlan(bookPaths) {
  if (!fs.existsSync(bookPaths.batchPlan)) throw new Error('缺少分镜批量调度计划，请先运行 plan 或 range-plan');
  try {
    const plan = JSON.parse(fs.readFileSync(bookPaths.batchPlan, 'utf8'));
    if (!Number.isInteger(plan.from) || !Number.isInteger(plan.to) || !Number.isInteger(plan.batch_size)) throw new Error('字段不完整');
    if (plan.from < 1 || plan.to < plan.from || plan.batch_size < 1 || plan.batch_size > MAX_BATCH_SIZE) throw new Error('字段范围非法');
    if (!Array.isArray(plan.completed_episodes)) plan.completed_episodes = [];
    plan.completed_episodes = [...new Set(plan.completed_episodes.map((episode) => Number(episode)).filter((episode) => Number.isInteger(episode) && episode >= plan.from && episode <= plan.to))];
    plan.replace = Boolean(plan.replace);
    if (!plan.upstream_locks || typeof plan.upstream_locks !== 'object' || Array.isArray(plan.upstream_locks)) plan.upstream_locks = {};
    return plan;
  } catch (error) {
    throw new Error(`分镜批量调度计划不可读：${error.message}`);
  }
}

function blockingIssuesForRange(bookPaths, from, to, fromProse, replace = false, upstreamLocks = {}) {
  const issues = diagnose(bookPaths).filter((issue) => {
    if (issue.level !== 'ERROR') return false;
    if (replace && REPLACE_REPAIRABLE_CODES.has(issue.code)) return false;
    if (!Number.isInteger(issue.episode)) return true;
    return issue.episode >= from && issue.episode <= to;
  });
  for (let episode = from; episode <= to; episode += 1) {
    const source = episodeSourcePath(bookPaths, episode);
    if (fromProse && !fs.existsSync(source)) issues.push({ level: 'ERROR', code: 'SOURCE_MISSING', episode, message: `第${pad(episode)}集正文不存在：${source}` });
    if (!fromProse) {
      const script = episodeScriptPath(bookPaths, episode);
      if (!fs.existsSync(script)) issues.push({ level: 'ERROR', code: 'SCRIPT_MISSING', episode, message: `第${pad(episode)}集正式剧本不存在：${script}` });
      else if (!scriptLockOk(bookPaths, episode, upstreamLocks[String(episode)])) issues.push({ level: 'ERROR', code: 'SCRIPT_UNLOCKED', episode, message: `第${pad(episode)}集剧本未通过锁定校验` });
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
    const blockers = blockingIssuesForRange(
      bookPaths,
      plan.from,
      plan.to,
      Boolean(plan.from_prose),
      Boolean(plan.replace),
      plan.upstream_locks || {},
    );
    if (blockers.length > 0) return { blocked: true, blockers, episodes: [] };
  }
  const parsed = readProgress(bookPaths.progress);
  const completed = new Set(plan.completed_episodes || []);
  for (let batchFrom = plan.from; batchFrom <= plan.to; batchFrom += plan.batch_size) {
    const batchTo = Math.min(plan.to, batchFrom + plan.batch_size - 1);
    const candidates = [];
    for (let episode = batchFrom; episode <= batchTo; episode += 1) {
      const status = parsed.statuses.get(episode)?.status || '待写';
      if (status === '阻塞' && !plan.replace) {
        return {
          blocked: true,
          blockers: [{ level: 'ERROR', code: 'BLOCKED_EPISODE_IN_PLAN', episode, message: `第${pad(episode)}集处于阻塞状态` }],
          episodes: [],
          batch: { from: batchFrom, to: batchTo },
          current_episode: candidates.length > 0 ? candidates[0] : episode,
        };
      }
      if (plan.replace ? !completed.has(episode) && status !== '跳过' : status === '待写') candidates.push(episode);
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
  if (!Number.isInteger(next.current_episode)) throw new Error(`BATCH_COMPLETE：第${pad(plan.from)}-${pad(plan.to)}集分镜批量调度已经完成`);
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
    from_prose: args.fromProse,
    replace: args.replace,
    completed_episodes: [],
    upstream_locks: captureUpstreamLocks(bookPaths, args.from, args.to, args.fromProse),
    created_at: new Date().toISOString(),
  };
  atomicWrite(bookPaths.batchPlan, `${JSON.stringify(plan, null, 2)}\n`);
  appendRunLog(bookPaths.runLog, null, 'BATCH_PLAN', `第${pad(args.from)}-${pad(args.to)}集，每批${args.batchSize}集${args.fromProse ? '，PROSE_FALLBACK' : ''}`);
  const result = computeNextBatch(bookPaths, plan);
  if (args.json) {
    console.log(JSON.stringify({ plan, next: result }, null, 2));
    process.exitCode = result.blocked ? 1 : 0;
    return;
  }
  console.log(`PASS 已创建分镜批量调度：第${pad(args.from)}-${pad(args.to)}集，每批${args.batchSize}集`);
  if (result.blocked) {
    console.log('当前不可开始，存在阻塞问题：');
    printIssues(result.blockers);
    process.exitCode = 1;
  } else if (result.episodes.length > 0) {
    console.log(`下一批：第${pad(result.episodes[0])}-${pad(result.episodes[result.episodes.length - 1])}集`);
  } else {
    console.log('范围内没有待写分镜。');
  }
}

function buildRangePlan(bookPaths, args) {
  requireRange(args);
  const parsed = readProgress(bookPaths.progress);
  const issues = diagnose(bookPaths);
  const rows = planEpisodes(args.from, args.to).map((episode) => {
    const item = statusForEpisode(bookPaths, parsed, episode);
    const sourceText = item.source_exists ? readTextIfExists(item.source) : '';
    const scriptText = item.script_exists ? readTextIfExists(item.script) : '';
    const srcMetrics = item.source_exists ? sourceMetrics(sourceText) : { chars: 0, risk_tags: ['SOURCE_MISSING'] };
    const scrMetrics = item.script_exists ? scriptMetrics(scriptText) : { scenes: 0, dialogue_chars: 0, risk_tags: ['SCRIPT_MISSING'] };
    const episodeIssues = issues
      .filter((issue) => issue.episode === episode)
      .filter((issue) => !(args.replace && issue.level === 'ERROR' && REPLACE_REPAIRABLE_CODES.has(issue.code)))
      .map((issue) => `${issue.level}:${issue.code}`);
    let scriptLocked = null;
    let scriptLockSnapshot = null;
    if (args.fromProse && !item.source_exists) episodeIssues.push('ERROR:SOURCE_MISSING');
    if (!args.fromProse) {
      if (!item.script_exists) episodeIssues.push('ERROR:SCRIPT_MISSING');
      else {
        scriptLocked = scriptLockOk(bookPaths, episode);
        if (!scriptLocked) episodeIssues.push('ERROR:SCRIPT_UNLOCKED');
        else scriptLockSnapshot = upstreamScriptSnapshot(bookPaths, episode);
      }
    }
    if (item.status === '阻塞' && !args.replace) episodeIssues.push('ERROR:BLOCKED_STATUS');
    return {
      episode,
      status: item.status,
      source_exists: item.source_exists,
      script_exists: item.script_exists,
      script_locked: args.fromProse ? null : Boolean(item.script_exists && scriptLocked),
      script_lock_snapshot: scriptLockSnapshot,
      formal_exists: item.formal_exists,
      draft_exists: item.draft_exists,
      source_chars: srcMetrics.chars,
      script_scenes: scrMetrics.scenes,
      script_dialogue_chars: scrMetrics.dialogue_chars,
      risk_tags: [...new Set([...srcMetrics.risk_tags, ...scrMetrics.risk_tags])],
      issues: episodeIssues,
    };
  });
  const batches = [];
  let current = [];
  rows.forEach((row) => {
    if ((args.replace ? row.status !== '跳过' : row.status === '待写') && !row.issues.some((issue) => issue.startsWith('ERROR:'))) current.push(row.episode);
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
    from_prose: args.fromProse,
    replace: args.replace,
    completed_episodes: [],
    upstream_locks: Object.fromEntries(rows
      .filter((row) => row.script_lock_snapshot)
      .map((row) => [String(row.episode), row.script_lock_snapshot])),
    created_at: new Date().toISOString(),
    summary: rows.reduce((acc, row) => {
      acc[row.status] = (acc[row.status] || 0) + 1;
      if (args.fromProse && !row.source_exists) acc.缺正文 += 1;
      if (!args.fromProse && !row.script_exists) acc.缺剧本 += 1;
      if (!args.fromProse && row.script_exists && !row.script_locked) acc.剧本未锁 += 1;
      if (row.issues.some((issue) => issue.startsWith('ERROR:'))) acc.硬问题 += 1;
      return acc;
    }, { 待写: 0, 已完成: 0, 跳过: 0, 阻塞: 0, 缺正文: 0, 缺剧本: 0, 剧本未锁: 0, 硬问题: 0 }),
    recommended_batches: batches,
    episodes: rows,
  };
}

function rangePlanMarkdown(plan) {
  const lines = [
    '# 分镜范围规划',
    '',
    `- 书目：${plan.book}`,
    `- 范围：第${pad(plan.from)}-${pad(plan.to)}集`,
    `- 模式：${plan.from_prose ? 'PROSE_FALLBACK' : 'SCRIPT_MODE'}`,
    `- 批大小：${plan.batch_size}`,
    `- 生成时间：${plan.created_at}`,
    `- 汇总：待写${plan.summary.待写}，已完成${plan.summary.已完成}，跳过${plan.summary.跳过}，阻塞${plan.summary.阻塞}，缺正文${plan.summary.缺正文}，缺剧本${plan.summary.缺剧本}，剧本未锁${plan.summary.剧本未锁}，硬问题${plan.summary.硬问题}`,
    '',
    '## 建议批次',
    '',
  ];
  if (plan.recommended_batches.length === 0) lines.push('- 无可直接处理批次');
  plan.recommended_batches.forEach((batch, index) => {
    lines.push(`- 批次${index + 1}：第${pad(batch[0])}-${pad(batch[batch.length - 1])}集（${batch.map((episode) => `第${pad(episode)}集`).join('、')}）`);
  });
  lines.push('', '## 分集侦察表', '', '| 集数 | 状态 | 正文 | 剧本 | 剧本锁 | 分镜 | 草稿 | 剧本场数 | 剧本台词 | 风险 | 问题 |', '|---|---|---|---|---|---|---|---:|---:|---|---|');
  plan.episodes.forEach((row) => {
    lines.push(`| 第${pad(row.episode)}集 | ${row.status} | ${row.source_exists ? '有' : '缺'} | ${row.script_exists ? '有' : '缺'} | ${row.script_locked === null ? '跳过' : row.script_locked ? '通过' : '未过'} | ${row.formal_exists ? '有' : '无'} | ${row.draft_exists ? '有' : '无'} | ${row.script_scenes} | ${row.script_dialogue_chars} | ${row.risk_tags.length ? row.risk_tags.join('、') : '无'} | ${row.issues.length ? row.issues.join('、') : '无'} |`);
  });
  lines.push('', '> 范围规划只做侦察和拆批，不是完成凭证；正式完成仍以分镜进度、状态审核和发布锁为准。', '');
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
    from_prose: plan.from_prose,
    replace: plan.replace,
    completed_episodes: [],
    upstream_locks: plan.upstream_locks || {},
    created_at: plan.created_at,
  };
  atomicWrite(bookPaths.rangePlanJson, `${JSON.stringify(plan, null, 2)}\n`);
  atomicWrite(bookPaths.rangePlanMd, rangePlanMarkdown(plan));
  atomicWrite(bookPaths.batchPlan, `${JSON.stringify(batchPlan, null, 2)}\n`);
  appendRunLog(bookPaths.runLog, null, 'RANGE_PLAN', `第${pad(plan.from)}-${pad(plan.to)}集，每批${plan.batch_size}集${plan.from_prose ? '，PROSE_FALLBACK' : ''}`);
  if (args.json) {
    console.log(JSON.stringify(plan, null, 2));
    process.exitCode = plan.summary.硬问题 > 0 ? 1 : 0;
    return;
  }
  console.log(`PASS 已生成分镜范围规划：${bookPaths.rangePlanMd}`);
  console.log(`汇总：待写${plan.summary.待写}，已完成${plan.summary.已完成}，跳过${plan.summary.跳过}，阻塞${plan.summary.阻塞}，缺正文${plan.summary.缺正文}，缺剧本${plan.summary.缺剧本}，剧本未锁${plan.summary.剧本未锁}，硬问题${plan.summary.硬问题}`);
  if (plan.summary.硬问题 > 0) process.exitCode = 1;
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
    console.log('BLOCKED 分镜批量调度暂停，需先处理以下问题：');
    printIssues(result.blockers);
    process.exitCode = 1;
    return;
  }
  if (result.episodes.length === 0) {
    console.log(`PASS 分镜批量调度已完成：第${pad(plan.from)}-${pad(plan.to)}集范围内没有待写集`);
    return;
  }
  console.log(`BATCH 第${pad(result.batch.from)}-${pad(result.batch.to)}集（本批待处理：${result.episodes.map((episode) => `第${pad(episode)}集`).join('、')}）`);
  console.log(`NEXT 第${pad(result.current_episode)}集`);
  console.log(`episodes=${result.episodes.join(',')}`);
}

function commandBatchStatus(bookPaths, args) {
  const plan = loadBatchPlan(bookPaths);
  const { summary } = summarizePlan(bookPaths, plan);
  const next = computeNextBatch(bookPaths, plan);
  if (args.json) {
    console.log(JSON.stringify({ plan, summary, next }, null, 2));
    process.exitCode = next.blocked ? 1 : 0;
    return;
  }
  console.log(`分镜批量调度：第${pad(plan.from)}-${pad(plan.to)}集，每批${plan.batch_size}集，模式${plan.from_prose ? 'PROSE_FALLBACK' : 'SCRIPT_MODE'}`);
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

function buildPacket(bookPaths, args, options = {}) {
  const episode = args.episode;
  const parsed = readProgress(bookPaths.progress);
  const item = statusForEpisode(bookPaths, parsed, episode);
  if (args.fromProse && !item.source_exists) throw new Error(`第${pad(episode)}集正文不存在：${item.source}`);
  if (!args.fromProse && !item.script_exists) throw new Error(`第${pad(episode)}集正式剧本不存在：${item.script}`);
  let upstreamLock = null;
  if (!args.fromProse) {
    const plan = fs.existsSync(bookPaths.batchPlan) ? loadBatchPlan(bookPaths) : null;
    const snapshot = plan?.upstream_locks?.[String(episode)] || null;
    if (!options.upstreamVerified && !scriptLockOk(bookPaths, episode, snapshot)) throw new Error(`第${pad(episode)}集剧本未通过锁定校验`);
    upstreamLock = upstreamScriptSnapshot(bookPaths, episode);
    if (!upstreamLock) throw new Error(`第${pad(episode)}集无法建立上游剧本锁快照`);
  }
  const sourceText = readTextIfExists(item.source);
  const scriptText = item.script_exists ? readTextIfExists(item.script) : '';
  const stateText = readTextIfExists(bookPaths.state);
  const previous = episode > 1 ? statusForEpisode(bookPaths, parsed, episode - 1) : null;
  const previousStoryboard = previous && previous.formal_exists ? readTextIfExists(previous.formal) : '';
  const draftText = item.draft_exists ? readTextIfExists(item.draft) : '';
  const spec = findUp(bookPaths.book, '分镜规范.md');
  const checker = findUp(bookPaths.book, path.join('.claude', 'agents', 'storyboard-checker.md'));
  const mode = args.fromProse ? 'PROSE_FALLBACK' : 'SCRIPT_MODE';
  const packet = {
    schema_version: 1,
    book: path.basename(bookPaths.book),
    episode,
    mode,
    created_at: new Date().toISOString(),
    status: item.status,
    paths: {
      book: bookPaths.book,
      source: item.source,
      script: item.script_exists ? item.script : '',
      storyboard_dir: bookPaths.storyboardDir,
      formal: item.formal,
      draft: item.draft,
      review: item.review,
      state: bookPaths.state,
      progress: bookPaths.progress,
      spec,
      checker_rules: checker,
    },
    source: args.fromProse ? {
      sha256: sha256Text(sourceText),
      metrics: sourceMetrics(sourceText),
      text: sourceText,
    } : null,
    script: args.fromProse ? null : {
      sha256: sha256Text(scriptText),
      metrics: scriptMetrics(scriptText),
      text: scriptText,
    },
    previous: previous ? {
      episode: episode - 1,
      status: previous.status,
      formal_exists: previous.formal_exists,
      audit_entry: extractStateEntry(stateText, episode - 1),
      last_scene_excerpt: extractLastStoryboardScene(previousStoryboard),
    } : null,
    current: {
      formal_exists: item.formal_exists,
      draft_exists: item.draft_exists,
      draft_sha256: item.draft_exists ? sha256Text(draftText) : '',
      audit_entry: extractStateEntry(stateText, episode),
      validation: options.validation || null,
    },
    upstream_lock: upstreamLock,
    output_contract: {
      spec_sha256: spec ? sha256Text(readTextIfExists(spec)) : '',
      write_target: item.draft,
      formal_file_policy: 'publisher_only',
      title: '第X集场景Y（不加Markdown标题符号）',
      setting: '地点行写“具体地点·具体位置·日/夜/黄昏”，下一行用1—2句自然语言描述必要光源、空间、环境、道具和人物位置',
      dialogue: '@角色：“台词。”（情感/语速/语调）',
      forbidden_fields: ['主光', '主光源', '空间', '空间结构', '固定物', '关键环境', '角色活动区域', '初始站位', '微表情', '情绪变化', '面部表演', '身体反应'],
      forbidden_references: ['紧接', '接上场', '同上', '延续上一镜', '场景不变', '承接前文'],
      publish_gate: '草稿确定性校验和storyboard-checker均PASS后，只能执行story-board.js publish；不得直接写正式文件',
    },
    instructions: [
      'SCRIPT_MODE下剧本是场景边界和台词来源，不得重切、合并或跨场移动事件。',
      'SCRIPT_MODE只以已锁定正式剧本为剧情依据；正文不参与忠实度审查，也不能推翻已PASS剧本。',
      'PROSE_FALLBACK才以正文为剧情依据；写作前如packet中的输入SHA与当前文件不一致，必须重新prepare。',
      '只写packet.output_contract.write_target；禁止使用Write/Edit/Bash直接创建第XX集.txt正式文件。',
      '逐场遵守output_contract；不得从旧分镜复制已禁用字段或旧台词标签顺序。',
      '把剧本情绪依据转化为当前景别可见的视线、停顿、呼吸、手部、姿态或必要面部变化；不得新增人物态度，不在远景或背影中堆砌不可见的面部细节。',
      '草稿校验通过后，packet.review_request由程序绑定模式、上游、分镜、规范、Checker规则和warning索引；MAPPING/VISUAL只输出绑定request_sha256的STAGE_DECISION_JSON。',
      '每集仍必须执行Writer→storyboard-checker→修复→复检→publish，packet不能替代Checker。',
    ],
  };
  if (item.draft_exists && options.validation) {
    packet.review_request = buildStoryboardRequest({
      episode,
      mode,
      source_sha256: mode === 'PROSE_FALLBACK' ? sha256Text(sourceText) : '',
      script_sha256: mode === 'SCRIPT_MODE' ? sha256Text(scriptText) : '',
      storyboard_sha256: sha256Text(draftText),
      spec_sha256: spec ? sha256Text(readTextIfExists(spec)) : '',
      checker_rules_sha256: checker ? sha256Text(readTextIfExists(checker)) : '',
      warning_ids: (options.validation.warnings || []).map((item) => item.id),
    });
  }
  return packet;
}

function refreshPacket(bookPaths, args, options = {}) {
  const packet = buildPacket(bookPaths, args, options);
  const packetFile = path.join(bookPaths.storyboardDir, `.第${pad(args.episode)}集.packet.json`);
  atomicWrite(packetFile, `${JSON.stringify(packet, null, 2)}\n`);
  return { packet, packetFile };
}

function commandPrepare(bookPaths, args) {
  requireEpisode(args);
  requireClaudeGuard(bookPaths);
  requireSequentialTurn(bookPaths, args.episode);
  const { packet, packetFile } = refreshPacket(bookPaths, args);
  appendRunLog(bookPaths.runLog, args.episode, 'PREPARED', `生成分镜任务包 ${path.basename(packetFile)}`);
  if (args.json) {
    console.log(JSON.stringify(packet, null, 2));
    return;
  }
  const risks = [
    ...((packet.source && packet.source.metrics && packet.source.metrics.risk_tags) || []),
    ...((packet.script && packet.script.metrics.risk_tags) || []),
  ];
  console.log(`PASS 已生成分镜任务包：${packetFile}`);
  console.log(`模式：${packet.mode}，风险：${risks.length ? [...new Set(risks)].join('、') : '无'}`);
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
  if (repairEntry && repairEntry.mode === 'SCRIPT_MODE' && args.fromProse) {
    throw new Error(`REPAIR_MODE_MISMATCH：第${label}集修复计划是SCRIPT_MODE，不能使用--from-prose`);
  }
  if (repairEntry && repairEntry.mode === 'PROSE_FALLBACK') args = { ...args, fromProse: true };
  if (status === '阻塞' && !args.force && !args.replace && !args.repair) throw new Error(`第${label}集处于阻塞状态；确认重写时使用 --force`);

  const formal = path.join(bookPaths.storyboardDir, `第${label}集.txt`);
  const draft = path.join(bookPaths.storyboardDir, `.第${label}集.draft.txt`);
  const review = path.join(bookPaths.storyboardDir, `.第${label}集.review.json`);
  const manifest = path.join(bookPaths.storyboardDir, `.第${label}集.manifest.json`);
  const expectedMode = args.fromProse ? 'PROSE_FALLBACK' : 'SCRIPT_MODE';
  if (expireStaleReview(bookPaths, args.episode, draft, expectedMode)) {
    console.log(`NOTICE STORYBOARD_REVIEW_EXPIRED：第${label}集旧review已归档，当前版本需要重新运行受影响Checker阶段`);
  }

  if (fs.existsSync(formal) && !fs.existsSync(manifest) && !args.force && !args.replace && !args.repair) {
    const message = `第${label}集存在未发布正式分镜；请先 recover-draft 后重新审查发布，或确认重写时使用 --force`;
    setProgress(bookPaths.progress, args.episode, '阻塞');
    appendRunLog(bookPaths.runLog, args.episode, 'WRITE_BLOCKED', message);
    throw new Error(message);
  }

  if (fs.existsSync(formal) && fs.existsSync(manifest) && !args.force && !args.replace && !args.repair) {
    if (lockOk(bookPaths, args.episode)) {
      appendRunLog(bookPaths.runLog, args.episode, 'WRITE_SKIPPED', '已存在锁定正式分镜；无需重写');
      console.log(`PASS 第${label}集已有锁定正式分镜；如需重写请使用 --force，发布时使用 --replace`);
      return;
    }
    const message = `第${label}集已有正式分镜但锁定校验失败；请 doctor/repair 后处理`;
    setProgress(bookPaths.progress, args.episode, '阻塞');
    appendRunLog(bookPaths.runLog, args.episode, 'WRITE_BLOCKED', message);
    throw new Error(message);
  }

  if (fs.existsSync(formal) && fs.existsSync(draft) && !(args.force || args.replace || args.repair)) {
    throw new Error(`第${label}集正式分镜与草稿并存；确认重写时使用 --force，发布时使用 --replace`);
  }

  if (!fs.existsSync(draft)) {
    const { packetFile } = refreshPacket(bookPaths, args);
    appendRunLog(bookPaths.runLog, args.episode, 'WRITE_READY', `已生成分镜任务包 ${path.basename(packetFile)}；请写入 ${path.basename(draft)}`);
    console.log(`READY 第${label}集请写入草稿：${draft}`);
    console.log(`任务包：${packetFile}`);
    return;
  }

  if (args.repair && repairEntry && repairEntry.draft_sha256 !== sha256File(draft)) {
    const currentDraftSha = sha256File(draft);
    invalidateRepairCredentials(bookPaths, args.episode, currentDraftSha, true);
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

  const validateArgs = args.fromProse ? [draft, '--from-prose', '--json'] : [draft, '--script', bookPaths.scriptDir, '--json'];
  if (args.repair) validateArgs.push('--repair');
  const result = runNode([VALIDATOR, ...validateArgs]);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (result.status !== 0) {
    appendRunLog(bookPaths.runLog, args.episode, 'DRAFT_INVALID', '分镜草稿确定性校验失败；不得发布');
    process.exitCode = result.status;
    return;
  }
  let validationPayload;
  try {
    validationPayload = JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`无法解析分镜确定性校验输出：${error.message}`);
  }
  const validation = {
    validator_sha256: sha256File(VALIDATOR),
    draft_sha256: sha256File(draft),
    warnings: (validationPayload.reports || [])
      .filter((item) => item.level === 'WARNING')
      .map((item) => ({
        id: item.id,
        code: item.code,
        location: item.location || '',
        message: item.message || '',
      })),
  };
  if (reviewMatchesCurrentInputs(bookPaths, args.episode, sha256File(draft), expectedMode)) {
    appendRunLog(bookPaths.runLog, args.episode, 'REVIEW_READY', '当前最终review内容与完整指纹有效，可直接publish');
    console.log(`READY 第${label}集已有与当前分镜草稿完整匹配的PASS凭证`);
    console.log(`NEXT 执行 publish${args.repair ? '；修复队列会自动检查前集顺序' : ''}`);
    return;
  }
  const { packetFile } = refreshPacket(bookPaths, args, { upstreamVerified: true, validation });
  appendRunLog(bookPaths.runLog, args.episode, 'DRAFT_READY', '分镜草稿确定性校验通过；下一步分别调用MAPPING与VISUAL Checker并合并审查凭证');
  console.log(`PASS 第${label}集草稿已通过确定性校验`);
  const spec = findUp(bookPaths.book, '分镜规范.md');
  const checker = spec ? path.join(path.dirname(spec), '.claude', 'agents', 'storyboard-checker.md') : '';
  const source = episodeSourcePath(bookPaths, args.episode);
  const script = episodeScriptPath(bookPaths, args.episode);
  console.log(`CHECKER_SHA256 正文=${args.fromProse ? sha256File(source) : ''} 分镜=${sha256File(draft)} 规范=${sha256File(spec)} Checker规则=${sha256File(checker)} 剧本=${args.fromProse ? '' : sha256File(script)}`);
  console.log(`PACKET 已刷新：${packetFile}`);
  console.log(`NEXT 分别调用MAPPING与VISUAL storyboard-checker；两阶段PASS后合并为 ${review}，再执行 publish`);
}

function commandStatus(bookPaths) {
  const parsed = readProgress(bookPaths.progress);
  const counts = { 待写: 0, 已完成: 0, 跳过: 0, 阻塞: 0 };
  parsed.statuses.forEach((item) => { counts[item.status] += 1; });
  console.log(`书目：${bookPaths.book}`);
  console.log(`分镜目录：${bookPaths.storyboardDir}`);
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
    if (issue.code === 'DRAFT_ONLY') actions.push({ episode: issue.episode, status: 'DRAFT_READY', message: '检测到未发布分镜草稿' });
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

function commandUnskip(bookPaths, episode, reason) {
  const formal = path.join(bookPaths.storyboardDir, `第${pad(episode)}集.txt`);
  let next = '待写';
  if (fs.existsSync(formal)) next = lockOkWithCompletedProgress(bookPaths, episode) ? '已完成' : '阻塞';
  setProgress(bookPaths.progress, episode, next);
  appendRunLog(bookPaths.runLog, episode, 'UNSKIPPED', reason || `取消跳过，进度设为${next}`);
  console.log(`PASS 第${pad(episode)}集已取消跳过，进度为${next}`);
}

function lockOkWithCompletedProgress(bookPaths, episode) {
  const original = fs.existsSync(bookPaths.progress) ? fs.readFileSync(bookPaths.progress, 'utf8') : '';
  try {
    setProgress(bookPaths.progress, episode, '已完成');
    return lockOk(bookPaths, episode);
  } finally {
    atomicWrite(bookPaths.progress, original);
  }
}

function commandBlock(bookPaths, episode, reason) {
  setProgress(bookPaths.progress, episode, '阻塞');
  appendRunLog(bookPaths.runLog, episode, 'BLOCKED', reason || '用户标记阻塞');
  console.log(`PASS 第${pad(episode)}集已标记阻塞`);
}

function commandUnblock(bookPaths, episode, reason) {
  const current = readProgress(bookPaths.progress).statuses.get(episode)?.status || '待写';
  if (current !== '阻塞') throw new Error(`第${pad(episode)}集当前状态为${current}，无需解除阻塞`);
  if (repairPlanEntry(bookPaths, episode)) {
    throw new Error(`ACTIVE_REPAIR：第${pad(episode)}集存在活动修复计划；请使用 write --repair、双阶段Checker和publish`);
  }
  const formal = path.join(bookPaths.storyboardDir, `第${pad(episode)}集.txt`);
  const next = fs.existsSync(formal) && lockOkWithCompletedProgress(bookPaths, episode) ? '已完成' : '待写';
  setProgress(bookPaths.progress, episode, next);
  appendRunLog(bookPaths.runLog, episode, 'UNBLOCKED', reason || `解除阻塞，状态恢复为${next}`);
  console.log(`PASS 第${pad(episode)}集已解除阻塞，进度为${next}`);
}

function commandResumeCheck(bookPaths, args) {
  requireEpisode(args);
  requireClaudeGuard(bookPaths);
  const activeRepair = repairPlanEntry(bookPaths, args.episode);
  if (activeRepair) {
    commandWrite(bookPaths, {
      ...args,
      repair: true,
      fromProse: activeRepair.mode === 'PROSE_FALLBACK',
      force: false,
      replace: false,
    });
    return;
  }
  requireSequentialTurn(bookPaths, args.episode);
  const label = pad(args.episode);
  const current = readProgress(bookPaths.progress).statuses.get(args.episode)?.status || '待写';
  if (current !== '阻塞') throw new Error(`第${label}集当前状态为${current}，无需恢复Checker流程`);
  const draft = path.join(bookPaths.storyboardDir, `.第${label}集.draft.txt`);
  const formal = path.join(bookPaths.storyboardDir, `第${label}集.txt`);
  const review = path.join(bookPaths.storyboardDir, `.第${label}集.review.json`);
  if (fs.existsSync(formal) && lockOkWithCompletedProgress(bookPaths, args.episode)) {
    setProgress(bookPaths.progress, args.episode, '已完成');
    appendRunLog(bookPaths.runLog, args.episode, 'RESUME_CHECK_SKIPPED', '正式分镜已有有效锁，恢复为已完成');
    console.log(`PASS 第${label}集正式分镜已锁定，恢复为已完成`);
    return;
  }
  const expectedMode = args.fromProse ? 'PROSE_FALLBACK' : 'SCRIPT_MODE';
  if (fs.existsSync(review) && fs.existsSync(draft) && reviewMatchesCurrentInputs(bookPaths, args.episode, sha256File(draft), expectedMode)) {
    appendRunLog(bookPaths.runLog, args.episode, 'RESUME_CHECK_REVIEW_READY', '已有与当前输入完整匹配的最终审查凭证，无需重新调用Checker');
    console.log(`READY 第${label}集已有最终审查凭证：${review}`);
    console.log(`NEXT 执行 resume-publish 或 publish --replace`);
    return;
  }
  if (expireStaleReview(bookPaths, args.episode, draft, expectedMode)) {
    console.log(`NOTICE STORYBOARD_REVIEW_EXPIRED：第${label}集旧review已归档，继续检查可复用的MAPPING/VISUAL阶段`);
  }
  if (!fs.existsSync(draft)) throw new Error(`第${label}集缺少可恢复草稿：${draft}`);
  const mode = args.fromProse ? ['--from-prose'] : ['--script', bookPaths.scriptDir];
  const checked = runNode([VALIDATOR, draft, ...mode, '--json']);
  if (checked.status !== 0) throw new Error(`草稿仍未通过确定性校验：\n${checked.stdout}${checked.stderr}`.trim());
  let validationPayload;
  try {
    validationPayload = JSON.parse(checked.stdout);
  } catch (error) {
    throw new Error(`无法解析分镜确定性校验输出：${error.message}`);
  }
  const validation = {
    validator_sha256: sha256File(VALIDATOR),
    draft_sha256: sha256File(draft),
    warnings: (validationPayload.reports || [])
      .filter((item) => item.level === 'WARNING')
      .map((item) => ({
        id: item.id,
        code: item.code,
        location: item.location || '',
        message: item.message || '',
      })),
  };
  const { packetFile } = refreshPacket(bookPaths, args, { upstreamVerified: true, validation });
  appendRunLog(bookPaths.runLog, args.episode, 'PREPARED', `恢复Checker前刷新分镜任务包 ${path.basename(packetFile)}`);
  const mappingOutput = args.mappingOutput ? path.resolve(args.mappingOutput) : path.join(bookPaths.storyboardDir, `.第${label}集.mapping-checker.txt`);
  const visualOutput = args.visualOutput ? path.resolve(args.visualOutput) : path.join(bookPaths.storyboardDir, `.第${label}集.visual-checker.txt`);
  const stages = [
    inspectStageOutput(bookPaths, args, mappingOutput, 'MAPPING', []),
    inspectStageOutput(bookPaths, args, visualOutput, 'VISUAL', (validationPayload.reports || []).filter((item) => item.level === 'WARNING').map((item) => item.id)),
  ];
  stages.forEach((item) => console.log(`STAGE ${item.stage} ${item.status}：${item.reason}`));
  const invalid = stages.filter((item) => item.status !== 'PASS');
  if (invalid.length === 0) {
    const merged = runNode([STAGE_MERGER, '--directory', bookPaths.storyboardDir, '--episode', String(args.episode), '--mapping-output', mappingOutput, '--visual-output', visualOutput, '--output', review, ...(args.fromProse ? ['--from-prose'] : [])]);
    process.stdout.write(merged.stdout);
    process.stderr.write(merged.stderr);
    if (merged.status !== 0) throw new Error('双阶段输出虽然指纹匹配，但最终合并失败；按合并器错误修复后重试');
    appendRunLog(bookPaths.runLog, args.episode, 'RESUME_CHECK_REVIEW_READY', 'MAPPING与VISUAL阶段均有效，已合并最终审查凭证');
    console.log(`READY 第${label}集阶段凭证均有效，直接执行 resume-publish 或 publish --replace`);
    return;
  }
  appendRunLog(bookPaths.runLog, args.episode, 'RESUME_CHECK', `已刷新任务包；需重跑阶段：${invalid.map((item) => item.stage).join(',')}`);
  console.log(`NEXT 只重跑：${invalid.map((item) => item.stage).join('、')}；全部PASS后执行 publish --mapping-output --visual-output`);
}

function commandCheck(bookPaths, args) {
  if (Number.isInteger(args.episode) && args.episode > 0) {
    const label = pad(args.episode);
    const formal = path.join(bookPaths.storyboardDir, `第${label}集.txt`);
    const draft = path.join(bookPaths.storyboardDir, `.第${label}集.draft.txt`);
    const activeRepair = repairPlanEntry(bookPaths, args.episode);
    const target = activeRepair ? draft : (fs.existsSync(formal) ? formal : draft);
    if (!fs.existsSync(target)) throw new Error(`第${label}集没有正式分镜或草稿`);
    const fromProse = activeRepair ? activeRepair.mode === 'PROSE_FALLBACK' : args.fromProse;
    const validateArgs = fromProse ? [target, '--from-prose'] : [target, '--script', bookPaths.scriptDir];
    const result = runNode([VALIDATOR, ...validateArgs]);
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    if (result.status !== 0) {
      process.exitCode = result.status;
      return;
    }
    console.error(`BLOCKED CHECKER_REQUIRED：确定性校验已通过；Claude Code 必须启动MAPPING和VISUAL两个 Agent(subagent_type: "storyboard-checker") 检查第${label}集，不能把本命令当作语义PASS`);
    process.exitCode = 2;
    return;
  }
  const validateArgs = args.fromProse ? [bookPaths.storyboardDir, '--from-prose'] : [bookPaths.storyboardDir, '--script', bookPaths.scriptDir];
  const result = runNode([VALIDATOR, ...validateArgs]);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (result.status !== 0) {
    process.exitCode = result.status;
    return;
  }
  console.error('BLOCKED CHECKER_REQUIRED：确定性全量校验已通过；Claude Code 必须逐集启动MAPPING和VISUAL两个 storyboard-checker，不能把本命令当作语义PASS');
  process.exitCode = 2;
}

function commandPublish(bookPaths, args) {
  return withRepairLock(bookPaths, () => commandPublishUnlocked(bookPaths, args));
}

function commandPublishUnlocked(bookPaths, args) {
  requireEpisode(args);
  if (Boolean(args.mappingOutput) !== Boolean(args.visualOutput)) {
    throw new Error('STAGE_OUTPUT_PAIR_REQUIRED：--mapping-output 与 --visual-output 必须同时提供');
  }
  const repairEntryForTurn = repairPlanEntry(bookPaths, args.episode);
  if (repairEntryForTurn && repairEntryForTurn.mode === 'SCRIPT_MODE' && args.fromProse) {
    throw new Error(`REPAIR_MODE_MISMATCH：第${pad(args.episode)}集修复计划是SCRIPT_MODE，不能使用--from-prose`);
  }
  if (repairEntryForTurn && repairEntryForTurn.mode === 'PROSE_FALLBACK') args = { ...args, fromProse: true };
  const nextRepair = nextRepairEpisode(bookPaths);
  if (nextRepair && args.episode > nextRepair.episode) {
    throw new Error(`REPAIR_PUBLISH_SEQUENCE：必须先发布第${pad(nextRepair.episode)}集修复分镜，不能先发布第${pad(args.episode)}集`);
  }
  requireSequentialTurn(bookPaths, args.episode, Boolean(repairEntryForTurn));
  const label = pad(args.episode);
  const plan = fs.existsSync(bookPaths.batchPlan) ? loadBatchPlan(bookPaths) : null;
  const replaceFromPlan = Boolean(plan?.replace && args.episode >= plan.from && args.episode <= plan.to);
  const repairPlan = readRepairPlan(bookPaths);
  const repairEntry = repairPlan.episodes.find((item) => item.episode === args.episode && !['PUBLISHED', 'RESTORED'].includes(item.status));
  const replaceFromRepair = Boolean(repairEntry);
  if (repairEntry && (!fs.existsSync(path.join(bookPaths.storyboardDir, `第${label}集.txt`))
    || sha256File(path.join(bookPaths.storyboardDir, `第${label}集.txt`)) !== repairEntry.base_formal_sha256)) {
    throw new Error(`REPAIR_BASE_CHANGED：第${label}集正式分镜在接管后已变化，请重新执行 adopt-repair`);
  }
  const review = args.review ? path.resolve(args.review) : path.join(bookPaths.storyboardDir, `.第${label}集.review.json`);
  const hasStages = Boolean(args.mappingOutput && args.visualOutput);
  if (hasStages || args.checkerOutput) {
    const latest = installLatestReview(bookPaths, args, review, hasStages
      ? { mapping: args.mappingOutput, visual: args.visualOutput }
      : { checker: args.checkerOutput });
    if (latest.status !== 0) {
      setProgress(bookPaths.progress, args.episode, '阻塞');
      appendRunLog(bookPaths.runLog, args.episode, 'PUBLISH_BLOCKED', hasStages
        ? `STORYBOARD_STAGE_REVIEW_INVALID：${args.mappingOutput},${args.visualOutput}`
        : `STORYBOARD_REVIEW_JSON_INVALID：${path.resolve(args.checkerOutput)}`);
      process.exitCode = latest.status;
      return;
    }
    appendRunLog(bookPaths.runLog, args.episode, hasStages ? 'STAGE_REVIEW_MERGED' : 'REVIEW_SAVED',
      hasStages ? '已优先合并最新MAPPING与VISUAL阶段凭证' : `已优先从最新Checker输出提取 ${path.basename(review)}`);
  } else if (normalizeWrappedReview(review)) {
    appendRunLog(bookPaths.runLog, args.episode, 'REVIEW_NORMALIZED', `已将外层REVIEW_ATTESTATION_JSON规范化为 ${path.basename(review)}`);
  }
  if (!hasStages && !args.checkerOutput && fs.existsSync(review)) {
    const draft = path.join(bookPaths.storyboardDir, `.第${label}集.draft.txt`);
    const expectedMode = args.fromProse ? 'PROSE_FALLBACK' : 'SCRIPT_MODE';
    const blocker = fs.existsSync(draft) ? storyboardReviewBlocker(bookPaths, args.episode, review, draft, expectedMode) : '';
    const staleReview = blocker && /SHA|模式|上游|request|不匹配|已作废|已变化/u.test(blocker);
    if (staleReview) {
      expireStaleReview(bookPaths, args.episode, draft, expectedMode);
      const message = `STORYBOARD_REVIEW_STALE：${blocker}；旧review已归档，请执行 resume-check 刷新packet（活动修复会自动使用 write --repair），再重跑受影响的 MAPPING/VISUAL Checker 阶段并重新合并`;
      setProgress(bookPaths.progress, args.episode, '阻塞');
      appendRunLog(bookPaths.runLog, args.episode, 'PUBLISH_BLOCKED', message);
      console.error(`ERROR ${message}`);
      process.exitCode = 1;
      return;
    }
  }
  if (!fs.existsSync(review)) {
    const message = `STORYBOARD_REVIEW_JSON_MISSING：缺少 ${path.basename(review)}；必须提供双阶段输出 --mapping-output 与 --visual-output，或使用旧版 --checker-output`;
    setProgress(bookPaths.progress, args.episode, '阻塞');
    appendRunLog(bookPaths.runLog, args.episode, 'PUBLISH_BLOCKED', message);
    console.error(`ERROR ${message}`);
    process.exitCode = 1;
    return;
  }
  const publishArgs = [PUBLISHER, '--directory', bookPaths.storyboardDir, '--episode', String(args.episode), '--review', review];
  if (args.replace || replaceFromPlan || replaceFromRepair) publishArgs.push('--replace');
  if (args.fromProse) publishArgs.push('--from-prose');
  if (hasStages) {
    publishArgs.push('--mapping-output', path.resolve(args.mappingOutput), '--visual-output', path.resolve(args.visualOutput));
  }
  if (args.checkerOutput && !hasStages) publishArgs.push('--legacy-checker');
  const result = runNode(publishArgs);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (result.status === 0) {
    appendRunLog(bookPaths.runLog, args.episode, 'PUBLISHED', args.replace || replaceFromPlan || replaceFromRepair ? '覆盖发布成功' : '发布成功');
    const packet = path.join(bookPaths.storyboardDir, `.第${label}集.packet.json`);
    if (fs.existsSync(packet)) {
      fs.rmSync(packet, { force: true });
      appendRunLog(bookPaths.runLog, args.episode, 'PACKET_CLEANED', '发布事务已完成，已清理临时任务包');
    }
    [args.checkerOutput, args.mappingOutput, args.visualOutput].filter(Boolean).forEach((file) => {
      const target = path.resolve(file);
      if (path.dirname(target) === path.resolve(bookPaths.storyboardDir) && fs.existsSync(target)) fs.rmSync(target, { force: true });
    });
    if (plan) {
      if (replaceFromPlan) {
        plan.completed_episodes = [...new Set([...(plan.completed_episodes || []), args.episode])].sort((a, b) => a - b);
        atomicWrite(bookPaths.batchPlan, `${JSON.stringify(plan, null, 2)}\n`);
      }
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
        currentEntry.published_sha256 = safeSha256File(path.join(bookPaths.storyboardDir, `第${label}集.txt`));
        saveRepairPlan(bookPaths, currentRepairPlan);
      }
      appendRunLog(bookPaths.runLog, args.episode, 'REPAIR_PUBLISHED', '修复分镜已通过双阶段Checker并替换正式分镜');
    }
  }
  else {
    appendRunLog(bookPaths.runLog, args.episode, 'PUBLISH_BLOCKED', '发布器返回失败；正式分镜、进度和状态未完成发布事务');
    const current = readProgress(bookPaths.progress).statuses.get(args.episode);
    if (!current || current.status === '待写') setProgress(bookPaths.progress, args.episode, '阻塞');
  }
  process.exitCode = result.status;
}

function removablePacketEpisodes(bookPaths) {
  const parsed = readProgress(bookPaths.progress);
  return fs.readdirSync(bookPaths.storyboardDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => ({ entry, match: entry.name.match(/^\.第(\d{2})集\.packet\.json$/u) }))
    .filter(({ match }) => match)
    .map(({ entry, match }) => ({ file: path.join(bookPaths.storyboardDir, entry.name), episode: Number(match[1]), status: parsed.statuses.get(Number(match[1]))?.status || '待写' }))
    .filter((item) => item.status === '跳过' || (item.status === '已完成' && lockOk(bookPaths, item.episode)));
}

function removableCheckerOutputs(bookPaths) {
  const parsed = readProgress(bookPaths.progress);
  return fs.readdirSync(bookPaths.storyboardDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => ({ entry, match: entry.name.match(/^\.第(\d{2})集\.(?:checker|mapping-checker|visual-checker)\.txt$/u) }))
    .filter(({ match }) => match)
    .map(({ entry, match }) => ({ file: path.join(bookPaths.storyboardDir, entry.name), episode: Number(match[1]) }))
    .filter((item) => parsed.statuses.get(item.episode)?.status === '已完成' && lockOk(bookPaths, item.episode));
}

function commandCleanup(bookPaths, args) {
  const activeRepairs = readRepairPlan(bookPaths).episodes.filter((item) => !['PUBLISHED', 'RESTORED'].includes(item.status));
  if (activeRepairs.length > 0) {
    throw new Error(`ACTIVE_REPAIR_PROTECTED：存在活动修复集（${activeRepairs.map((item) => pad(item.episode)).join(',')}），完成发布后再 cleanup`);
  }
  if (!['batch', 'range'].includes(args.scope)) throw new Error('--scope 只允许 batch 或 range');
  if (args.scope === 'range') {
    if (!fs.existsSync(bookPaths.batchPlan)) throw new Error('RANGE_PLAN_MISSING：缺少批量调度计划，无法确认整个规划范围已经完成');
    const plan = loadBatchPlan(bookPaths);
    const next = computeNextBatch(bookPaths, plan);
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
  const managed = runNode([FILE_MANAGER, '--directory', bookPaths.storyboardDir, '--cleanup', args.apply ? '--apply' : '--dry-run', '--keep-backups', '1']);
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
  const status = readProgress(bookPaths.progress).statuses.get(args.episode)?.status || '待写';
  if (status === '跳过') throw new Error(`第${label}集已标记跳过；必须先 unskip，不能恢复草稿`);
  const formal = path.join(bookPaths.storyboardDir, `第${label}集.txt`);
  const draft = path.join(bookPaths.storyboardDir, `.第${label}集.draft.txt`);
  if (!fs.existsSync(formal)) throw new Error(`第${label}集没有正式分镜，无法恢复草稿`);
  if (fs.existsSync(draft)) throw new Error(`第${label}集分镜草稿已存在，拒绝覆盖：${draft}`);
  atomicWrite(draft, readTextIfExists(formal));
  setProgress(bookPaths.progress, args.episode, '阻塞');
  appendRunLog(bookPaths.runLog, args.episode, 'DRAFT_RECOVERED', '从未锁正式分镜恢复为草稿；请重新审查后发布');
  console.log(`PASS 第${label}集已复制为分镜草稿：${draft}`);
  console.log('NEXT 修复草稿后运行 MAPPING → VISUAL → merge → resume-publish 或 publish --replace');
}

function commandResumePublish(bookPaths, args) {
  requireEpisode(args);
  if (Boolean(args.mappingOutput) !== Boolean(args.visualOutput)) {
    throw new Error('STAGE_OUTPUT_PAIR_REQUIRED：--mapping-output 与 --visual-output 必须同时提供');
  }
  const label = pad(args.episode);
  const draft = path.join(bookPaths.storyboardDir, `.第${label}集.draft.txt`);
  const review = args.review ? path.resolve(args.review) : path.join(bookPaths.storyboardDir, `.第${label}集.review.json`);
  if (!fs.existsSync(draft)) throw new Error(`第${label}集缺少分镜草稿，不能恢复发布`);
  const hasStageOutputs = Boolean(args.mappingOutput && args.visualOutput);
  if (!fs.existsSync(review) && !args.checkerOutput && !hasStageOutputs) {
    throw new Error(`第${label}集缺少review；可提供 --mapping-output 与 --visual-output 合并恢复，或使用旧版 --checker-output`);
  }
  commandPublish(bookPaths, { ...args, replace: true });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.command || args.command === '--help' || args.command === '-h') { usage(); return; }
  const commands = new Set(['init', 'status', 'doctor', 'repair', 'adopt-repair', 'repair-reconcile', 'write', 'check', 'publish', 'recover-draft', 'resume-publish', 'resume-check', 'skip', 'unskip', 'block', 'unblock', 'plan', 'range-plan', 'next-batch', 'batch-status', 'prepare', 'cleanup']);
  if (!commands.has(args.command)) throw new Error(`未知命令：${args.command}`);
  const book = requireBook(args.book);
  if (args.command === 'init') {
    commandInit(book);
    return;
  }
  const bookPaths = paths(book);
  if (['skip', 'unskip', 'block', 'unblock', 'write', 'publish', 'recover-draft', 'resume-publish', 'resume-check', 'plan', 'range-plan', 'next-batch', 'batch-status', 'prepare', 'cleanup'].includes(args.command)
    || (args.command === 'adopt-repair' && args.apply)
    || (args.command === 'repair' && args.apply)) ensureInitialized(book);
  if (args.command === 'status') commandStatus(bookPaths);
  else if (args.command === 'doctor') {
    const errors = printIssues(diagnose(bookPaths));
    if (errors > 0) process.exitCode = 1;
  }
  else if (args.command === 'repair') commandRepair(bookPaths, args.apply);
  else if (args.command === 'adopt-repair') commandAdoptRepair(bookPaths, args);
  else if (args.command === 'repair-reconcile') commandRepairReconcile(bookPaths, args);
  else if (args.command === 'write') commandWrite(bookPaths, args);
  else if (args.command === 'check') commandCheck(bookPaths, args);
  else if (args.command === 'publish') commandPublish(bookPaths, args);
  else if (args.command === 'recover-draft') commandRecoverDraft(bookPaths, args);
  else if (args.command === 'resume-publish') commandResumePublish(bookPaths, args);
  else if (args.command === 'resume-check') commandResumeCheck(bookPaths, args);
  else if (args.command === 'skip') { requireEpisode(args); commandSkip(bookPaths, args.episode, args.reason); }
  else if (args.command === 'unskip') { requireEpisode(args); commandUnskip(bookPaths, args.episode, args.reason); }
  else if (args.command === 'block') { requireEpisode(args); commandBlock(bookPaths, args.episode, args.reason); }
  else if (args.command === 'unblock') { requireEpisode(args); commandUnblock(bookPaths, args.episode, args.reason); }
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
