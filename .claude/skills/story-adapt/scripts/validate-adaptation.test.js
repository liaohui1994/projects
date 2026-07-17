#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const validator = path.join(__dirname, 'validate-adaptation.js');

function hash(value) {
  const content = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
  return crypto.createHash('sha256').update(content).digest('hex');
}

function write(root, relative, content) {
  const file = path.join(root, ...relative.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

function run(root, stage, episode = null, expectPass = true) {
  const args = [validator, '--project', root, '--stage', stage];
  if (episode !== null) args.push('--episode', String(episode));
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  const passed = result.status === 0;
  if (passed !== expectPass) {
    throw new Error(`stage=${stage} expected=${expectPass ? 'PASS' : 'FAIL'}\n${result.stdout}${result.stderr}`);
  }
}

function createFixture(root, mode) {
  const isBaseline = mode === '现有版本基准';
  const isInspired = mode === '受启发原创';
  const id = isBaseline ? 'B0001' : 'F0001';
  const sourceDeclaration = isBaseline
    ? '只保证后续不偏离当前基准，不声明忠于原作'
    : isInspired ? '受原作启发，不声明情节忠实' : '忠于已核对的原作范围';

  let sourcePath;
  let sourceText;
  if (isBaseline) {
    sourcePath = '设定/核心设定.md';
    sourceText = '主角坚持先救人再追凶。\n';
  } else {
    sourcePath = '对标/原作/原文/原文.txt';
    sourceText = '夜里下雨。\n张三推门，李四后退。\n门外传来脚步声。\n';
  }
  write(root, sourcePath, sourceText);
  const sourceHash = hash(sourceText);

  const authorityPath = isBaseline ? '设定/版本基准库.md' : '对标/原作/事实库.md';
  const contract = [
    '# 改编契约',
    '',
    `- 模式：${mode}`,
    `- 原作路径：${isBaseline ? '不适用' : sourcePath}`,
    `- 来源SHA256：${isBaseline ? '不适用' : sourceHash}`,
    `- 权威事实库：${authorityPath}`,
    '- 单元类型：集',
    '- 每集目标：单集短篇',
    '- 允许变更：场景颗粒调整',
    '- 禁止变更：核心因果',
    `- 新增权限：${isInspired ? '仅限替换授权表' : '无'}`,
    `- 来源声明：${sourceDeclaration}`,
    '- 契约状态：已锁定',
    ...(isInspired ? [
      '',
      '## 替换授权表',
      '',
      '| 授权ID | 原作项 | 允许替换范围 | 必须保留的功能 | 禁止变化 |',
      '|---|---|---|---|---|',
      '| A0001 | 场景素材 | 地点 | 推门后遭遇阻碍 | 行动与反应 |',
    ] : []),
    '',
  ].join('\n');
  const contractFile = write(root, '设定/改编契约.md', contract);

  const ledger = isBaseline ? [
    `### ${id}`,
    `- 来源：${sourcePath}:L1-L1`,
    `- 来源SHA256：${sourceHash}`,
    '- 证据：主角坚持先救人再追凶。',
    '- 类型：人物立场',
    '- 适用起始集：第01集',
    '- 不可变项：先救人再追凶',
    '- 允许演化项：具体救援方式',
    '- 冲突裁决：无',
    '- 状态：VERIFIED',
    '',
  ].join('\n') : [
    `### ${id}`,
    `- 来源：${sourcePath}:L2-L2`,
    `- 来源SHA256：${sourceHash}`,
    '- 证据：张三推门，李四后退。',
    '- 类型：事件',
    '- 角色：张三；李四',
    '- 时间地点：夜里；门口',
    '- 前置：无',
    '- 触发：张三到门口',
    '- 动作：张三推门',
    '- 结果：李四后退',
    '- 后果：双方形成对峙',
    '- 不可变项：推门与后退的因果',
    '- 可变项：动作节奏',
    '- 状态：VERIFIED',
    '',
  ].join('\n');
  write(root, authorityPath, ledger);

  const row = `| 第01集 | ${isBaseline ? '设定/核心设定.md:L1-L1' : 'L2-L2'} | ${id} | 初始 | 推进核心行动 | 行动→反应 | 对峙 | 脚步声 | 节奏 | 因果 | 已锁定 |`;
  const authorization = isInspired ? [
    '### 第01集授权映射',
    '- 原作功能位：主动进入危险',
    '- 新素材：改为仓库门口',
    '- 保留情绪：紧张升级',
    '- 保留因果：推门触发后退',
    '- 契约授权项：A0001',
  ].join('\n') : '';
  const mapping = [
    '# 集级改编映射',
    '',
    '| 集数 | 来源范围 | 事实ID | 起点状态 | 核心事件 | 不可拆链 | 结束状态 | 钩子 | 允许压缩 | 禁止偏移 | 状态 |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
    row,
    ...(authorization ? ['', authorization] : []),
    '',
  ].join('\n');
  write(root, '大纲/改编映射.md', mapping);
  const mappingHash = hash(`${row.trim()}\n${authorization.trim()}`);

  const outline = [
    '# 细纲（第01集）',
    '',
    `- 改编模式：${mode}`,
    `- 事实ID：${id}`,
    `- 来源范围：${sourcePath}:L1-L2`,
    `- 映射SHA256：${mappingHash}`,
    '- 起点状态：初始',
    '- 结束状态：对峙',
    '- 禁止提前释放：无',
    '',
    '## 事件链',
    `1. ${id}：触发 → 行动 → 反应`,
    '',
  ].join('\n');
  const outlineFile = write(root, '大纲/细纲_第01集.md', outline);

  const prose = isBaseline ? '他先扶起伤者，才转身追向门外。\n' : '张三推开门。李四后退一步，门外脚步声骤然逼近。\n';
  const proseFile = write(root, '正文/第01集.md', prose);
  const factSnapshot = hash(ledger.trim());
  const proseHash = hash(prose);

  const state = [
    '# 改编状态',
    '',
    '### 第01集',
    `- 模式：${mode}`,
    '- 阶段：FINAL',
    `- 事实ID：${id}`,
    `- ${isBaseline ? 'BASELINE_CHECK' : 'FACT_CHECK'}：PASS`,
    '- MAPPING_CHECK：PASS',
    '- OUTLINE_CHECK：PASS',
    '- FIDELITY_CHECK：PASS',
    '- QUALITY_CHECK：PASS',
    ...(!isBaseline ? [`- 来源SHA256：${sourceHash}`] : []),
    `- 契约SHA256：${hash(fs.readFileSync(contractFile))}`,
    `- 事实快照SHA256：${factSnapshot}`,
    `- 映射SHA256：${mappingHash}`,
    `- 细纲SHA256：${hash(fs.readFileSync(outlineFile))}`,
    '- 正文：正文/第01集.md',
    `- FIDELITY正文SHA256：${proseHash}`,
    `- QUALITY正文SHA256：${proseHash}`,
    `- 正文SHA256：${proseHash}`,
    '- 连续性：本集结束于对峙',
    `- 来源声明：${sourceDeclaration}`,
    '',
  ].join('\n');
  write(root, '追踪/改编状态.md', state);

  return proseFile;
}

function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'story-adapt-test-'));
  try {
    for (const mode of ['忠实改编', '受启发原创', '现有版本基准']) {
      const root = path.join(temp, mode);
      const proseFile = createFixture(root, mode);
      run(root, mode === '现有版本基准' ? 'baseline' : 'facts');
      run(root, 'mapping', 1);
      run(root, 'outline', 1);
      run(root, 'prose', 1);
      fs.appendFileSync(proseFile, '篡改\n', 'utf8');
      run(root, 'prose', 1, false);
    }
    console.log('PASS 忠实改编、受启发原创、现有版本基准及篡改拦截');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main();
