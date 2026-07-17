#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const rawArgs = process.argv.slice(2);
const options = { mode: null, episode: null, json: false };
const targets = [];
for (let i = 0; i < rawArgs.length; i += 1) {
  const arg = rawArgs[i];
  if (arg === "--content-only") options.mode = "content";
  else if (arg === "--content-batch") options.mode = "content-batch";
  else if (arg === "--state-only") options.mode = "state";
  else if (arg === "--lock-only") options.mode = "lock";
  else if (arg === "--lock-all") options.mode = "lock-all";
  else if (arg === "--all") options.mode = "all";
  else if (arg === "--episode") options.episode = Number(rawArgs[++i]);
  else if (arg === "--json") options.json = true;
  else if (arg === "--help" || arg === "-h") options.help = true;
  else if (arg.startsWith("--")) { console.error("未知参数：" + arg); process.exit(2); }
  else targets.push(arg);
}
if (options.help) {
  console.log("用法：node validate-script.js [--content-only|--state-only|--lock-only|--all] [--episode N] [--json] <剧本文件或目录>");
  process.exit(0);
}
if (targets.length === 0) {
  console.error("用法：node validate-script.js [模式] <第XX集.md或剧本目录>");
  process.exit(2);
}
if (["state", "lock"].includes(options.mode) && (!Number.isInteger(options.episode) || options.episode < 1)) {
  console.error("--state-only/--lock-only 必须同时提供 --episode N");
  process.exit(2);
}
if (options.mode === "lock-all" && options.episode !== null) {
  console.error("--lock-all does not accept --episode");
  process.exit(2);
}
const reports = [];
function report(level, file, location, message, code = "GENERAL") {
  const normalizedFile = path.resolve(file);
  const stableLocation = location || "-";
  reports.push({
    level,
    code,
    id: `${code}:${path.basename(normalizedFile)}:${stableLocation}`,
    file: normalizedFile,
    location,
    message,
  });
}
function cleanCount(text) { return [...text.replace(/[^\p{L}\p{N}]/gu, "")].length; }
function sha256(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function findProjectRoot(start) {
  let current = path.resolve(start);
  while (true) {
    if (fs.existsSync(path.join(current, "剧本规范.md"))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}
function collectFiles(target) {
  const full = path.resolve(target);
  if (!fs.existsSync(full)) { report("ERROR", full, "", "目标不存在"); return []; }
  if (fs.statSync(full).isDirectory()) {
    const files = fs.readdirSync(full).filter((name) => /^第\d{2}集\.md$/u.test(name)).sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true })).map((name) => path.join(full, name));
    if (files.length === 0) report("ERROR", full, "", "目录中没有可检查的正式剧本文件");
    return files;
  }
  return [full];
}
function officialFiles(directory) {
  return fs.readdirSync(directory)
    .filter((name) => /^第\d{2}集\.md$/u.test(name))
    .sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
}
function sceneCount(file) {
  const text = fs.readFileSync(file, "utf8").replace(/^﻿/u, "");
  return (text.match(/^【场景\d+】（约15秒）$/gmu) || []).length;
}
function scriptBodyText(file) {
  const lines = fs.readFileSync(file, "utf8").replace(/^﻿/u, "").split(/\r?\n/u);
  const titleIndex = lines.findIndex((line) => line.trim() !== "");
  if (titleIndex >= 0 && /^# 第\d{1,2}集[：:]/u.test(lines[titleIndex].trim())) lines.splice(titleIndex, 1);
  return lines.join("\n").replace(/\s+/gu, "").trim();
}
function ngramSet(text, size = 5) {
  const chars = [...text];
  const grams = new Set();
  for (let i = 0; i <= chars.length - size; i += 1) grams.add(chars.slice(i, i + size).join(""));
  return grams;
}
function jaccard(left, right) {
  if (left.size === 0 && right.size === 0) return 1;
  let overlap = 0;
  left.forEach((item) => { if (right.has(item)) overlap += 1; });
  return overlap / (left.size + right.size - overlap);
}
function validateNoDuplicateBodies(files) {
  const bodies = files.map((file) => ({ file, grams: ngramSet(scriptBodyText(file)) }));
  for (let i = 0; i < bodies.length; i += 1) {
    for (let k = 0; k < i; k += 1) {
      const similarity = jaccard(bodies[i].grams, bodies[k].grams);
      if (similarity >= 0.95) {
        report("ERROR", bodies[i].file, "", "剧本正文与" + path.basename(bodies[k].file) + "高度重复（" + Math.round(similarity * 100) + "%），疑似集数错位或复制覆盖", "DUPLICATE_EPISODE_BODY");
        break;
      }
    }
  }
}
function validateSceneCountPattern(file, count) {
  const match = path.basename(file).match(/^\.?第(\d{2})集(?:\.draft)?\.md$/u);
  if (!match || count < 4) return;
  const episode = Number(match[1]);
  if (episode < 4) return;
  const directory = path.dirname(file);
  const previous = [];
  for (let current = episode - 1; current >= 1 && previous.length < 3; current -= 1) {
    const formal = path.join(directory, "第" + String(current).padStart(2, "0") + "集.md");
    if (!fs.existsSync(formal)) break;
    previous.unshift(sceneCount(formal));
  }
  if (previous.length === 3 && previous.every((item) => item === count)) {
    report("WARNING", file, "整集场数", "当前集与前3集连续固定为" + count + "场；场数本身不判错，但Checker必须结合候选切场表说明本集不是沿用模板", "SCENE_COUNT_PATTERN");
  }
}
function validateRuntimeState(directory, scopedEpisode = null, requireLock = false) {
  const allOfficials = officialFiles(directory);
  const inScope = (episode) => scopedEpisode === null || episode === scopedEpisode;
  const officials = allOfficials.filter((name) => inScope(Number(name.match(/^第(\d{2})集/u)[1])));
  const progress = path.join(directory, "00_剧本进度.txt");
  const statuses = new Map();
  if (!fs.existsSync(progress)) {
    if (officials.length > 0) report("ERROR", progress, "", "正式剧本存在但缺少进度文件");
  } else {
    const seen = new Map();
    const lines = fs.readFileSync(progress, "utf8").replace(/^﻿/u, "").split(/\r?\n/u);
    lines.forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith(">")) return;
      const match = trimmed.match(/^第(\d{2})集[：:]\s*(待写|已完成|跳过|阻塞)\s*$/u);
      if (!match) {
        const hinted = trimmed.match(/^第(\d{2})集/u);
        if (scopedEpisode === null || (hinted && Number(hinted[1]) === scopedEpisode)) report("ERROR", progress, "第" + (index + 1) + "行", "无效进度行");
        return;
      }
      const episode = Number(match[1]);
      if (seen.has(episode) && inScope(episode)) { report("ERROR", progress, "第" + (index + 1) + "行", "第" + match[1] + "集重复"); } else { seen.set(episode, index + 1); }
      statuses.set(episode, match[2]);
    });
    statuses.forEach((status, episode) => {
      if (!inScope(episode)) return;
      const label = String(episode).padStart(2, "0");
      const official = path.join(directory, "第" + label + "集.md");
      if (status === "已完成" && !fs.existsSync(official)) report("ERROR", progress, "第" + label + "集", "进度为已完成但正式剧本不存在");
    });
    officials.forEach((name) => {
      const episode = Number(name.match(/^第(\d{2})集/u)[1]);
      const status = statuses.get(episode);
      const label = String(episode).padStart(2, "0");
      if (!status || status === "待写") report("ERROR", progress, "第" + label + "集", "正式剧本存在但进度为" + (status || "缺失"));
      else if (status === "阻塞" || status === "跳过") report("WARNING", progress, "第" + label + "集", "保留了非完成状态的正式剧本；不会作为已锁定上游使用", "FORMAL_NOT_COMPLETED");
    });
    if (requireLock && scopedEpisode !== null && statuses.get(scopedEpisode) !== "已完成") report("ERROR", progress, "第" + String(scopedEpisode).padStart(2, "0") + "集", "锁定检查要求进度为已完成", "LOCK_STATUS_INVALID");
  }

  const state = path.join(directory, "00_剧本状态.md");
  if (!fs.existsSync(state)) {
    if (officials.length > 0) report("ERROR", state, "", "正式剧本存在但缺少累计状态文件");
    return;
  }
  const stateLines = fs.readFileSync(state, "utf8").replace(/^﻿/u, "").split(/\r?\n/u);
  const auditStarts = [];
  stateLines.forEach((line, index) => {
    const match = line.trim().match(/^### 第(\d{2})集审核$/u);
    if (match) auditStarts.push({ episode: Number(match[1]), label: match[1], index });
  });
  const audits = new Map();
  auditStarts.forEach((item, index) => {
    const end = index + 1 < auditStarts.length ? auditStarts[index + 1].index : stateLines.length;
    const block = stateLines.slice(item.index + 1, end);
    if (audits.has(item.episode)) {
      report("ERROR", state, "第" + (item.index + 1) + "行", "第" + item.label + "集审核条目重复");
      return;
    }
    audits.set(item.episode, { item, block });
    if (!inScope(item.episode)) return;
    if (statuses.get(item.episode) !== "已完成") return;
    const checkerRows = block.map((line) => line.trim().match(/^- Checker：(.+)$/u)).filter(Boolean);
    if (checkerRows.length !== 1) report("ERROR", state, "第" + (item.index + 1) + "行", "第" + item.label + "集审核必须且只能记录一行Checker结论");
    else if (checkerRows[0][1] !== "PASS") report("ERROR", state, "第" + (item.index + 1) + "行", "第" + item.label + "集Checker结论不是PASS");
    const countRows = block.map((line) => line.trim().match(/^- 场景数：(\d+)$/u)).filter(Boolean);
    if (countRows.length !== 1) report("ERROR", state, "第" + (item.index + 1) + "行", "第" + item.label + "集审核必须且只能记录一行场景数");
    const durationRows = block.map((line) => line.trim().match(/^- 预计总时长：(\d+)秒$/u)).filter(Boolean);
    if (durationRows.length !== 1) report("ERROR", state, "第" + (item.index + 1) + "行", "第" + item.label + "集审核必须且只能记录一行预计总时长", "EXPECTED_DURATION_INVALID");
    ["确认事实", "人物/道具变化", "结尾状态", "下一集约束"].forEach((field) => {
      const rows = block.map((line) => line.trim().match(new RegExp(`^- ${field}：(.*)$`, "u"))).filter(Boolean);
      if (rows.length !== 1 || rows[0][1].trim() === "") {
        report("ERROR", state, "第" + (item.index + 1) + "行", "第" + item.label + "集审核必须且只能记录一行非空“" + field + "”", "SEMANTIC_STATE_INVALID");
      }
    });
  });
  officials.forEach((name) => {
    const label = name.match(/^第(\d{2})集/u)[1];
    const episode = Number(label);
    if (statuses.get(episode) !== "已完成") return;
    const audit = audits.get(episode);
    if (!audit) { report("ERROR", state, "第" + label + "集", "正式剧本缺少唯一的“### 第" + label + "集审核”条目"); return; }
    const countRow = audit.block.map((line) => line.trim().match(/^- 场景数：(\d+)$/u)).find(Boolean);
    if (countRow) {
      const actual = sceneCount(path.join(directory, name));
      if (Number(countRow[1]) !== actual) report("ERROR", state, "第" + label + "集", "状态记录场景数为" + countRow[1] + "，正式剧本实际为" + actual);
      const durationRow = audit.block.map((line) => line.trim().match(/^- 预计总时长：(\d+)秒$/u)).find(Boolean);
      if (durationRow && Number(durationRow[1]) !== actual * 15) report("ERROR", state, "第" + label + "集", "状态记录预计总时长为" + durationRow[1] + "秒，按正式剧本场景数应为" + (actual * 15) + "秒", "EXPECTED_DURATION_MISMATCH");
    }
    const root = findProjectRoot(directory);
    const book = path.dirname(directory);
    const manifestFile = path.join(directory, ".第" + label + "集.manifest.json");
    if (!fs.existsSync(manifestFile)) {
      report(requireLock ? "ERROR" : "WARNING", state, "第" + label + "集", "缺少发布manifest，无法确认正式稿由发布器生成", "MANIFEST_MISSING");
    } else {
      let manifest = null;
      try { manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8")); }
      catch (error) { report("ERROR", manifestFile, "", "manifest不是合法JSON：" + error.message, "MANIFEST_INVALID"); }
      if (manifest) {
        if (manifest.schema_version !== 1 || manifest.type !== "script" || manifest.status !== "locked" || manifest.episode !== episode) {
          report("ERROR", manifestFile, "", "manifest基础字段不合法", "MANIFEST_INVALID");
        }
        [
          ["source_sha256", path.join(book, "正文", "第" + label + "集.md"), true],
          ["final_sha256", path.join(directory, name), true],
          ["spec_sha256", root ? path.join(root, "剧本规范.md") : null, false],
          ["checker_rules_sha256", root ? path.join(root, ".claude", "agents", "script-checker.md") : null, false],
        ].forEach(([field, file, mustMatchCurrent]) => {
          const recorded = manifest[field];
          if (!file || !fs.existsSync(file)) report("ERROR", manifestFile, "", field + "对应文件不存在");
          else if (!/^[a-f0-9]{64}$/u.test(recorded || "")) report("ERROR", manifestFile, "", "缺少合法" + field);
          else if (mustMatchCurrent && recorded !== sha256(file)) report("ERROR", manifestFile, "", field + "不匹配，发布锁已失效");
        });
        if (!/^[a-f0-9]{64}$/u.test(manifest.review_sha256 || "")) report("ERROR", manifestFile, "", "缺少合法review_sha256", "MANIFEST_INVALID");
        if (!manifest.scene_count_decision) {
          report("WARNING", manifestFile, "", "旧版manifest未保存切分取舍与边界复核，当前切分结论无法追溯", "SCENE_DECISION_MISSING");
        } else {
          const decision = manifest.scene_count_decision;
          const actual = sceneCount(path.join(directory, name));
          if (decision.selected !== actual || decision.minimum_executable !== true) {
            report("ERROR", manifestFile, "", "manifest切分结论与正式剧本场数不一致或未确认最少可执行", "SCENE_DECISION_INVALID");
          }
          const requiredCounts = [...new Set([4, 5, 6, actual])].sort((left, right) => left - right);
          const optionCounts = new Set(Array.isArray(decision.options) ? decision.options.map((item) => item && item.scene_count) : []);
          if (!Array.isArray(decision.options)
            || !requiredCounts.every((count) => optionCounts.has(count))
            || !Array.isArray(decision.boundary_audit)
            || decision.boundary_audit.length !== actual - 1) {
            report("ERROR", manifestFile, "", "manifest缺少完整切分决策或场景边界复核", "SCENE_DECISION_INVALID");
          }
          if (!/^[a-f0-9]{64}$/u.test(manifest.candidate_sha256 || "")) {
            report("ERROR", manifestFile, "", "manifest缺少候选切场表SHA256", "SCENE_DECISION_INVALID");
          }
        }
      }
    }
    const draft = path.join(directory, ".第" + label + "集.draft.md");
    if (fs.existsSync(draft)) report("WARNING", draft, "", "正式剧本已存在；该草稿视为ORPHAN_DRAFT，不会自动采用", "ORPHAN_DRAFT");
  });
  audits.forEach((audit, episode) => {
    if (!inScope(episode)) return;
    const label = String(episode).padStart(2, "0");
    if (statuses.get(episode) === "已完成" && !fs.existsSync(path.join(directory, "第" + label + "集.md"))) report("ERROR", state, "第" + (audit.item.index + 1) + "行", "存在第" + label + "集审核条目但正式剧本不存在");
  });
}
function fieldValue(block, label) { const prefix = label + "："; const row = block.find((item) => item.text.trim().startsWith(prefix)); if (!row) return null; return { row, value: row.text.trim().slice(prefix.length).trim() }; }
function validateScript(file) {
  const text = fs.readFileSync(file, "utf8").replace(/^﻿/u, "");
  const lines = text.split(/\r?\n/u);
  const titleIndex = lines.findIndex((line) => line.trim() !== "");
  const titleMatch = titleIndex >= 0 ? lines[titleIndex].trim().match(/^# 第(\d{2})集[：:](.+)$/u) : null;
  if (!titleMatch) {
    report("ERROR", file, titleIndex >= 0 ? "第" + (titleIndex + 1) + "行" : "", "集标题必须使用# 第XX集：标题");
  } else {
    const fileMatch = path.basename(file).match(/^\.?第(\d{2})集(?:\.draft)?\.md$/u);
    if (fileMatch && fileMatch[1] !== titleMatch[1]) report("ERROR", file, "第" + (titleIndex + 1) + "行", "文件名为第" + fileMatch[1] + "集但标题为第" + titleMatch[1] + "集");
    if (fileMatch) {
      const source = path.join(path.dirname(path.dirname(file)), "正文", "第" + fileMatch[1] + "集.md");
      if (fs.existsSync(source)) {
        const sourceTitle = fs.readFileSync(source, "utf8").replace(/^﻿/u, "").split(/\r?\n/u).map((line) => line.trim()).find((line) => line !== "");
        const sourceMatch = sourceTitle ? sourceTitle.match(/^# 第\d{1,2}集[：:](.+)$/u) : null;
        if (sourceMatch && sourceMatch[1].trim() !== titleMatch[2].trim()) {
          report("ERROR", file, "第" + (titleIndex + 1) + "行", "剧本标题“" + titleMatch[2].trim() + "”与对应正文标题“" + sourceMatch[1].trim() + "”不一致，疑似集数错位", "SOURCE_TITLE_MISMATCH");
        }
      }
    }
  }
  const sceneStarts = [];
  lines.forEach((line, index) => {
    if (/^【场景\d+】（约15秒）$/u.test(line.trim())) sceneStarts.push(index);
    if (/^【场景[一二三四五六七八九十]+】/u.test(line.trim())) { report("ERROR", file, "第" + (index + 1) + "行", "场景编号统一使用阿拉伯数字"); }
    if (/\[\d+\s*[-~～]\s*\d+秒\]/u.test(line)) { report("ERROR", file, "第" + (index + 1) + "行", "剧本不得包含场内时间段"); }
    if (/同上|接上场|继续上场|与上场相同/u.test(line)) { report("ERROR", file, "第" + (index + 1) + "行", "场景信息必须独立写全"); }
    if (/简化提示词|生成提示词/u.test(line)) { report("ERROR", file, "第" + (index + 1) + "行", "剧本不得输出简化提示词或生成提示词"); }
    if (/^(情绪起点|触发信息|真实情绪|外在伪装|情绪锚点)：/u.test(line.trim())) {
      report("ERROR", file, "第" + (index + 1) + "行", "情绪逻辑应融入场景描述和必要对白，不得输出固定分析字段", "EMOTION_FIELD_LEAK");
    }
  });
  if (sceneStarts.length === 0) { report("ERROR", file, "", "未找到【场景1】（约15秒）格式的场景"); return; }
  if (sceneStarts.length < 4) { report("ERROR", file, "", "整集场景数为" + sceneStarts.length + "，低于推荐区间下限；若继续拆分会制造空镜或破坏事件链，应报告DURATION_UNDERRUN", "DURATION_UNDERRUN"); }
  else {
    if (sceneStarts.length > 6) {
      report("WARNING", file, "整集场数", "整集场景数为" + sceneStarts.length + "，超出4-6推荐区间；Checker必须确认更少场数会切断事件链、超出容量或破坏必要反应", "SCENE_COUNT_OVER_PREFERRED");
    }
    validateSceneCountPattern(file, sceneStarts.length);
  }
  let sceneContentEnd = lines.length;
  const endMarkerIndexes = [];
  lines.forEach((line, index) => {
    if (line.trim() === "**【本集完】**") endMarkerIndexes.push(index);
  });
  if (endMarkerIndexes.length > 1) {
    report("ERROR", file, "第" + (endMarkerIndexes[1] + 1) + "行", "**【本集完】**最多只能出现一次", "EPISODE_END_MARKER_INVALID");
  } else if (endMarkerIndexes.length === 1) {
    const markerIndex = endMarkerIndexes[0];
    const lastNonEmptyIndex = lines.findLastIndex((line) => line.trim() !== "");
    if (markerIndex < sceneStarts[sceneStarts.length - 1] || markerIndex !== lastNonEmptyIndex) {
      report("ERROR", file, "第" + (markerIndex + 1) + "行", "**【本集完】**只能放在最后一场之后，并且必须是文件最后一行非空内容", "EPISODE_END_MARKER_INVALID");
    } else {
      sceneContentEnd = markerIndex;
    }
  }
  const sceneNumbers = [];
  const cameraTerms = /远景|中远景|中景|近景|特写|大特写|镜头|机位|焦段|跟拍|推镜|拉镜|摇镜|横移|升降镜头|UE5|PBR|渲染/u;
  const speechSummaryTerms = /(?:解释|告知|告诉|表示|回答|答道|反问|追问|询问|问道|直言|说道|说出|开口|宣称|强调|补充|承认|介绍|回应|复述|质问|咆哮|低语|喊道)[^。！？\n]{2,}/u;
  const abstractEmotionTerms = /(神情复杂|意味深长|情绪翻涌|百感交集|情绪复杂|十分震惊)/u;
  const visiblePerformanceTerms = /(视线|目光|停顿|停下|转头|抬头|低头|呼吸|手|指|肩|身体|重心|眉|眼|嘴|唇|咬牙|握紧|松开|后退|上前|侧身|僵住|发颤|语气|声音)/u;
  for (let sceneIndex = 0; sceneIndex < sceneStarts.length; sceneIndex += 1) {
    const start = sceneStarts[sceneIndex];
    const end = sceneIndex + 1 < sceneStarts.length ? sceneStarts[sceneIndex + 1] : sceneContentEnd;
    const block = lines.slice(start, end).map((line, offset) => ({ text: line, line: start + offset + 1 }));
    const title = block[0].text.trim();
    const number = Number(title.match(/^【场景(\d+)】/u)[1]);
    sceneNumbers.push(number);
    ["地点时间", "出场人物", "关键道具"].forEach((label) => { const field = fieldValue(block, label); if (!field || field.value === "") report("ERROR", file, title, "缺少有效的" + label + "字段"); });
    const cast = fieldValue(block, "出场人物");
    if (cast && cast.value !== "无" && !/@/u.test(cast.value)) { report("ERROR", file, "第" + cast.row.line + "行", "出场人物应使用@角色名"); }
    const descriptionIndex = block.findIndex((item) => item.text.trim() === "场景描述：");
    const dialogueIndex = block.findIndex((item) => item.text.trim() === "人物对白：" || item.text.trim() === "人物对白：无");
    if (descriptionIndex < 0) { report("ERROR", file, title, "缺少独立的场景描述：字段"); }
    if (dialogueIndex < 0) { report("ERROR", file, title, "缺少人物对白：或人物对白：无字段"); }
    if (descriptionIndex >= 0 && dialogueIndex >= 0) {
      const descriptionRows = block.slice(descriptionIndex + 1, dialogueIndex).filter((item) => item.text.trim() !== "");
      if (descriptionRows.length === 0) report("ERROR", file, title, "场景描述不能为空");
      descriptionRows.forEach((item) => {
        if (cameraTerms.test(item.text)) report("ERROR", file, "第" + item.line + "行", "场景描述混入镜头、景别、运镜或渲染术语");
        if (/[“”"]/.test(item.text) || speechSummaryTerms.test(item.text)) report("WARNING", file, "第" + item.line + "行", "场景描述疑似承载对白信息；若正文为角色开口，必须在人物对白中保留说话人和压缩后的语义", "DIALOGUE_TRANSFER");
        if (abstractEmotionTerms.test(item.text) && !visiblePerformanceTerms.test(item.text)) {
          report("WARNING", file, "第" + item.line + "行", "抽象情绪没有落实为可见或可听表演，请由Checker确认情绪触发和行为后果", "ABSTRACT_EMOTION");
        }
      });
    }
    const dialogues = [];
    if (dialogueIndex >= 0 && block[dialogueIndex].text.trim() !== "人物对白：无") {
      const dialogueRows = block.slice(dialogueIndex + 1).filter((item) => item.text.trim() !== "" && item.text.trim() !== "---");
      dialogueRows.forEach((item) => {
        const line = item.text.trim();
        const match = line.match(/^@([^（：:]+)(?:（(内心|画外音|闪回音)）)?：(?:"(.+)"|“(.+)”)$/u);
        if (!match) {
          let message = "对白格式错误，应严格写成@角色：“台词”或@角色：\"台词\"；角色名后使用全角冒号且冒号后无空格";
          if (line === "无") message = "无对白必须在同一行写成人物对白：无，不得另起一行写无";
          else if (/^@[^：\r\n]+:\s*["“]/u.test(line)) message = "角色名后使用了ASCII冒号或多余空格；应改成全角冒号且无空格，例如@角色：\"台词\"";
          report("ERROR", file, "第" + item.line + "行", message, "DIALOGUE_FORMAT");
          return;
        }
        const dialogue = match[3] ?? match[4];
        dialogues.push({ text: dialogue, line: item.line });
        if (/[，、：]$/u.test(dialogue)) { report("ERROR", file, "第" + item.line + "行", "对白以逗号、顿号或冒号结束，疑似跨场拆半句话"); } else if (/(?:…|\.{2,})$/u.test(dialogue)) { report("WARNING", file, "第" + item.line + "行", "对白以省略号结束，确认是完整悬念而非跨场拆句", "DIALOGUE_ELLIPSIS"); }
      });
    }
    const dialogueChars = dialogues.reduce((sum, item) => sum + cleanCount(item.text), 0);
    if (dialogueChars > 67) {
      report("ERROR", file, title, "净台词" + dialogueChars + "字符，超过单场67字符硬上限", "DIALOGUE_OVER_CAP");
    } else if (dialogueChars >= 56) {
      report("WARNING", file, title, "净台词" + dialogueChars + "字符，属于56-67字符高负载区；仅适合动作简单、人物较少且以对白为主的场景，必须由Checker额外判断", "DIALOGUE_HIGH_LOAD");
    } else if (dialogueChars >= 41) {
      report("WARNING", file, title, "净台词" + dialogueChars + "字符，属于41-55字符中负载区；需结合动作、说话人数和停顿判断", "DIALOGUE_MODERATE_LOAD");
    }
    const lastNonEmpty = [...block].reverse().find((item) => item.text.trim() !== "");
    if (sceneIndex < sceneStarts.length - 1 && (!lastNonEmpty || lastNonEmpty.text.trim() !== "---")) {
      report("ERROR", file, title, "相邻场景之间缺少---分隔符");
    }
  }
  sceneNumbers.forEach((number, index) => { const expected = index + 1; if (number !== expected) report("ERROR", file, "场景" + number, "场景编号应为" + expected); });
}
const targetStats = targets.map((target) => {
  const full = path.resolve(target);
  return { full, isDirectory: fs.existsSync(full) && fs.statSync(full).isDirectory() };
});
if (!options.mode) options.mode = targetStats.some((item) => item.isDirectory) ? "all" : "content";

const files = ["state", "lock", "lock-all"].includes(options.mode) ? [] : [...new Set(targets.flatMap(collectFiles))];
files.forEach(validateScript);
if (options.mode !== "content-batch") validateNoDuplicateBodies(files);

const directories = new Set();
targetStats.forEach((item) => directories.add(item.isDirectory ? item.full : path.dirname(item.full)));
if (options.mode === "all" || options.mode === "lock-all") directories.forEach((directory) => validateRuntimeState(directory, null, true));
else if (options.mode === "state") directories.forEach((directory) => validateRuntimeState(directory, options.episode, false));
else if (options.mode === "lock") directories.forEach((directory) => validateRuntimeState(directory, options.episode, true));
else if (options.mode === "content" && Number.isInteger(options.episode)) directories.forEach((directory) => validateRuntimeState(directory, options.episode, false));
const order = { ERROR: 0, WARNING: 1, NOTE: 2 };
reports.sort((a, b) => order[a.level] - order[b.level] || a.file.localeCompare(b.file) || a.location.localeCompare(b.location));
const errors = reports.filter((item) => item.level === "ERROR").length;
const warnings = reports.filter((item) => item.level === "WARNING").length;
const episodesChecked = ["state", "lock"].includes(options.mode) && Number.isInteger(options.episode) ? 1 : 0;
const checkedSummary = episodesChecked > 0
  ? `第${String(options.episode).padStart(2, "0")}集${options.mode === "lock" ? "锁定" : "状态"}`
  : `${files.length} 个剧本文件`;
if (options.json) {
  console.log(JSON.stringify({ ok: errors === 0, mode: options.mode, filesChecked: files.length, episodesChecked, errors, warnings, reports }, null, 2));
  process.exit(errors > 0 ? 1 : 0);
}
if (reports.length === 0) { console.log("PASS：模式=" + options.mode + "，已检查" + checkedSummary + "。"); process.exit(0); }
reports.forEach((item) => { const location = item.location ? " " + item.location : ""; console.log("[" + item.level + "][" + item.code + "] " + item.file + location + "：" + item.message); });
console.log("汇总：" + errors + " 个错误，" + warnings + " 个警告，检查" + checkedSummary + "。");
process.exit(errors > 0 ? 1 : 0);
