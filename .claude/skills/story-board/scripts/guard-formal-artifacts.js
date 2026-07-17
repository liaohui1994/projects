#!/usr/bin/env node
'use strict';

const fs = require('fs');

function readHookInput() {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim();
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

function collectPaths(value, output = []) {
  if (!value || typeof value !== 'object') return output;
  for (const [key, item] of Object.entries(value)) {
    if (['file_path', 'filePath', 'path'].includes(key) && typeof item === 'string' && item) output.push(item);
    else if (item && typeof item === 'object') collectPaths(item, output);
  }
  return output;
}

function findCommand(value) {
  if (!value || typeof value !== 'object') return '';
  for (const key of ['command', 'cmd', 'script']) {
    if (typeof value[key] === 'string' && value[key]) return value[key];
  }
  for (const key of ['tool_input', 'input', 'parameters', 'args']) {
    const command = findCommand(value[key]);
    if (command) return command;
  }
  return '';
}

function isProtectedArtifact(target) {
  const normalized = String(target).replace(/\\/gu, '/').replace(/^['"]|['"]$/gu, '');
  return /(?:^|\/)剧本\/第\d{1,3}集\.md$/u.test(normalized)
    || /(?:^|\/)分镜稿\/第\d{1,3}集\.txt$/u.test(normalized)
    || /(?:^|\/)剧本\/(?:00_剧本(?:进度\.txt|状态\.md|运行日志\.md)|\.第\d{1,3}集\.manifest\.json)$/u.test(normalized)
    || /(?:^|\/)分镜稿\/(?:00_分镜(?:进度\.txt|状态\.md|运行日志\.md|完成总结\.md)|\.第\d{1,3}集\.manifest\.json)$/u.test(normalized);
}

function commandMentionsProtectedArtifact(command) {
  const normalized = String(command).replace(/\\/gu, '/');
  return /(?:^|[\s'"=])(?:[^\r\n'";|]*\/)?剧本\/(?:第\d{1,3}集\.md|00_剧本(?:进度\.txt|状态\.md|运行日志\.md)|\.第\d{1,3}集\.manifest\.json)(?=$|[\s'";|&),\]])/u.test(normalized)
    || /(?:^|[\s'"=])(?:[^\r\n'";|]*\/)?分镜稿\/(?:第\d{1,3}集\.txt|00_分镜(?:进度\.txt|状态\.md|运行日志\.md|完成总结\.md)|\.第\d{1,3}集\.manifest\.json)(?=$|[\s'";|&),\]])/u.test(normalized);
}

function isMutatingCommand(command) {
  return /\b(?:Set-Content|Add-Content|Out-File|Copy-Item|Move-Item|Rename-Item|Remove-Item|New-Item|WriteAllText|WriteAllLines|AppendAllText|writeFileSync|writeFile|appendFileSync|appendFile|renameSync|copyFileSync|writeText|write_text|replace)\b/iu.test(command)
    || /(?:^|[;&|]\s*|\s)(?:cp|mv|rm|del|erase|copy|move|ren|tee|touch)\b/iu.test(command)
    || /\bopen\s*\([^)]*,\s*['"][wax+][^'"]*['"]/iu.test(command)
    || /(^|[^>])>{1,2}(?!>)/u.test(command);
}

function block(target) {
  console.error(`⛔ 正式稿禁止直接写入：${target}`);
  console.error('请只写隐藏草稿：剧本/.第XX集.draft.md 或 分镜稿/.第XX集.draft.txt。');
  console.error('Checker PASS后必须通过 story-script.js publish 或 story-board.js publish 生成正式文件。');
  process.exit(2);
}

const input = readHookInput();
const toolName = String(input.tool_name || input.toolName || '').toLowerCase();

if (/(?:write|edit|multiedit)/u.test(toolName)) {
  const target = collectPaths(input).find(isProtectedArtifact);
  if (target) block(target);
  process.exit(0);
}

if (toolName === 'bash') {
  const command = findCommand(input);
  if (command && commandMentionsProtectedArtifact(command) && isMutatingCommand(command)) block('Bash命令中的受保护剧本/分镜状态路径');
}

process.exit(0);
