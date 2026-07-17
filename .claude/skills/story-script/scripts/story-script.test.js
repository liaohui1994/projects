#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const crypto = require('crypto');

const validator = path.join(__dirname, 'validate-script.js');
const updater = path.join(__dirname, 'update-script-state.js');
const manager = path.join(__dirname, 'manage-script-files.js');
const publisher = path.join(__dirname, 'publish-script.js');
const initializer = path.join(__dirname, 'init-script-project.js');
const cli = path.join(__dirname, 'story-script.js');
const extractor = path.join(__dirname, 'extract-review-json.js');
const externalChecker = path.join(__dirname, 'external-checker.js');
const summaryBuilder = path.join(__dirname, 'rebuild-completion-summary.js');
const skillFile = path.join(__dirname, '..', 'SKILL.md');

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

function run(args, expected = 0, extraEnv = {}) {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, ...extraEnv } });
  if (result.status !== expected) throw new Error(`${args.join(' ')}\n${result.stdout}${result.stderr}`);
  return result;
}

function hash(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function sceneCountDecision(selected = 4) {
  const counts = [...new Set([4, 5, 6, selected])].sort((left, right) => left - right);
  return {
    selected,
    minimum_executable: true,
    options: counts.map((sceneCount) => ({
      scene_count: sceneCount,
      decision: sceneCount === selected ? 'ACCEPT' : 'REJECT',
      reason: sceneCount === selected
        ? `${sceneCount}场完整覆盖测试事件链且容量可执行`
        : `${sceneCount}场会拆散完整事件链或增加无新增信息场景`,
    })),
    boundary_audit: Array.from({ length: selected - 1 }, (_, index) => ({
      after_scene: index + 1,
      decision: 'PASS',
      reason: `场景${index + 1}事件和动作结果已落地，下一场开启新任务`,
    })),
  };
}

function writeCandidate(directory, episode = 1, selected = 4) {
  const label = String(episode).padStart(2, '0');
  const file = path.join(directory, `.第${label}集.candidates.md`);
  const counts = [...new Set([4, 5, 6, selected])].sort((left, right) => left - right);
  write(file, [
    '# 候选切场表',
    '',
    ...counts.map((count) => `${count}场｜${count === selected ? '采用' : '淘汰'}｜${count === selected ? '完整覆盖测试事件链且容量可执行' : '会拆散完整事件链或无法容纳必要反应'}`),
    '',
  ].join('\n'));
  return file;
}

function main() {
  const skillText = fs.readFileSync(skillFile, 'utf8');
  if (!skillText.includes('script-checker') || !skillText.includes('model: "sonnet"') || !skillText.includes('run_in_background: false') || skillText.includes('fact-chain') || skillText.includes('performability')) throw new Error('story-script未固定单一Checker调用');
  if (!skillText.includes('API Error: Failed to parse JSON') || !skillText.includes('单次 Checker 调用最多5分钟') || !skillText.includes('调用层不使用 Structured Output')) throw new Error('story-script缺少Checker API错误分类或单次超时规则');
  if (!skillText.includes('不得改成“直接给JSON”') || !skillText.includes('不得让Checker从草稿反推')) {
    throw new Error('story-script缺少重试与候选切场表完整性约束');
  }
  if (!skillText.includes('story-script.js block --book')) throw new Error('story-script缺少Checker二次失败阻塞入口');
  if (!skillText.includes('用户主动停止') || !skillText.includes('story-script.js unblock --book')) throw new Error('story-script缺少中断恢复规则');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'story-script-test-'));
  try {
    if (!fs.existsSync(path.join(__dirname, '..', '..', '..', 'agents', 'script-checker.md'))) throw new Error('Checker agent文件缺失');
    write(path.join(root, '.claude', 'hooks', 'guard-formal-artifacts.js'), '// test guard marker\n');
    write(path.join(root, '.claude', 'settings.json'), `${JSON.stringify({ hooks: { PreToolUse: [
      { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR"/.claude/hooks/guard-formal-artifacts.js' }] },
      { matcher: 'Write|Edit|MultiEdit', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR"/.claude/hooks/guard-formal-artifacts.js' }] },
    ] } }, null, 2)}\n`);
    const initBook = path.join(root, '初始化测试书');
    write(path.join(initBook, '正文', '第01集.md'), '第一集。\n');
    write(path.join(initBook, '正文', '第02集.md'), '第二集。\n');
    run([initializer, '--book', initBook]);
    const initProgress = path.join(initBook, '剧本', '00_剧本进度.txt');
    const initState = path.join(initBook, '剧本', '00_剧本状态.md');
    const initRunLog = path.join(initBook, '剧本', '00_剧本运行日志.md');
    if (!fs.existsSync(initProgress) || !fs.existsSync(initState) || !fs.existsSync(initRunLog)) throw new Error('初始化未创建状态文件');
    if (!fs.readFileSync(initProgress, 'utf8').includes('第02集：待写')) throw new Error('初始化未按正文集数生成进度');
    fs.appendFileSync(initState, '\n保留标记\n', 'utf8');
    run([initializer, '--book', initBook]);
    if (!fs.readFileSync(initState, 'utf8').includes('保留标记')) throw new Error('重复初始化覆盖了已有状态');

    const book = path.join(root, '测试书');
    const scripts = path.join(book, '剧本');
    write(path.join(root, '剧本规范.md'), '测试规范\n');
    write(path.join(root, '.claude', 'agents', 'script-checker.md'), '测试Checker\n');
    write(path.join(book, '正文', '第01集.md'), '正文事实。\n');
    write(path.join(scripts, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：已完成（旧版说明）\n');
    write(path.join(scripts, '00_剧本状态.md'), [
      '# 剧本状态', '', '## 分集审核与结尾衔接', '', '### 第01集审核', '',
      '- 场景数：4', '- 预计总时长：60秒', '- Checker：PASS（旧版复检）', '- 确认事实：正文事实', '- 人物/道具变化：无', '- 结尾状态：测试结束', '- 下一集约束：无', '',
    ].join('\n'));
    const scenes = [1, 2, 3, 4].map((n) => [
      `【场景${n}】（约15秒）`, '', '地点时间：室内·日', '出场人物：@甲', '关键道具：无', '',
      '场景描述：', `甲完成动作${n}。`, '', '人物对白：', `@甲：“第${n}场完成。”`,
      ...(n < 4 ? ['', '---', ''] : ['']),
    ].join('\n')).join('');
    const sevenScenes = [1, 2, 3, 4, 5, 6, 7].map((n) => [
      `【场景${n}】（约15秒）`, '', '地点时间：室内·日', '出场人物：@甲', '关键道具：无', '',
      '场景描述：', `甲完成第${n}个独立事件链。`, '', '人物对白：', `@甲：“第${n}场完成。”`,
      ...(n < 7 ? ['', '---', ''] : ['']),
    ].join('\n')).join('');
    write(path.join(scripts, '第01集.md'), `# 第01集：测试\n\n${scenes}`);
    run([validator, '--all', scripts], 1);
    run([updater, '--directory', scripts, '--normalize-legacy']);
    const weakState = JSON.parse(run([validator, '--state-only', '--episode', '1', '--json', scripts]).stdout);
    if (!weakState.reports.some((item) => item.code === 'MANIFEST_MISSING' && item.level === 'WARNING')) throw new Error('state-only未提示伪完成缺manifest');

    const repairDryRun = run([cli, 'repair', '--book', book]);
    if (!repairDryRun.stdout.includes('COMPLETED_WITHOUT_LOCK')) throw new Error('repair dry-run未识别伪完成');
    run([cli, 'repair', '--book', book, '--apply']);
    if (!fs.readFileSync(path.join(scripts, '00_剧本进度.txt'), 'utf8').includes('第01集：阻塞')) throw new Error('repair未降级伪完成');
    if (!fs.readFileSync(path.join(scripts, '00_剧本运行日志.md'), 'utf8').includes('COMPLETED_WITHOUT_LOCK')) throw new Error('repair未写运行日志');

    const missingPreviousBook = path.join(root, '缺上一集状态发布测试书');
    const missingPreviousScripts = path.join(missingPreviousBook, '剧本');
    const missingPreviousDraft = path.join(missingPreviousScripts, '.第02集.draft.md');
    const missingPreviousReview = path.join(missingPreviousScripts, '.第02集.review.json');
    write(path.join(missingPreviousBook, '正文', '第02集.md'), '只有第二集正文。\n');
    write(path.join(missingPreviousScripts, '00_剧本进度.txt'), '# 剧本进度\n\n第02集：待写\n');
    write(path.join(missingPreviousScripts, '00_剧本状态.md'), '# 剧本状态\n');
    write(missingPreviousDraft, `# 第02集：缺上一集\n\n${scenes}`);
    write(missingPreviousReview, '{}\n');
    const missingPreviousPublish = run([publisher, '--directory', missingPreviousScripts, '--episode', '2', '--review', missingPreviousReview], 1);
    if (!missingPreviousPublish.stderr.includes('PREVIOUS_EPISODE_STATE_MISSING')) throw new Error('剧本发布未阻塞缺失的上一集状态');
    run([cli, 'skip', '--book', book, '--episode', '2', '--reason', '测试跳过']);
    if (!fs.readFileSync(path.join(scripts, '00_剧本进度.txt'), 'utf8').includes('第02集：跳过')) throw new Error('skip未更新进度');
    run([cli, 'unskip', '--book', book, '--episode', '2']);
    if (!fs.readFileSync(path.join(scripts, '00_剧本进度.txt'), 'utf8').includes('第02集：待写')) throw new Error('unskip未恢复待写');
    run([cli, 'block', '--book', book, '--episode', '2', '--reason', '测试中断']);
    run([cli, 'unblock', '--book', book, '--episode', '2', '--reason', '恢复测试中断']);
    if (!fs.readFileSync(path.join(scripts, '00_剧本进度.txt'), 'utf8').includes('第02集：待写')) throw new Error('unblock未把无正式锁集恢复为待写');
    write(path.join(book, '正文', '第02集.md'), '第二集恢复待审正文。\n');
    const resumableDraft = path.join(scripts, '.第02集.draft.md');
    write(resumableDraft, `# 第02集：恢复待审\n\n${scenes}`);
    writeCandidate(scripts, 2);
    const staleResumeReview = path.join(scripts, '.第02集.review.json');
    write(staleResumeReview, `${JSON.stringify({ schema_version: 1, episode: 2, verdict: 'PASS', issues: [], script_sha256: '0'.repeat(64) }, null, 2)}\n`);
    run([cli, 'block', '--book', book, '--episode', '2', '--reason', 'script-checker unavailable or non-returning']);
    const resumedCheck = run([cli, 'resume-check', '--book', book, '--episode', '2', '--reason', 'script-checker unavailable or non-returning']);
    if (!resumedCheck.stdout.includes('草稿已通过确定性内容校验') || !resumedCheck.stdout.includes('PACKET 已刷新')) throw new Error('resume-check未恢复草稿待审流程');
    if (!resumedCheck.stdout.includes('CHECKER_REVIEW_EXPIRED') || fs.existsSync(staleResumeReview)) throw new Error('resume-check错误复用了过期review');
    if (!fs.readFileSync(path.join(scripts, '00_剧本进度.txt'), 'utf8').includes('第02集：待写')) throw new Error('resume-check未把流程阻塞恢复为待写');
    const resumedPacket = JSON.parse(fs.readFileSync(path.join(scripts, '.第02集.packet.json'), 'utf8'));
    if (resumedPacket.current.draft_sha256 !== hash(resumableDraft)) throw new Error('resume-check未刷新当前草稿SHA');
    run([cli, 'block', '--book', book, '--episode', '2', '--reason', 'REPEATED_REPAIR_FAILURE']);
    const nonRecoverableResume = run([cli, 'resume-check', '--book', book, '--episode', '2'], 1);
    if (!nonRecoverableResume.stderr.includes('不是可自动恢复的Checker流程阻塞')) throw new Error('resume-check错误恢复了内容质量阻塞');

    const batchBook = path.join(root, '批量调度测试书');
    for (let episode = 1; episode <= 10; episode += 1) {
      write(path.join(batchBook, '正文', `第${String(episode).padStart(2, '0')}集.md`), `第${episode}集正文。\n`);
    }
    run([cli, 'init', '--book', batchBook]);
    run([cli, 'plan', '--book', batchBook, '--from', '1', '--to', '10', '--batch-size', '3']);
    const batchScripts = path.join(batchBook, '剧本');
    if (!fs.existsSync(path.join(batchScripts, '00_剧本批量调度.json'))) throw new Error('plan未创建批量调度文件');
    const firstBatch = run([cli, 'next-batch', '--book', batchBook]);
    if (!firstBatch.stdout.includes('BATCH 第01-03集') || !firstBatch.stdout.includes('NEXT 第01集')) throw new Error('next-batch未返回第一批和当前第1集');
    const prematureSecond = run([cli, 'prepare', '--book', batchBook, '--episode', '2'], 1);
    if (!prematureSecond.stderr.includes('SEQUENTIAL_GATE')) throw new Error('逐集闭环门禁未阻止提前处理第2集');
    write(path.join(batchScripts, '00_剧本进度.txt'), [
      '# 剧本进度', '',
      '第01集：跳过', '第02集：跳过', '第03集：跳过',
      '第04集：待写', '第05集：待写', '第06集：待写', '第07集：待写', '第08集：待写', '第09集：待写', '第10集：待写', '',
    ].join('\n'));
    const secondBatch = run([cli, 'next-batch', '--book', batchBook]);
    if (!secondBatch.stdout.includes('BATCH 第04-06集') || !secondBatch.stdout.includes('NEXT 第04集')) throw new Error('next-batch未进入固定第二批并选择第4集');
    const prematureFifth = run([cli, 'prepare', '--book', batchBook, '--episode', '5'], 1);
    if (!prematureFifth.stderr.includes('SEQUENTIAL_GATE')) throw new Error('逐集闭环门禁未阻止提前处理第5集');
    write(path.join(batchScripts, '00_剧本进度.txt'), [
      '# 剧本进度', '',
      '第01集：跳过', '第02集：跳过', '第03集：跳过',
      '第04集：跳过', '第05集：跳过', '第06集：跳过',
      '第07集：跳过', '第08集：跳过', '第09集：跳过', '第10集：待写', '',
    ].join('\n'));
    const lastBatch = run([cli, 'next-batch', '--book', batchBook]);
    if (!lastBatch.stdout.includes('BATCH 第10-10集') || !lastBatch.stdout.includes('NEXT 第10集')) throw new Error('next-batch未返回尾批第10集');
    write(path.join(batchScripts, '00_剧本进度.txt'), [
      '# 剧本进度', '',
      '第01集：跳过', '第02集：跳过', '第03集：跳过',
      '第04集：跳过', '第05集：跳过', '第06集：跳过',
      '第07集：跳过', '第08集：跳过', '第09集：跳过', '第10集：跳过', '',
    ].join('\n'));
    const doneBatch = run([cli, 'next-batch', '--book', batchBook]);
    if (!doneBatch.stdout.includes('PASS 批量调度已完成')) throw new Error('next-batch未识别批量完成');
    write(path.join(batchScripts, '00_剧本进度.txt'), [
      '# 剧本进度', '',
      '第01集：跳过', '第02集：跳过', '第03集：跳过',
      '第04集：阻塞', '第05集：待写', '第06集：待写', '第07集：待写', '第08集：待写', '第09集：待写', '第10集：待写', '',
    ].join('\n'));
    const blockedBatch = run([cli, 'next-batch', '--book', batchBook], 1);
    if (!blockedBatch.stdout.includes('BLOCKED') || !blockedBatch.stdout.includes('BLOCKED_EPISODE_IN_PLAN')) throw new Error('next-batch未在阻塞集暂停');

    const rewriteRepairBook = path.join(root, '重写修复调度测试书');
    const rewriteRepairScripts = path.join(rewriteRepairBook, '剧本');
    write(path.join(rewriteRepairBook, '正文', '第01集.md'), '第一集正文。\n');
    write(path.join(rewriteRepairScripts, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：已完成\n');
    write(path.join(rewriteRepairScripts, '00_剧本状态.md'), '# 剧本状态\n');
    write(path.join(rewriteRepairScripts, '第01集.md'), '# 第01集：坏稿\n\n【场景1】（约15秒）\n\n地点时间：室内·日\n出场人物：@甲\n关键道具：无\n\n场景描述：\n甲站着。\n\n人物对白：无\n');
    run([cli, 'plan', '--book', rewriteRepairBook, '--from', '1', '--to', '1', '--batch-size', '1']);
    const normalBadNext = run([cli, 'next-batch', '--book', rewriteRepairBook], 1);
    if (!normalBadNext.stdout.includes('FORMAL_CONTENT_INVALID')) throw new Error('普通调度未阻断坏正式稿');
    run([cli, 'plan', '--book', rewriteRepairBook, '--from', '1', '--to', '1', '--batch-size', '1', '--replace']);
    const replaceBadNext = run([cli, 'next-batch', '--book', rewriteRepairBook]);
    if (!replaceBadNext.stdout.includes('BATCH 第01-01集') || !replaceBadNext.stdout.includes('NEXT 第01集')) throw new Error('重写调度未允许坏正式稿进入修复队列');

    const rangeBook = path.join(root, '范围规划测试书');
    for (let episode = 1; episode <= 5; episode += 1) {
      write(path.join(rangeBook, '正文', `第${String(episode).padStart(2, '0')}集.md`), `第${episode}集正文。“对白”。递给令牌。\n`);
    }
    run([cli, 'range-plan', '--book', rangeBook, '--from', '1', '--to', '5', '--batch-size', '3']);
    const rangeScripts = path.join(rangeBook, '剧本');
    const rangePlanMd = path.join(rangeScripts, '00_剧本范围规划.md');
    const rangePlanJson = path.join(rangeScripts, '00_剧本范围规划.json');
    if (!fs.existsSync(rangePlanMd) || !fs.existsSync(rangePlanJson)) throw new Error('range-plan未生成规划文件');
    if (!fs.readFileSync(rangePlanMd, 'utf8').includes('建议批次') || !fs.readFileSync(rangePlanJson, 'utf8').includes('PROP_TRANSFER')) throw new Error('range-plan内容不完整');
    run([cli, 'range-plan', '--book', rangeBook, '--from', '1', '--to', '6', '--batch-size', '3'], 1);
    run([cli, 'plan', '--book', rangeBook, '--from', '1', '--to', '6', '--batch-size', '3']);
    const missingSourceBatch = run([cli, 'next-batch', '--book', rangeBook], 1);
    if (!missingSourceBatch.stdout.includes('SOURCE_MISSING')) throw new Error('next-batch未阻断缺正文范围');

    const prepareBook = path.join(root, '任务包测试书');
    const prepareScripts = path.join(prepareBook, '剧本');
    write(path.join(prepareBook, '正文', '第01集.md'), '第一集正文。\n');
    write(path.join(prepareBook, '正文', '第02集.md'), '第二集正文。众人接过书。\n');
    run([cli, 'init', '--book', prepareBook]);
    write(path.join(prepareScripts, '第01集.md'), `# 第01集：前情\n\n${scenes}`);
    write(path.join(prepareScripts, '00_剧本状态.md'), [
      '# 剧本状态', '', '## 分集审核与结尾衔接', '', '### 第01集审核', '',
      '- 场景数：4', '- 预计总时长：60秒', '- Checker：PASS', '- 确认事实：第一集完成', '- 人物/道具变化：甲获得书', '- 结尾状态：甲拿着书', '- 下一集约束：承接甲拿着书', '',
    ].join('\n'));
    run([cli, 'prepare', '--book', prepareBook, '--episode', '2']);
    const packetFile = path.join(prepareScripts, '.第02集.packet.json');
    if (!fs.existsSync(packetFile)) throw new Error('prepare未生成任务包');
    const packet = JSON.parse(fs.readFileSync(packetFile, 'utf8'));
    if (!packet.source.text.includes('第二集正文') || !packet.previous.audit_entry.includes('第01集审核') || !packet.previous.last_scene_excerpt.includes('【场景4】')) {
      throw new Error('prepare任务包缺少正文或上一集上下文');
    }
    if (!packet.instructions.some((item) => item.includes('触发、真实变化、必要掩饰和行为后果'))
      || !packet.instructions.some((item) => item.includes('不输出“情绪起点'))) {
      throw new Error('剧本任务包缺少情绪锚点与固定字段禁令');
    }

    const writeBook = path.join(root, '写作入口测试书');
    const writeScripts = path.join(writeBook, '剧本');
    write(path.join(writeBook, '正文', '第01集.md'), '写作入口正文。\n');
    run([cli, 'init', '--book', writeBook]);
    const writeReady = run([cli, 'write', '--book', writeBook, '--episode', '1']);
    if (!writeReady.stdout.includes('READY 第01集') || !fs.existsSync(path.join(writeScripts, '.第01集.packet.json'))) throw new Error('write未在缺草稿时生成任务包');
    write(path.join(writeScripts, '.第01集.draft.md'), `# 第01集：写作入口\n\n${scenes}`);
    const missingCandidate = run([cli, 'write', '--book', writeBook, '--episode', '1'], 2);
    if (!missingCandidate.stdout.includes('REVISION_REQUIRED CANDIDATE')) throw new Error('write未阻止缺候选切场表的草稿进入Checker');
    writeCandidate(writeScripts);
    const draftReady = run([cli, 'write', '--book', writeBook, '--episode', '1']);
    if (!draftReady.stdout.includes('DRAFT') && !draftReady.stdout.includes('草稿已通过')) throw new Error('write未确认有效草稿');
    const writeLog = fs.readFileSync(path.join(writeScripts, '00_剧本运行日志.md'), 'utf8');
    if (!writeLog.includes('WRITE_READY') || !writeLog.includes('DRAFT_READY')) throw new Error('write未写入草稿阶段运行日志');
    if (fs.existsSync(path.join(writeScripts, '第01集.md'))) throw new Error('write不应生成正式剧本');
    if (!fs.readFileSync(path.join(writeScripts, '00_剧本进度.txt'), 'utf8').includes('第01集：待写')) throw new Error('write不应把进度标记完成');
    run([cli, 'review-mode', '--book', writeBook, '--provider', 'deepseek']);
    const reviewModeFile = path.join(root, '.claude', 'story-script.review-mode.json');
    const reviewMode = JSON.parse(fs.readFileSync(reviewModeFile, 'utf8'));
    if (reviewMode.review_provider !== 'deepseek') throw new Error('review-mode未写入deepseek');
    const reviewStatus = run([cli, 'review-status', '--book', writeBook]);
    if (!reviewStatus.stdout.includes('当前审查模式：deepseek')) throw new Error('review-status未读回deepseek模式');
    run([cli, 'review-mode', '--book', writeBook, '--provider', 'default']);
    const defaultReviewMode = JSON.parse(fs.readFileSync(reviewModeFile, 'utf8'));
    if (defaultReviewMode.review_provider !== 'script-checker') throw new Error('review-mode default未恢复默认通道');
    write(path.join(writeScripts, '.第01集.draft.md'), `# 第01集：容量返修\n\n${scenes.replace('@甲：“第1场完成。”', `@甲：“${'字'.repeat(56)}”`)}`);
    const capacityRevision = run([cli, 'write', '--book', writeBook, '--episode', '1']);
    if (!capacityRevision.stdout.includes('WARNING CAPACITY_FOR_CHECKER')
      || !capacityRevision.stdout.includes('NEXT 调用 script-checker')) throw new Error('write未把高负载Warning交给Checker');
    if (!fs.readFileSync(path.join(writeScripts, '00_剧本运行日志.md'), 'utf8').includes('CAPACITY_WARNING_FOR_CHECKER')) throw new Error('write未记录高负载Checker待判断状态');
    write(path.join(writeScripts, '.第02集.draft.md'), '# 第02集：坏草稿\n\n【场景1】（约15秒）\n\n地点时间：室内·日\n出场人物：@甲\n关键道具：无\n\n场景描述：\n甲站着。\n\n人物对白：无\n');
    write(path.join(writeBook, '正文', '第02集.md'), '第二集正文。\n');
    run([cli, 'init', '--book', writeBook]);
    run([cli, 'write', '--book', writeBook, '--episode', '2'], 1);
    if (!fs.readFileSync(path.join(writeScripts, '00_剧本运行日志.md'), 'utf8').includes('DRAFT_INVALID')) throw new Error('write未记录无效草稿');
    write(path.join(scripts, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：已完成\n');

    const leakedScript = path.join(scripts, '.第03集.draft.md');
    write(leakedScript, `# 第03集：对白漂移测试\n\n${scenes.replace('甲完成动作1。', '甲解释：“真相如此。”')}`);
    const leakedResult = run([validator, '--content-only', '--json', leakedScript]);
    if (!leakedResult.stdout.includes('场景描述疑似承载对白信息')) throw new Error('未识别场景描述中的对白漂移');
    const leakedJson = JSON.parse(leakedResult.stdout);
    if (!leakedJson.reports.some((item) => item.code === 'DIALOGUE_TRANSFER' && item.id)) throw new Error('警告缺少稳定code/id');

    const emotionFieldScript = path.join(scripts, '.第08集.draft.md');
    write(emotionFieldScript, `# 第08集：情绪字段测试\n\n${scenes.replace('甲完成动作1。', '真实情绪：警觉\n甲握紧手指。')}`);
    const emotionFieldResult = JSON.parse(run([validator, '--content-only', '--json', emotionFieldScript], 1).stdout);
    if (!emotionFieldResult.reports.some((item) => item.code === 'EMOTION_FIELD_LEAK')) throw new Error('未拦截正式剧本中的固定情绪分析字段');
    write(emotionFieldScript, `# 第08集：抽象情绪测试\n\n${scenes.replace('甲完成动作1。', '甲神情复杂。')}`);
    const abstractEmotionResult = JSON.parse(run([validator, '--content-only', '--json', emotionFieldScript]).stdout);
    if (!abstractEmotionResult.reports.some((item) => item.code === 'ABSTRACT_EMOTION')) throw new Error('未提示缺少可执行表演的抽象情绪');
    write(emotionFieldScript, `# 第08集：可见情绪测试\n\n${scenes.replace('甲完成动作1。', '甲神情复杂，视线在令牌上停顿，右手随即握紧。')}`);
    const visibleEmotionResult = JSON.parse(run([validator, '--content-only', '--json', emotionFieldScript]).stdout);
    if (visibleEmotionResult.reports.some((item) => item.code === 'ABSTRACT_EMOTION')) throw new Error('具体可见表演被误判为纯抽象情绪');
    fs.rmSync(emotionFieldScript);

    const dialogueLoadScript = path.join(scripts, '.第06集.draft.md');
    const dialogueLoadScenes = scenes.replace('@甲：“第1场完成。”', `@甲：“${'字'.repeat(41)}”`);
    write(dialogueLoadScript, `# 第06集：容量分区测试\n\n${dialogueLoadScenes}`);
    const moderateLoad = JSON.parse(run([validator, '--content-only', '--json', dialogueLoadScript]).stdout);
    if (!moderateLoad.reports.some((item) => item.code === 'DIALOGUE_MODERATE_LOAD')) throw new Error('41字符未进入中负载区');
    write(dialogueLoadScript, `# 第06集：容量分区测试\n\n${scenes.replace('@甲：“第1场完成。”', `@甲：“${'字'.repeat(56)}”`)}`);
    const highLoad = JSON.parse(run([validator, '--content-only', '--json', dialogueLoadScript]).stdout);
    if (!highLoad.reports.some((item) => item.code === 'DIALOGUE_HIGH_LOAD')) throw new Error('56字符未进入高负载区');
    write(dialogueLoadScript, `# 第06集：容量分区测试\n\n${scenes.replace('@甲：“第1场完成。”', `@甲：“${'字'.repeat(68)}”`)}`);
    const overLoad = JSON.parse(run([validator, '--content-only', '--json', dialogueLoadScript], 1).stdout);
    if (!overLoad.reports.some((item) => item.code === 'DIALOGUE_OVER_CAP')) throw new Error('68字符未触发硬上限错误');
    fs.rmSync(dialogueLoadScript);

    const underRunScript = path.join(scripts, '.第07集.draft.md');
    write(underRunScript, `# 第07集：不足场数测试\n\n${[1, 2, 3].map((n) => [
      `【场景${n}】（约15秒）`, '', '地点时间：室内·日', '出场人物：@甲', '关键道具：无', '',
      '场景描述：', `甲完成动作${n}。`, '', '人物对白：无', ...(n < 3 ? ['', '---', ''] : ['']),
    ].join('\n')).join('')}`);
    const underRun = JSON.parse(run([validator, '--content-only', '--json', underRunScript], 1).stdout);
    if (!underRun.reports.some((item) => item.code === 'DURATION_UNDERRUN' && item.message.includes('DURATION_UNDERRUN'))) throw new Error('不足4场未返回明确停止提示');
    fs.rmSync(underRunScript);

    const overPreferredScript = path.join(scripts, '.第09集.draft.md');
    write(overPreferredScript, `# 第09集：超推荐场数测试\n\n${sevenScenes}`);
    const overPreferred = JSON.parse(run([validator, '--content-only', '--json', overPreferredScript]).stdout);
    if (!overPreferred.reports.some((item) => item.code === 'SCENE_COUNT_OVER_PREFERRED' && item.level === 'WARNING')) throw new Error('超过6场未作为推荐区间警告处理');
    if (overPreferred.reports.some((item) => item.code === 'DURATION_CONFLICT' || item.level === 'ERROR')) throw new Error('超过6场被错误当成硬错误');
    fs.rmSync(overPreferredScript);

    const badFormatScript = path.join(scripts, '.第04集.draft.md');
    const badFormatScenes = scenes
      .replace('@甲：“第1场完成。”', '@甲: "第1场完成。"')
      .replace('人物对白：\n@甲：“第2场完成。”', '人物对白：\n无');
    write(badFormatScript, `# 第04集：格式测试\n\n${badFormatScenes}`);
    const badFormatResult = run([validator, '--content-only', '--json', badFormatScript], 1);
    const badFormatJson = JSON.parse(badFormatResult.stdout);
    if (!badFormatJson.reports.some((item) => item.code === 'DIALOGUE_FORMAT' && item.message.includes('ASCII冒号'))) throw new Error('未准确识别ASCII冒号对白');
    if (!badFormatJson.reports.some((item) => item.code === 'DIALOGUE_FORMAT' && item.message.includes('人物对白：无'))) throw new Error('未准确识别分行无对白');

    const endedScript = path.join(scripts, '.第05集.draft.md');
    write(endedScript, `# 第05集：结尾标记测试\n\n${scenes}\n**【本集完】**\n`);
    run([validator, '--content-only', endedScript]);
    write(endedScript, `# 第05集：结尾标记测试\n\n${scenes}\n**【本集完】**\n标记后的非法内容\n`);
    const badEndMarkerResult = run([validator, '--content-only', '--json', endedScript], 1);
    const badEndMarkerJson = JSON.parse(badEndMarkerResult.stdout);
    if (!badEndMarkerJson.reports.some((item) => item.code === 'EPISODE_END_MARKER_INVALID')) throw new Error('未识别结尾标记后的非法内容');
    fs.rmSync(endedScript);

    const duplicateScript = path.join(scripts, '第02集.md');
    write(duplicateScript, `# 第02集：重复测试\n\n${scenes}`);
    const duplicateResult = run([validator, '--content-only', '--json', scripts], 1);
    const duplicateJson = JSON.parse(duplicateResult.stdout);
    if (!duplicateJson.reports.some((item) => item.code === 'DUPLICATE_EPISODE_BODY')) throw new Error('未识别跨集正文完全重复');
    fs.rmSync(duplicateScript);

    run([validator, '--content-only', path.join(scripts, '第01集.md')]);
    run([updater, '--directory', scripts, '--finalize', '--episode', '1', '--checker-sha', hash(path.join(scripts, '第01集.md')), '--note', '测试锁定'], 1);
    write(path.join(scripts, '.第01集.manifest.json'), `${JSON.stringify({
      schema_version: 1,
      type: 'script',
      episode: 1,
      source_sha256: hash(path.join(book, '正文', '第01集.md')),
      draft_sha256: hash(path.join(scripts, '第01集.md')),
      final_sha256: hash(path.join(scripts, '第01集.md')),
      spec_sha256: hash(path.join(root, '剧本规范.md')),
      checker_rules_sha256: hash(path.join(root, '.claude', 'agents', 'script-checker.md')),
      review_sha256: 'a'.repeat(64),
      published_at: new Date().toISOString(),
      status: 'locked',
    }, null, 2)}\n`);
    run([updater, '--directory', scripts, '--finalize', '--episode', '1', '--checker-sha', hash(path.join(scripts, '第01集.md')), '--note', '测试锁定'], 0, { STORY_SCRIPT_PUBLISH_TRANSACTION: '1' });
    if (!fs.readFileSync(path.join(scripts, '00_剧本状态.md'), 'utf8').includes('- 预计总时长：60秒')) throw new Error('发布未写入预计总时长');
    run([validator, '--lock-only', '--episode', '1', scripts]);
    fs.appendFileSync(path.join(book, '正文', '第01集.md'), '发生变化。\n', 'utf8');
    run([validator, '--lock-only', '--episode', '1', scripts], 1);

    const draft = path.join(scripts, '.第01集.draft.md');
    write(draft, '孤立草稿\n');
    run([manager, '--directory', scripts, '--prepare-force', '--episode', '1']);
    const history = path.join(scripts, '.history', '第01集');
    if (fs.existsSync(draft)) throw new Error('prepare-force 未归档孤立草稿');
    if (fs.readdirSync(history).filter((name) => name.startsWith('正式-')).length !== 1) throw new Error('首次force备份数量错误');
    run([manager, '--directory', scripts, '--prepare-force', '--episode', '1']);
    if (fs.readdirSync(history).filter((name) => name.startsWith('正式-')).length !== 1) throw new Error('相同正式版本被重复备份');
    fs.appendFileSync(path.join(scripts, '第01集.md'), '\n第二版本\n', 'utf8');
    run([manager, '--directory', scripts, '--prepare-force', '--episode', '1']);
    fs.appendFileSync(path.join(scripts, '第01集.md'), '\n第三版本\n', 'utf8');
    run([manager, '--directory', scripts, '--prepare-force', '--episode', '1']);
    if (fs.readdirSync(history).filter((name) => name.startsWith('正式-')).length !== 2) throw new Error('正式备份保留上限未生效');

    const legacy = path.join(scripts, '第02集.md.bak-20260713-120000');
    write(legacy, '旧版备份\n');
    write(path.join(scripts, '第02集.md'), '相同内容\n');
    const identicalDraft = path.join(scripts, '.第02集.draft.md');
    write(identicalDraft, '相同内容\n');
    run([manager, '--directory', scripts, '--cleanup', '--dry-run']);
    if (!fs.existsSync(legacy) || !fs.existsSync(identicalDraft)) throw new Error('dry-run 修改了文件');
    run([manager, '--directory', scripts, '--cleanup', '--apply']);
    if (fs.existsSync(legacy)) throw new Error('cleanup 未迁移旧版备份');
    if (fs.existsSync(identicalDraft)) throw new Error('cleanup 未清理相同孤立草稿');
    if (!fs.existsSync(path.join(scripts, '.history', '第02集'))) throw new Error('cleanup 未创建历史目录');

    const missingReviewBook = path.join(root, '缺凭证测试书');
    const missingReviewScripts = path.join(missingReviewBook, '剧本');
    write(path.join(missingReviewBook, '正文', '第01集.md'), '缺凭证源文。\n');
    write(path.join(missingReviewScripts, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：待写\n');
    write(path.join(missingReviewScripts, '00_剧本状态.md'), '# 剧本状态\n');
    write(path.join(missingReviewScripts, '.第01集.draft.md'), `# 第01集：缺凭证测试\n\n${scenes}`);
    const missingReview = run([cli, 'publish', '--book', missingReviewBook, '--episode', '1'], 1);
    if (!missingReview.stderr.includes('CHECKER_REVIEW_JSON_MISSING')) throw new Error('缺少review时未返回明确错误');
    if (!fs.readFileSync(path.join(missingReviewScripts, '00_剧本进度.txt'), 'utf8').includes('第01集：阻塞')) throw new Error('缺少review时未标记阻塞');
    if (!fs.readFileSync(path.join(missingReviewScripts, '00_剧本运行日志.md'), 'utf8').includes('PUBLISH_BLOCKED')) throw new Error('缺少review时未写发布阻塞日志');
    if (fs.existsSync(path.join(missingReviewScripts, '第01集.md'))) throw new Error('缺少review时不应创建正式剧本');

    const extractBook = path.join(root, '提取凭证测试书');
    const extractScripts = path.join(extractBook, '剧本');
    const extractDraft = path.join(extractScripts, '.第01集.draft.md');
    const extractOutput = path.join(extractScripts, '.第01集.checker.txt');
    write(path.join(extractBook, '正文', '第01集.md'), '提取凭证源文。\n');
    write(path.join(extractScripts, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：待写\n');
    write(path.join(extractScripts, '00_剧本状态.md'), '# 剧本状态\n');
    write(extractDraft, `# 第01集：提取凭证测试\n\n${scenes}`);
    const extractCandidate = writeCandidate(extractScripts);
    const extractedReview = {
      schema_version: 1,
      episode: 1,
      verdict: 'PASS',
      source_sha256: hash(path.join(extractBook, '正文', '第01集.md')),
      script_sha256: hash(extractDraft),
      spec_sha256: hash(path.join(root, '剧本规范.md')),
      checker_rules_sha256: hash(path.join(root, '.claude', 'agents', 'script-checker.md')),
      candidate_sha256: hash(extractCandidate),
      issues: [],
      warnings: [],
      scene_count_decision: sceneCountDecision(4),
      semantic_state: {
        确认事实: '提取凭证源文已改编',
        '人物/道具变化': '无',
        结尾状态: '甲完成动作',
        下一集约束: '无',
      },
    };
    write(extractOutput, `REVIEW_ATTESTATION_JSON:\n${JSON.stringify({ schema_version: 1, episode: 1, verdict: 'FAIL', issues: [{ severity: 'MAJOR' }] }, null, 2)}\nVERDICT: PASS\nREVIEW_ATTESTATION_JSON:\n${JSON.stringify(extractedReview, null, 2)}\n`);
    const missingSourceOutput = path.join(extractScripts, '.第01集.missing-source-checker.txt');
    const missingSourceReview = { ...extractedReview };
    delete missingSourceReview.source_sha256;
    write(missingSourceOutput, `VERDICT: PASS\nREVIEW_ATTESTATION_JSON:\n${JSON.stringify(missingSourceReview, null, 2)}\n`);
    const missingSourceExtraction = run([extractor, '--input', missingSourceOutput, '--output', path.join(extractScripts, '.invalid.review.json'), '--episode', '1'], 1);
    if (!missingSourceExtraction.stderr.includes('source_sha256')) throw new Error('凭证提取器未提前拒绝缺少正文SHA的剧本review');
    const uppercaseOutput = path.join(extractScripts, '.第01集.uppercase-checker.txt');
    const uppercaseReview = { ...extractedReview };
    ['source_sha256', 'script_sha256', 'spec_sha256', 'checker_rules_sha256', 'candidate_sha256'].forEach((field) => {
      uppercaseReview[field] = uppercaseReview[field].toUpperCase();
    });
    write(uppercaseOutput, `VERDICT: PASS\nREVIEW_ATTESTATION_JSON:\n${JSON.stringify(uppercaseReview, null, 2)}\n`);
    const uppercaseExtraction = run([extractor, '--input', uppercaseOutput, '--output', path.join(extractScripts, '.uppercase.review.json'), '--episode', '1']);
    const normalizedReview = JSON.parse(fs.readFileSync(path.join(extractScripts, '.uppercase.review.json'), 'utf8'));
    if (!uppercaseExtraction.stdout.includes('PASS') || normalizedReview.source_sha256 !== extractedReview.source_sha256
      || normalizedReview.script_sha256 !== extractedReview.script_sha256) throw new Error('凭证提取器未统一SHA十六进制大小写');
    write(path.join(extractScripts, '.第01集.review.json'), '{"schema_version":1,"episode":1,"verdict":"FAIL"}\n');
    const extractPacket = path.join(extractScripts, '.第01集.packet.json');
    write(extractPacket, '{}\n');
    run([cli, 'publish', '--book', extractBook, '--episode', '1', '--checker-output', extractOutput]);
    if (!fs.existsSync(path.join(extractScripts, '第01集.md'))) throw new Error('checker-output未自动发布正式剧本');
    if (!fs.existsSync(path.join(extractScripts, '.第01集.manifest.json'))) throw new Error('发布成功未生成manifest');
    if (fs.existsSync(path.join(extractScripts, '.第01集.review.json'))) throw new Error('自动发布后未清理review.json');
    if (fs.existsSync(extractPacket)) throw new Error('发布锁定后未自动清理packet.json');
    if (!fs.readFileSync(path.join(extractScripts, '00_剧本运行日志.md'), 'utf8').includes('REVIEW_SAVED')) throw new Error('自动提取review未写运行日志');

    const externalConfigBook = path.join(root, '外部Checker配置诊断测试书');
    const externalConfigScripts = path.join(externalConfigBook, '剧本');
    write(path.join(externalConfigBook, '正文', '第01集.md'), '外部Checker配置诊断正文。\n');
    run([initializer, '--book', externalConfigBook]);
    write(path.join(externalConfigScripts, '.第01集.draft.md'), `# 第01集：外部Checker配置诊断\n\n${scenes}`);
    writeCandidate(externalConfigScripts);
    run([cli, 'write', '--book', externalConfigBook, '--episode', '1']);
    const externalConfigResult = run([externalChecker, '--directory', externalConfigScripts, '--episode', '1', '--provider', 'missingprovider'], 1, {
      MISSINGPROVIDER_API_BASE: '',
      MISSINGPROVIDER_API_KEY: '',
      MISSINGPROVIDER_MODEL: '',
      CHECKER_API_BASE: '',
      CHECKER_API_KEY: '',
      CHECKER_MODEL: '',
    });
    if (!externalConfigResult.stderr.includes('CHECKER_CONFIG_INVALID') || fs.existsSync(path.join(externalConfigScripts, '.第01集.review.json'))) {
      throw new Error('外部Checker缺少配置时未明确返回配置错误或错误生成review');
    }

    const decisionBook = path.join(root, 'decision凭证测试书');
    const decisionScripts = path.join(decisionBook, '剧本');
    write(path.join(decisionBook, '正文', '第01集.md'), 'decision凭证正文。\n');
    run([initializer, '--book', decisionBook]);
    const decisionDraft = path.join(decisionScripts, '.第01集.draft.md');
    write(decisionDraft, `# 第01集：decision凭证\n\n${scenes}`);
    writeCandidate(decisionScripts);
    run([cli, 'write', '--book', decisionBook, '--episode', '1']);
    const decisionPacket = JSON.parse(fs.readFileSync(path.join(decisionScripts, '.第01集.packet.json'), 'utf8'));
    const request = decisionPacket.review_request;
    const decision = {
      schema_version: 2,
      type: 'script-review-decision',
      episode: 1,
      request_sha256: request.request_sha256,
      verdict: 'PASS',
      issues: [],
      warning_decisions: request.warning_ids.map((_, index) => ({ index, decision: 'ACCEPT', reason: '测试警告已结合当前动作和语境判断' })),
      scene_count_decision: {
        selected: request.scene_count.selected,
        minimum_executable: true,
        options: request.scene_count.option_counts.map((sceneCount) => ({
          scene_count: sceneCount,
          decision: sceneCount === request.scene_count.selected ? 'ACCEPT' : 'REJECT',
          reason: sceneCount === request.scene_count.selected ? '当前场数保持完整事件链且容量可执行' : '该候选会拆散事件链或制造无新增信息场景',
        })),
        boundary_audit: request.scene_count.boundary_after_scenes.map((afterScene) => ({
          after_scene: afterScene,
          decision: 'PASS',
          reason: `边界${afterScene}前事件结果已落地，未切断完整动作链`,
        })),
      },
      semantic_state: { 确认事实: 'decision凭证测试事实', '人物/道具变化': '无', 结尾状态: '测试结尾', 下一集约束: '无' },
    };
    const decisionOutput = path.join(decisionScripts, '.第01集.decision-checker.txt');
    write(decisionOutput, `REVIEW_DECISION_JSON:\n${JSON.stringify(decision, null, 2)}\n`);
    run([cli, 'publish', '--book', decisionBook, '--episode', '1', '--checker-output', decisionOutput]);
    if (!fs.existsSync(path.join(decisionScripts, '第01集.md')) || fs.existsSync(path.join(decisionScripts, '.第01集.review.json'))) {
      throw new Error('script review_request decision未能组装并发布正式剧本');
    }

    const wrappedReviewBook = path.join(root, '包装凭证测试书');
    const wrappedReviewScripts = path.join(wrappedReviewBook, '剧本');
    const wrappedReviewDraft = path.join(wrappedReviewScripts, '.第01集.draft.md');
    write(path.join(wrappedReviewBook, '正文', '第01集.md'), '包装凭证正文\n');
    run([initializer, '--book', wrappedReviewBook]);
    write(wrappedReviewDraft, `# 第01集：包装凭证测试\n\n${scenes}`);
    const wrappedCandidate = writeCandidate(wrappedReviewScripts);
    const wrappedReview = {
      ...extractedReview,
      source_sha256: hash(path.join(wrappedReviewBook, '正文', '第01集.md')),
      script_sha256: hash(wrappedReviewDraft),
      candidate_sha256: hash(wrappedCandidate),
    };
    write(path.join(wrappedReviewScripts, '.第01集.review.json'), `${JSON.stringify({ REVIEW_ATTESTATION_JSON: wrappedReview }, null, 2)}\n`);
    write(path.join(wrappedReviewScripts, '.第01集.packet.json'), '{}\n');
    run([cli, 'publish', '--book', wrappedReviewBook, '--episode', '1']);
    if (!fs.existsSync(path.join(wrappedReviewScripts, '第01集.md'))
      || !fs.readFileSync(path.join(wrappedReviewScripts, '00_剧本运行日志.md'), 'utf8').includes('REVIEW_NORMALIZED')) {
      throw new Error('script外层REVIEW_ATTESTATION_JSON未自动规范化发布');
    }

    const recoverBook = path.join(root, '恢复草稿测试书');
    const recoverScripts = path.join(recoverBook, '剧本');
    write(path.join(recoverBook, '正文', '第01集.md'), '恢复源文。\n');
    write(path.join(recoverScripts, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：待写\n');
    write(path.join(recoverScripts, '00_剧本状态.md'), '# 剧本状态\n');
    write(path.join(recoverScripts, '第01集.md'), `# 第01集：未锁正式稿\n\n${scenes}`);
    const recoverStatus = run([cli, 'doctor', '--book', recoverBook], 1);
    if (!recoverStatus.stdout.includes('UNPUBLISHED_FORMAL_FILE')) throw new Error('doctor未识别缺manifest正式稿');
    run([cli, 'recover-draft', '--book', recoverBook, '--episode', '1']);
    if (!fs.existsSync(path.join(recoverScripts, '.第01集.draft.md'))) throw new Error('recover-draft未生成草稿');
    if (!fs.existsSync(path.join(recoverScripts, '第01集.md'))) throw new Error('recover-draft不应删除正式稿');
    if (!fs.readFileSync(path.join(recoverScripts, '00_剧本进度.txt'), 'utf8').includes('第01集：阻塞')) throw new Error('recover-draft未标记阻塞');

    const invalidReviewBook = path.join(root, '旧凭证诊断测试书');
    const invalidReviewScripts = path.join(invalidReviewBook, '剧本');
    write(path.join(invalidReviewBook, '正文', '第01集.md'), '旧凭证正文。\n');
    run([initializer, '--book', invalidReviewBook]);
    write(path.join(invalidReviewScripts, '.第01集.draft.md'), `# 第01集：旧凭证诊断\n\n${scenes}`);
    writeCandidate(invalidReviewScripts);
    write(path.join(invalidReviewScripts, '.第01集.review.json'), `${JSON.stringify({
      schema_version: 1,
      episode: 1,
      verdict: 'PASS',
      issues: [],
      draft_sha256: hash(path.join(invalidReviewScripts, '.第01集.draft.md')),
      scene_count_decision: sceneCountDecision(4),
    }, null, 2)}\n`);
    const invalidReviewDoctor = run([cli, 'doctor', '--book', invalidReviewBook]);
    if (!invalidReviewDoctor.stdout.includes('CHECKER_REVIEW_JSON_INVALID')) throw new Error('doctor未识别旧格式review凭证');
    if (!invalidReviewDoctor.stdout.includes('draft_sha256') || !invalidReviewDoctor.stdout.includes('重新调用Checker')) throw new Error('doctor未明确提示旧review作废和重新Checker');
    const expiredReviewWrite = run([cli, 'write', '--book', invalidReviewBook, '--episode', '1']);
    if (!expiredReviewWrite.stdout.includes('CHECKER_REVIEW_EXPIRED')) throw new Error('write未提示旧review自动过期');
    if (fs.existsSync(path.join(invalidReviewScripts, '.第01集.review.json'))) throw new Error('write未归档过期review');
    write(path.join(invalidReviewScripts, '.第01集.review.json'), `${JSON.stringify({
      schema_version: 1,
      episode: 1,
      verdict: 'PASS',
      issues: [],
      script_sha256: '0'.repeat(64),
      source_sha256: hash(path.join(invalidReviewBook, '正文', '第01集.md')),
      spec_sha256: hash(path.join(root, '剧本规范.md')),
      checker_rules_sha256: hash(path.join(root, '.claude', 'agents', 'script-checker.md')),
      candidate_sha256: hash(path.join(invalidReviewScripts, '.第01集.candidates.md')),
      warnings: [],
      scene_count_decision: sceneCountDecision(4),
      semantic_state: {
        确认事实: '旧凭证测试',
        '人物/道具变化': '无',
        结尾状态: '旧review应过期',
        下一集约束: '无',
      },
    }, null, 2)}\n`);
    const expiredReviewPublish = run([cli, 'publish', '--book', invalidReviewBook, '--episode', '1'], 1);
    if (!expiredReviewPublish.stderr.includes('CHECKER_REVIEW_STALE') || !expiredReviewPublish.stderr.includes('resume-check')) throw new Error('publish未明确归档过期review并提示统一恢复入口');
    if (fs.existsSync(path.join(invalidReviewScripts, '.第01集.review.json'))) throw new Error('publish未归档过期review');
    const expiredReviewResume = run([cli, 'resume-check', '--book', invalidReviewBook, '--episode', '1']);
    if (!expiredReviewResume.stdout.includes('PASS 第01集草稿已通过确定性内容校验')
      || !fs.existsSync(path.join(invalidReviewScripts, '.第01集.packet.json'))) {
      throw new Error('resume-check未从publish产生的过期review阻塞恢复Checker流程');
    }

    const publishBook = path.join(root, '发布测试书');
    const publishScripts = path.join(publishBook, '剧本');
    const publishDraft = path.join(publishScripts, '.第01集.draft.md');
    const publishReview = path.join(publishScripts, '.第01集.review.json');
    write(path.join(publishBook, '正文', '第01集.md'), '发布源文。\n');
    write(path.join(publishScripts, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：待写\n');
    write(path.join(publishScripts, '00_剧本状态.md'), '# 剧本状态\n');
    const warningScenes = scenes.replace('@甲：“第1场完成。”', '@甲：“等等……”');
    write(publishDraft, `# 第01集：发布测试\n\n${warningScenes}`);
    const publishCandidate = writeCandidate(publishScripts);
    const warningCheck = JSON.parse(run([validator, '--content-only', '--json', publishDraft]).stdout);
    const warning = warningCheck.reports.find((item) => item.level === 'WARNING');
    if (!warning) throw new Error('发布测试未生成预期警告');
    run([cli, 'write', '--book', publishBook, '--episode', '1']);
    const publishPacket = JSON.parse(fs.readFileSync(path.join(publishScripts, '.第01集.packet.json'), 'utf8'));
    const expectedWarningIds = warningCheck.reports.filter((item) => item.level === 'WARNING').map((item) => item.id);
    const packetWarningIds = publishPacket.current.validation?.warnings?.map((item) => item.id) || [];
    if (publishPacket.current.validation?.draft_sha256 !== hash(publishDraft)
      || publishPacket.current.validation?.warning_count !== expectedWarningIds.length
      || expectedWarningIds.some((id) => !packetWarningIds.includes(id))) {
      throw new Error('剧本packet未保存与当前草稿SHA绑定的完整warning快照');
    }
    const review = {
      schema_version: 1,
      episode: 1,
      verdict: 'PASS',
      source_sha256: hash(path.join(publishBook, '正文', '第01集.md')),
      script_sha256: '0'.repeat(64),
      spec_sha256: hash(path.join(root, '剧本规范.md')),
      checker_rules_sha256: hash(path.join(root, '.claude', 'agents', 'script-checker.md')),
      candidate_sha256: hash(publishCandidate),
      issues: [],
      warnings: [],
      scene_count_decision: sceneCountDecision(4),
      semantic_state: {
        确认事实: '发布源文已改编',
        '人物/道具变化': '无',
        结尾状态: '甲停下动作',
        下一集约束: '承接停顿后的反应',
      },
    };
    write(publishReview, `${JSON.stringify(review, null, 2)}\n`);
    const staleReviewPublish = run([publisher, '--directory', publishScripts, '--episode', '1', '--review', publishReview], 1);
    if (!staleReviewPublish.stderr.includes('CHECKER_REVIEW_STALE') || !staleReviewPublish.stderr.includes('重新提交Checker')) {
      throw new Error('发布器未明确提示旧review失效和重新Checker');
    }
    if (!fs.existsSync(publishDraft) || fs.existsSync(path.join(publishScripts, '第01集.md'))) throw new Error('错误凭证破坏了发布事务');
    review.script_sha256 = hash(publishDraft);
    write(publishReview, `${JSON.stringify(review, null, 2)}\n`);
    run([publisher, '--directory', publishScripts, '--episode', '1', '--review', publishReview], 1);
    if (!fs.existsSync(publishDraft)) throw new Error('未审查警告时草稿被错误清理');
    review.warnings = [{ id: warning.id, decision: 'ACCEPT', reason: '该省略号是本场完整悬念，下一场不续接半句' }];
    write(publishReview, `${JSON.stringify(review, null, 2)}\n`);
    write(path.join(publishBook, '追踪', '改编状态.md'), '测试：存在改编状态但默认不作为剧本发布门禁。\n');
    write(path.join(root, '.claude', 'skills', 'story-adapt', 'scripts', 'validate-adaptation.js'), '#!/usr/bin/env node\nprocess.exit(1);\n');
    run([publisher, '--directory', publishScripts, '--episode', '1', '--review', publishReview], 1, { STORY_SCRIPT_REQUIRE_ADAPTATION_GATE: '1' });
    if (!fs.existsSync(publishDraft) || fs.existsSync(path.join(publishScripts, '第01集.md'))) throw new Error('显式story-adapt校验失败时不应发布正式剧本');
    run([publisher, '--directory', publishScripts, '--episode', '1', '--review', publishReview]);
    if (fs.existsSync(publishDraft) || fs.existsSync(publishReview) || !fs.existsSync(path.join(publishScripts, '第01集.md'))) throw new Error('原子发布未完成临时文件收敛');
    run([validator, '--all', publishScripts]);

    const overPreferredPublishBook = path.join(root, '超推荐场数发布测试书');
    const overPreferredPublishScripts = path.join(overPreferredPublishBook, '剧本');
    const overPreferredPublishDraft = path.join(overPreferredPublishScripts, '.第01集.draft.md');
    const overPreferredPublishReview = path.join(overPreferredPublishScripts, '.第01集.review.json');
    write(path.join(overPreferredPublishBook, '正文', '第01集.md'), '超推荐场数源文。\n');
    write(path.join(overPreferredPublishScripts, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：待写\n');
    write(path.join(overPreferredPublishScripts, '00_剧本状态.md'), '# 剧本状态\n');
    write(overPreferredPublishDraft, `# 第01集：超推荐场数发布\n\n${sevenScenes}`);
    const overPreferredPublishCandidate = writeCandidate(overPreferredPublishScripts, 1, 7);
    const overPreferredPublishWarnings = JSON.parse(run([validator, '--content-only', '--json', overPreferredPublishDraft]).stdout).reports.filter((item) => item.level === 'WARNING');
    if (!overPreferredPublishWarnings.some((item) => item.code === 'SCENE_COUNT_OVER_PREFERRED')) throw new Error('7场发布测试缺少超推荐区间警告');
    write(overPreferredPublishReview, `${JSON.stringify({
      schema_version: 1,
      episode: 1,
      verdict: 'PASS',
      source_sha256: hash(path.join(overPreferredPublishBook, '正文', '第01集.md')),
      script_sha256: hash(overPreferredPublishDraft),
      spec_sha256: hash(path.join(root, '剧本规范.md')),
      checker_rules_sha256: hash(path.join(root, '.claude', 'agents', 'script-checker.md')),
      candidate_sha256: hash(overPreferredPublishCandidate),
      issues: [],
      warnings: overPreferredPublishWarnings.map((warningItem) => ({
        id: warningItem.id,
        decision: 'ACCEPT',
        reason: '候选切场表证明更少场数会切断独立事件链，当前场数是最少可执行方案',
      })),
      scene_count_decision: sceneCountDecision(7),
      semantic_state: {
        确认事实: '超推荐场数源文已按七个独立事件链改编',
        '人物/道具变化': '无',
        结尾状态: '甲完成第七个事件链',
        下一集约束: '无',
      },
    }, null, 2)}\n`);
    run([publisher, '--directory', overPreferredPublishScripts, '--episode', '1', '--review', overPreferredPublishReview]);
    if (!fs.existsSync(path.join(overPreferredPublishScripts, '第01集.md'))) throw new Error('7场软限制发布未生成正式剧本');
    const overPreferredManifest = JSON.parse(fs.readFileSync(path.join(overPreferredPublishScripts, '.第01集.manifest.json'), 'utf8'));
    if (overPreferredManifest.scene_count_decision.selected !== 7 || overPreferredManifest.scene_count_decision.options.length !== 4) throw new Error('7场发布manifest未保存完整切分决策');
    run([cli, 'prepare', '--book', overPreferredPublishBook, '--episode', '1']);
    const overPreferredPacket = JSON.parse(fs.readFileSync(path.join(overPreferredPublishScripts, '.第01集.packet.json'), 'utf8'));
    if (overPreferredPacket.current.accepted_scene_split?.status !== 'CHECKER_ACCEPTED'
      || overPreferredPacket.current.accepted_scene_split?.decision?.selected !== 7) {
      throw new Error('后续剧本任务包未携带已发布并由Checker采纳的切分锁');
    }
    run([validator, '--lock-only', '--episode', '1', overPreferredPublishScripts]);

    const publishFormal = path.join(publishScripts, '第01集.md');
    const firstFormalText = fs.readFileSync(publishFormal, 'utf8');
    const replaceScript = `# 第01集：发布测试重写\n\n${scenes.replace('甲完成动作1。', '甲完成重写动作1。')}`;
    write(publishDraft, replaceScript);
    const replaceReview = {
      schema_version: 1,
      episode: 1,
      verdict: 'PASS',
      source_sha256: hash(path.join(publishBook, '正文', '第01集.md')),
      script_sha256: hash(publishDraft),
      spec_sha256: hash(path.join(root, '剧本规范.md')),
      checker_rules_sha256: hash(path.join(root, '.claude', 'agents', 'script-checker.md')),
      candidate_sha256: hash(publishCandidate),
      issues: [],
      warnings: [],
      scene_count_decision: sceneCountDecision(4),
      semantic_state: {
        确认事实: '发布源文已重新改编',
        '人物/道具变化': '无',
        结尾状态: '甲完成重写动作',
        下一集约束: '无',
      },
    };
    write(publishReview, `${JSON.stringify(replaceReview, null, 2)}\n`);
    run([publisher, '--directory', publishScripts, '--episode', '1', '--review', publishReview], 1);
    if (fs.readFileSync(publishFormal, 'utf8') !== firstFormalText) throw new Error('无--replace时错误覆盖正式剧本');
    run([publisher, '--directory', publishScripts, '--episode', '1', '--review', publishReview, '--replace']);
    if (!fs.readFileSync(publishFormal, 'utf8').includes('甲完成重写动作1。')) throw new Error('--replace未覆盖正式剧本');
    if (!fs.existsSync(path.join(publishScripts, '.history', '第01集')) || fs.readdirSync(path.join(publishScripts, '.history', '第01集')).filter((name) => name.startsWith('正式-')).length < 1) {
      throw new Error('--replace未备份旧正式剧本');
    }

    const skipProtectedText = fs.readFileSync(publishFormal, 'utf8');
    write(publishDraft, `# 第01集：跳过保护\n\n${scenes.replace('甲完成动作1。', '甲被错误覆盖。')}`);
    replaceReview.script_sha256 = hash(publishDraft);
    replaceReview.semantic_state.结尾状态 = '不应写入';
    write(publishReview, `${JSON.stringify(replaceReview, null, 2)}\n`);
    write(path.join(publishScripts, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：跳过\n');
    const skippedReplace = run([publisher, '--directory', publishScripts, '--episode', '1', '--review', publishReview, '--replace'], 1);
    if (!skippedReplace.stderr.includes('已标记跳过') || fs.readFileSync(publishFormal, 'utf8') !== skipProtectedText) throw new Error('跳过状态被--replace错误覆盖');
    run([cli, 'unskip', '--book', publishBook, '--episode', '1']);

    run([cli, 'plan', '--book', publishBook, '--from', '1', '--to', '1', '--batch-size', '1', '--replace']);
    const rewriteNext = run([cli, 'next-batch', '--book', publishBook]);
    if (!rewriteNext.stdout.includes('BATCH 第01-01集') || !rewriteNext.stdout.includes('NEXT 第01集')) throw new Error('重写计划未把已完成集纳入队列');
    write(publishDraft, `# 第01集：计划重写\n\n${scenes.replace('甲完成动作1。', '甲完成计划重写。')}`);
    replaceReview.script_sha256 = hash(publishDraft);
    replaceReview.semantic_state.结尾状态 = '计划重写完成';
    run([cli, 'write', '--book', publishBook, '--episode', '1']);
    const rewritePacket = path.join(publishScripts, '.第01集.packet.json');
    if (fs.existsSync(rewritePacket)) replaceReview.review_request_sha256 = JSON.parse(fs.readFileSync(rewritePacket, 'utf8')).review_request?.request_sha256;
    write(publishReview, `${JSON.stringify(replaceReview, null, 2)}\n`);
    run([cli, 'publish', '--book', publishBook, '--episode', '1']);
    if (fs.existsSync(path.join(publishScripts, '00_剧本批量调度.json'))) throw new Error('重写计划完成后未自动清理批量调度');
    const cumulativeSummary = fs.readFileSync(path.join(publishScripts, '00_剧本完成总结.md'), 'utf8');
    if (!cumulativeSummary.includes('### 第01集：计划重写') || (cumulativeSummary.match(/### 第01集：/gu) || []).length !== 1) {
      throw new Error('累计完成总结未原位更新重写集');
    }
    write(path.join(publishScripts, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：阻塞\n');
    write(publishDraft, `# 第01集：误留草稿\n\n${scenes.replace('甲完成动作1。', '甲是误留草稿。')}`);
    const stalePacket = path.join(publishScripts, '.第01集.packet.json');
    write(stalePacket, '{}\n');
    const reconcileDryRun = run([cli, 'reconcile-locks', '--book', publishBook]);
    if (!reconcileDryRun.stdout.includes('DRY-RUN 第01集') || !fs.existsSync(publishDraft) || !fs.existsSync(stalePacket)) {
      throw new Error('reconcile-locks dry-run输出或保护行为不正确');
    }
    run([cli, 'reconcile-locks', '--book', publishBook, '--apply']);
    if (!fs.readFileSync(path.join(publishScripts, '00_剧本进度.txt'), 'utf8').includes('第01集：已完成')) throw new Error('reconcile-locks未恢复已完成进度');
    if (fs.existsSync(publishDraft) || fs.existsSync(stalePacket)) throw new Error('reconcile-locks未清理锁定集临时文件');
    if (!fs.existsSync(path.join(publishScripts, '.history', '第01集'))) throw new Error('reconcile-locks未归档误留草稿');
    run([validator, '--lock-only', '--episode', '1', publishScripts]);

    const completedCheckerOutput = path.join(publishScripts, '.第01集.checker.txt');
    write(completedCheckerOutput, '已发布集的Checker临时输出\n');
    run([cli, 'cleanup', '--book', publishBook, '--scope', 'batch']);
    if (!fs.existsSync(completedCheckerOutput)) throw new Error('cleanup dry-run错误删除Checker临时输出');
    run([cli, 'cleanup', '--book', publishBook, '--scope', 'batch', '--apply']);
    if (fs.existsSync(completedCheckerOutput)) throw new Error('cleanup未清理已锁定集的Checker临时输出');

    const repairBook = path.join(root, 'script-repair-adoption');
    const repairScripts = path.join(repairBook, '剧本');
    const repairSource = path.join(repairBook, '正文', '第01集.md');
    const repairFormal = path.join(repairScripts, '第01集.md');
    const repairDraft = path.join(repairScripts, '.第01集.draft.md');
    const repairReview = path.join(repairScripts, '.第01集.review.json');
    write(repairSource, '修复接管测试正文\n');
    run([initializer, '--book', repairBook]);
    write(repairFormal, `# 第01集：正式稿\n\n${scenes}`);
    write(repairDraft, `# 第01集：修复稿\n\n${scenes.replace('第1场完成。', '第1场修复完成。')}`);
    write(repairReview, `${JSON.stringify({ schema_version: 1, episode: 1, verdict: 'PASS', script_sha256: hash(repairFormal) }, null, 2)}\n`);
    write(path.join(repairScripts, '.第01集.packet.json'), '{}\n');
    writeCandidate(repairScripts);
    const adoptionDryRun = run([cli, 'adopt-repair', '--book', repairBook, '--from', '1', '--to', '1']);
    if (!adoptionDryRun.stdout.includes('CHECKER_PENDING')) throw new Error('script adopt-repair dry-run未识别修复草稿');
    run([cli, 'adopt-repair', '--book', repairBook, '--from', '1', '--to', '1', '--apply']);
    const adoptionPlan = JSON.parse(fs.readFileSync(path.join(repairScripts, '00_剧本修复计划.json'), 'utf8'));
    if (adoptionPlan.episodes[0].status !== 'CHECKER_PENDING'
      || !fs.existsSync(repairDraft)
      || fs.existsSync(repairReview)
      || !fs.existsSync(path.join(repairScripts, '.history', '第01集'))) {
      throw new Error('script修复接管未保留草稿或归档旧凭证');
    }
    writeCandidate(repairScripts);
    const adoptionWrite = run([cli, 'write', '--book', repairBook, '--episode', '1', '--repair']);
    if (!adoptionWrite.stdout.includes('PASS') || !fs.existsSync(repairDraft)) throw new Error('script write --repair未继续使用活动草稿');
    write(repairDraft, fs.readFileSync(repairDraft, 'utf8').replace('第1场修复完成。', '第1场再次修复完成。'));
    const revisedCandidate = writeCandidate(repairScripts);
    const revisedCandidateText = fs.readFileSync(revisedCandidate, 'utf8');
    const revisedRepairWrite = run([cli, 'write', '--book', repairBook, '--episode', '1', '--repair']);
    if (!revisedRepairWrite.stdout.includes('PASS') || !fs.existsSync(revisedCandidate)
      || fs.readFileSync(revisedCandidate, 'utf8') !== revisedCandidateText) {
      throw new Error('活动修复草稿变化时错误归档了待Checker核对的新候选切场表');
    }

    const sequenceBook = path.join(root, 'script-repair-sequence');
    const sequenceScripts = path.join(sequenceBook, '剧本');
    for (const episode of [1, 2]) {
      const label = String(episode).padStart(2, '0');
      write(path.join(sequenceBook, '正文', `第${label}集.md`), `顺序测试正文${episode}\n`);
      write(path.join(sequenceScripts, `第${label}集.md`), `# 第${label}集：正式稿\n\n${scenes}`);
      write(path.join(sequenceScripts, `.第${label}集.draft.md`), `# 第${label}集：修复稿\n\n${scenes.replace('第1场完成。', `第${episode}集修复完成。`)}`);
    }
    run([initializer, '--book', sequenceBook]);
    run([cli, 'adopt-repair', '--book', sequenceBook, '--from', '1', '--to', '2', '--apply']);
    const blockedLaterPublish = run([cli, 'publish', '--book', sequenceBook, '--episode', '2', '--replace'], 1);
    if (!blockedLaterPublish.stderr.includes('REPAIR_PUBLISH_SEQUENCE')) throw new Error('script修复发布未阻止后集抢先发布');
    write(path.join(sequenceScripts, '.story-publish.lock'), `999999\n${new Date(Date.now() - 20 * 60 * 1000).toISOString()}\n`);
    const directBlockedLaterPublish = run([publisher, '--directory', sequenceScripts, '--episode', '2', '--review', path.join(sequenceScripts, '.第02集.review.json'), '--replace'], 1);
    if (!directBlockedLaterPublish.stderr.includes('REPAIR_PUBLISH_SEQUENCE')
      || !directBlockedLaterPublish.stderr.includes('已回收过期发布锁')) throw new Error('script底层发布器未阻止修复后集抢先发布或恢复过期锁');
    const sequenceDraft1 = path.join(sequenceScripts, '.第01集.draft.md');
    const sequenceCandidate1 = writeCandidate(sequenceScripts, 1);
    const sequenceReview1 = {
      ...replaceReview,
      source_sha256: hash(path.join(sequenceBook, '正文', '第01集.md')),
      script_sha256: hash(sequenceDraft1),
      candidate_sha256: hash(sequenceCandidate1),
      warnings: [],
      semantic_state: { ...replaceReview.semantic_state },
      scene_count_decision: sceneCountDecision(4),
    };
    const sequenceReviewFile1 = path.join(sequenceScripts, '.第01集.review.json');
    write(sequenceReviewFile1, `${JSON.stringify(sequenceReview1, null, 2)}\n`);
    run([publisher, '--directory', sequenceScripts, '--episode', '1', '--review', sequenceReviewFile1, '--replace']);
    write(path.join(sequenceScripts, '.第01集.packet.json'), '{}\n');
    const reconcileRepairDryRun = run([cli, 'repair-reconcile', '--book', sequenceBook]);
    if (!reconcileRepairDryRun.stdout.includes('DRY-RUN 第01集')) throw new Error('script修复发布中断后未识别可对账状态');
    run([cli, 'repair-reconcile', '--book', sequenceBook, '--apply']);
    const reconciledSequencePlan = JSON.parse(fs.readFileSync(path.join(sequenceScripts, '00_剧本修复计划.json'), 'utf8'));
    if (reconciledSequencePlan.episodes.find((item) => item.episode === 1)?.status !== 'PUBLISHED'
      || fs.existsSync(path.join(sequenceScripts, '.第01集.packet.json'))) {
      throw new Error('script修复发布对账未补记PUBLISHED或清理临时文件');
    }

    const skippedAdoptionBook = path.join(root, 'script-repair-skip-protected');
    const skippedAdoptionScripts = path.join(skippedAdoptionBook, '剧本');
    write(path.join(skippedAdoptionBook, '正文', '第01集.md'), '跳过保护正文\n');
    run([initializer, '--book', skippedAdoptionBook]);
    write(path.join(skippedAdoptionScripts, '第01集.md'), `# 第01集：正式稿\n\n${scenes}`);
    write(path.join(skippedAdoptionScripts, '.第01集.draft.md'), `# 第01集：修复稿\n\n${scenes}`);
    run([cli, 'skip', '--book', skippedAdoptionBook, '--episode', '1']);
    const skippedAdoption = run([cli, 'adopt-repair', '--book', skippedAdoptionBook, '--from', '1', '--to', '1', '--apply']);
    if (!skippedAdoption.stdout.includes('SKIP_PROTECTED')) throw new Error('script adopt-repair未保护跳过集');
    const skippedPlanFile = path.join(skippedAdoptionScripts, '00_剧本修复计划.json');
    if (fs.existsSync(skippedPlanFile) && JSON.parse(fs.readFileSync(skippedPlanFile, 'utf8')).episodes.some((item) => item.episode === 1 && !['PUBLISHED', 'RESTORED'].includes(item.status))) {
      throw new Error('script跳过集被错误写入活动修复计划');
    }
    const staleRepairLock = path.join(skippedAdoptionScripts, '.story-repair.lock');
    write(staleRepairLock, `999999\n${new Date(Date.now() - 20 * 60 * 1000).toISOString()}\n`);
    const staleLockRecovery = run([cli, 'repair-reconcile', '--book', skippedAdoptionBook, '--apply']);
    if (!staleLockRecovery.stderr.includes('已回收过期修复锁') || fs.existsSync(staleRepairLock)) throw new Error('script过期修复锁未自动恢复');

    const dryRunBook = path.join(root, 'script-repair-dry-run');
    write(path.join(dryRunBook, '正文', '第01集.md'), 'dry-run正文\n');
    write(path.join(dryRunBook, '剧本', '第01集.md'), `# 第01集：正式稿\n\n${scenes}`);
    write(path.join(dryRunBook, '剧本', '.第01集.draft.md'), `# 第01集：修复稿\n\n${scenes.replace('第1场完成。', 'dry-run修复完成。')}`);
    run([cli, 'adopt-repair', '--book', dryRunBook, '--from', '1', '--to', '1']);
    run([cli, 'repair-reconcile', '--book', dryRunBook]);
    if (fs.existsSync(path.join(dryRunBook, '剧本', '00_剧本进度.txt'))) throw new Error('script adopt-repair dry-run写入了初始化状态文件');

    const cleanupBook = path.join(root, '生命周期清理测试书');
    write(path.join(cleanupBook, '正文', '第01集.md'), '清理测试正文。\n');
    run([cli, 'range-plan', '--book', cleanupBook, '--from', '1', '--to', '1']);
    const cleanupScripts = path.join(cleanupBook, '剧本');
    run([cli, 'skip', '--book', cleanupBook, '--episode', '1']);
    const cleanupPacket = path.join(cleanupScripts, '.第01集.packet.json');
    write(cleanupPacket, '{}\n');
    run([cli, 'cleanup', '--book', cleanupBook, '--scope', 'batch']);
    if (!fs.existsSync(cleanupPacket)) throw new Error('cleanup dry-run错误删除packet');
    run([cli, 'cleanup', '--book', cleanupBook, '--scope', 'batch', '--apply']);
    if (fs.existsSync(cleanupPacket) || !fs.existsSync(path.join(cleanupScripts, '00_剧本批量调度.json'))) throw new Error('batch cleanup未只清理可再生成任务包');
    run([cli, 'cleanup', '--book', cleanupBook, '--scope', 'range', '--apply']);
    if (fs.existsSync(path.join(cleanupScripts, '00_剧本批量调度.json')) || fs.existsSync(path.join(cleanupScripts, '00_剧本范围规划.json'))) throw new Error('range cleanup未在全范围完成后清理规划文件');

    const summaryBook = path.join(root, '累计总结测试书');
    const summaryScripts = path.join(summaryBook, '剧本');
    write(path.join(summaryScripts, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：阻塞\n第02集：已完成\n');
    write(path.join(summaryScripts, '00_剧本运行日志.md'), '- 2026-07-01T00:00:00.000Z｜第01集｜PUBLISHED｜发布成功\n');
    write(path.join(summaryScripts, '00_剧本状态.md'), [
      '# 剧本状态', '',
      '### 第01集审核', '', '- 正文SHA256：' + 'a'.repeat(64), '- 场景数：4', '- 预计总时长：60秒', '- Checker：PASS', '- 确认事实：第一集事实', '- 人物/道具变化：第一集变化', '- 结尾状态：第一集结尾', '- 下一集约束：承接第一集', '',
      '### 第02集审核', '', '- 场景数：5', '- 预计总时长：75秒', '- Checker：PASS', '- 确认事实：第二集事实', '- 人物/道具变化：第二集变化', '- 结尾状态：第二集结尾', '- 下一集约束：承接第二集', '',
    ].join('\n'));
    for (const episode of [1, 2]) {
      const label = String(episode).padStart(2, '0');
      const formal = path.join(summaryScripts, `第${label}集.md`);
      write(formal, `# 第${label}集：累计${label}\n`);
      write(path.join(summaryScripts, `.第${label}集.manifest.json`), `${JSON.stringify({
        schema_version: 1,
        type: 'script',
        episode,
        final_sha256: hash(formal),
        published_at: `2026-07-${String(episode).padStart(2, '0')}T00:00:00.000Z`,
        status: 'locked',
      }, null, 2)}\n`);
    }
    run([summaryBuilder, '--directory', summaryScripts, '--compact-state']);
    let summaryText = fs.readFileSync(path.join(summaryScripts, '00_剧本完成总结.md'), 'utf8');
    if (!summaryText.includes('- 已完成集数：2') || !summaryText.includes('### 第01集：累计01') || !summaryText.includes('### 第02集：累计02')) throw new Error('累计总结未汇总多批已完成集');
    if (!summaryText.includes('- 切分结论：旧版未留档，需专项复审')) throw new Error('累计总结未标记旧版切分证据缺失');
    if (fs.readFileSync(path.join(summaryScripts, '00_剧本状态.md'), 'utf8').includes('正文SHA256')) throw new Error('累计状态未清理重复机器SHA字段');
    const rewrittenFormal = path.join(summaryScripts, '第01集.md');
    write(rewrittenFormal, '# 第01集：累计01重写\n');
    const rewrittenManifest = JSON.parse(fs.readFileSync(path.join(summaryScripts, '.第01集.manifest.json'), 'utf8'));
    rewrittenManifest.final_sha256 = hash(rewrittenFormal);
    write(path.join(summaryScripts, '.第01集.manifest.json'), `${JSON.stringify(rewrittenManifest, null, 2)}\n`);
    run([summaryBuilder, '--directory', summaryScripts]);
    summaryText = fs.readFileSync(path.join(summaryScripts, '00_剧本完成总结.md'), 'utf8');
    if (!summaryText.includes('### 第01集：累计01重写') || (summaryText.match(/### 第01集：/gu) || []).length !== 1) throw new Error('重写旧集后累计总结未原位更新');

    console.log('PASS 全量质量门、审查凭证、原子发布、SHA锁定、去重备份及安全清理');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main();
