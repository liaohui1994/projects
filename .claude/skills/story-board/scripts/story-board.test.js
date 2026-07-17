#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const crypto = require('crypto');

const initializer = path.join(__dirname, 'init-storyboard-project.js');
const cli = path.join(__dirname, 'story-board.js');
const validator = path.join(__dirname, 'validate-storyboard.js');
const publisher = path.join(__dirname, 'publish-storyboard.js');
const formalGuard = path.join(__dirname, 'guard-formal-artifacts.js');
const hookInstaller = path.join(__dirname, 'install-claude-hook.js');

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

function run(args, expected = 0) {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  if (result.status !== expected) throw new Error(`${args.join(' ')}\n${result.stdout}${result.stderr}`);
  return result;
}

function runGuard(input, expected) {
  const result = spawnSync(process.execPath, [formalGuard], { encoding: 'utf8', input: JSON.stringify(input) });
  if (result.status !== expected) throw new Error(`formal guard expected ${expected}, got ${result.status}\n${result.stdout}${result.stderr}`);
  return result;
}

function hash(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function storyboardText(token, episode = 1, sceneCount = 4) {
  return Array.from({ length: sceneCount }, (_, index) => index + 1).map((scene) => [
    `第${episode}集场景${scene}`,
    '出场角色：@甲',
    '道具：无',
    '室内·日',
    `甲站在桌前，完成动作${scene}。${token}`,
    '风格：古风写实，UE5渲染',
    '默认人物动作和镜头运动按自然正常速度完成，动作连贯，不加速、不慢放；特殊速度另标。',
    '无字幕、画面文字、水印和BGM。',
    '镜头脚本：',
    '[0-5s] 中景/平视/固定',
    '甲站定看向前方。',
    '[5-10s] 近景/平视/固定',
    '甲抬手示意。',
    '[10-15s] 特写/平视/固定',
    '甲收回手，目光稳定。',
    '---',
    '',
  ].join('\n')).join('');
}

function scriptText(episode = 1, sceneCount = 4) {
  return Array.from({ length: sceneCount }, (_, index) => index + 1).map((scene) => [
    `【场景${scene}】（约15秒）`,
    '',
    '地点时间：室内·日',
    '出场人物：@甲',
    '关键道具：无',
    '',
    '场景描述：',
    `甲完成剧本动作${scene}。`,
    '',
    '人物对白：',
    `@甲：“剧本第${scene}场完成。”`,
    scene < sceneCount ? '\n---\n' : '',
  ].join('\n')).join('');
}

function flexibleStoryboardText(episode, shots, environment = '窗外晨光从右侧照入，甲站在木桌前，桌上没有其他道具。') {
  const shotLines = shots.flatMap(([start, end, label], index) => [
    `[${start}-${end}s] ${label}`,
    index === shots.length - 1
      ? '甲完成当前动作并在木桌前站稳。'
      : `甲执行第${index + 1}个动作节点，动作方向和主体清楚。`,
  ]);
  return [
    `第${episode}集场景1`,
    '出场角色：@甲、@乙、@丙、@丁',
    '道具：无',
    '书房·木桌前·日',
    environment,
    '风格：国漫3D，UE5渲染，PBR材质，电影级光影，动作自然连贯。',
    '默认人物动作和镜头运动按自然正常速度完成，动作连贯，不加速、不慢放；特殊速度另标。',
    '无字幕、画面文字、水印和BGM。',
    '镜头脚本：',
    ...shotLines,
    '---',
    '',
  ].join('\n');
}

function reviewJson(draftFile, episode = 1) {
  const book = path.dirname(path.dirname(draftFile));
  const root = path.dirname(book);
  return `${JSON.stringify({
    schema_version: 1,
    episode,
    mode: 'PROSE_FALLBACK',
    verdict: 'PASS',
    source_sha256: hash(path.join(book, '正文', `第${String(episode).padStart(2, '0')}集.md`)),
    script_sha256: '',
    storyboard_sha256: hash(draftFile),
    spec_sha256: hash(path.join(root, '分镜规范.md')),
    checker_rules_sha256: hash(path.join(root, '.claude', 'agents', 'storyboard-checker.md')),
    issues: [],
    warnings: [],
    stages: {
      mapping_sha256: 'a'.repeat(64),
      visual_sha256: 'b'.repeat(64),
    },
    semantic_state: {
      视觉锚点: '甲在室内桌前',
      '人物/道具变化': '无',
      结尾镜头状态: '甲目光稳定',
      下一集约束: '承接室内状态',
    },
  }, null, 2)}\n`;
}

function stageReviewJson(draftFile, episode, stage, mode = 'PROSE_FALLBACK') {
  const book = path.dirname(path.dirname(draftFile));
  const root = path.dirname(book);
  return JSON.stringify({
    schema_version: 1,
    type: 'storyboard-stage',
    stage,
    episode,
    mode,
    verdict: 'PASS',
    source_sha256: mode === 'PROSE_FALLBACK' ? hash(path.join(book, '正文', `第${String(episode).padStart(2, '0')}集.md`)) : '',
    script_sha256: '',
    storyboard_sha256: hash(draftFile),
    spec_sha256: hash(path.join(root, '分镜规范.md')),
    checker_rules_sha256: hash(path.join(root, '.claude', 'agents', 'storyboard-checker.md')),
    issues: [],
    warnings: [],
    semantic_state: {
      视觉锚点: '甲在室内桌前',
      '人物/道具变化': '无',
      结尾镜头状态: '甲目光稳定',
      下一集约束: '承接室内状态',
    },
  }, null, 2);
}

function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'story-board-test-'));
  try {
    write(path.join(root, '分镜规范.md'), '# 测试分镜规范\n');
    write(path.join(root, '剧本规范.md'), '# 测试剧本规范\n');
    write(path.join(root, '.claude', 'agents', 'storyboard-checker.md'), '测试分镜Checker\n');
    write(path.join(root, '.claude', 'agents', 'script-checker.md'), '测试剧本Checker\n');
    write(path.join(root, '.claude', 'skills', 'story-board', 'scripts', 'guard-formal-artifacts.js'), '// test guard marker\n');
    write(path.join(root, '.claude', 'settings.json'), `${JSON.stringify({
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: '保留的原Hook' }] },
        ],
      },
    }, null, 2)}\n`);
    run([hookInstaller, '--root', root]);
    run([hookInstaller, '--root', root]);
    const installedSettings = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8'));
    const installedGuards = installedSettings.hooks.PreToolUse.flatMap((entry) => entry.hooks)
      .filter((hook) => String(hook.command || '').includes('guard-formal-artifacts.js'));
    if (installedGuards.length !== 2 || !installedSettings.hooks.PreToolUse[0].hooks.some((hook) => hook.command === '保留的原Hook')) {
      throw new Error('Claude Hook安装未去重或覆盖了用户已有Hook');
    }
    if (!fs.existsSync(path.join(root, '.claude', 'hooks', 'guard-formal-artifacts.js'))) throw new Error('Claude Hook安装未生成共享门禁脚本');

    runGuard({ tool_name: 'Write', tool_input: { file_path: path.join(root, '书名', '分镜稿', '第22集.txt') } }, 2);
    runGuard({ tool_name: 'Write', tool_input: { file_path: path.join(root, '书名', '分镜稿', '.第22集.draft.txt') } }, 0);
    runGuard({ tool_name: 'Edit', tool_input: { file_path: path.join(root, '书名', '剧本', '第03集.md') } }, 2);
    runGuard({ tool_name: 'Write', tool_input: { file_path: path.join(root, '书名', '剧本', '00_剧本状态.md') } }, 2);
    runGuard({ tool_name: 'Bash', tool_input: { command: 'Set-Content -LiteralPath "书名/分镜稿/第22集.txt" -Value "x"' } }, 2);
    runGuard({ tool_name: 'Bash', tool_input: { command: 'python -c "from pathlib import Path; Path(\'书名/分镜稿/00_分镜状态.md\').write_text(\'x\')"' } }, 2);
    runGuard({ tool_name: 'Bash', tool_input: { command: 'node validate-storyboard.js "书名/分镜稿/第22集.txt"' } }, 0);

    const flexibleDir = path.join(root, '灵活镜数测试');
    const oneShot = path.join(flexibleDir, '.第01集.draft.txt');
    write(oneShot, flexibleStoryboardText(1, [[0, 15, '中景/平视/缓推']]));
    run([validator, oneShot, '--from-prose']);

    const decimalShots = path.join(flexibleDir, '.第02集.draft.txt');
    write(decimalShots, flexibleStoryboardText(2, [[0, 7.5, '中景/平视/固定'], [7.5, 15, '近景/侧面/缓推']]));
    run([validator, decimalShots, '--from-prose']);

    const sevenShots = path.join(flexibleDir, '.第03集.draft.txt');
    write(sevenShots, flexibleStoryboardText(3, [
      [0, 2, '中远景/低角度/跟拍'], [2, 4, '中景/侧面/固定'], [4, 6, '近景/平视/横移'],
      [6, 8, '中景/低角度/固定'], [8, 10, '特写/平视/固定'], [10, 12, '中景/侧面/跟拍'],
      [12, 15, '中远景/平视/缓拉'],
    ], '甲向右疾退，乙从中央追击，丙沿左侧包抄，丁从右后方封路；四人的路线和主次关系清楚。'));
    const sevenResult = run([validator, sevenShots, '--from-prose']);
    if (!sevenResult.stdout.includes('超过6镜需由Checker确认')) throw new Error('七镜场景未进入Checker必要性提示');

    const labeledSetting = path.join(flexibleDir, '.第04集.draft.txt');
    write(labeledSetting, flexibleStoryboardText(4, [[0, 15, '中景/平视/固定']], '主光源：窗外晨光\n空间结构：甲位于右侧→乙位于左侧'));
    const labeledResult = run([validator, labeledSetting, '--from-prose'], 1);
    if (!labeledResult.stdout.includes('不输出内部字段名称') || !labeledResult.stdout.includes('静态人物排列不得使用箭头')) {
      throw new Error('自然语言场景描述校验未拦截旧式字段或静态箭头');
    }

    const emotionField = path.join(flexibleDir, '.第05集.draft.txt');
    write(emotionField, flexibleStoryboardText(5, [[0, 15, '近景/平视/固定']], '窗外晨光照入。\n微表情：甲警觉地皱眉。'));
    const emotionFieldResult = run([validator, emotionField, '--from-prose'], 1);
    if (!emotionFieldResult.stdout.includes('不输出固定情绪字段')) throw new Error('未拦截正式分镜中的固定情绪字段');

    const abstractEmotion = path.join(flexibleDir, '.第06集.draft.txt');
    write(abstractEmotion, flexibleStoryboardText(6, [[0, 15, '近景/平视/固定']], '甲神情复杂，室内光线稳定。'));
    const abstractEmotionResult = run([validator, abstractEmotion, '--from-prose']);
    if (!abstractEmotionResult.stdout.includes('抽象情绪未转化')) throw new Error('未提示缺少可见表演的抽象情绪');

    const distantDetail = path.join(flexibleDir, '.第07集.draft.txt');
    write(distantDetail, flexibleStoryboardText(7, [[0, 15, '远景/平视/固定']]).replace('甲完成当前动作并在木桌前站稳。', '甲站在房间尽头，嘴角轻微收紧。'));
    const distantDetailResult = run([validator, distantDetail, '--from-prose']);
    if (!distantDetailResult.stdout.includes('远景或中远景包含细微面部变化')) throw new Error('未提示远景中的不可辨认面部细节');

    const unlockedBook = path.join(root, '未锁剧本测试书');
    const unlockedStoryboard = path.join(unlockedBook, '分镜稿', '.第01集.draft.txt');
    const unlockedScriptDir = path.join(unlockedBook, '剧本');
    write(path.join(unlockedBook, '正文', '第01集.md'), '未锁剧本对应正文。\n');
    write(path.join(unlockedScriptDir, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：已完成\n');
    write(path.join(unlockedScriptDir, '00_剧本状态.md'), '# 剧本状态\n');
    write(path.join(unlockedScriptDir, '第01集.md'), '# 第01集：未锁剧本\n');
    write(unlockedStoryboard, storyboardText('上游锁测试'));
    const unlockedResult = run([validator, unlockedStoryboard, '--script', unlockedScriptDir], 1);
    if (!unlockedResult.stdout.includes('上游剧本锁定校验失败')) throw new Error('分镜校验未阻塞缺manifest的上游剧本');

    const sevenSceneBook = path.join(root, '七场剧本分镜测试书');
    const sevenSceneScriptDir = path.join(sevenSceneBook, '剧本');
    const sevenSceneStoryboard = path.join(sevenSceneBook, '分镜稿', '.第01集.draft.txt');
    const sevenSceneSource = path.join(sevenSceneBook, '正文', '第01集.md');
    const sevenSceneScript = path.join(sevenSceneScriptDir, '第01集.md');
    write(sevenSceneSource, '七场剧本对应正文。\n');
    write(path.join(sevenSceneScriptDir, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：已完成\n');
    write(path.join(sevenSceneScriptDir, '00_剧本状态.md'), [
      '# 剧本状态', '', '## 分集审核与结尾衔接', '', '### 第01集审核', '',
      '- 场景数：7', '- 预计总时长：105秒', '- Checker：PASS', '- 确认事实：七场剧本', '- 人物/道具变化：无', '- 结尾状态：甲完成第七场', '- 下一集约束：承接甲', '',
    ].join('\n'));
    write(sevenSceneScript, `# 第01集：七场剧本\n\n${scriptText(1, 7)}`);
    write(path.join(sevenSceneScriptDir, '.第01集.manifest.json'), `${JSON.stringify({
      schema_version: 1,
      type: 'script',
      episode: 1,
      source_sha256: hash(sevenSceneSource),
      draft_sha256: hash(sevenSceneScript),
      final_sha256: hash(sevenSceneScript),
      spec_sha256: hash(path.join(root, '剧本规范.md')),
      checker_rules_sha256: hash(path.join(root, '.claude', 'agents', 'script-checker.md')),
      review_sha256: 'c'.repeat(64),
      published_at: new Date().toISOString(),
      status: 'locked',
    }, null, 2)}\n`);
    write(sevenSceneStoryboard, storyboardText('七场SCRIPT_MODE', 1, 7));
    run([validator, sevenSceneStoryboard, '--script', sevenSceneScriptDir]);

    const initBook = path.join(root, '初始化测试书');
    write(path.join(initBook, '正文', '第01集.md'), '第一集正文。\n');
    write(path.join(initBook, '正文', '第02集.md'), '第二集正文。\n');
    run([initializer, '--book', initBook]);
    const initProgress = path.join(initBook, '分镜稿', '00_分镜进度.txt');
    const initState = path.join(initBook, '分镜稿', '00_分镜状态.md');
    const initRunLog = path.join(initBook, '分镜稿', '00_分镜运行日志.md');
    if (!fs.existsSync(initProgress) || !fs.existsSync(initState) || !fs.existsSync(initRunLog)) throw new Error('初始化未创建分镜状态文件');
    if (!fs.readFileSync(initProgress, 'utf8').includes('第02集：待写')) throw new Error('初始化未按正文集数生成分镜进度');
    fs.appendFileSync(initState, '\n保留标记\n', 'utf8');
    run([initializer, '--book', initBook]);
    if (!fs.readFileSync(initState, 'utf8').includes('保留标记')) throw new Error('重复初始化覆盖了已有分镜状态');

    const book = path.join(root, '状态测试书');
    const storyboardDir = path.join(book, '分镜稿');
    write(path.join(book, '正文', '第01集.md'), '第一集正文。\n');
    write(path.join(book, '正文', '第02集.md'), '第二集正文。\n');
    write(path.join(storyboardDir, '00_分镜进度.txt'), '# 分镜进度\n\n第01集：已完成\n第02集：待写\n');
    write(path.join(storyboardDir, '00_分镜状态.md'), '# 分镜状态\n');
    write(path.join(storyboardDir, '第02集.txt'), '未完成格式\n');
    const repairDryRun = run([cli, 'repair', '--book', book]);
    if (!repairDryRun.stdout.includes('COMPLETED_WITHOUT_FORMAL') || !repairDryRun.stdout.includes('FORMAL_WITH_PENDING_STATUS')) {
      throw new Error('repair dry-run未识别分镜伪状态');
    }
    run([cli, 'repair', '--book', book, '--apply']);
    const repairedProgress = fs.readFileSync(path.join(storyboardDir, '00_分镜进度.txt'), 'utf8');
    if (!repairedProgress.includes('第01集：阻塞') || !repairedProgress.includes('第02集：阻塞')) throw new Error('repair未降级分镜伪状态');
    if (!fs.readFileSync(path.join(storyboardDir, '00_分镜运行日志.md'), 'utf8').includes('FORMAL_WITH_PENDING_STATUS')) throw new Error('repair未写分镜运行日志');

    run([cli, 'skip', '--book', book, '--episode', '2', '--reason', '测试跳过']);
    if (!fs.readFileSync(path.join(storyboardDir, '00_分镜进度.txt'), 'utf8').includes('第02集：跳过')) throw new Error('skip未更新分镜进度');
    fs.rmSync(path.join(storyboardDir, '第02集.txt'));
    run([cli, 'unskip', '--book', book, '--episode', '2']);
    if (!fs.readFileSync(path.join(storyboardDir, '00_分镜进度.txt'), 'utf8').includes('第02集：待写')) throw new Error('unskip未恢复分镜待写');
    run([cli, 'block', '--book', book, '--episode', '2', '--reason', '测试阻塞']);
    if (!fs.readFileSync(path.join(storyboardDir, '00_分镜进度.txt'), 'utf8').includes('第02集：阻塞')) throw new Error('block未更新分镜进度');

    const publishBook = path.join(root, '发布测试书');
    const publishStoryboardDir = path.join(publishBook, '分镜稿');
    write(path.join(publishBook, '正文', '第01集.md'), '第一集正文。\n');
    write(path.join(publishBook, '正文', '第02集.md'), '第二集正文。\n');
    run([cli, 'init', '--book', publishBook]);
    const draft = path.join(publishStoryboardDir, '.第01集.draft.txt');
    const review = path.join(publishStoryboardDir, '.第01集.review.json');
    const packet1 = path.join(publishStoryboardDir, '.第01集.packet.json');
    write(packet1, '{}\n');
    write(draft, storyboardText('初版'));
    write(review, `${JSON.stringify({ schema_version: 1, episode: 1, mode: 'PROSE_FALLBACK', verdict: 'PASS' })}\n`);
    run([cli, 'publish', '--book', publishBook, '--episode', '1', '--from-prose'], 1);
    if (!fs.existsSync(draft) || fs.existsSync(path.join(publishStoryboardDir, '第01集.txt'))) throw new Error('残缺PASS凭证绕过了分镜发布门禁');
    const singleStageReview = JSON.parse(reviewJson(draft));
    delete singleStageReview.stages;
    write(review, `${JSON.stringify(singleStageReview, null, 2)}\n`);
    const singleStageBlocked = run([cli, 'publish', '--book', publishBook, '--episode', '1', '--from-prose'], 1);
    if (!singleStageBlocked.stderr.includes('双阶段审查凭证缺少 stages')) throw new Error('默认分镜发布允许单Checker凭证绕过双阶段门禁');
    write(review, reviewJson(draft));
    run([cli, 'publish', '--book', publishBook, '--episode', '1', '--from-prose']);
    const formal = path.join(publishStoryboardDir, '第01集.txt');
    if (!fs.existsSync(formal) || fs.existsSync(draft) || fs.existsSync(review)) throw new Error('publish未完成首次发布收敛');
    if (!fs.existsSync(path.join(publishStoryboardDir, '.第01集.manifest.json'))) throw new Error('publish未生成分镜manifest');
    if (fs.existsSync(packet1)) throw new Error('分镜发布锁定后未自动清理packet.json');
    fs.appendFileSync(path.join(root, '分镜规范.md'), '\n规则说明升级。\n', 'utf8');
    fs.appendFileSync(path.join(root, '.claude', 'agents', 'storyboard-checker.md'), '\nChecker说明升级。\n', 'utf8');
    run([validator, formal, '--from-prose']);

    write(draft, storyboardText('二版'));
    write(review, reviewJson(draft));
    run([cli, 'publish', '--book', publishBook, '--episode', '1', '--from-prose'], 1);
    if (!fs.readFileSync(formal, 'utf8').includes('初版')) throw new Error('未加replace时错误覆盖正式分镜');
    run([cli, 'publish', '--book', publishBook, '--episode', '1', '--from-prose', '--replace']);
    if (!fs.readFileSync(formal, 'utf8').includes('二版')) throw new Error('replace未覆盖正式分镜');
    const history = path.join(publishStoryboardDir, '.history', '第01集');
    if (!fs.existsSync(history) || fs.readdirSync(history).filter((name) => name.startsWith('正式-')).length < 1) throw new Error('replace未备份旧正式分镜');

    const draft2 = path.join(publishStoryboardDir, '.第02集.draft.txt');
    const review2 = path.join(publishStoryboardDir, '.第02集.review.json');
    const checker2 = path.join(publishStoryboardDir, '.第02集.checker.txt');
    write(draft2, storyboardText('第二集', 2));
    write(review2, '{"schema_version":1,"episode":2,"verdict":"FAIL"}\n');
    write(checker2, `VERDICT: PASS\nREVIEW_ATTESTATION_JSON:\n${reviewJson(draft2, 2)}`);
    const partialStagePublish = run([cli, 'publish', '--book', publishBook, '--episode', '2', '--from-prose', '--mapping-output', checker2], 1);
    if (!partialStagePublish.stderr.includes('STAGE_OUTPUT_PAIR_REQUIRED')) throw new Error('分镜发布未拒绝单边阶段输出');
    run([cli, 'publish', '--book', publishBook, '--episode', '2', '--from-prose', '--checker-output', checker2]);
    const publishState = fs.readFileSync(path.join(publishStoryboardDir, '00_分镜状态.md'), 'utf8');
    const publishProgress = fs.readFileSync(path.join(publishStoryboardDir, '00_分镜进度.txt'), 'utf8');
    if (!publishState.includes('### 第01集审核') || !publishState.includes('### 第02集审核')) throw new Error('连续发布未追加分镜状态条目');
    if (!publishProgress.includes('第01集：已完成') || !publishProgress.includes('第02集：已完成')) throw new Error('连续发布未更新分镜进度');
    if (!fs.existsSync(path.join(publishStoryboardDir, '.第02集.manifest.json'))) throw new Error('连续发布未生成第二集manifest');
    if (fs.existsSync(review2) || !fs.readFileSync(path.join(publishStoryboardDir, '00_分镜运行日志.md'), 'utf8').includes('REVIEW_SAVED')) throw new Error('分镜checker-output未正确提取并收敛review');

    const wrappedReviewBook = path.join(root, '分镜包装凭证测试书');
    const wrappedReviewDir = path.join(wrappedReviewBook, '分镜稿');
    const wrappedReviewDraft = path.join(wrappedReviewDir, '.第01集.draft.txt');
    write(path.join(wrappedReviewBook, '正文', '第01集.md'), '分镜包装凭证正文\n');
    run([initializer, '--book', wrappedReviewBook]);
    write(wrappedReviewDraft, storyboardText('包装凭证'));
    write(path.join(wrappedReviewDir, '.第01集.review.json'), `${JSON.stringify({ REVIEW_ATTESTATION_JSON: JSON.parse(reviewJson(wrappedReviewDraft)) }, null, 2)}\n`);
    write(path.join(wrappedReviewDir, '.第01集.packet.json'), '{}\n');
    run([cli, 'publish', '--book', wrappedReviewBook, '--episode', '1', '--from-prose']);
    if (!fs.existsSync(path.join(wrappedReviewDir, '第01集.txt'))
      || !fs.readFileSync(path.join(wrappedReviewDir, '00_分镜运行日志.md'), 'utf8').includes('REVIEW_NORMALIZED')) {
      throw new Error('storyboard外层REVIEW_ATTESTATION_JSON未自动规范化发布');
    }

    const semanticCheck = run([cli, 'check', '--book', publishBook, '--episode', '2', '--from-prose'], 2);
    if (!semanticCheck.stderr.includes('CHECKER_REQUIRED')) throw new Error('分镜check未强制进入Claude Checker阶段');
    const stageDraft = path.join(publishStoryboardDir, '.第01集.draft.txt');
    const mappingOutput = path.join(publishStoryboardDir, '.第01集.mapping-checker.txt');
    const visualOutput = path.join(publishStoryboardDir, '.第01集.visual-checker.txt');
    write(stageDraft, storyboardText('计划重写'));
    write(mappingOutput, `VERDICT: PASS\nSTAGE_ATTESTATION_JSON:\n${stageReviewJson(stageDraft, 1, 'MAPPING')}`);
    write(visualOutput, `VERDICT: PASS\nSTAGE_ATTESTATION_JSON:\n${stageReviewJson(stageDraft, 1, 'VISUAL')}`);
    run([cli, 'plan', '--book', publishBook, '--from', '1', '--to', '1', '--batch-size', '1', '--from-prose', '--replace']);
    const replaceBatch = run([cli, 'next-batch', '--book', publishBook]);
    if (!replaceBatch.stdout.includes('NEXT 第01集')) throw new Error('分镜replace计划未把已完成集加入队列');
    run([cli, 'resume-publish', '--book', publishBook, '--episode', '1', '--from-prose', '--mapping-output', mappingOutput, '--visual-output', visualOutput]);
    if (fs.existsSync(mappingOutput) || fs.existsSync(visualOutput)) throw new Error('双阶段原始输出未在发布后清理');
    if (fs.existsSync(path.join(publishStoryboardDir, '00_分镜批量调度.json'))) throw new Error('分镜replace范围完成后未自动清理调度计划');
    const storyboardSummary = fs.readFileSync(path.join(publishStoryboardDir, '00_分镜完成总结.md'), 'utf8');
    if (!storyboardSummary.includes('- 已完成集数：2') || (storyboardSummary.match(/### 第01集/gu) || []).length !== 1) throw new Error('分镜累计完成总结未生成或重写重复');
    if (fs.readFileSync(path.join(publishStoryboardDir, '00_分镜状态.md'), 'utf8').includes('源剧本SHA256')) throw new Error('分镜状态仍重复保存机器SHA字段');
    const decisionBook = path.join(root, 'storyboard-decision凭证测试书');
    const decisionDir = path.join(decisionBook, '分镜稿');
    write(path.join(decisionBook, '正文', '第01集.md'), '分镜decision正文。\n');
    run([initializer, '--book', decisionBook]);
    const decisionDraft = path.join(decisionDir, '.第01集.draft.txt');
    write(decisionDraft, storyboardText('decision凭证'));
    run([cli, 'write', '--book', decisionBook, '--episode', '1', '--from-prose']);
    const decisionPacket = JSON.parse(fs.readFileSync(path.join(decisionDir, '.第01集.packet.json'), 'utf8'));
    const storyboardRequest = decisionPacket.review_request;
    const stageDecision = (stage) => ({
      schema_version: 2,
      type: 'storyboard-stage-decision',
      stage,
      episode: 1,
      mode: 'PROSE_FALLBACK',
      request_sha256: storyboardRequest.request_sha256,
      verdict: 'PASS',
      issues: [],
      warning_decisions: stage === 'VISUAL'
        ? storyboardRequest.warning_ids.map((_, index) => ({ index, decision: 'ACCEPT', reason: '测试warning已结合镜头容量和可执行性判断' }))
        : [],
      semantic_state: { 视觉锚点: '室内桌前', '人物/道具变化': '无', 结尾镜头状态: '人物停稳', 下一集约束: '承接当前位置' },
    });
    const decisionMapping = path.join(decisionDir, '.第01集.mapping-checker.txt');
    const decisionVisual = path.join(decisionDir, '.第01集.visual-checker.txt');
    write(decisionMapping, `STAGE_DECISION_JSON:\n${JSON.stringify(stageDecision('MAPPING'), null, 2)}\n`);
    write(decisionVisual, `STAGE_DECISION_JSON:\n${JSON.stringify(stageDecision('VISUAL'), null, 2)}\n`);
    run([cli, 'publish', '--book', decisionBook, '--episode', '1', '--from-prose', '--mapping-output', decisionMapping, '--visual-output', decisionVisual]);
    if (!fs.existsSync(path.join(decisionDir, '第01集.txt')) || fs.existsSync(path.join(decisionDir, '.第01集.review.json'))) {
      throw new Error('storyboard review_request stage decision未能合并并发布正式分镜');
    }

    write(stageDraft, storyboardText('再次重写'));
    write(mappingOutput, `VERDICT: PASS\nSTAGE_ATTESTATION_JSON:\n${stageReviewJson(stageDraft, 1, 'MAPPING')}`);
    write(visualOutput, `VERDICT: PASS\nSTAGE_ATTESTATION_JSON:\n${stageReviewJson(stageDraft, 1, 'VISUAL')}`);
    run([cli, 'publish', '--book', publishBook, '--episode', '1', '--from-prose', '--replace', '--mapping-output', mappingOutput, '--visual-output', visualOutput]);
    if (fs.readdirSync(path.join(publishStoryboardDir, '.history', '第01集')).filter((name) => name.startsWith('正式-')).length !== 1) throw new Error('分镜成功重写后旧正式稿未收敛为1份');
    run([cli, 'skip', '--book', publishBook, '--episode', '1', '--reason', '测试取消跳过']);
    run([cli, 'unskip', '--book', publishBook, '--episode', '1']);
    if (!fs.readFileSync(path.join(publishStoryboardDir, '00_分镜进度.txt'), 'utf8').includes('第01集：已完成')) throw new Error('有效锁定分镜取消跳过后未恢复已完成');
    write(path.join(publishBook, '正文', '第02集.md'), '第二集正文已经变化。\n');
    run([validator, path.join(publishStoryboardDir, '第02集.txt'), '--from-prose'], 1);
    write(path.join(publishBook, '正文', '第02集.md'), '第二集正文。\n');

    const missingPreviousBook = path.join(root, '缺上一集状态测试书');
    const missingPreviousDir = path.join(missingPreviousBook, '分镜稿');
    write(path.join(missingPreviousBook, '正文', '第02集.md'), '仅有第二集正文。\n');
    run([cli, 'init', '--book', missingPreviousBook]);
    const missingPreviousDraft = path.join(missingPreviousDir, '.第02集.draft.txt');
    const missingPreviousReview = path.join(missingPreviousDir, '.第02集.review.json');
    write(missingPreviousDraft, storyboardText('缺上一集', 2));
    write(missingPreviousReview, reviewJson(missingPreviousDraft, 2));
    const missingPreviousResult = run([cli, 'publish', '--book', missingPreviousBook, '--episode', '2', '--from-prose'], 1);
    if (!missingPreviousResult.stderr.includes('PREVIOUS_EPISODE_STATE_MISSING')) throw new Error('分镜发布未阻塞缺失的上一集状态');

    const writeBook = path.join(root, '写作入口测试书');
    const writeDir = path.join(writeBook, '分镜稿');
    write(path.join(writeBook, '正文', '第01集.md'), '第一集正文。\n');
    run([cli, 'init', '--book', writeBook]);
    const writeReady = run([cli, 'write', '--book', writeBook, '--episode', '1', '--from-prose']);
    if (!writeReady.stdout.includes('READY 第01集') || !fs.existsSync(path.join(writeDir, '.第01集.packet.json'))) throw new Error('write未生成分镜任务包');
    if (fs.existsSync(path.join(writeDir, '第01集.txt'))) throw new Error('write不应生成正式分镜');
    write(path.join(writeDir, '.第01集.draft.txt'), storyboardText('草稿'));
    run([cli, 'write', '--book', writeBook, '--episode', '1', '--from-prose']);
    const refreshedPacket = JSON.parse(fs.readFileSync(path.join(writeDir, '.第01集.packet.json'), 'utf8'));
    if (refreshedPacket.current.draft_sha256 !== hash(path.join(writeDir, '.第01集.draft.txt'))
      || !refreshedPacket.current.validation
      || refreshedPacket.current.validation.draft_sha256 !== refreshedPacket.current.draft_sha256) {
      throw new Error('write通过后未刷新当前草稿SHA和确定性校验快照');
    }
    if (!fs.readFileSync(path.join(writeDir, '00_分镜运行日志.md'), 'utf8').includes('DRAFT_READY')) throw new Error('write未记录草稿就绪');
    const staleWriteReview = path.join(writeDir, '.第01集.review.json');
    write(staleWriteReview, reviewJson(path.join(writeDir, '.第01集.draft.txt')));
    write(path.join(writeDir, '.第01集.draft.txt'), storyboardText('审核后修改草稿'));
    const staleWriteResult = run([cli, 'write', '--book', writeBook, '--episode', '1', '--from-prose']);
    if (!staleWriteResult.stdout.includes('STORYBOARD_REVIEW_EXPIRED') || fs.existsSync(staleWriteReview)) {
      throw new Error('分镜write未自动归档与当前草稿不匹配的旧review');
    }
    write(staleWriteReview, reviewJson(path.join(writeDir, '.第01集.draft.txt')));
    write(path.join(writeDir, '.第01集.draft.txt'), storyboardText('publish直接发现旧review'));
    const stalePublishResult = run([cli, 'publish', '--book', writeBook, '--episode', '1', '--from-prose'], 1);
    if (!stalePublishResult.stderr.includes('STORYBOARD_REVIEW_STALE') || !stalePublishResult.stderr.includes('resume-check') || !stalePublishResult.stderr.includes('MAPPING/VISUAL')) {
      throw new Error('分镜publish未明确归档过期review并提示重跑双阶段Checker');
    }
    if (fs.existsSync(staleWriteReview)) throw new Error('分镜publish未归档过期review');
    const stalePublishResume = run([cli, 'resume-check', '--book', writeBook, '--episode', '1', '--from-prose']);
    if (!stalePublishResume.stdout.includes('MAPPING') || !stalePublishResume.stdout.includes('VISUAL')) {
      throw new Error('分镜resume-check未从publish产生的过期review阻塞恢复双阶段流程');
    }
    write(staleWriteReview, reviewJson(path.join(writeDir, '.第01集.draft.txt')));
    write(path.join(writeDir, '.第01集.draft.txt'), storyboardText('恢复审核前再次修改'));
    run([cli, 'block', '--book', writeBook, '--episode', '1', '--reason', '测试过期review恢复']);
    const staleResumeResult = run([cli, 'resume-check', '--book', writeBook, '--episode', '1', '--from-prose', '--reason', '测试过期review恢复']);
    if (!staleResumeResult.stdout.includes('STORYBOARD_REVIEW_EXPIRED') || !staleResumeResult.stdout.includes('MAPPING') || fs.existsSync(staleWriteReview)) {
      throw new Error('分镜resume-check错误复用了过期最终review');
    }
    fs.writeFileSync(path.join(writeDir, '00_分镜进度.txt'), fs.readFileSync(path.join(writeDir, '00_分镜进度.txt'), 'utf8').replace('第01集：阻塞', '第01集：待写'), 'utf8');
    fs.rmSync(path.join(writeDir, '.第01集.draft.txt'));
    write(path.join(writeDir, '第01集.txt'), storyboardText('未发布正式'));
    run([cli, 'write', '--book', writeBook, '--episode', '1', '--from-prose'], 1);
    if (!fs.readFileSync(path.join(writeDir, '00_分镜进度.txt'), 'utf8').includes('第01集：阻塞')) throw new Error('write未阻塞缺manifest正式分镜');

    write(draft, storyboardText('三版'));
    write(review, reviewJson(draft));
    run([cli, 'skip', '--book', publishBook, '--episode', '1', '--reason', '测试跳过保护']);
    run([cli, 'publish', '--book', publishBook, '--episode', '1', '--from-prose', '--replace'], 1);
    if (!fs.readFileSync(formal, 'utf8').includes('再次重写')) throw new Error('跳过状态下错误覆盖正式分镜');

    const recoverBook = path.join(root, '恢复分镜测试书');
    const recoverDir = path.join(recoverBook, '分镜稿');
    write(path.join(recoverBook, '正文', '第01集.md'), '恢复正文。\n');
    write(path.join(recoverDir, '00_分镜进度.txt'), '# 分镜进度\n\n第01集：待写\n');
    write(path.join(recoverDir, '00_分镜状态.md'), '# 分镜状态\n');
    write(path.join(recoverDir, '第01集.txt'), storyboardText('未锁'));
    const recoverDoctor = run([cli, 'doctor', '--book', recoverBook], 1);
    if (!recoverDoctor.stdout.includes('UNPUBLISHED_FORMAL_FILE')) throw new Error('doctor未识别未锁正式分镜');
    run([cli, 'recover-draft', '--book', recoverBook, '--episode', '1']);
    if (!fs.existsSync(path.join(recoverDir, '.第01集.draft.txt'))) throw new Error('recover-draft未恢复分镜草稿');
    if (!fs.existsSync(path.join(recoverDir, '第01集.txt'))) throw new Error('recover-draft不应删除正式分镜');

    const batchBook = path.join(root, '批量规划测试书');
    for (let episode = 1; episode <= 5; episode += 1) {
      write(path.join(batchBook, '正文', `第${String(episode).padStart(2, '0')}集.md`), `第${episode}集正文。众人接过令牌，法术爆开。\n`);
    }
    const batchScriptDir = path.join(batchBook, '剧本');
    const batchScript = path.join(batchScriptDir, '第01集.md');
    const batchSource = path.join(batchBook, '正文', '第01集.md');
    write(path.join(batchScriptDir, '00_剧本进度.txt'), '# 剧本进度\n\n第01集：已完成\n');
    write(path.join(batchScriptDir, '00_剧本状态.md'), [
      '# 剧本状态', '', '## 分集审核与结尾衔接', '', '### 第01集审核', '',
      '- 场景数：4', '- 预计总时长：60秒', '- Checker：PASS', '- 确认事实：测试剧本', '- 人物/道具变化：无', '- 结尾状态：甲完成动作', '- 下一集约束：承接甲', '',
    ].join('\n'));
    write(batchScript, `# 第01集：测试剧本\n\n${scriptText(1)}`);
    write(path.join(batchScriptDir, '.第01集.manifest.json'), `${JSON.stringify({
      schema_version: 1,
      type: 'script',
      episode: 1,
      source_sha256: hash(batchSource),
      draft_sha256: hash(batchScript),
      final_sha256: hash(batchScript),
      spec_sha256: hash(path.join(root, '剧本规范.md')),
      checker_rules_sha256: hash(path.join(root, '.claude', 'agents', 'script-checker.md')),
      review_sha256: 'a'.repeat(64),
      candidate_sha256: 'b'.repeat(64),
      scene_count_decision: {
        selected: 4,
        minimum_executable: true,
        options: [4, 5, 6].map((sceneCount) => ({
          scene_count: sceneCount,
          decision: sceneCount === 4 ? 'ACCEPT' : 'REJECT',
          reason: sceneCount === 4 ? '四场完整覆盖测试事件链' : `${sceneCount}场会制造无新增信息场景`,
        })),
        boundary_audit: [1, 2, 3].map((afterScene) => ({
          after_scene: afterScene,
          decision: 'PASS',
          reason: `场景${afterScene}事件已落地`,
        })),
      },
      published_at: new Date().toISOString(),
      status: 'locked',
    }, null, 2)}\n`);
    const scriptPrepare = run([cli, 'prepare', '--book', batchBook, '--episode', '1']);
    const scriptPacket = JSON.parse(fs.readFileSync(path.join(batchBook, '分镜稿', '.第01集.packet.json'), 'utf8'));
    if (scriptPacket.mode !== 'SCRIPT_MODE' || scriptPacket.source !== null) throw new Error('SCRIPT_MODE任务包未明确关闭正文输入');
    if (scriptPacket.upstream_lock?.accepted_scene_split?.status !== 'CHECKER_ACCEPTED'
      || scriptPacket.upstream_lock?.accepted_scene_split?.decision?.selected !== 4
      || !scriptPacket.upstream_lock?.scene_count_decision_sha256) {
      throw new Error('SCRIPT_MODE任务包未携带上游Checker已采纳的切分锁');
    }
    write(path.join(batchBook, '分镜稿', '.第01集.draft.txt'), storyboardText('SCRIPT_MODE准备测试'));
    run([cli, 'block', '--book', batchBook, '--episode', '1', '--reason', '测试Checker中断']);
    const resumedScriptPrepare = run([cli, 'resume-check', '--book', batchBook, '--episode', '1', '--reason', '测试Checker中断']);
    if (!resumedScriptPrepare.stdout.includes('MAPPING') || !resumedScriptPrepare.stdout.includes('VISUAL')) throw new Error('SCRIPT_MODE resume-check未进入双阶段恢复提示');
    const batchProgress = path.join(batchBook, '分镜稿', '00_分镜进度.txt');
    const batchDir = path.join(batchBook, '分镜稿');
    fs.writeFileSync(batchProgress, fs.readFileSync(batchProgress, 'utf8').replace('第01集：阻塞', '第01集：待写'), 'utf8');
    run([cli, 'range-plan', '--book', batchBook, '--from', '1', '--to', '5', '--batch-size', '3'], 1);
    const scriptBatchPlan = JSON.parse(fs.readFileSync(path.join(batchDir, '00_分镜批量调度.json'), 'utf8'));
    if (!scriptBatchPlan.upstream_locks || !scriptBatchPlan.upstream_locks['1']) throw new Error('SCRIPT_MODE批量计划未保存上游剧本锁快照');
    fs.appendFileSync(path.join(batchScriptDir, '00_剧本进度.txt'), '\n# 其他集进度更新\n', 'utf8');
    fs.appendFileSync(path.join(batchScriptDir, '00_剧本状态.md'), '\n<!-- 其他集状态更新 -->\n', 'utf8');
    const unrelatedStateUpdate = run([cli, 'next-batch', '--book', batchBook], 1);
    if (unrelatedStateUpdate.stdout.includes('[ERROR][SCRIPT_UNLOCKED] 第01集')) throw new Error('其他集进度或状态变化错误地使第01集上游快照失效');
    write(batchSource, '第1集正文被修改。\n');
    const staleUpstream = run([cli, 'next-batch', '--book', batchBook], 1);
    if (!staleUpstream.stdout.includes('SCRIPT_UNLOCKED')) throw new Error('上游剧本锁快照失效后未回退完整锁校验');
    write(batchSource, '第1集正文。众人接过令牌，法术爆开。\n');
    run([cli, 'range-plan', '--book', batchBook, '--from', '1', '--to', '5', '--batch-size', '3', '--from-prose']);
    if (!fs.existsSync(path.join(batchDir, '00_分镜范围规划.md')) || !fs.existsSync(path.join(batchDir, '00_分镜批量调度.json'))) {
      throw new Error('range-plan未生成分镜规划/调度文件');
    }
    const firstBatch = run([cli, 'next-batch', '--book', batchBook]);
    if (!firstBatch.stdout.includes('BATCH 第01-03集') || !firstBatch.stdout.includes('NEXT 第01集')) throw new Error('分镜next-batch未返回第一批和当前第1集');
    const prematureSecond = run([cli, 'prepare', '--book', batchBook, '--episode', '2', '--from-prose'], 1);
    if (!prematureSecond.stderr.includes('SEQUENTIAL_GATE')) throw new Error('分镜逐集闭环门禁未阻止提前处理第2集');
    write(path.join(batchDir, '00_分镜进度.txt'), [
      '# 分镜进度', '',
      '第01集：跳过', '第02集：跳过', '第03集：跳过',
      '第04集：待写', '第05集：待写', '',
    ].join('\n'));
    const secondBatch = run([cli, 'next-batch', '--book', batchBook]);
    if (!secondBatch.stdout.includes('BATCH 第04-05集') || !secondBatch.stdout.includes('NEXT 第04集')) throw new Error('分镜next-batch未进入第二批并选择第4集');
    run([cli, 'prepare', '--book', batchBook, '--episode', '4', '--from-prose']);
    const packetFile = path.join(batchDir, '.第04集.packet.json');
    const packet = JSON.parse(fs.readFileSync(packetFile, 'utf8'));
    if (packet.mode !== 'PROSE_FALLBACK' || !packet.source.text.includes('第4集正文') || !packet.source.metrics.risk_tags.includes('ACTION_OR_FX')) {
      throw new Error('分镜prepare任务包内容不完整');
    }
    if (packet.output_contract.formal_file_policy !== 'publisher_only'
      || packet.output_contract.title.includes('#')
      || !packet.output_contract.forbidden_fields.includes('主光源')
      || !packet.output_contract.forbidden_fields.includes('微表情')
      || !packet.instructions.some((item) => item.includes('当前景别可见'))
      || !packet.instructions.some((item) => item.includes('只写packet.output_contract.write_target'))) {
      throw new Error('分镜任务包缺少当前正式输出与草稿门禁契约');
    }
    run([cli, 'plan', '--book', batchBook, '--from', '1', '--to', '6', '--batch-size', '3', '--from-prose'], 1);
    const missingSource = run([cli, 'next-batch', '--book', batchBook], 1);
    if (!missingSource.stdout.includes('SOURCE_MISSING')) throw new Error('分镜next-batch未阻断缺正文范围');

    const repairBook = path.join(root, 'storyboard-repair-adoption');
    const repairDir = path.join(repairBook, '分镜稿');
    const repairSource = path.join(repairBook, '正文', '第01集.md');
    const repairFormal = path.join(repairDir, '第01集.txt');
    const repairDraft = path.join(repairDir, '.第01集.draft.txt');
    const repairReview = path.join(repairDir, '.第01集.review.json');
    write(repairSource, '分镜修复接管测试正文\n');
    run([initializer, '--book', repairBook]);
    write(repairFormal, storyboardText('正式稿'));
    const oldDraft = storyboardText('旧修复稿');
    write(repairDraft, oldDraft);
    write(repairReview, reviewJson(repairDraft));
    write(path.join(repairDir, '.第01集.packet.json'), '{}\n');
    write(path.join(repairDir, '.第01集.mapping-checker.txt'), '旧MAPPING输出\n');
    const newDraft = storyboardText('新修复稿');
    write(repairDraft, newDraft);
    const adoptionDryRun = run([cli, 'adopt-repair', '--book', repairBook, '--from', '1', '--to', '1', '--from-prose']);
    if (!adoptionDryRun.stdout.includes('CHECKER_PENDING')) throw new Error('storyboard adopt-repair dry-run未识别修复草稿');
    run([cli, 'adopt-repair', '--book', repairBook, '--from', '1', '--to', '1', '--apply', '--from-prose']);
    const adoptionPlan = JSON.parse(fs.readFileSync(path.join(repairDir, '00_分镜修复计划.json'), 'utf8'));
    if (adoptionPlan.episodes[0].status !== 'CHECKER_PENDING'
      || !fs.existsSync(repairDraft)
      || fs.existsSync(repairReview)
      || !fs.existsSync(path.join(repairDir, '.history', '第01集'))) {
      throw new Error('storyboard修复接管未保留草稿或归档旧凭证');
    }
    const adoptionWrite = run([cli, 'write', '--book', repairBook, '--episode', '1', '--from-prose', '--repair']);
    if (!adoptionWrite.stdout.includes('PASS') || !fs.existsSync(repairDraft)) throw new Error('storyboard write --repair未继续使用活动草稿');

    const sequenceBook = path.join(root, 'storyboard-repair-sequence');
    const sequenceDir = path.join(sequenceBook, '分镜稿');
    for (const episode of [1, 2]) {
      const label = String(episode).padStart(2, '0');
      write(path.join(sequenceBook, '正文', `第${label}集.md`), `分镜顺序测试正文${episode}\n`);
      write(path.join(sequenceDir, `第${label}集.txt`), storyboardText('正式稿', episode));
      write(path.join(sequenceDir, `.第${label}集.draft.txt`), storyboardText(`修复稿${episode}`, episode));
    }
    run([initializer, '--book', sequenceBook]);
    run([cli, 'adopt-repair', '--book', sequenceBook, '--from', '1', '--to', '2', '--apply', '--from-prose']);
    const blockedLaterPublish = run([cli, 'publish', '--book', sequenceBook, '--episode', '2', '--replace', '--from-prose'], 1);
    if (!blockedLaterPublish.stderr.includes('REPAIR_PUBLISH_SEQUENCE')) throw new Error('storyboard修复发布未阻止后集抢先发布');
    write(path.join(sequenceDir, '.story-publish.lock'), `999999\n${new Date(Date.now() - 20 * 60 * 1000).toISOString()}\n`);
    const directBlockedLaterPublish = run([publisher, '--directory', sequenceDir, '--episode', '2', '--review', path.join(sequenceDir, '.第02集.review.json'), '--replace', '--from-prose'], 1);
    if (!directBlockedLaterPublish.stderr.includes('REPAIR_PUBLISH_SEQUENCE')
      || !directBlockedLaterPublish.stderr.includes('已回收过期发布锁')) throw new Error('storyboard底层发布器未阻止修复后集抢先发布或恢复过期锁');
    const sequenceDraft1 = path.join(sequenceDir, '.第01集.draft.txt');
    const sequenceReviewFile1 = path.join(sequenceDir, '.第01集.review.json');
    write(sequenceReviewFile1, reviewJson(sequenceDraft1));
    run([publisher, '--directory', sequenceDir, '--episode', '1', '--review', sequenceReviewFile1, '--replace', '--from-prose']);
    write(path.join(sequenceDir, '.第01集.packet.json'), '{}\n');
    const reconcileRepairDryRun = run([cli, 'repair-reconcile', '--book', sequenceBook]);
    if (!reconcileRepairDryRun.stdout.includes('DRY-RUN 第01集')) throw new Error('storyboard修复发布中断后未识别可对账状态');
    run([cli, 'repair-reconcile', '--book', sequenceBook, '--apply']);
    const reconciledSequencePlan = JSON.parse(fs.readFileSync(path.join(sequenceDir, '00_分镜修复计划.json'), 'utf8'));
    if (reconciledSequencePlan.episodes.find((item) => item.episode === 1)?.status !== 'PUBLISHED'
      || fs.existsSync(path.join(sequenceDir, '.第01集.packet.json'))) {
      throw new Error('storyboard修复发布对账未补记PUBLISHED或清理临时文件');
    }

    const skippedAdoptionBook = path.join(root, 'storyboard-repair-skip-protected');
    const skippedAdoptionDir = path.join(skippedAdoptionBook, '分镜稿');
    write(path.join(skippedAdoptionBook, '正文', '第01集.md'), '跳过保护正文\n');
    run([initializer, '--book', skippedAdoptionBook]);
    write(path.join(skippedAdoptionDir, '第01集.txt'), storyboardText('正式稿'));
    write(path.join(skippedAdoptionDir, '.第01集.draft.txt'), storyboardText('修复稿'));
    run([cli, 'skip', '--book', skippedAdoptionBook, '--episode', '1']);
    const skippedAdoption = run([cli, 'adopt-repair', '--book', skippedAdoptionBook, '--from', '1', '--to', '1', '--apply', '--from-prose']);
    if (!skippedAdoption.stdout.includes('SKIP_PROTECTED')) throw new Error('storyboard adopt-repair未保护跳过集');
    const skippedPlanFile = path.join(skippedAdoptionDir, '00_分镜修复计划.json');
    if (fs.existsSync(skippedPlanFile) && JSON.parse(fs.readFileSync(skippedPlanFile, 'utf8')).episodes.some((item) => item.episode === 1 && !['PUBLISHED', 'RESTORED'].includes(item.status))) {
      throw new Error('storyboard跳过集被错误写入活动修复计划');
    }
    const staleRepairLock = path.join(skippedAdoptionDir, '.story-repair.lock');
    write(staleRepairLock, `999999\n${new Date(Date.now() - 20 * 60 * 1000).toISOString()}\n`);
    const staleLockRecovery = run([cli, 'repair-reconcile', '--book', skippedAdoptionBook, '--apply']);
    if (!staleLockRecovery.stderr.includes('已回收过期修复锁') || fs.existsSync(staleRepairLock)) throw new Error('storyboard过期修复锁未自动恢复');

    const dryRunBook = path.join(root, 'storyboard-repair-dry-run');
    write(path.join(dryRunBook, '正文', '第01集.md'), 'storyboard dry-run正文\n');
    write(path.join(dryRunBook, '分镜稿', '第01集.txt'), storyboardText('正式稿'));
    write(path.join(dryRunBook, '分镜稿', '.第01集.draft.txt'), storyboardText('修复稿'));
    run([cli, 'adopt-repair', '--book', dryRunBook, '--from', '1', '--to', '1', '--from-prose']);
    run([cli, 'repair-reconcile', '--book', dryRunBook]);
    if (fs.existsSync(path.join(dryRunBook, '分镜稿', '00_分镜进度.txt'))) throw new Error('storyboard adopt-repair dry-run写入了初始化状态文件');

    const cleanupBook = path.join(root, '分镜生命周期清理测试书');
    write(path.join(cleanupBook, '正文', '第01集.md'), '清理测试正文。\n');
    run([cli, 'range-plan', '--book', cleanupBook, '--from', '1', '--to', '1', '--from-prose']);
    const cleanupDir = path.join(cleanupBook, '分镜稿');
    run([cli, 'skip', '--book', cleanupBook, '--episode', '1']);
    const cleanupPacket = path.join(cleanupDir, '.第01集.packet.json');
    write(cleanupPacket, '{}\n');
    run([cli, 'cleanup', '--book', cleanupBook, '--scope', 'batch']);
    if (!fs.existsSync(cleanupPacket)) throw new Error('分镜cleanup dry-run错误删除packet');
    run([cli, 'cleanup', '--book', cleanupBook, '--scope', 'batch', '--apply']);
    if (fs.existsSync(cleanupPacket) || !fs.existsSync(path.join(cleanupDir, '00_分镜批量调度.json'))) throw new Error('分镜batch cleanup未只清理任务包');
    run([cli, 'cleanup', '--book', cleanupBook, '--scope', 'range', '--apply']);
    if (fs.existsSync(path.join(cleanupDir, '00_分镜批量调度.json')) || fs.existsSync(path.join(cleanupDir, '00_分镜范围规划.json'))) throw new Error('分镜range cleanup未清理已完成范围规划');

    console.log('PASS 分镜初始化、状态诊断修复、跳过/取消跳过/阻塞命令');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main();
