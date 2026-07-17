'use strict';

const crypto = require('crypto');

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.keys(value).sort().reduce((result, key) => {
    result[key] = canonical(value[key]);
    return result;
  }, {});
}

function sha256Json(value) {
  return crypto.createHash('sha256').update(JSON.stringify(canonical(value)), 'utf8').digest('hex');
}

function sealRequest(body) {
  return { ...body, request_sha256: sha256Json(body) };
}

function verifyRequest(request, expectedType) {
  if (!request || request.schema_version !== 2 || request.type !== expectedType) throw new Error('review_request基础字段无效');
  const { request_sha256: supplied, ...body } = request;
  if (!/^[a-f0-9]{64}$/u.test(supplied || '') || supplied !== sha256Json(body)) throw new Error('review_request指纹无效');
}

function assertRequestMatches(actual, expected, label = 'review_request') {
  verifyRequest(actual, expected.type);
  verifyRequest(expected, expected.type);
  if (JSON.stringify(canonical(actual)) !== JSON.stringify(canonical(expected))) throw new Error(`${label}与当前输入快照不一致`);
  return actual;
}

function buildScriptRequest(input) {
  const selected = input.selected_scene_count;
  const counts = [...new Set([4, 5, 6, selected])].sort((left, right) => left - right);
  return sealRequest({
    schema_version: 2,
    type: 'script-review-request',
    episode: input.episode,
    identity: {
      source_sha256: input.source_sha256,
      script_sha256: input.script_sha256,
      spec_sha256: input.spec_sha256,
      checker_rules_sha256: input.checker_rules_sha256,
      candidate_sha256: input.candidate_sha256,
    },
    warning_ids: (input.warning_ids || []).slice(),
    scene_count: {
      selected,
      option_counts: counts,
      boundary_after_scenes: Array.from({ length: Math.max(0, selected - 1) }, (_, index) => index + 1),
    },
  });
}

function buildStoryboardRequest(input) {
  return sealRequest({
    schema_version: 2,
    type: 'storyboard-review-request',
    episode: input.episode,
    mode: input.mode,
    identity: {
      source_sha256: input.source_sha256,
      script_sha256: input.script_sha256,
      storyboard_sha256: input.storyboard_sha256,
      spec_sha256: input.spec_sha256,
      checker_rules_sha256: input.checker_rules_sha256,
    },
    warning_ids: (input.warning_ids || []).slice(),
    stages: ['MAPPING', 'VISUAL'],
  });
}

function singleLine(value, label) {
  if (typeof value !== 'string' || !value.trim() || /[\r\n]/u.test(value)) throw new Error(`${label}必须是单行非空文本`);
  return value.trim();
}

function requirePassDecision(decision, type, request) {
  if (!decision || decision.schema_version !== 2 || decision.type !== type) throw new Error('Checker decision基础字段无效');
  if (decision.episode !== request.episode || decision.request_sha256 !== request.request_sha256) throw new Error('Checker decision与当前review_request不一致');
  if (decision.verdict !== 'PASS' || !Array.isArray(decision.issues) || decision.issues.length !== 0) throw new Error('只有无issues的PASS decision可以组装正式凭证');
}

function warningDecisions(request, decisions, required) {
  if (!required) {
    if (!Array.isArray(decisions) || decisions.length !== 0) throw new Error('当前阶段不得承载warning判断');
    return [];
  }
  if (!Array.isArray(decisions) || decisions.length !== request.warning_ids.length) throw new Error('warning_decisions数量与review_request不一致');
  const byIndex = new Map();
  decisions.forEach((item) => {
    if (!item || !Number.isInteger(item.index) || item.index < 0 || item.index >= request.warning_ids.length || byIndex.has(item.index)) throw new Error('warning_decisions包含无效或重复index');
    if (!['ACCEPT', 'FALSE_POSITIVE'].includes(item.decision)) throw new Error(`warning_decisions[${item.index}]决定无效`);
    byIndex.set(item.index, { id: request.warning_ids[item.index], decision: item.decision, reason: singleLine(item.reason, `warning_decisions[${item.index}].reason`) });
  });
  return request.warning_ids.map((_, index) => byIndex.get(index));
}

function assembleScriptReview(request, decision) {
  verifyRequest(request, 'script-review-request');
  requirePassDecision(decision, 'script-review-decision', request);
  const scene = decision.scene_count_decision;
  if (!scene || scene.minimum_executable !== true || !Array.isArray(scene.options) || !Array.isArray(scene.boundary_audit)) throw new Error('scene_count_decision结构无效');
  if (scene.selected !== request.scene_count.selected) throw new Error('Checker decision采用场数与当前草稿场数不一致');
  const optionCounts = new Set(request.scene_count.option_counts);
  if (scene.options.length !== optionCounts.size) throw new Error('scene_count_decision.options未覆盖review_request要求');
  const seenOptions = new Set();
  scene.options.forEach((item) => {
    if (!item || !optionCounts.has(item.scene_count)) throw new Error('scene_count_decision.options包含无效场数');
    if (seenOptions.has(item.scene_count)) throw new Error('scene_count_decision.options包含重复场数');
    const expected = item.scene_count === request.scene_count.selected ? 'ACCEPT' : 'REJECT';
    if (item.decision !== expected) throw new Error(`${item.scene_count}场决定必须为${expected}`);
    singleLine(item.reason, `${item.scene_count}场理由`);
    seenOptions.add(item.scene_count);
  });
  if (seenOptions.size !== optionCounts.size) throw new Error('scene_count_decision.options未覆盖全部候选场数');
  const boundarySet = new Set(request.scene_count.boundary_after_scenes);
  if (scene.boundary_audit.length !== boundarySet.size) throw new Error('boundary_audit未覆盖全部边界');
  const seenBoundaries = new Set();
  scene.boundary_audit.forEach((item) => {
    if (!item || !boundarySet.has(item.after_scene) || item.decision !== 'PASS') throw new Error('boundary_audit包含无效边界决定');
    if (seenBoundaries.has(item.after_scene)) throw new Error('boundary_audit包含重复边界');
    singleLine(item.reason, `边界${item.after_scene}理由`);
    seenBoundaries.add(item.after_scene);
  });
  if (seenBoundaries.size !== boundarySet.size) throw new Error('boundary_audit未覆盖全部边界');
  return {
    schema_version: 1,
    episode: request.episode,
    verdict: 'PASS',
    review_request_sha256: request.request_sha256,
    ...request.identity,
    issues: [],
    warnings: warningDecisions(request, decision.warning_decisions, true),
    scene_count_decision: {
      selected: request.scene_count.selected,
      minimum_executable: true,
      options: scene.options,
      boundary_audit: scene.boundary_audit,
    },
    semantic_state: decision.semantic_state,
  };
}

function assembleStoryboardStage(request, decision, expectedStage) {
  verifyRequest(request, 'storyboard-review-request');
  requirePassDecision(decision, 'storyboard-stage-decision', request);
  if (decision.stage !== expectedStage || !request.stages.includes(expectedStage) || decision.mode !== request.mode) throw new Error(`${expectedStage} decision阶段或模式不一致`);
  return {
    schema_version: 1,
    type: 'storyboard-stage',
    stage: expectedStage,
    episode: request.episode,
    mode: request.mode,
    verdict: 'PASS',
    review_request_sha256: request.request_sha256,
    ...request.identity,
    issues: [],
    warnings: warningDecisions(request, decision.warning_decisions, expectedStage === 'VISUAL'),
    semantic_state: decision.semantic_state,
  };
}

function findJsonEnd(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}' && --depth === 0) return index + 1;
  }
  return -1;
}

function extractJson(text, markers) {
  for (const marker of markers) {
    const markerIndex = text.lastIndexOf(marker);
    if (markerIndex < 0) continue;
    const start = text.indexOf('{', markerIndex);
    if (start < 0) throw new Error(`${marker}后缺少JSON对象`);
    const end = findJsonEnd(text, start);
    if (end < 0) throw new Error(`${marker} JSON对象不完整`);
    try { return { marker, value: JSON.parse(text.slice(start, end)) }; }
    catch (error) { throw new Error(`${marker}不是合法JSON：${error.message}`); }
  }
  let candidate = text.trim();
  const fenced = candidate.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu);
  if (fenced) candidate = fenced[1].trim();
  if (!candidate.startsWith('{') || !candidate.endsWith('}')) {
    if (/review_decision|scene_count_validation|```json/iu.test(text)) {
      throw new Error(`Checker输出是旧版或非协议报告；必须严格输出 ${markers[0]}: 加可解析JSON对象，不得使用 review_decision、scene_count_validation 或Markdown围栏`);
    }
    throw new Error(`Checker输出缺少 ${markers.join(' 或 ')}`);
  }
  try { return { marker: 'RAW_JSON', value: JSON.parse(candidate) }; }
  catch (error) { throw new Error(`Checker裸JSON不是合法JSON：${error.message}`); }
}

module.exports = {
  assertRequestMatches,
  assembleScriptReview,
  assembleStoryboardStage,
  buildScriptRequest,
  buildStoryboardRequest,
  extractJson,
  verifyRequest,
};
