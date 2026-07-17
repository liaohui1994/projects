#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const args = process.argv.slice(2);
const targets = [];
let scriptTarget = null;
let fromProse = false;
let jsonOutput = false;
let repairMode = false;

for (let index = 0; index < args.length; index += 1) {
  if (args[index] === '--script') {
    if (!args[index + 1] || args[index + 1].startsWith('--')) {
      console.error('错误：--script 后必须提供正式剧本文件或剧本目录');
      process.exit(2);
    }
    scriptTarget = args[index + 1];
    index += 1;
  } else if (args[index] === '--from-prose') {
    fromProse = true;
  } else if (args[index] === '--json') {
    jsonOutput = true;
  } else if (args[index] === '--repair') {
    repairMode = true;
  } else {
    targets.push(args[index]);
  }
}

if (targets.length === 0) {
  console.error('用法：node validate-storyboard.js <第XX集.txt或分镜目录> [更多目标] (--script <第XX集.md或剧本目录> | --from-prose)');
  process.exit(2);
}
if ((scriptTarget && fromProse) || (!scriptTarget && !fromProse)) {
  console.error('错误：必须且只能选择 --script 或 --from-prose 一种输入模式');
  process.exit(2);
}

const reports = [];

function report(level, file, location, message) {
  reports.push({ level, file, location, message });
}

function reportId(item) {
  const key = `${path.basename(item.file || '')}|${item.location || ''}|${item.message}`;
  return `SB-${crypto.createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 12)}`;
}

function cleanCount(text) {
  return [...text.replace(/[^\p{L}\p{N}]/gu, '')].length;
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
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

function collectFiles(target) {
  const full = path.resolve(target);
  if (!fs.existsSync(full)) {
    report('ERROR', full, '', '目标不存在');
    return [];
  }
  if (fs.statSync(full).isDirectory()) {
    const files = fs.readdirSync(full)
      .filter((name) => /^第\d{2}集\.txt$/u.test(name))
      .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
      .map((name) => path.join(full, name));
    if (files.length === 0) report('ERROR', full, '', '目录中没有可检查的正式分镜文件');
    return files;
  }
  return [full];
}

function validateProgress(directory, episodeScope = null, allowPendingFormal = false) {
  const progress = path.join(directory, '00_分镜进度.txt');
  const officialFiles = fs.readdirSync(directory).filter((name) => {
    const match = name.match(/^第(\d{2})集\.txt$/u);
    return match && (!episodeScope || episodeScope.has(Number(match[1])));
  });
  if (!fs.existsSync(progress)) {
    if (officialFiles.length > 0) report('ERROR', progress, '', '存在正式分镜但缺少00_分镜进度.txt');
    return;
  }

  const seen = new Map();
  const lines = fs.readFileSync(progress, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/u);
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('>')) return;
    const match = trimmed.match(/^第(\d{2})集[：:]\s*(已完成|待写|跳过|阻塞)\s*$/u);
    if (!match) {
      if (episodeScope && ![...episodeScope].some((episode) => new RegExp(`^第${String(episode).padStart(2, '0')}集[：:]`).test(trimmed))) return;
      report('ERROR', progress, `第${index + 1}行`, '无效进度行，应为“第XX集：待写/已完成/跳过/阻塞”');
      return;
    }
    const episode = Number(match[1]);
    if (episodeScope && !episodeScope.has(episode)) return;
    if (seen.has(episode)) {
      report('ERROR', progress, `第${index + 1}行`, `第${String(episode).padStart(2, '0')}集重复；首次出现在第${seen.get(episode)}行`);
    } else {
      seen.set(episode, index + 1);
    }
  });

  const statuses = new Map();
  lines.forEach((line) => {
    const match = line.trim().match(/^第(\d{2})集[：:]\s*(已完成|待写|跳过|阻塞)\s*$/u);
    if (match && (!episodeScope || episodeScope.has(Number(match[1])))) statuses.set(Number(match[1]), match[2]);
  });
  statuses.forEach((status, episode) => {
    const official = path.join(directory, `第${String(episode).padStart(2, '0')}集.txt`);
    if (status === '已完成' && !fs.existsSync(official)) {
      report('ERROR', progress, `第${String(episode).padStart(2, '0')}集`, '进度为“已完成”，但正式分镜不存在');
    }
  });
  officialFiles.forEach((name) => {
      const episode = Number(name.match(/^第(\d{2})集/u)[1]);
    if (!allowPendingFormal && statuses.get(episode) !== '已完成') {
        report('ERROR', progress, `第${String(episode).padStart(2, '0')}集`, `正式分镜存在，但进度为“${statuses.get(episode) ?? '缺失'}”`);
      }
    });
}

function resolveScriptFile(target, episode) {
  const full = path.resolve(target);
  if (!fs.existsSync(full)) {
    report('ERROR', full, '', '剧本目标不存在');
    return null;
  }
  if (fs.statSync(full).isDirectory()) {
    return path.join(full, `第${String(episode).padStart(2, '0')}集.md`);
  }
  return full;
}

function validateScriptMapping(storyboard, target) {
  const scriptFile = resolveScriptFile(target, storyboard.episode);
  if (!scriptFile) return;
  if (!fs.existsSync(scriptFile)) {
    report('ERROR', scriptFile, '', `缺少第${String(storyboard.episode).padStart(2, '0')}集正式剧本`);
    return;
  }

  const scriptValidator = path.resolve(__dirname, '../../story-script/scripts/validate-script.js');
  const validation = spawnSync(process.execPath, [
    scriptValidator,
    '--lock-only',
    '--episode',
    String(storyboard.episode),
    path.dirname(scriptFile),
  ], { encoding: 'utf8' });
  if (validation.status !== 0) {
    const detail = `${validation.stdout || ''}${validation.stderr || ''}`.trim().split(/\r?\n/u)[0] || '未知剧本校验错误';
    report('ERROR', scriptFile, '', `上游剧本锁定校验失败：${detail}`);
  }
  const text = fs.readFileSync(scriptFile, 'utf8').replace(/^\uFEFF/, '');
  const episodeMatch = text.match(/^#\s*第(\d+)集(?:[：:].*)?$/mu);
  if (!episodeMatch) {
    report('ERROR', scriptFile, '', '未找到“# 第XX集：标题”剧本标题');
  } else if (Number(episodeMatch[1]) !== storyboard.episode) {
    report('ERROR', scriptFile, '', `剧本集号${Number(episodeMatch[1])}与分镜集号${storyboard.episode}不一致`);
  }

  const scriptScenes = [...text.matchAll(/^【场景(\d+)】（约15秒）\s*$/gmu)].map((match) => Number(match[1]));
  if (scriptScenes.length === 0) {
    report('ERROR', scriptFile, '', '未找到“【场景N】（约15秒）”场景标题');
    return;
  }
  if (scriptScenes.length !== storyboard.sceneNumbers.length) {
    report('ERROR', scriptFile, '', `剧本${scriptScenes.length}场，分镜${storyboard.sceneNumbers.length}场，必须一一对应`);
  }
  const count = Math.max(scriptScenes.length, storyboard.sceneNumbers.length);
  for (let index = 0; index < count; index += 1) {
    if (scriptScenes[index] !== storyboard.sceneNumbers[index]) {
      report('ERROR', scriptFile, `场景位置${index + 1}`, `剧本场景${scriptScenes[index] ?? '缺失'}与分镜场景${storyboard.sceneNumbers[index] ?? '缺失'}不对应`);
    }
  }
  const hash = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
  storyboard.scriptHash = hash;
  storyboard.scriptFile = scriptFile;
}

function validateStoryboard(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/u);
  const fileEpisode = path.basename(file).match(/^\.?第(\d+)集(?:\.draft)?\.txt$/u);
  const sceneStarts = [];

  lines.forEach((line, index) => {
    if (/^第\d+集场景\d+$/u.test(line.trim())) sceneStarts.push(index);
    if (/^#{1,6}\s*(第\d+集|场景\d+)/u.test(line.trim())) {
      report('ERROR', file, `第${index + 1}行`, '场景标题不得使用 Markdown 标题，统一写“第X集场景Y”');
    }
    if (/场景名·/u.test(line)) report('ERROR', file, `第${index + 1}行`, '保留了“场景名”占位词');
    if (/UES渲染/iu.test(line)) report('ERROR', file, `第${index + 1}行`, '将“UES渲染”改为“UE5渲染”');
    if (/^(微表情|情绪变化|面部表演|身体反应)：/u.test(line.trim())) {
      report('ERROR', file, `第${index + 1}行`, '人物表演应写入镜头自然语言，不输出固定情绪字段');
    }
    if (/(神情复杂|意味深长|情绪翻涌|百感交集|情绪复杂)/u.test(line)
      && !/(视线|目光|停顿|停下|转头|抬头|低头|呼吸|手|指|肩|身体|重心|眉|眼|嘴|唇|咬牙|握紧|松开|后退|上前|侧身|僵住|发颤)/u.test(line)) {
      report('WARNING', file, `第${index + 1}行`, '抽象情绪未转化为当前画面可见表演，需由Checker确认');
    }
    if (/氛围[^。；]*[。；]\s*氛围/u.test(line)) report('WARNING', file, `第${index + 1}行`, '同一句中重复书写氛围');
    if (/^(同上|接上场|继续上文|同场景|场景不变|承接前文|延续上一镜)/u.test(line.trim())) report('ERROR', file, `第${index + 1}行`, '场景描述必须独立完整，不能引用上一场');
    if (/(继续上一镜|动作承接上一镜|保持连续|连续性：继承上一镜)/u.test(line)) report('ERROR', file, `第${index + 1}行`, '镜头必须独立可理解，不能用抽象承接替代具体动作状态');
    if (/(心声|无口型|\\内心)/u.test(line)) report('ERROR', file, `第${index + 1}行`, '内心独白不得使用“心声”“无口型”或反斜杠缩写');
    if (/^@.+（内心(?:[/）])/u.test(line.trim())) report('ERROR', file, `第${index + 1}行`, '内心独白不得写成@角色开口台词，应使用“画外音·角色内心独白”并写清人物没有开口');
    if (/(肢解|断肢|内脏|色情|现实政治|仇恨歧视|制毒|炸药制作)/u.test(line)) report('ERROR', file, `第${index + 1}行`, '内容安全风险：禁止血腥肢解、色情、现实政治、仇恨歧视或违禁制作细节');
  });

  if (sceneStarts.length === 0) {
    report('ERROR', file, '', '未找到“第X集场景Y”标题');
    return null;
  }

  if (fromProse && (sceneStarts.length < 4 || sceneStarts.length > 6)) {
    report('WARNING', file, '', `PROSE_FALLBACK整集场景数为${sceneStarts.length}；4—6场仅为建议，请由Checker确认节奏和容量`);
  }

  const sceneNumbers = [];
  const episodeNumbers = [];
  for (let sceneIndex = 0; sceneIndex < sceneStarts.length; sceneIndex += 1) {
    const start = sceneStarts[sceneIndex];
    const end = sceneIndex + 1 < sceneStarts.length ? sceneStarts[sceneIndex + 1] : lines.length;
    const block = lines.slice(start, end);
    const title = lines[start].trim();
    const titleMatch = title.match(/^第(\d+)集场景(\d+)$/u);
    const sceneNumber = Number(titleMatch[2]);
    episodeNumbers.push(Number(titleMatch[1]));
    sceneNumbers.push(sceneNumber);

    const shotRows = [];
    block.forEach((line, offset) => {
      const match = line.trim().match(/^\[(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)(?:秒|s)\]\s*(.+)$/u);
      if (match) {
        shotRows.push({
          start: Number(match[1]),
          end: Number(match[2]),
          label: match[3],
          line: start + offset + 1,
          offset,
          dialogues: [],
        });
        return;
      }
      if (/^@/u.test(line.trim())) {
        const current = shotRows[shotRows.length - 1];
        if (!current) {
          report('ERROR', file, `第${start + offset + 1}行`, `${title} 的台词不属于任何镜头`);
          return;
        }
        const dialogue = line.trim().match(/^@([^：:]+)(?:（低声自语）)?[：:][“"](.+?)[”"]（(?:情感：.+?\/\s*语速：.+?\/\s*语调：.+?|.+?\/.+?\/.+?)）$/u);
        if (!dialogue) {
          report('ERROR', file, `第${start + offset + 1}行`, '台词格式不完整，应包含@角色、中文引号、情感/语速/语调');
        } else {
          current.dialogues.push({ speaker: dialogue[1], text: dialogue[2], line: start + offset + 1 });
        }
      } else if (/^(画外音·[^：:]+内心独白|旁白)[：:][“"].+[”"]（.+?\/.+?\/.+?）/u.test(line.trim())) {
        const current = shotRows[shotRows.length - 1];
        if (!current) {
          report('ERROR', file, `第${start + offset + 1}行`, `${title} 的画外音/旁白不属于任何镜头`);
          return;
        }
        const voice = line.trim().match(/^[^：:]+[：:][“"](.+?)[”"]/u);
        current.dialogues.push({ speaker: '画外音/旁白', text: voice?.[1] || '', line: start + offset + 1 });
      } else if (/^[^\s：:]{1,12}[：:][“"].+[”"]/u.test(line.trim())) {
        report('ERROR', file, `第${start + offset + 1}行`, '台词角色名前缺少@');
      }
    });

    if (shotRows.length === 0) report('ERROR', file, title, '没有可识别的镜头时间行');
    else if (shotRows.length > 6) report('WARNING', file, title, `镜头数为${shotRows.length}；超过6镜需由Checker确认每镜必要性、动作完整性和可辨认性`);

    const castIndex = block.findIndex((line) => /^出场角色：/u.test(line.trim()));
    const propIndex = block.findIndex((line) => /^道具：/u.test(line.trim()));
    const styleIndex = block.findIndex((line) => /^风格：/u.test(line.trim()));
    const scriptIndex = block.findIndex((line) => line.trim() === '镜头脚本：');
    const defaultSpeedIndex = block.findIndex((line) => /^默认人物动作和镜头运动按自然正常速度完成/u.test(line.trim()));
    if (castIndex < 0) report('ERROR', file, title, '缺少“出场角色：”字段');
    if (propIndex < 0) report('ERROR', file, title, '缺少“道具：”字段');
    if (scriptIndex < 0) report('ERROR', file, title, '缺少“镜头脚本：”字段');
    if (defaultSpeedIndex < 0) report('ERROR', file, title, '缺少场景级默认动作速度声明');
    if (castIndex >= 0 && !/@/u.test(block[castIndex])) report('ERROR', file, title, '出场角色字段应包含@角色名');
    if (propIndex >= 0 && styleIndex > propIndex) {
      const settingRows = block.slice(propIndex + 1, styleIndex)
        .map((line, index) => ({ line, offset: propIndex + index + 1 }))
        .filter((row) => row.line.trim() !== '');
      if (settingRows.length < 2) report('ERROR', file, title, '道具与风格之间必须包含地点行和独立场景描述');
      if (settingRows.length > 0 && !/·(?:日|夜|黄昏)$/u.test(settingRows[0].line.trim())) report('ERROR', file, title, '地点行应以“·日/夜/黄昏”结束');
      settingRows.forEach((row) => {
        const trimmed = row.line.trim();
        if (/^(主光|主光源|空间|空间结构|固定物|关键环境|角色活动区域|初始站位)：/u.test(trimmed)) {
          report('ERROR', file, `第${start + row.offset + 1}行`, '正式场景描述应使用自然语言，不输出内部字段名称');
        }
        if (/(（紧接）|紧接上场|接上场|同上|延续上一镜|场景不变|承接前文)/u.test(trimmed)) {
          report('ERROR', file, `第${start + row.offset + 1}行`, '场景描述必须写成具体可见状态，不能使用抽象承接词');
        }
        if (/→/u.test(trimmed)) report('ERROR', file, `第${start + row.offset + 1}行`, '静态人物排列不得使用箭头，请改用自然语言说明位置');
      });
    }

    let expectedStart = 0;
    shotRows.forEach((shot, index) => {
      if (Math.abs(shot.start - expectedStart) > 1e-6) {
        report('ERROR', file, `第${shot.line}行`, `时间轴应从${expectedStart}秒开始，实际从${shot.start}秒开始`);
      }
      if (shot.end <= shot.start) {
        report('ERROR', file, `第${shot.line}行`, '镜头结束时间必须大于开始时间');
      }
      const duration = shot.end - shot.start;
      if (duration < 1) report('WARNING', file, `第${shot.line}行`, `镜头时长仅${duration}秒，需确认主体和动作能够辨认`);
      const dialogueChars = shot.dialogues.reduce((sum, item) => sum + cleanCount(item.text), 0);
      const hardLimit = Math.floor(duration * 4.5);
      const recommendedLimit = Math.floor(duration * 3.8);
      if (dialogueChars > hardLimit) {
        report('ERROR', file, `第${shot.line}行`, `台词${dialogueChars}净字符/${duration}秒，超过硬上限${hardLimit}`);
      } else if (dialogueChars > recommendedLimit) {
        report('WARNING', file, `第${shot.line}行`, `台词${dialogueChars}净字符/${duration}秒，接近配音上限，需确认停顿和动作时间`);
      }
      const speakers = new Set(shot.dialogues.map((item) => item.speaker));
      if (speakers.size > 1) {
        report('WARNING', file, `第${shot.line}行`, `同镜包含${speakers.size}名说话人，确认正反打和总时长`);
      }
      if (index > 1 && shot.label === shotRows[index - 1].label && shot.label === shotRows[index - 2].label) {
        report('WARNING', file, `第${shot.line}行`, '连续3镜使用相同景别/机位标签');
      }
      const nextOffset = index + 1 < shotRows.length ? shotRows[index + 1].offset : block.length;
      const shotBlock = block.slice(shot.offset + 1, nextOffset);
      if (shotBlock.some((line) => /^运动速度：正常/u.test(line.trim()))) report('WARNING', file, `第${shot.line}行`, '普通镜头不必重复“运动速度：正常”，场景级默认声明即可');
      if (shotBlock.some((line) => /^(音|音效)：无/u.test(line.trim()))) report('WARNING', file, `第${shot.line}行`, '没有必要音效时整行省略，不写“音：无”');
      const hasTinyFacialDetail = shotBlock.some((line) => /(瞳孔|鼻翼|嘴角|眉梢|眉峰|眼睑|眨眼)/u.test(line));
      if (hasTinyFacialDetail && /(远景|中远景)/u.test(shot.label)) {
        report('WARNING', file, `第${shot.line}行`, '远景或中远景包含细微面部变化，需确认当前景别能够辨认');
      }
      if (hasTinyFacialDetail && /(背面|背影|后方)/u.test(shot.label)) {
        report('WARNING', file, `第${shot.line}行`, '背面或背影镜头包含观众可能看不到的面部细节');
      }
      expectedStart = shot.end;
    });

    if (Math.abs(expectedStart - 15) > 1e-6) {
      report('ERROR', file, title, `镜头时间终点为${expectedStart}秒，必须为15秒`);
    }

    if (!block.some((line) => /^风格：.*UE5渲染/u.test(line.trim()))) {
      report('ERROR', file, title, '缺少包含“UE5渲染”的风格行');
    }
    if (!block.some((line) => /^无字幕、画面文字、水印和BGM。?$/u.test(line.trim()))) {
      if (block.some((line) => /^全程无字幕，无BGM。?$/u.test(line.trim()))) {
        report('WARNING', file, title, '请升级为“无字幕、画面文字、水印和BGM。”声明');
      } else {
        report('ERROR', file, title, '缺少“无字幕、画面文字、水印和BGM。”声明');
      }
    }

    const lastNonEmpty = [...block].reverse().find((line) => line.trim() !== '');
    if (lastNonEmpty?.trim() !== '---') {
      report('ERROR', file, title, '场景末尾缺少“---”分隔符');
    }
  }

  sceneNumbers.forEach((number, index) => {
    const expected = index + 1;
    if (number !== expected) report('ERROR', file, `场景${number}`, `场景编号应为${expected}`);
  });

  const episodes = new Set(episodeNumbers);
  if (episodes.size !== 1) {
    report('ERROR', file, '', `同一文件出现多个集号：${[...episodes].join('、')}`);
  }
  if (fileEpisode && Number(fileEpisode[1]) !== episodeNumbers[0]) {
    report('ERROR', file, '', `文件名为第${Number(fileEpisode[1])}集，但内容标题为第${episodeNumbers[0]}集`);
  }
  return { file, episode: episodeNumbers[0], sceneNumbers };
}

function validateStoryboardState(directory, storyboards) {
  const official = storyboards.filter((item) => /^第\d{2}集\.txt$/u.test(path.basename(item.file)));
  if (official.length === 0) return;
  const stateFile = path.join(directory, '00_分镜状态.md');
  if (!fs.existsSync(stateFile)) {
    official.forEach((item) => report('ERROR', stateFile, `第${String(item.episode).padStart(2, '0')}集`, '缺少分镜状态，无法确认输入模式和源版本'));
    return;
  }
  const state = fs.readFileSync(stateFile, 'utf8').replace(/^\uFEFF/u, '');
  official.forEach((item) => {
    const episode = String(item.episode).padStart(2, '0');
    const sections = [...state.matchAll(new RegExp(`^### 第${episode}集审核\\s*$([\\s\\S]*?)(?=^### |^## |(?![\\s\\S]))`, 'gmu'))];
    if (sections.length !== 1) {
      report('ERROR', stateFile, `第${episode}集`, '必须有且只有一个“### 第XX集审核”条目');
      return;
    }
    const mode = sections[0][1].match(/^- 模式：\s*(SCRIPT_MODE|PROSE_FALLBACK)\s*$/mu)?.[1];
    const expectedMode = fromProse ? 'PROSE_FALLBACK' : 'SCRIPT_MODE';
    if (mode !== expectedMode) {
      report('ERROR', stateFile, `第${episode}集`, `状态模式为“${mode ?? '缺失'}”，本次校验模式为“${expectedMode}”`);
    }
    ['Checker', '场景数', '镜头数', '预计总时长', '视觉锚点', '人物/道具变化', '结尾镜头状态', '下一集约束'].forEach((field) => {
      const value = sections[0][1].match(new RegExp(`^- ${field}：\\s*(.+)\\s*$`, 'mu'))?.[1];
      if (!value) report('ERROR', stateFile, `第${episode}集`, `状态缺少“${field}”`);
      else if (field === 'Checker' && value !== 'PASS') report('ERROR', stateFile, `第${episode}集`, 'Checker结论不是PASS');
    });
    const manifestFile = path.join(directory, `.第${episode}集.manifest.json`);
    if (!fs.existsSync(manifestFile)) {
      report('ERROR', stateFile, `第${episode}集`, '缺少发布manifest，无法确认正式分镜由发布器生成');
      return;
    }
    let manifest = null;
    try { manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); }
    catch (error) { report('ERROR', manifestFile, '', `manifest不是合法JSON：${error.message}`); }
    if (!manifest) return;
    const root = findRoot(directory);
    if (manifest.schema_version !== 1 || manifest.type !== 'storyboard' || manifest.status !== 'locked' || manifest.episode !== item.episode || manifest.mode !== expectedMode) {
      report('ERROR', manifestFile, '', 'manifest基础字段不合法');
    }
    const spec = root ? path.join(root, '分镜规范.md') : null;
    const checker = root ? path.join(root, '.claude', 'agents', 'storyboard-checker.md') : null;
    const source = path.join(path.dirname(directory), '正文', `第${episode}集.md`);
    const lockedFiles = [
      ['final_sha256', item.file, true],
      ['spec_sha256', spec, false],
      ['checker_rules_sha256', checker, false],
    ];
    if (expectedMode === 'PROSE_FALLBACK') lockedFiles.push(['source_sha256', source, true]);
    lockedFiles.forEach(([field, file, mustMatchCurrent]) => {
      const recorded = manifest[field];
      if (!file || !fs.existsSync(file)) report('ERROR', manifestFile, '', `${field}对应文件不存在`);
      else if (!/^[a-f0-9]{64}$/u.test(recorded || '')) report('ERROR', manifestFile, '', `缺少合法${field}`);
      else if (mustMatchCurrent && recorded !== sha256File(file)) report('ERROR', manifestFile, '', `${field}不匹配，发布锁已失效`);
    });
    if (!/^[a-f0-9]{64}$/u.test(manifest.draft_sha256 || '') || manifest.draft_sha256 !== manifest.final_sha256) {
      report('ERROR', manifestFile, '', 'draft_sha256缺失或与正式分镜不一致');
    }
    if (!fromProse && item.scriptHash && manifest.script_sha256 !== item.scriptHash) report('ERROR', manifestFile, '', 'manifest源剧本SHA256缺失或已变化');
    if (!fromProse && manifest.source_sha256 !== '') report('ERROR', manifestFile, '', 'SCRIPT_MODE的manifest不应绑定正文SHA256');
    if (fromProse && manifest.script_sha256 !== '') report('ERROR', manifestFile, '', 'PROSE_FALLBACK的manifest不应绑定剧本SHA256');
    if (!/^[a-f0-9]{64}$/u.test(manifest.review_sha256 || '')) report('ERROR', manifestFile, '', '缺少合法review_sha256');
    if (!/^[a-f0-9]{64}$/u.test(manifest.review_payload_sha256 || '')) report('ERROR', manifestFile, '', '缺少合法review_payload_sha256');
  });
}

const files = [...new Set(targets.flatMap(collectFiles))];
const fullDirectories = new Set(targets
  .map((target) => path.resolve(target))
  .filter((target) => fs.existsSync(target) && fs.statSync(target).isDirectory()));
const storyboards = files.map(validateStoryboard).filter(Boolean);
if (scriptTarget) storyboards.forEach((storyboard) => validateScriptMapping(storyboard, scriptTarget));
[...new Set(files.map((file) => path.dirname(file)))].forEach((directory) => {
  const scopedStoryboards = storyboards.filter((item) => path.dirname(item.file) === directory);
  const episodeScope = fullDirectories.has(directory) ? null : new Set(scopedStoryboards.map((item) => item.episode));
  validateProgress(directory, episodeScope, repairMode);
  validateStoryboardState(directory, scopedStoryboards);
});

const order = { ERROR: 0, WARNING: 1, NOTE: 2 };
reports.sort((a, b) => order[a.level] - order[b.level] || a.file.localeCompare(b.file) || a.location.localeCompare(b.location));

if (!jsonOutput) {
  storyboards
    .filter((item) => item.scriptHash)
    .forEach((item) => console.log(`[SOURCE] 第${String(item.episode).padStart(2, '0')}集 源剧本SHA256：${item.scriptHash}`));
}

const outputReports = reports.map((item) => (item.level === 'WARNING' ? { ...item, id: reportId(item) } : item));
const errors = outputReports.filter((item) => item.level === 'ERROR').length;
const warnings = outputReports.filter((item) => item.level === 'WARNING').length;

if (jsonOutput) {
  console.log(JSON.stringify({ ok: errors === 0, errors, warnings, reports: outputReports }, null, 2));
  process.exit(errors > 0 ? 1 : 0);
}

if (outputReports.length === 0) {
  console.log(`PASS：已检查 ${files.length} 个分镜文件，未发现格式或时长问题。`);
  process.exit(0);
}

outputReports.forEach((item) => {
  const location = item.location ? ` ${item.location}` : '';
  const id = item.id ? `[${item.id}]` : '';
  console.log(`[${item.level}]${id} ${item.file}${location}：${item.message}`);
});

console.log(`汇总：${errors} 个错误，${warnings} 个警告，检查 ${files.length} 个分镜文件。`);
process.exit(errors > 0 ? 1 : 0);
