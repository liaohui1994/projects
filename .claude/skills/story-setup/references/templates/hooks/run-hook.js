#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const scriptName = process.argv[2];
if (!scriptName || path.basename(scriptName) !== scriptName || !scriptName.endsWith('.sh')) {
  console.error('hook runner: invalid script name');
  process.exit(2);
}

const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
const script = path.join(root, '.claude', 'hooks', scriptName);
if (!fs.existsSync(script)) {
  console.error(`hook runner: script not found: ${script}`);
  process.exit(2);
}

let hookInput = null;
try {
  if (!process.stdin.isTTY) hookInput = fs.readFileSync(0);
} catch (_) {
  hookInput = null;
}

function lines(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true });
  if (result.error || result.status !== 0) return [];
  return result.stdout.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
}

function bashCandidates() {
  const candidates = [];
  if (process.env.BASH) candidates.push(process.env.BASH);
  candidates.push('bash');

  if (process.platform === 'win32') {
    for (const bash of lines('where.exe', ['bash.exe'])) candidates.push(bash);
    for (const git of lines('where.exe', ['git.exe'])) {
      const gitDir = path.dirname(git);
      candidates.push(path.resolve(gitDir, '..', 'bin', 'bash.exe'));
      candidates.push(path.resolve(gitDir, '..', 'usr', 'bin', 'bash.exe'));
    }
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]) {
      if (!base) continue;
      candidates.push(path.join(base, 'Git', 'bin', 'bash.exe'));
      candidates.push(path.join(base, 'Programs', 'Git', 'bin', 'bash.exe'));
    }
  }

  return [...new Set(candidates)];
}

for (const bash of bashCandidates()) {
  if (path.isAbsolute(bash) && !fs.existsSync(bash)) continue;
  const result = spawnSync(bash, [script], {
    cwd: root,
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    input: hookInput && hookInput.length ? hookInput : undefined,
    stdio: hookInput && hookInput.length ? ['pipe', 'inherit', 'inherit'] : 'inherit',
    windowsHide: true,
  });
  if (result.error && result.error.code === 'ENOENT') continue;
  if (result.error) {
    console.error(`hook runner: ${result.error.message}`);
    process.exit(2);
  }
  process.exit(result.status === null ? 2 : result.status);
}

console.error('hook runner: Bash not found. Install Git for Windows or set the BASH environment variable.');
process.exit(2);
