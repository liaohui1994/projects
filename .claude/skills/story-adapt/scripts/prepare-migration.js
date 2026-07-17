#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function parseArgs(argv) {
  const out = { project: '.', from: null, to: null, mode: null, write: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--project') out.project = argv[++i];
    else if (argv[i] === '--from') out.from = Number(argv[++i]);
    else if (argv[i] === '--to') out.to = Number(argv[++i]);
    else if (argv[i] === '--mode') out.mode = argv[++i];
    else if (argv[i] === '--write') out.write = true;
    else if (argv[i] === '--help' || argv[i] === '-h') out.help = true;
    else throw new Error(`未知参数：${argv[i]}`);
  }
  return out;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function findEpisodeFile(dir, prefix, n) {
  if (!fs.existsSync(dir)) return null;
  const re = new RegExp(`^${prefix}第0*${n}集(?:[_\\- ].*)?\\.md$`);
  const name = fs.readdirSync(dir).find((item) => re.test(item));
  return name ? path.join(dir, name) : null;
}

function encodingRisk(file) {
  if (!file) return '文件缺失';
  const text = fs.readFileSync(file, 'utf8');
  return /\uFFFD|锛|鈫|绗|缁嗙翰/.test(text) ? '疑似乱码' : '无';
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function buildReport(root, from, to, mode) {
  const rows = [];
  for (let n = from; n <= to; n += 1) {
    const outline = findEpisodeFile(path.join(root, '大纲'), '细纲_', n);
    const prose = findEpisodeFile(path.join(root, '正文'), '', n);
    rows.push([
      `第${pad(n)}集`,
      outline ? sha256(outline) : 'MISSING',
      prose ? sha256(prose) : 'MISSING',
      encodingRisk(outline),
      encodingRisk(prose),
      '待审',
      '待审',
      '待审',
    ]);
  }

  const label = mode === 'to-source' ? '回溯原作' : '现有版本基准';
  return [
    `# 迁移报告（第${pad(from)}-${pad(to)}集）`,
    '',
    `- 迁移模式：${label}`,
    '- 处理状态：待审',
    '- 安全规则：本报告不修改或覆盖正式细纲与正文',
    '',
    '| 集数 | 旧细纲SHA256 | 旧正文SHA256 | 细纲编码风险 | 正文编码风险 | 对应ID | 冲突/无授权新增 | 建议处置 |',
    '|---|---|---|---|---|---|---|---|',
    ...rows.map((row) => `| ${row.join(' | ')} |`),
    '',
  ].join('\n');
}

function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); }
  catch (error) { console.error(`ERROR 参数：${error.message}`); process.exit(2); }

  if (args.help) {
    console.log('用法：node prepare-migration.js --project <书目目录> --from <集数> --to <集数> --mode <to-source|as-baseline> [--write]');
    process.exit(0);
  }
  if (!Number.isInteger(args.from) || !Number.isInteger(args.to) || args.from < 1 || args.to < args.from) {
    console.error('ERROR from/to 必须是有效正整数范围');
    process.exit(2);
  }
  if (args.to - args.from + 1 > 3) {
    console.error('ERROR 每批最多迁移3集');
    process.exit(2);
  }
  if (!['to-source', 'as-baseline'].includes(args.mode)) {
    console.error('ERROR mode 必须是 to-source 或 as-baseline');
    process.exit(2);
  }

  const root = path.resolve(args.project);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    console.error(`ERROR 书目目录不存在：${root}`);
    process.exit(1);
  }

  const report = buildReport(root, args.from, args.to, args.mode);
  if (!args.write) {
    process.stdout.write(report);
    return;
  }

  const tracking = path.join(root, '追踪');
  fs.mkdirSync(tracking, { recursive: true });
  const target = path.join(tracking, `迁移报告_第${pad(args.from)}-${pad(args.to)}集.md`);
  if (fs.existsSync(target)) {
    console.error(`ERROR 迁移报告已存在，不覆盖：${path.relative(root, target)}`);
    process.exit(1);
  }
  fs.writeFileSync(target, report, 'utf8');
  console.log(`CREATED ${path.relative(root, target)}`);
}

main();
