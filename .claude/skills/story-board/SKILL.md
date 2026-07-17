---
name: story-board
description: 将已审核的15秒分场剧本转换为可执行的AI视频分镜，并负责初始化分镜目录、范围预规划、固定三集批量调度、逐集闭环门禁、单集任务包、状态诊断、修复、检查、跳过、发布、manifest锁定、安全清理、恢复未锁正式分镜和维护连续性；仅在用户明确指定 --from-prose 时直接从正文适配。用户提到“分镜”“写分镜”“分镜脚本”“出分镜”“批量分镜”“先规划再写分镜”“检查分镜”“恢复分镜草稿”“修复分镜状态”“清理分镜临时文件”“story-board”，或使用 /story-board init|write|plan|range-plan|prepare|next-batch|check|status|doctor|repair|recover-draft|resume-publish|skip|unskip|publish|cleanup 时使用。
---

# 漫剧分镜

把已审核的分场剧本转换成可生成、可配音、可连续剪辑的分镜脚本。剧本决定“发生什么”和场景边界，分镜只决定“怎么呈现”；默认不回查正文忠实度，只有显式 `--from-prose` 才把正文作为输入。

## Claude Code执行门禁

- 本Skill使用Claude Code项目级 `.claude/skills/story-board/SKILL.md`、`.claude/agents/storyboard-checker.md` 和共享 `.claude/settings.json`；个人Hook可继续放在 `.claude/settings.local.json`。
- `PreToolUse` 必须注册 `.claude/hooks/guard-formal-artifacts.js`，拦截 `Write|Edit|MultiEdit|Bash` 直接修改正式剧本/分镜、进度、状态、运行日志和manifest。Hook拦截后不得换用其他写入命令绕过。
- 首次安装、复制到新项目或 `doctor` 返回 `CLAUDE_HOOK_MISSING` 时，运行 `node .claude/skills/story-board/scripts/install-claude-hook.js` 合并项目级Hook配置，然后新开Claude Code会话。
- Writer只允许写隐藏草稿；正式文件只允许发布器生成。每集没有同时取得Checker PASS、manifest、完成进度和匹配状态前，不得开始下一集。
- Skill、Checker、规范或Hook更新后必须新开Claude Code会话；旧会话不得继续长范围批量任务。

## 双 agent 强制架构

所有 `write` 和 `check` 任务必须使用两个职责隔离的 agent：

- **主 agent（Writer）**：读取素材、分析、写作、按检查意见修订和维护文件；不得自行宣布语义检查通过。
- **两个 `storyboard-checker` 实例**：`MAPPING` 只读检查剧本到分镜的事件/台词映射和连续性；`VISUAL` 只读检查时长、镜头可执行性、格式和警告语义。`SCRIPT_MODE` 以已锁定剧本为唯一剧情依据，正文不参与忠实度门禁。

在 Claude Code 中对同一份不可变草稿并发启动两个独立的 `Agent(subagent_type: "storyboard-checker")`，分别传入 `REVIEW_STAGE: MAPPING` 和 `REVIEW_STAGE: VISUAL`，显式使用前台运行、固定模型和同一集上下文，各自保存只含语义决定的 `STAGE_DECISION_JSON`；两阶段都必须绑定同一个 packet 的 `review_request.request_sha256`，本地 `merge-storyboard-stage-reviews.js` 再组装并合并正式阶段凭证，不替代语义审查。API/超时等调用失败只重跑失败阶段；只要修复实际改变草稿SHA或上游锁，两个阶段凭证都失效，必须两阶段复检。两阶段最终都必须整集PASS。

每个阶段单次最多等待5分钟，最后一次工具调用或文本活动后180秒无新输出即终止；API解析失败、网络/网关错误、模型过载、子代理提前终止和超时都归为调用失败，不等同于内容FAIL。首次真实失败只允许用同一输入重试该阶段一次，保留另一阶段原始凭证；第二次仍失败才报告 `BLOCKED: storyboard-checker unavailable or non-returning at <STAGE>`。不得把调用层失败伪装成内容FAIL，也不得退化为主agent自写自审。

## 读取顺序

执行任何写作前：

1. 向上查找包含 `分镜规范.md` 的项目根目录，不使用硬编码盘符。
2. 读取项目根目录的 `分镜规范.md` 全文。
3. 默认进入 `SCRIPT_MODE`：读取 `剧本/00_剧本进度.txt` 和 `剧本/第XX集.md`，确认该集状态为“已完成”。“已完成”表示正式剧本已经 Script Checker PASS 且通过 `validate-script.js`。
4. `SCRIPT_MODE` 不把正文作为分镜审查门禁；只把已锁定正式剧本作为剧情依据。
5. 只有命令明确包含 `--from-prose` 时进入 `PROSE_FALLBACK`，允许在剧本缺失时直接从正文适配，并在结果和分镜状态中标注绕过剧本层。
6. 若剧本存在但状态不是“已完成”，不得自动回退正文，返回 `SCRIPT_MISSING_OR_UNAPPROVED`。
7. 读取 `分镜稿/00_分镜状态.md` 中相关的视觉锚点、分集衔接和伏笔条目（存在时）。
8. 确认 `.claude/agents/storyboard-checker.md` 存在且可调用两次。
9. 确认 `.claude/settings.json` 或 `.claude/settings.local.json` 已为 `Write|Edit|MultiEdit|Bash` 注册共享 `guard-formal-artifacts.js`；缺失时停止写作并报告 `BLOCKED: CLAUDE_HOOK_MISSING`，提示运行安装脚本，不得退化为软约束。

规则权威层级固定为：根目录 `分镜规范.md` 是唯一创作规则和约束等级来源；本文件只负责工作流、命令、文件、Agent协作和状态门禁。若发现冲突，停止当前集并报告冲突，不由Agent自行选择较宽规则。

## 命令

| 命令 | 行为 |
|---|---|
| `/story-board init` | 初始化 `分镜稿/` 及状态文件；已有文件不覆盖 |
| `/story-board status` | 汇总待写、完成、跳过、阻塞数量，并显示伪完成、草稿、正式文件与进度不一致等问题 |
| `/story-board doctor` | 只读诊断分镜状态机问题；存在ERROR时返回非零退出码，不修改文件 |
| `/story-board repair [--apply]` | 默认预览修复；加 `--apply` 后把伪完成或正式/进度不一致集降级阻塞并补运行日志 |
| `/story-board write 第X集` | 写单集；已有成品复验通过才跳过，存在草稿时自动恢复 |
| `/story-board write 第X-Y集` | 按集顺序批量写；已完成或跳过可略过，新处理集失败或阻塞时停止整批 |
| `/story-board write 第X集 --force` | 备份已有成品后重写；不能覆盖“跳过”状态 |
| `/story-board plan 第X-Y集` | 创建可恢复的批量调度计划，默认每批3集，最大3集；只负责拆批和门禁 |
| `/story-board range-plan 第X-Y集` | 先侦察目标范围，生成范围规划、风险表和批量调度计划；适合1-20、1-40、全量等长范围任务 |
| `/story-board next-batch` | 返回固定三集批次、该批待处理集和当前唯一可处理集；自动跳过已完成或跳过集，遇到阻塞或上游剧本问题立即停止 |
| `/story-board batch-status` | 查看当前批量调度计划、完成/跳过/待写/阻塞统计和下一批 |
| `/story-board prepare 第X集` | 为单集生成轻量分镜任务包；SCRIPT_MODE包含剧本与衔接，PROSE_FALLBACK才包含正文 |
| `/story-board publish 第X集` | 发布已通过Checker的草稿；review因草稿、模式或上游输入变化过期时自动归档并提示 `resume-check → MAPPING/VISUAL`，活动修复由恢复入口自动使用 `write --repair`；正式分镜已存在时默认拒绝覆盖 |
| `/story-board publish 第X集 --checker-output <file>` | 仅作为显式旧版单Checker兼容入口；正常新流程必须使用绑定 packet request 的 `MAPPING` + `VISUAL` 阶段 `STAGE_DECISION_JSON` |
| `/story-board publish 第X集 --mapping-output <file> --visual-output <file>` | 校验两个阶段的同一 request 后组装并合并正式凭证；旧review先归档，外层同名包装自动规范化 |
| `/story-board publish 第X集 --replace` | 用已通过Checker的新草稿覆盖正式分镜，先备份旧版；不能覆盖“跳过”状态 |
| `/story-board cleanup --scope batch [--apply]` | 默认只预览；清理已锁定完成或跳过集的可再生成packet，不删除范围调度 |
| `/story-board cleanup --scope range [--apply]` | 仅在整个规划范围完成后清理packet、范围规划和批量调度；未完成时确定性拒绝 |
| `/story-board recover-draft 第X集` | 将未锁正式分镜复制回 `.第XX集.draft.txt` 供修复，不删除正式分镜，并把该集标为阻塞 |
| `/story-board resume-publish 第X集` | 草稿、最终review或双阶段输出已存在时继续发布，默认按 `--replace` 覆盖未锁正式分镜 |
| `/story-board resume-check 第X集` | 复验草稿、刷新任务包；保留已完成阶段，只重跑缺失或失败阶段 |
| `/story-board write 第X集 --from-prose` | 明确绕过剧本层，从正文直接适配；不得静默启用 |
| `/story-board check [第X集] [--from-prose]` | 只读执行确定性检查；通过后返回 `CHECKER_REQUIRED` 和退出码2，Claude Code必须继续调用 `storyboard-checker` |
| `/story-board skip 第X集` | 仅把进度标为“跳过”，不删除已有文件 |
| `/story-board unskip 第X集` | 取消跳过；正式文件复验通过才恢复“已完成”，否则为“待写”或“阻塞” |
| `/story-board unblock 第X集` | 只在已有正式锁或确认恢复流程后解除阻塞，不伪造PASS |

完成、跳过、阻塞等状态只能通过统一脚本写入，Agent不得手改 `00_分镜进度.txt`、`00_分镜状态.md` 或后续锁定字段。优先使用统一入口：

```powershell
node .claude/skills/story-board/scripts/story-board.js init --book "书名"
node .claude/skills/story-board/scripts/story-board.js status --book "书名"
node .claude/skills/story-board/scripts/story-board.js doctor --book "书名"
node .claude/skills/story-board/scripts/story-board.js repair --book "书名" --apply
node .claude/skills/story-board/scripts/story-board.js check --book "书名" --episode X
node .claude/skills/story-board/scripts/story-board.js publish --book "书名" --episode X
node .claude/skills/story-board/scripts/story-board.js publish --book "书名" --episode X --checker-output "书名/分镜稿/.第XX集.checker.txt"
node .claude/skills/story-board/scripts/story-board.js publish --book "书名" --episode X --replace
node .claude/skills/story-board/scripts/story-board.js recover-draft --book "书名" --episode X
node .claude/skills/story-board/scripts/story-board.js resume-publish --book "书名" --episode X
node .claude/skills/story-board/scripts/story-board.js range-plan --book "书名" --from 1 --to 40 --batch-size 3
node .claude/skills/story-board/scripts/story-board.js next-batch --book "书名"
node .claude/skills/story-board/scripts/story-board.js batch-status --book "书名"
node .claude/skills/story-board/scripts/story-board.js cleanup --book "书名" --scope batch --apply
node .claude/skills/story-board/scripts/story-board.js cleanup --book "书名" --scope range --apply
node .claude/skills/story-board/scripts/story-board.js prepare --book "书名" --episode X
node .claude/skills/story-board/scripts/story-board.js write --book "书名" --episode X
node .claude/skills/story-board/scripts/story-board.js write --book "书名" --episode X --force
node .claude/skills/story-board/scripts/story-board.js skip --book "书名" --episode X --reason "原因"
node .claude/skills/story-board/scripts/story-board.js unskip --book "书名" --episode X
```

批量任务默认每批1-3集。用户只说“写分镜”且未给集数时，从 `00_分镜进度.txt` 选择第一集“待写”且剧本状态为“已完成”的集数；无法唯一确定书目时再询问。

## 批量调度

当用户要求生成长范围分镜（如第1-20集、第1-40集、全量分镜）时，不要要求用户手动分段下达。必须由主Agent自动调度：

1. 先运行 `init` 和 `doctor`。存在状态机 `ERROR` 时停止，先 `repair --apply` 或报告用户；不得绕过伪完成、失锁或正式文件/进度不一致问题。
2. 优先创建范围规划；它会同时写入批量调度计划：

```powershell
node .claude/skills/story-board/scripts/story-board.js range-plan --book "书名" --from X --to Y --batch-size 3
```

默认 `SCRIPT_MODE` 会提前检查目标范围内正式剧本是否存在且已锁定；剧本缺失或未锁定时返回 `SCRIPT_MISSING` / `SCRIPT_UNLOCKED`，不得静默改用正文。只有用户明确要求从正文直出时，才追加 `--from-prose`；这不是原著忠实度门禁。

3. 每轮运行：

```powershell
node .claude/skills/story-board/scripts/story-board.js next-batch --book "书名"
```

4. `next-batch` 使用从范围起点划分的固定批次，默认每批3集，并同时返回当前唯一可处理集。只处理这个当前集；统一入口会用 `SEQUENTIAL_GATE` 拒绝提前准备、写作或发布同批后续集。每写一集前先生成任务包或登记写作入口：

```powershell
node .claude/skills/story-board/scripts/story-board.js prepare --book "书名" --episode X
node .claude/skills/story-board/scripts/story-board.js write --book "书名" --episode X
```

5. 逐集执行 `write/prepare → Writer写入 .第XX集.draft.txt → write复验草稿 → MAPPING与VISUAL并发Checker → merge → publish → 复验`。只有Checker阶段FAIL且实际修改草稿时才重新write并复检；调用层失败只重跑失败阶段。只有当前集正式文件、manifest、完成进度、PASS状态和输入锁全部匹配后，调度器才放行下一集；不得并行写多集后统一补状态。正式 `第XX集.txt` 只能由 `publish` 从已PASS草稿生成；Writer不得直接创建或覆盖正式分镜文件。任务包只减少重复读取和整理成本，不能替代剧本阅读、Checker审查或发布锁。Writer必须按根 `分镜规范.md` 写清每镜核心事件、动作起止、必要轴线、声音类型和内容安全，不得只写“继续上一镜/动作承接上一镜”。
6. 每集发布锁定成功后统一入口自动更新累计状态和 `00_分镜完成总结.md`，删除该集 `.packet.json`、阶段原始输出、review和草稿，历史正式稿收敛为最近1份。发布失败、阻塞或未锁定时保留恢复所需文件。整个规划范围完成后自动删除范围规划和批量调度；`cleanup` 只作为旧数据迁移或中断补清理入口。
7. `range-plan/plan` 创建时对上游剧本执行完整锁校验并保存逐集快照；快照绑定该集正文、正式剧本、manifest及manifest中Checker已采纳的切分结论，不绑定会因其他集发布而变化的整份进度/状态文件，也不把后续规范升级当作旧剧本失锁。`prepare/write/publish` 在快照失效时回退完整上游校验。SCRIPT_MODE packet必须携带 `upstream_lock.accepted_scene_split`；分镜只核对当前草稿是否落实该场景边界，不重新裁判4-6或擅自改场数。`write` 通过后必须刷新 packet 的草稿SHA、warning快照和上游锁信息。
8. 任一新处理集出现 `FAIL`、`BLOCKED`、`DURATION_CONFLICT`、`SCRIPT_DURATION_CONFLICT`、`SCRIPT_SCENE_SPLIT_REQUIRED`、`SOURCE_MISSING`、`SCRIPT_MISSING`、`SCRIPT_UNLOCKED`、`COMPLETED_WITHOUT_LOCK`、`FORMAL_WITH_PENDING_STATUS` 时停止整个长范围调度，并把失败集、原因和已完成批次告知用户。

范围规划产物：

```text
分镜稿/00_分镜范围规划.md
分镜稿/00_分镜范围规划.json
分镜稿/00_分镜批量调度.json
分镜稿/.第XX集.packet.json
```

`00_分镜范围规划.md/json` 记录剧本锁定、分镜进度、正式/草稿状态、剧本场数、台词密度、基础风险和固定批次。`.第XX集.packet.json` 在 `SCRIPT_MODE` 只记录正式剧本和衔接上下文，在 `PROSE_FALLBACK` 才记录正文。它们都是可再生成的辅助文件，不是完成凭证；发布成功自动清理。完成必须同时满足正式文件、`00_分镜进度.txt`、累计状态、`00_分镜完成总结.md`、发布复验和 `.第XX集.manifest.json`。

覆盖规则：

- 用户说“重写第X集/重新生成第X-Y集/覆盖分镜”时，创建带 `--replace` 的批量计划；按 `--force` 写作并在发布时使用 `--replace`。计划记录 `completed_episodes`，已完成集也会进入重写队列。
- 默认不覆盖已完成正式分镜；已有正式分镜且无 `--force/--replace` 时只复验，通过即跳过。
- `跳过` 优先级最高；`--force` 和 `--replace` 都不能覆盖跳过集，必须先执行 `unskip`。
- 覆盖前必须把旧正式分镜备份到 `分镜稿/.history/第XX集/正式-时间戳-哈希.txt`。
- 覆盖不是跳过Checker；新草稿仍必须经过确定性校验和MAPPING/VISUAL两个阶段PASS。

## 初始化

从 `正文/第*.md` 推断实际集数，不预设60集。创建：

```text
分镜稿/
  00_分镜进度.txt
  00_分镜状态.md
  00_分镜完成总结.md（首次发布后出现，后续累计更新）
  00_分镜运行日志.md
  00_分镜批量调度.json（仅在创建批量计划后出现）
  00_分镜范围规划.md/json（仅在创建范围规划后出现）
  .第XX集.packet.json（仅在单集prepare后出现）
  .第XX集.manifest.json（仅在正式发布成功后出现）
```

- init不得创建任何 `第XX集.txt` 正式成品。
- 进度文件每集只能有一行：`第XX集：待写 | 已完成 | 跳过 | 阻塞`。
- `00_分镜状态.md` 统一保存跨集稳定视觉锚点、分集结尾衔接、相关伏笔和最小审核记录。
- `00_分镜运行日志.md` 记录草稿、检查、返修、发布失败、阻塞和修复动作；它不是完成凭证。
- 分集审核条目统一使用 `### 第XX集审核`；记录模式、Checker结论、场景/镜头数、视觉锚点、人物/道具变化、结尾镜头状态和下一集约束。SHA和输入路径只保存在manifest。
- 视觉锚点不得写全书结尾的动态状态；SCRIPT_MODE从剧本和上一集衔接推导，PROSE_FALLBACK才参考正文。
- 无法可靠确认的伏笔不写入，不凭空补造首次出现集数。

## 写作流程

### 1. 预检

- SCRIPT_MODE确认已锁定剧本存在且可读；PROSE_FALLBACK再确认正文存在且可读。
- 先运行 `story-board.js init --book "书名"`；它只创建缺失状态文件，不改已有进度和审核记录。
- 开始写作前运行 `story-board.js doctor --book "书名"`；存在 `COMPLETED_WITHOUT_LOCK`、`FORMAL_WITH_PENDING_STATUS` 等状态机错误时先执行 `repair --apply` 或报告用户，不得继续批量写作。
- 写作入口必须运行 `story-board.js write --book "书名" --episode X`。该命令只生成任务包或检查 `.第XX集.draft.txt`，不会生成正式 `第XX集.txt`；发现正式文件缺少 `.manifest.json` 时必须阻塞，不能继续当作完成品。
- `SCRIPT_MODE` 下确认正式剧本存在、进度为“已完成”，并先运行 `validate-script.js`；失败时返回 `SCRIPT_MISSING_OR_UNAPPROVED`，不得生成分镜。
- `PROSE_FALLBACK` 只由显式 `--from-prose` 启用；剧本存在但未通过时不得绕过，必须先修复并重新审核剧本。
- 确认目标集未标记“跳过”。
- `skip` 优先级高于 `--force`：`--force` 只跳过“已有分镜”保护，不能取消“跳过”状态。目标集已跳过时必须先执行 `/story-board unskip 第X集`，再执行 write。
- 已有正式分镜且无 `--force` 时，若manifest、当前上游输入、正式分镜和状态锁匹配，则直接跳过，不重复调用Checker；manifest中的规范与Checker规则SHA是发布时版本记录，不与当前规则文件追溯比对。上游输入、正式分镜或状态锁变化，或确定性校验失败时才标记“阻塞”并返回 `EXISTING_OUTPUT_INVALID`。
- 正式文件不存在但 `.第XX集.draft.txt` 存在时自动恢复：先运行对应模式的确定性校验，修复机械错误后继续Checker；不得静默覆盖草稿。
- 使用 `--force` 时先备份已有正式分镜；发布覆盖时由 `publish --replace` 备份到 `.history/第XX集/`。
- 读取上一集分镜结尾和 `00_分镜状态.md` 中的分集衔接。若两者不一致，以实际分镜为准并修正状态条目。

### 2. 锁定场景映射

`SCRIPT_MODE` 原则上直接采用已审核剧本的场景边界，正式分镜必须与当前已审核版本保持严格映射：

- `【场景N】` 一一对应 `第X集场景N`。
- 不得静默拆分、合并、删除、增加、换序或跨场移动关键事件与台词。
- 台词和事件若无法在对应15秒场景内执行，但尚不能确定必须拆场，返回 `SCRIPT_DURATION_CONFLICT`，退回 `story-script` 修订；分镜阶段不得自行压缩剧情解决。
- 若动作可读性、多人调度或生成稳定性确需把一个剧本场景拆成两个连续场景，返回 `SCRIPT_SCENE_SPLIT_REQUIRED`，记录原场景、建议拆分点、动作链依据和预计新增时长。随后停止分镜发布，由 `story-script` 以正式PASS版创建同集草稿，回写场次和预计总时长，经Script Checker复审后用 `publish --replace` 发布。不得新增剧情或随意合并场景；剧本重新PASS前，原分镜草稿不得继续发布。
- 根据剧本场景建立镜头覆盖表：事件/台词 → 镜头编号 → 时间预算。
- 结合上一集分镜结尾，核对地点、时间、人物、道具、动作和情绪承接。

`PROSE_FALLBACK` 才建立正文事件适配表，提取事件顺序、说话人、动作因果、关键揭示、可压缩重复信息和时长预算，再按叙事单元切场。4—6场是建议范围，不是硬限制；不得改变说话人、人物关系、能力因果或伏笔顺序。

若正文自己发生时间倒退或与上集重叠，明确标注“闪回/时间回拨”，或调整上一集结束位置；不得无提示地让黄昏接在入夜之后。

### 3. 应用根分镜规范

创作规则、约束等级、镜头数量、台词预算、多人动作、人物表演、连续性、声音类型、自然语言场景描述、内容安全和正式输出格式，只以项目根 `分镜规范.md` 为准。写作前完整读取该文件，不在本 skill 重复维护第二套规则。

执行时特别保证：

- 硬性规则和适用的条件规则全部满足；建议规则只用于导演判断，不为了满足建议机械改镜；
- 镜头数量由剧情和动作链决定，允许1—2镜长镜头及必要的7—8镜快速场面；
- 多人场面不按人数直接拆镜，重点写清主次、动作顺序、路线、结束站位和武器归属；
- 把剧本情绪锚点转化为当前景别可见的视线、停顿、呼吸、手部、姿态或必要面部变化；不得凭空增加人物态度，不在远景或背影中堆砌不可见的眉眼细节；
- 多人及战斗场面先保证交互关系、动作路线、武器归属和结果，再在发现、判断、犹豫、受阻或决策节点加入必要表演；
- 正式环境描述使用自然语言，不输出“主光源、空间结构、角色活动区域、初始站位”等内部字段；
- 情绪和微表情直接写进镜头自然语言，不输出“微表情、情绪变化、面部表演、身体反应”等固定字段；
- 只写 `.第XX集.draft.txt`，不得直接创建或覆盖正式 `第XX集.txt`。

### 4. 双 agent 检查和写入

先按输入模式执行确定性校验，机械错误未清零时不得调用Checker。

- `SCRIPT_MODE` 和 `PROSE_FALLBACK` 都先由Writer完成整集临时稿，再分别调用 `MAPPING` 与 `VISUAL` 阶段Checker；两份阶段决策绑定同一 packet request 和草稿SHA，不能复制或手动补SHA。
- `MAPPING` 审事件/台词/人物/道具/跨场衔接；`VISUAL` 审15秒容量、镜头可执行性、轴线、景别、声音、格式和机械warning。两者职责不重叠，不重新审原著忠实度。
- Checker返回 `FAIL` 时Writer一次性修复完整问题清单。同一问题连续两轮仍失败时返回 `BLOCKED: REPEATED_REPAIR_FAILURE`。Checker必须核对表演的剧本依据、景别可见性、真实情绪与外在掩饰的连续性，以及多人、战斗和高信息量对白中的表演负载。
- 全部检查通过后再次运行确定性校验；任一步失败都不得生成正式文件。

运行：

```powershell
node .claude/skills/story-board/scripts/validate-storyboard.js "书名/分镜稿/.第XX集.draft.txt" --script "书名/剧本/第XX集.md" --json
```

`PROSE_FALLBACK` 改用：

```powershell
node .claude/skills/story-board/scripts/validate-storyboard.js "书名/分镜稿/.第XX集.draft.txt" --from-prose --json
```

验证失败时由 Writer 修复，并重新运行受影响的阶段；草稿SHA或上游输入变化后两阶段必须重新绑定。重新执行 `write/resume-check` 时自动归档不匹配的最终review，并复用仍与当前输入匹配的阶段输出；不得手工删除后补SHA。`SCRIPT_MODE` 提交正式剧本、分镜草稿、规范和Checker规则SHA，不提交正文作为忠实度依据；`PROSE_FALLBACK` 才提交正文SHA。两个阶段都PASS后运行 `merge-storyboard-stage-reviews.js`，由本地工具根据 request 组装最终凭证；无 `ERROR` 且所有 `WARNING` 已由VISUAL判断后，才能统一入口发布。

```powershell
node .claude/skills/story-board/scripts/story-board.js publish --book "书名" --episode X --mapping-output "书名/分镜稿/.第XX集.mapping-checker.txt" --visual-output "书名/分镜稿/.第XX集.visual-checker.txt"
```

重写已有正式分镜时追加 `--replace`。发布器会拒绝覆盖“跳过”状态，覆盖前备份旧正式分镜，并在同一事务中安装草稿、写入 `.manifest.json`、更新进度和状态、执行复验；失败时回滚正式分镜、manifest、进度和状态。若发现 `第XX集.txt` 缺少 `.第XX集.manifest.json`，它只是未锁正式分镜；执行 `recover-draft` 复制回草稿，重新Checker后用 `resume-publish` 或 `publish --replace` 发布。

### 5. 更新状态

全部通过后：

- 原子替换进度文件中本集唯一一行，不追加重复行。
- 在 `00_分镜状态.md` 中按集数upsert模式、场景/镜头数、视觉锚点、分集衔接和最小审核记录；只记录实际分镜内容，不保留逐轮调试日志。SHA和路径只进入manifest。
- 失败或未完成时不得标记“已完成”。

正式文件与状态更新后必须再运行一次只读校验，确认进度、正式文件、输入模式和manifest一致；`SCRIPT_MODE`只校验正式剧本SHA，`PROSE_FALLBACK`才校验正文SHA。

发生 `SCRIPT_DURATION_CONFLICT` 或 `SCRIPT_SCENE_SPLIT_REQUIRED` 时：分镜标记“阻塞”，记录冲突场景；上游剧本进入待修复流程并重新经过Script Checker。剧本重新PASS且场景数、预计总时长和SHA锁同步更新后，本集已有分镜草稿全部视为失效，按新剧本整集重检。

批量写作中，“已完成”或“跳过”可单独略过；任何本次新处理集返回 `FAIL/BLOCKED/DURATION_CONFLICT/SCRIPT_DURATION_CONFLICT/SCRIPT_SCENE_SPLIT_REQUIRED` 时立即停止当前批次，不继续后续集。

## 检查命令

`check` 必须只读：

- CLI只负责确定性阶段；确定性通过后返回 `BLOCKED CHECKER_REQUIRED` 和退出码2是正常门禁信号，主Agent必须随即调用独立Checker并以其结论完成检查；

- 正式文件不存在但目标草稿存在时检查草稿并标注 `DRAFT_ONLY`，不得宣称完成；
- `SCRIPT_MODE` 读取正式剧本、分镜、上一集结尾和状态文件；正文不作为剧情忠实度门禁。`PROSE_FALLBACK` 才读取正文并在报告中明确标注。
- 按状态记录的模式运行确定性校验：`SCRIPT_MODE` 必须带 `--script`，`PROSE_FALLBACK` 必须带 `--from-prose`。
- 强制调用两个独立 `storyboard-checker` 实例执行MAPPING与VISUAL语义审查；本地合并器只做结构校验和凭证合并。
- 输出全部问题并给出场景、镜头和原因。合并报告采用以下映射：Checker 的 `BLOCKER / MAJOR / MINOR` 均记为阻塞性 `ERROR`，同时保留原严重度，如 `[ERROR/BLOCKER]`；确定性脚本的 `ERROR` 保持阻塞，`WARNING` 需人工判断，`NOTE` 不阻塞。
- 不因格式合格就宣称内容合格。
- 必须检查根规范新增项：每镜独立可理解、动作起止、轴线条件、内心独白/旁白/低声自语、场景级默认速度、内容安全和无字幕/画面文字/水印/BGM。
- Checker 不可用时返回 `BLOCKED`，不得由 Writer 替代。

## 完成标准

完成标准按模式判断：`SCRIPT_MODE` 必须绑定已审核剧本及匹配SHA、剧本与分镜一一对应、MAPPING与VISUAL整集PASS；`PROSE_FALLBACK` 必须绑定正文、明确记录模式、正文节拍覆盖完整、MAPPING与VISUAL整集PASS。两种模式都必须满足台词可执行、时间轴连续、格式统一、确定性校验无错误且状态无伪完成。
### 批量修复稿交接

当 `story-review` 已经完成并产生分镜修复草稿时，先运行：

```powershell
node .claude/skills/story-board/scripts/story-board.js adopt-repair --book "书名" --from X --to Y
node .claude/skills/story-board/scripts/story-board.js adopt-repair --book "书名" --from X --to Y --apply
node .claude/skills/story-board/scripts/story-board.js write --book "书名" --episode X --from-prose --repair
```

该流程只接管需要重新审查的 `.第XX集.draft.txt`。同内容草稿只有在当前正式分镜、manifest、上游输入和状态锁全部可信，且manifest保存合法发布时规范/Checker版本记录时才恢复为 `RESTORED`；旧锁失效时也必须进入重新Checker队列。`--apply` 会按完整SHA判断并归档旧 review、MAPPING/VISUAL 输出和 packet，保留活动草稿，写入 `00_分镜修复计划.json`，并将本集置为“阻塞/待Checker”。修复稿可以并发写作和审查，但 `publish` 必须严格按集号顺序执行；活动修复计划会自动启用 `--replace` 并锁定 `SCRIPT_MODE/PROSE_FALLBACK`，正式分镜、进度、状态、summary 和 manifest 仍只在发布事务成功后更新。`--force` 不得用于接管已有修复草稿。

已标记“跳过”的集不会被 `adopt-repair` 接管，必须先显式 `unskip`。统一入口和底层 `publish-storyboard.js` 都会检查修复发布顺序、修复基线SHA、修复模式和发布互斥锁；底层发布器会对计划内修复集自动启用确定性校验的 `--repair` 模式。进程异常退出留下的锁，只有在PID已不存在且超过10分钟时才自动回收。

若底层发布事务已经成功，但上层进程在写回 `00_分镜修复计划.json` 前中断，先预览再应用证据对账：

```bash
node .claude/skills/story-board/scripts/story-board.js repair-reconcile --book "书名"
node .claude/skills/story-board/scripts/story-board.js repair-reconcile --book "书名" --apply
```

该命令只有在正式分镜、manifest、修复草稿SHA、最终SHA、模式、发布时间和完成锁全部互相吻合，且草稿/review已被发布器收敛时，才补记 `PUBLISHED`；不满足条件只报告，不改内容或状态。
