#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SUMMARY_BUILDER = path.join(__dirname, 'rebuild-completion-summary.js');
let activePublishLock = '';

function parseArgs(argv) {
  const args = { directory: '', episode: null, review: '', replace: false, note: '', keepBackups: 1 };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--directory') args.directory = argv[++i] || '';
    else if (value === '--episode') args.episode = Number(argv[++i]);
    else if (value === '--review') args.review = argv[++i] || '';
    else if (value === '--replace') args.replace = true;
    else if (value === '--note') args.note = argv[++i] || '';
    else if (value === '--keep-backups') args.keepBackups = Number(argv[++i]);
    else if (value === '--help' || value === '-h') args.help = true;
    else throw new Error(`未知参数：${value}`);
  }
  return args;
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function read(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, '');
}

function hash(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function hashText(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function atomicWrite(file, content) {
  const temp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temp, content, 'utf8');
  fs.renameSync(temp, file);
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
    text = read(lockFile);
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
  const planFile = path.join(directory, '00_剧本修复计划.json');
  if (!fs.existsSync(planFile)) return;
  let plan;
  try { plan = JSON.parse(read(planFile)); }
  catch (error) { throw new Error(`REPAIR_PLAN_INVALID：${error.message}`); }
  const active = Array.isArray(plan.episodes)
    ? plan.episodes.filter((item) => !['PUBLISHED', 'RESTORED'].includes(item.status)).sort((a, b) => a.episode - b.episode)
    : [];
  if (active.length > 0 && episode > active[0].episode) {
    throw new Error(`REPAIR_PUBLISH_SEQUENCE：必须先发布第${pad(active[0].episode)}集，不能先发布第${pad(episode)}集`);
  }
  const current = active.find((item) => item.episode === episode);
  if (current && (!fs.existsSync(formalFile) || hash(formalFile) !== current.base_formal_sha256)) {
    throw new Error(`REPAIR_BASE_CHANGED：第${pad(episode)}集正式稿在接管后已变化`);
  }
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  return result;
}

function runChecked(command, args, label, options = {}) {
  const result = run(command, args, options);
  if (result.status !== 0) {
    throw new Error(`${label}失败\n${result.stdout || ''}${result.stderr || ''}`.trim());
  }
  return result;
}

function findRoot(start) {
  let current = path.resolve(start);
  while (true) {
    if (fs.existsSync(path.join(current, '剧本规范.md'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function assertFile(file, label) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`${label}不存在：${file}`);
}

function assertHash(value, expected, label) {
  if (!/^[a-fA-F0-9]{64}$/u.test(value || '')) {
    throw new Error(`CHECKER_REVIEW_INVALID：审查凭证缺少合法${label}；SHA只能由Checker根据本轮实际输入生成，不得手动补写或修改`);
  }
  if (value.toLowerCase() !== expected) {
    throw new Error(`CHECKER_REVIEW_STALE：${label}与当前文件不一致，旧review已作废；当前文件必须重新提交Checker生成新的 REVIEW_ATTESTATION_JSON，不得手动修改SHA`);
  }
}

function parseValidatorJson(validator, draft) {
  const result = run(process.execPath, [validator, '--content-only', '--json', draft]);
  let payload;
  try {
    payload = JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`无法读取内容校验结果：${error.message}\n${result.stdout || ''}${result.stderr || ''}`.trim());
  }
  if (result.status !== 0 || !payload.ok) {
    const messages = payload.reports.map((item) => `[${item.level}][${item.code}] ${item.location || ''} ${item.message}`).join('\n');
    throw new Error(`草稿内容校验未通过\n${messages}`);
  }
  return payload;
}

function verifyWarnings(reports, review) {
  const current = reports.filter((item) => item.level === 'WARNING');
  const decisions = Array.isArray(review.warnings) ? review.warnings : [];
  const byId = new Map();
  decisions.forEach((item) => {
    if (!item || typeof item.id !== 'string') throw new Error('审查凭证 warnings 项缺少 id');
    if (byId.has(item.id)) throw new Error(`审查凭证 warning 重复：${item.id}`);
    byId.set(item.id, item);
  });
  current.forEach((warning) => {
    const decision = byId.get(warning.id);
    if (!decision) throw new Error(`警告未获人工审查：${warning.id}`);
    if (!['ACCEPT', 'FALSE_POSITIVE'].includes(decision.decision)) throw new Error(`警告决定无效：${warning.id}`);
    if (typeof decision.reason !== 'string' || decision.reason.trim() === '') throw new Error(`警告决定缺少理由：${warning.id}`);
  });
  const currentIds = new Set(current.map((item) => item.id));
  decisions.forEach((item) => {
    if (!currentIds.has(item.id)) throw new Error(`审查凭证包含已过期警告：${item.id}`);
  });
}

function requireSingleLine(value, label) {
  if (typeof value !== 'string' || value.trim() === '' || /[\r\n]/u.test(value)) {
    throw new Error(`${label} 必须是单行非空文本`);
  }
}

function scriptSceneCount(file) {
  return (read(file).match(/^【场景\d+】（约15秒）$/gmu) || []).length;
}

function requiredSceneCounts(selected) {
  return [...new Set([4, 5, 6, selected])].sort((left, right) => left - right);
}

function verifySceneCountDecision(review, files) {
  assertHash(review.candidate_sha256, hash(files.candidates), '审查候选切场表SHA256');
  const decision = review.scene_count_decision;
  if (!decision || typeof decision !== 'object' || Array.isArray(decision)) throw new Error('审查凭证缺少 scene_count_decision');
  const actual = scriptSceneCount(files.draft);
  if (!Number.isInteger(decision.selected) || decision.selected < 4 || decision.selected !== actual) {
    throw new Error(`切分结论为${decision.selected}场，当前草稿实际为${actual}场`);
  }
  if (decision.minimum_executable !== true) throw new Error('切分结论未确认当前场数是最少可执行方案');
  if (!Array.isArray(decision.options)) throw new Error('切分结论必须记录候选场数方案');
  const requiredCounts = requiredSceneCounts(actual);
  const options = new Map();
  decision.options.forEach((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !Number.isInteger(item.scene_count) || item.scene_count < 4) {
      throw new Error('切分结论包含无效候选场数');
    }
    if (options.has(item.scene_count)) throw new Error(`切分结论重复记录${item.scene_count}场`);
    if (!['ACCEPT', 'REJECT'].includes(item.decision)) throw new Error(`${item.scene_count}场候选决定无效`);
    requireSingleLine(item.reason, `${item.scene_count}场候选理由`);
    options.set(item.scene_count, item);
  });
  requiredCounts.forEach((count) => {
    if (!options.has(count)) throw new Error(`切分结论缺少${count}场候选`);
    const expected = count === actual ? 'ACCEPT' : 'REJECT';
    if (options.get(count).decision !== expected) throw new Error(`${count}场候选必须标记为${expected}`);
  });
  options.forEach((item, count) => {
    const expected = count === actual ? 'ACCEPT' : 'REJECT';
    if (item.decision !== expected) throw new Error(`${count}场候选必须标记为${expected}`);
  });
  if (!Array.isArray(decision.boundary_audit) || decision.boundary_audit.length !== actual - 1) {
    throw new Error(`切分结论必须复核全部${actual - 1}个场景边界`);
  }
  const boundaries = new Set();
  decision.boundary_audit.forEach((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !Number.isInteger(item.after_scene)) {
      throw new Error('边界复核包含无效记录');
    }
    if (item.after_scene < 1 || item.after_scene >= actual || boundaries.has(item.after_scene)) {
      throw new Error(`边界${item.after_scene}重复或超出场景范围`);
    }
    if (item.decision !== 'PASS') throw new Error(`场景${item.after_scene}与场景${item.after_scene + 1}之间未通过边界复核`);
    requireSingleLine(item.reason, `边界${item.after_scene}复核理由`);
    boundaries.add(item.after_scene);
  });
  for (let scene = 1; scene < actual; scene += 1) {
    if (!boundaries.has(scene)) throw new Error(`缺少场景${scene}与场景${scene + 1}之间的边界复核`);
  }
}

function verifyReview(review, episode, files, reports) {
  if (!review || review.schema_version !== 1) throw new Error('审查凭证 schema_version 必须为 1');
  if (review.episode !== episode) throw new Error('审查凭证集数与发布集数不一致');
  if (review.verdict !== 'PASS') throw new Error('审查凭证 verdict 不是 PASS');
  if (!Array.isArray(review.issues) || review.issues.length !== 0) throw new Error('审查凭证仍包含未解决 issues');
  if (Object.prototype.hasOwnProperty.call(review, 'draft_sha256')) {
    throw new Error('CHECKER_REVIEW_INVALID：review.json不得使用 draft_sha256；正式审查凭证由Checker写入 script_sha256。请重新调用Checker生成凭证，不得手动补改SHA字段');
  }
  assertHash(review.source_sha256, hash(files.source), '审查正文SHA256');
  assertHash(review.script_sha256, hash(files.draft), '审查剧本SHA256');
  assertHash(review.spec_sha256, hash(files.spec), '审查规范SHA256');
  assertHash(review.checker_rules_sha256, hash(files.checker), '审查Checker规则SHA256');
  verifyWarnings(reports, review);
  verifySceneCountDecision(review, files);

  const fields = review.semantic_state;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('审查凭证缺少 semantic_state');
  ['确认事实', '人物/道具变化', '结尾状态', '下一集约束'].forEach((field) => {
    if (typeof fields[field] !== 'string' || fields[field].trim() === '' || /[\r\n]/u.test(fields[field])) {
      throw new Error(`semantic_state.${field} 必须是单行非空文本；没有变化时写“无”`);
    }
  });
}

function verifyUpstream(root, book, episode) {
  if (process.env.STORY_SCRIPT_REQUIRE_ADAPTATION_GATE !== '1') return;
  const tracking = path.join(book, '追踪', '改编状态.md');
  if (!fs.existsSync(tracking)) return;
  const validator = path.join(root, '.claude', 'skills', 'story-adapt', 'scripts', 'validate-adaptation.js');
  if (!fs.existsSync(validator)) return;
  runChecked(process.execPath, [validator, '--project', book, '--stage', 'prose', '--episode', String(episode)], '可选story-adapt校验');
}

function verifyPreviousLock(validator, progressFile, directory, episode) {
  if (episode <= 1) return;
  const previous = pad(episode - 1);
  const row = read(progressFile).split(/\r?\n/u).find((line) => new RegExp(`^第${previous}集[：:]`).test(line.trim()));
  if (!row) throw new Error(`PREVIOUS_EPISODE_STATE_MISSING：第${previous}集缺少进度行`);
  const status = row.trim().match(/^第\d{2}集[：:]\s*(待写|已完成|跳过|阻塞)\s*$/u);
  if (!status) throw new Error(`上一集进度行无效：${row}`);
  if (status[1] === '跳过') return;
  if (status[1] !== '已完成') throw new Error(`第${previous}集尚未完成或跳过，不能发布第${pad(episode)}集`);
  runChecked(process.execPath, [validator, '--lock-only', '--episode', String(episode - 1), directory], '上一集锁定校验');
}

function progressStatus(progressFile, episode) {
  const label = pad(episode);
  const rows = read(progressFile).split(/\r?\n/u).filter((line) => new RegExp(`^第${label}集[：:]`).test(line.trim()));
  if (rows.length > 1) throw new Error(`第${label}集进度重复，拒绝发布`);
  if (rows.length === 0) return '';
  const match = rows[0].trim().match(/^第\d{2}集[：:]\s*(待写|已完成|跳过|阻塞)\s*$/u);
  if (!match) throw new Error(`第${label}集进度行无效：${rows[0]}`);
  return match[1];
}

function setField(lines, name, value) {
  const pattern = new RegExp(`^- ${name}：`);
  const indexes = [];
  lines.forEach((line, index) => { if (pattern.test(line.trim())) indexes.push(index); });
  if (indexes.length > 1) throw new Error(`${name}字段重复`);
  const row = `- ${name}：${value.trim()}`;
  if (indexes.length === 1) lines[indexes[0]] = row;
  else lines.push(row);
}

function upsertSemanticState(stateText, episode, semanticState, sceneDecision) {
  const lines = stateText.split(/\r?\n/u);
  const heading = `### 第${pad(episode)}集审核`;
  let start = lines.findIndex((line) => line.trim() === heading);
  if (start < 0) {
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    if (lines.length > 0) lines.push('', '---', '');
    lines.push(heading, '');
    start = lines.length - 2;
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^### 第\d{2}集审核$/u.test(lines[i].trim())) { end = i; break; }
  }
  const block = lines.slice(start + 1, end);
  ['确认事实', '人物/道具变化', '结尾状态', '下一集约束'].forEach((field) => setField(block, field, semanticState[field]));
  const options = new Map(sceneDecision.options.map((item) => [item.scene_count, item]));
  setField(block, '切分结论', `${sceneDecision.selected}场；最少可执行：是`);
  setField(block, '切分依据', [...options.keys()]
    .sort((left, right) => left - right)
    .map((count) => `${count}场${options.get(count).decision === 'ACCEPT' ? '采用' : '淘汰'}：${options.get(count).reason}`)
    .join('；'));
  setField(block, '边界复核', `${sceneDecision.boundary_audit.length}/${sceneDecision.boundary_audit.length}通过`);
  lines.splice(start + 1, end - start - 1, ...block);
  return lines.join('\n');
}

function installDraft(draft, formal, rollback) {
  const temporary = `${formal}.publish-${process.pid}`;
  fs.copyFileSync(draft, temporary);
  if (fs.existsSync(formal)) fs.renameSync(formal, rollback);
  try {
    fs.renameSync(temporary, formal);
  } catch (error) {
    if (fs.existsSync(rollback)) fs.renameSync(rollback, formal);
    if (fs.existsSync(temporary)) fs.rmSync(temporary);
    throw error;
  }
}

function restoreFormal(formal, rollback, hadFormal) {
  if (fs.existsSync(formal)) fs.rmSync(formal);
  if (hadFormal && fs.existsSync(rollback)) fs.renameSync(rollback, formal);
}

function buildManifest(episode, files, review) {
  return {
    schema_version: 1,
    type: 'script',
    episode,
    source_sha256: hash(files.source),
    draft_sha256: review.script_sha256,
    final_sha256: hash(files.formal),
    spec_sha256: hash(files.spec),
    checker_rules_sha256: hash(files.checker),
    candidate_sha256: review.candidate_sha256,
    review_sha256: hash(files.review),
    review_payload_sha256: hashText(JSON.stringify(review)),
    scene_count_decision: review.scene_count_decision,
    published_at: new Date().toISOString(),
    status: 'locked',
  };
}

function restoreManifest(manifest, originalManifest) {
  if (originalManifest === null) {
    if (fs.existsSync(manifest)) fs.rmSync(manifest);
    return;
  }
  atomicWrite(manifest, originalManifest);
}

function restoreOptional(file, original) {
  if (original === null) {
    if (fs.existsSync(file)) fs.rmSync(file);
    return;
  }
  atomicWrite(file, original);
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log('用法：node publish-script.js --directory <剧本目录> --episode N --review <审查JSON> [--replace] [--note 说明] [--keep-backups 1]');
      return;
    }
    if (!args.directory || !Number.isInteger(args.episode) || args.episode < 1) throw new Error('必须提供有效的 --directory 和 --episode');
    if (!Number.isInteger(args.keepBackups) || args.keepBackups < 1) throw new Error('--keep-backups 必须是大于0的整数');

    const directory = path.resolve(args.directory);
    acquirePublishLock(directory);
    const label = pad(args.episode);
    const book = path.dirname(directory);
    const root = findRoot(directory);
    if (!root) throw new Error('无法定位包含剧本规范.md的项目根目录');
    const files = {
      draft: path.join(directory, `.第${label}集.draft.md`),
      formal: path.join(directory, `第${label}集.md`),
      source: path.join(book, '正文', `第${label}集.md`),
      spec: path.join(root, '剧本规范.md'),
      checker: path.join(root, '.claude', 'agents', 'script-checker.md'),
      progress: path.join(directory, '00_剧本进度.txt'),
      state: path.join(directory, '00_剧本状态.md'),
      summary: path.join(directory, '00_剧本完成总结.md'),
      candidates: path.join(directory, `.第${label}集.candidates.md`),
    };
    files.review = path.resolve(args.review || path.join(directory, `.第${label}集.review.json`));
    files.manifest = path.join(directory, `.第${label}集.manifest.json`);
    verifyRepairSequence(directory, args.episode, files.formal);
    Object.entries(files).forEach(([name, file]) => {
      if (!['formal', 'manifest', 'summary', 'candidates'].includes(name)) assertFile(file, name);
    });
    if (progressStatus(files.progress, args.episode) === '跳过') {
      throw new Error(`第${label}集已标记跳过；必须先 unskip，不能用 --replace 覆盖`);
    }
    if (fs.existsSync(files.formal) && !args.replace) throw new Error(`第${label}集正式剧本已存在；确认重做时显式使用 --replace`);

    const validator = path.join(__dirname, 'validate-script.js');
    const updater = path.join(__dirname, 'update-script-state.js');
    const manager = path.join(__dirname, 'manage-script-files.js');
    verifyUpstream(root, book, args.episode);
    verifyPreviousLock(validator, files.progress, directory, args.episode);
    assertFile(files.candidates, 'candidates');
    const validation = parseValidatorJson(validator, files.draft);
    let review;
    try { review = JSON.parse(read(files.review)); }
    catch (error) { throw new Error(`审查凭证不是合法JSON：${error.message}`); }
    verifyReview(review, args.episode, files, validation.reports);

    const originalProgress = read(files.progress);
    const originalState = read(files.state);
    const originalManifest = fs.existsSync(files.manifest) ? read(files.manifest) : null;
    const originalSummary = fs.existsSync(files.summary) ? read(files.summary) : null;
    const hadFormal = fs.existsSync(files.formal);
    const rollback = `${files.formal}.rollback-${process.pid}`;
    let mutated = false;
    try {
      if (hadFormal) {
        runChecked(process.execPath, [manager, '--directory', directory, '--backup-formal', '--episode', String(args.episode), '--keep-backups', String(args.keepBackups)], '正式版备份');
      }
      atomicWrite(files.state, upsertSemanticState(originalState, args.episode, review.semantic_state, review.scene_count_decision));
      installDraft(files.draft, files.formal, rollback);
      mutated = true;
      atomicWrite(files.manifest, `${JSON.stringify(buildManifest(args.episode, files, review), null, 2)}\n`);
      const updaterArgs = [updater, '--directory', directory, '--finalize', '--episode', String(args.episode), '--checker-sha', review.script_sha256];
      if (args.note) updaterArgs.push('--note', args.note);
      runChecked(process.execPath, updaterArgs, '状态锁定', {
        env: { ...process.env, STORY_SCRIPT_PUBLISH_TRANSACTION: '1' },
      });
      runChecked(process.execPath, [SUMMARY_BUILDER, '--directory', directory, '--compact-state'], '累计完成总结更新');
      runChecked(process.execPath, [validator, '--lock-only', '--episode', String(args.episode), directory], '发布后锁定校验');
      if (fs.existsSync(rollback)) fs.rmSync(rollback);
      [files.draft, files.review].forEach((file) => {
        try { fs.rmSync(file); }
        catch (error) { console.warn(`WARNING 发布已完成，但临时文件清理失败：${file}（${error.message}）`); }
      });
      const historyCleanup = run(process.execPath, [manager, '--directory', directory, '--finalize-episode', '--episode', String(args.episode), '--keep-backups', String(args.keepBackups)]);
      if (historyCleanup.status !== 0) console.warn(`WARNING 第${label}集历史文件清理失败：${historyCleanup.stderr || historyCleanup.stdout}`.trim());
      console.log(`PASS 第${label}集已原子发布、锁定并清理临时审查文件`);
    } catch (error) {
      if (mutated) restoreFormal(files.formal, rollback, hadFormal);
      restoreManifest(files.manifest, originalManifest);
      restoreOptional(files.summary, originalSummary);
      atomicWrite(files.progress, originalProgress);
      atomicWrite(files.state, originalState);
      throw error;
    }
  } catch (error) {
    console.error(`ERROR ${error.message}`);
    process.exitCode = 1;
  } finally {
    releasePublishLock();
  }
}

main();
