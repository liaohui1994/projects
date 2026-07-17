#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const VALIDATOR = path.join(__dirname, 'validate-storyboard.js');
const SCRIPT_VALIDATOR = path.resolve(__dirname, '../../story-script/scripts/validate-script.js');
const SUMMARY_BUILDER = path.join(__dirname, 'rebuild-storyboard-summary.js');
let activePublishLock = '';
const MANAGER = path.join(__dirname, 'manage-storyboard-files.js');

function usage() {
  console.error('用法：node publish-storyboard.js --directory <分镜稿目录> --episode N --review <review.json> [--replace] [--from-prose] [--legacy-checker] [--mapping-output <file> --visual-output <file>]');
}

function parseArgs(argv) {
  const args = {
    directory: '', episode: null, review: '', replace: false, fromProse: false, legacyChecker: false,
    mappingOutput: '', visualOutput: '',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--directory') args.directory = argv[++index] || '';
    else if (value === '--episode') args.episode = Number(argv[++index]);
    else if (value === '--review') args.review = argv[++index] || '';
    else if (value === '--replace') args.replace = true;
    else if (value === '--from-prose') args.fromProse = true;
    else if (value === '--legacy-checker') args.legacyChecker = true;
    else if (value === '--mapping-output') args.mappingOutput = argv[++index] || '';
    else if (value === '--visual-output') args.visualOutput = argv[++index] || '';
    else if (value === '--help' || value === '-h') args.help = true;
    else throw new Error(`未知参数：${value}`);
  }
  return args;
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
  console.warn(`WARNING 已回收过期发布锁：${lockFile}`);
  return true;
}

function acquirePublishLock(directory) {
  const lockFile = path.join(directory, '.story-publish.lock');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = fs.openSync(lockFile, 'wx');
      fs.writeFileSync(handle, `${process.pid}\n${new Date().toISOString()}\n`, 'utf8');
      fs.closeSync(handle);
      activePublishLock = lockFile;
      return;
    } catch (error) {
      if (error.code === 'EEXIST' && attempt === 0 && recoverStaleLock(lockFile)) continue;
      if (error.code === 'EEXIST') throw new Error(`PUBLISH_LOCKED：已有发布事务正在运行；确认无进程后再处理 ${lockFile}`);
      throw error;
    }
  }
}

function releasePublishLock() {
  if (activePublishLock && fs.existsSync(activePublishLock)) fs.rmSync(activePublishLock, { force: true });
  activePublishLock = '';
}

function verifyRepairSequence(directory, episode, formalFile) {
  const planFile = path.join(directory, '00_分镜修复计划.json');
  if (!fs.existsSync(planFile)) return null;
  let plan;
  try { plan = JSON.parse(fs.readFileSync(planFile, 'utf8').replace(/^\uFEFF/u, '')); }
  catch (error) { throw new Error(`REPAIR_PLAN_INVALID：${error.message}`); }
  const active = Array.isArray(plan.episodes)
    ? plan.episodes.filter((item) => !['PUBLISHED', 'RESTORED'].includes(item.status)).sort((a, b) => a.episode - b.episode)
    : [];
  if (active.length > 0 && episode > active[0].episode) {
    throw new Error(`REPAIR_PUBLISH_SEQUENCE：必须先发布第${pad(active[0].episode)}集，不能先发布第${pad(episode)}集`);
  }
  const current = active.find((item) => item.episode === episode);
  if (current && (!fs.existsSync(formalFile) || sha256File(formalFile) !== current.base_formal_sha256)) {
    throw new Error(`REPAIR_BASE_CHANGED：第${pad(episode)}集正式分镜在接管后已变化`);
  }
  return current || null;
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function readIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

function runNode(args) {
  return spawnSync(process.execPath, args, { encoding: 'utf8' });
}

function findBookFromStoryboardDir(directory) {
  return path.dirname(path.resolve(directory));
}

function findRoot(start) {
  let current = path.resolve(start);
  while (true) {
    if (fs.existsSync(path.join(current, '分镜规范.md'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function progressStatus(progressFile, episode) {
  if (!fs.existsSync(progressFile)) return '';
  const matches = fs.readFileSync(progressFile, 'utf8')
    .replace(/^\uFEFF/u, '')
    .split(/\r?\n/u)
    .map((line) => line.trim().match(/^第(\d{2})集[：:]\s*(待写|已完成|跳过|阻塞)\s*$/u))
    .filter((item) => item && Number(item[1]) === episode);
  if (matches.length > 1) throw new Error(`第${pad(episode)}集进度重复，拒绝发布`);
  return matches.length === 1 ? matches[0][2] : '';
}

function setProgress(progressFile, episode, status) {
  const lines = fs.existsSync(progressFile) ? fs.readFileSync(progressFile, 'utf8').replace(/^\uFEFF/u, '').split(/\r?\n/u) : ['# 分镜进度', ''];
  const row = `第${pad(episode)}集：${status}`;
  const index = lines.findIndex((line) => {
    const match = line.trim().match(/^第(\d{2})集[：:]/u);
    return match && Number(match[1]) === episode;
  });
  if (index >= 0) lines[index] = row;
  else lines.push(row);
  atomicWrite(progressFile, lines.join('\n'));
}

function upsertState(stateFile, episode, entry) {
  const marker = `### 第${pad(episode)}集审核`;
  const text = fs.existsSync(stateFile) ? fs.readFileSync(stateFile, 'utf8').replace(/^\uFEFF/u, '') : '# 分镜状态\n\n## 分集审核与结尾衔接\n\n';
  const start = text.indexOf(marker);
  if (start < 0) {
    const nextText = text.replace(/\s*$/u, '');
    atomicWrite(stateFile, `${nextText}\n\n${entry}\n`);
    return;
  }
  const rest = text.slice(start + marker.length);
  const next = rest.search(/^### 第\d{2}集审核/mu);
  const end = next >= 0 ? start + marker.length + next : text.length;
  atomicWrite(stateFile, `${text.slice(0, start)}${entry}\n${text.slice(end).replace(/^\n/u, '')}`);
}

function readReview(reviewFile) {
  if (!fs.existsSync(reviewFile)) throw new Error(`审查凭证不存在：${reviewFile}`);
  try {
    return JSON.parse(fs.readFileSync(reviewFile, 'utf8'));
  } catch (error) {
    throw new Error(`审查凭证不是合法JSON：${error.message}`);
  }
}

function assertHash(actual, expected, label) {
  if (typeof actual !== 'string' || !/^[a-f0-9]{64}$/u.test(actual)) {
    throw new Error(`STORYBOARD_REVIEW_INVALID：${label}必须是64位小写SHA256；凭证只能由Checker生成，不得手动补改`);
  }
  if (actual !== expected) {
    throw new Error(`STORYBOARD_REVIEW_STALE：${label}与当前文件不一致，旧review已作废；必须对当前分镜和上游输入重新运行对应Checker阶段`);
  }
}

function verifyWarnings(validationReports, review) {
  const current = validationReports.filter((item) => item.level === 'WARNING');
  const decisions = Array.isArray(review.warnings) ? review.warnings : [];
  const byId = new Map();
  decisions.forEach((item) => {
    if (!item || typeof item.id !== 'string') throw new Error('审查凭证 warnings 项缺少id');
    if (byId.has(item.id)) throw new Error(`审查凭证 warning 重复：${item.id}`);
    byId.set(item.id, item);
  });
  current.forEach((warning) => {
    const decision = byId.get(warning.id);
    if (!decision) throw new Error(`警告未获Checker判断：${warning.id}`);
    if (!['ACCEPT', 'FALSE_POSITIVE'].includes(decision.decision)) throw new Error(`警告决定无效：${warning.id}`);
    if (typeof decision.reason !== 'string' || decision.reason.trim() === '') throw new Error(`警告决定缺少理由：${warning.id}`);
  });
  const currentIds = new Set(current.map((item) => item.id));
  decisions.forEach((item) => {
    if (!currentIds.has(item.id)) throw new Error(`审查凭证包含已过期警告：${item.id}`);
  });
}

function verifyReview(review, episode, mode, files, validationReports, scriptHash, requireStageReviews = true, stageFiles = null) {
  if (!review || review.schema_version !== 1) throw new Error('审查凭证 schema_version 必须为 1');
  if (review.episode !== episode) throw new Error(`审查凭证集号不是第${pad(episode)}集`);
  if (review.mode !== mode) throw new Error(`审查凭证模式不是 ${mode}`);
  if (review.verdict !== 'PASS') throw new Error('审查凭证 verdict 不是 PASS');
  if (!Array.isArray(review.issues) || review.issues.length !== 0) throw new Error('审查凭证仍包含未解决 issues');
  assertHash(review.storyboard_sha256, sha256File(files.draft), '审查分镜SHA256');
  assertHash(review.spec_sha256, sha256File(files.spec), '审查规范SHA256');
  assertHash(review.checker_rules_sha256, sha256File(files.checker), '审查Checker规则SHA256');
  if (mode === 'SCRIPT_MODE') {
    assertHash(review.script_sha256, scriptHash, '审查源剧本SHA256');
    if (review.source_sha256 !== '') throw new Error('SCRIPT_MODE审查凭证 source_sha256 必须为空字符串');
  } else {
    if (review.script_sha256 !== '') throw new Error('PROSE_FALLBACK审查凭证 script_sha256 必须为空字符串');
    assertHash(review.source_sha256, sha256File(files.source), '审查正文SHA256');
  }
  if (requireStageReviews) {
    const stages = review.stages;
    if (!stages || typeof stages !== 'object' || Array.isArray(stages)) {
      throw new Error('双阶段审查凭证缺少 stages；如需兼容旧版单Checker凭证，必须显式使用 --legacy-checker');
    }
    ['mapping_sha256', 'visual_sha256'].forEach((field) => {
      if (typeof stages[field] !== 'string' || !/^[a-f0-9]{64}$/u.test(stages[field])) {
        throw new Error(`${field}必须是64位小写SHA256`);
      }
    });
    if (stageFiles) {
      if (!fs.existsSync(stageFiles.mapping) || !fs.existsSync(stageFiles.visual)) {
        throw new Error('双阶段审查原始输出不存在，不能核对凭证指纹');
      }
      assertHash(stages.mapping_sha256, sha256File(stageFiles.mapping), 'MAPPING阶段凭证SHA256');
      assertHash(stages.visual_sha256, sha256File(stageFiles.visual), 'VISUAL阶段凭证SHA256');
    }
  }
  verifyWarnings(validationReports, review);
  const semantic = review.semantic_state;
  if (!semantic || typeof semantic !== 'object' || Array.isArray(semantic)) throw new Error('审查凭证缺少 semantic_state');
  ['视觉锚点', '人物/道具变化', '结尾镜头状态', '下一集约束'].forEach((field) => {
    if (typeof semantic[field] !== 'string' || semantic[field].trim() === '' || /[\r\n]/u.test(semantic[field])) {
      throw new Error(`semantic_state.${field} 必须是单行非空文本；没有变化时写“无”`);
    }
  });
}

function parseValidation(result) {
  let payload;
  try {
    payload = JSON.parse(result.stdout || '');
  } catch (_) {
    throw new Error(`分镜校验器未返回合法JSON：${result.stdout}${result.stderr}`.trim());
  }
  if (result.status !== 0 || !payload.ok) {
    const details = payload.reports?.filter((item) => item.level === 'ERROR').map((item) => `${item.location || item.file}：${item.message}`).join('\n') || result.stderr;
    throw new Error(`草稿校验失败：\n${details}`.trim());
  }
  return Array.isArray(payload.reports) ? payload.reports : [];
}

function stateMode(stateFile, episode) {
  if (!fs.existsSync(stateFile)) throw new Error(`PREVIOUS_EPISODE_STATE_MISSING：缺少${path.basename(stateFile)}`);
  const label = pad(episode);
  const text = fs.readFileSync(stateFile, 'utf8').replace(/^\uFEFF/u, '');
  const sections = [...text.matchAll(new RegExp(`^### 第${label}集审核\\s*$([\\s\\S]*?)(?=^### |^## |(?![\\s\\S]))`, 'gmu'))];
  if (sections.length !== 1) throw new Error(`PREVIOUS_EPISODE_STATE_MISSING：第${label}集审核条目必须唯一`);
  const mode = sections[0][1].match(/^- 模式：\s*(SCRIPT_MODE|PROSE_FALLBACK)\s*$/mu)?.[1];
  if (!mode) throw new Error(`PREVIOUS_EPISODE_STATE_MISSING：第${label}集缺少输入模式`);
  return mode;
}

function verifyPreviousLock(progressFile, stateFile, directory, scriptDir, episode) {
  if (episode <= 1) return;
  const previous = episode - 1;
  const status = progressStatus(progressFile, previous);
  if (!status) throw new Error(`PREVIOUS_EPISODE_STATE_MISSING：第${pad(previous)}集缺少进度行`);
  if (status === '跳过') return;
  if (status !== '已完成') throw new Error(`第${pad(previous)}集尚未完成或跳过，不能发布第${pad(episode)}集`);
  const mode = stateMode(stateFile, previous);
  const formal = path.join(directory, `第${pad(previous)}集.txt`);
  if (!fs.existsSync(formal)) throw new Error(`PREVIOUS_EPISODE_STATE_MISSING：第${pad(previous)}集正式分镜不存在`);
  const args = [VALIDATOR, formal, ...(mode === 'PROSE_FALLBACK' ? ['--from-prose'] : ['--script', scriptDir])];
  const validation = runNode(args);
  if (validation.status !== 0) throw new Error(`第${pad(previous)}集分镜锁定校验失败：\n${validation.stdout}${validation.stderr}`.trim());
}

function buildManifest(episode, mode, files, review, draftHash, scriptHash) {
  return {
    schema_version: 1,
    type: 'storyboard',
    episode,
    mode,
    draft_sha256: draftHash,
    final_sha256: sha256File(files.formal),
    source_sha256: mode === 'PROSE_FALLBACK' ? sha256File(files.source) : '',
    script_sha256: mode === 'SCRIPT_MODE' ? scriptHash : '',
    spec_sha256: sha256File(files.spec),
    checker_rules_sha256: sha256File(files.checker),
    review_sha256: sha256File(files.review),
    review_payload_sha256: sha256Text(JSON.stringify(review)),
    published_at: new Date().toISOString(),
    status: 'locked',
  };
}

function restoreFile(file, oldText) {
  if (oldText === null) fs.rmSync(file, { force: true });
  else atomicWrite(file, oldText);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { usage(); return; }
  if (!args.directory) throw new Error('缺少 --directory');
  if (!Number.isInteger(args.episode) || args.episode < 1) throw new Error('缺少有效 --episode N');
  if (!args.review) throw new Error('缺少 --review');
  if (Boolean(args.mappingOutput) !== Boolean(args.visualOutput)) {
    throw new Error('STAGE_OUTPUT_PAIR_REQUIRED：--mapping-output 与 --visual-output 必须同时提供');
  }

  const directory = path.resolve(args.directory);
  if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) throw new Error(`分镜目录不存在：${directory}`);
  acquirePublishLock(directory);
  const book = findBookFromStoryboardDir(directory);
  const label = pad(args.episode);
  const progressFile = path.join(directory, '00_分镜进度.txt');
  const stateFile = path.join(directory, '00_分镜状态.md');
  const draftFile = path.join(directory, `.第${label}集.draft.txt`);
  const formalFile = path.join(directory, `第${label}集.txt`);
  const reviewFile = path.resolve(args.review);
  const manifestFile = path.join(directory, `.第${label}集.manifest.json`);
  const repairEntry = verifyRepairSequence(directory, args.episode, formalFile);
  const mode = args.fromProse ? 'PROSE_FALLBACK' : 'SCRIPT_MODE';
  const scriptDir = path.join(book, '剧本');
  const scriptFile = path.join(scriptDir, `第${label}集.md`);
  const root = findRoot(directory);
  if (!root) throw new Error('无法定位包含分镜规范.md的项目根目录');
  const specFile = path.join(root, '分镜规范.md');
  const checkerFile = path.join(root, '.claude', 'agents', 'storyboard-checker.md');
  const sourceFile = path.join(book, '正文', `第${label}集.md`);

  if (progressStatus(progressFile, args.episode) === '跳过') throw new Error(`第${label}集已标记跳过，必须先 unskip`);
  if (!fs.existsSync(draftFile)) throw new Error(`草稿不存在：${draftFile}`);
  if (fs.existsSync(formalFile) && !args.replace) throw new Error(`正式分镜已存在：${formalFile}；重写发布请加 --replace`);
  [specFile, checkerFile, mode === 'PROSE_FALLBACK' ? sourceFile : scriptFile].forEach((file) => {
    if (!fs.existsSync(file)) throw new Error(`发布依赖不存在：${file}`);
  });
  verifyPreviousLock(progressFile, stateFile, directory, scriptDir, args.episode);

  const review = readReview(reviewFile);
  const draftHash = sha256File(draftFile);
  const validateArgs = args.fromProse ? [draftFile, '--from-prose', '--json'] : [draftFile, '--script', scriptDir, '--json'];
  if (repairEntry) validateArgs.push('--repair');
  const validation = runNode([VALIDATOR, ...validateArgs]);
  const validationReports = parseValidation(validation);

  let scriptHash = '';
  if (!args.fromProse) {
    if (!fs.existsSync(scriptFile)) throw new Error(`源剧本不存在：${scriptFile}`);
    scriptHash = sha256File(scriptFile);
  }
  const stageFiles = !args.legacyChecker && args.mappingOutput && args.visualOutput
    ? { mapping: path.resolve(args.mappingOutput), visual: path.resolve(args.visualOutput) }
    : null;
  verifyReview(review, args.episode, mode, {
    source: sourceFile,
    draft: draftFile,
    spec: specFile,
    checker: checkerFile,
  }, validationReports, scriptHash, !args.legacyChecker, stageFiles);

  const oldFormal = readIfExists(formalFile);
  const oldProgress = readIfExists(progressFile);
  const oldState = readIfExists(stateFile);
  const oldManifest = readIfExists(manifestFile);
  const summaryFile = path.join(directory, '00_分镜完成总结.md');
  const oldSummary = readIfExists(summaryFile);
  try {
    if (fs.existsSync(formalFile)) {
      const backup = runNode([MANAGER, '--directory', directory, '--backup-formal', '--episode', String(args.episode), '--keep-backups', '2']);
      if (backup.status !== 0) throw new Error(`正式分镜备份失败：${backup.stdout}${backup.stderr}`.trim());
    }
    fs.copyFileSync(draftFile, formalFile);
    atomicWrite(manifestFile, `${JSON.stringify(buildManifest(args.episode, mode, {
      formal: formalFile,
      source: sourceFile,
      spec: specFile,
      checker: checkerFile,
      review: reviewFile,
    }, review, draftHash, scriptHash), null, 2)}\n`);
    setProgress(progressFile, args.episode, '已完成');
    const semantic = review.semantic_state;
    const formalText = fs.readFileSync(formalFile, 'utf8').replace(/^\uFEFF/u, '');
    const sceneCount = (formalText.match(/^第\d+集场景\d+\s*$/gmu) || []).length;
    const shotCount = (formalText.match(/^\[\d+(?:\.\d+)?-\d+(?:\.\d+)?s\]/gmu) || []).length;
    const entry = [
      `### 第${label}集审核`,
      '',
      `- 模式：${mode}`,
      '- Checker：PASS',
      `- 场景数：${sceneCount}`,
      `- 镜头数：${shotCount}`,
      `- 预计总时长：${sceneCount * 15}秒`,
      `- 视觉锚点：${semantic.视觉锚点}`,
      `- 人物/道具变化：${semantic['人物/道具变化']}`,
      `- 结尾镜头状态：${semantic.结尾镜头状态}`,
      `- 下一集约束：${semantic.下一集约束}`,
      '',
    ].join('\n');
    upsertState(stateFile, args.episode, entry);
    const summary = runNode([SUMMARY_BUILDER, '--directory', directory, '--compact-state']);
    if (summary.status !== 0) throw new Error(`累计完成总结更新失败：${summary.stdout}${summary.stderr}`.trim());
    const finalValidation = runNode([VALIDATOR, formalFile, ...(args.fromProse ? ['--from-prose'] : ['--script', scriptDir])]);
    if (finalValidation.status !== 0) throw new Error(`发布后复验失败：\n${finalValidation.stdout}${finalValidation.stderr}`.trim());
    fs.rmSync(draftFile, { force: true });
    fs.rmSync(reviewFile, { force: true });
    const cleanup = runNode([MANAGER, '--directory', directory, '--finalize-episode', '--episode', String(args.episode), '--keep-backups', '1']);
    if (cleanup.status !== 0) console.warn(`WARNING 第${label}集历史文件清理失败：${cleanup.stdout}${cleanup.stderr}`.trim());
    console.log(`PASS 第${label}集分镜已发布${args.replace ? '（覆盖旧版）' : ''}`);
  } catch (error) {
    restoreFile(formalFile, oldFormal);
    restoreFile(progressFile, oldProgress);
    restoreFile(stateFile, oldState);
    restoreFile(manifestFile, oldManifest);
    restoreFile(summaryFile, oldSummary);
    throw error;
  }
}

try {
  main();
} catch (error) {
  console.error(`ERROR ${error.message}`);
  process.exitCode = 1;
} finally {
  releasePublishLock();
}
