---
name: story-script
description: 将小说式或叙事式漫剧正文转换为通常每集4-6个、每场约15秒、必要时可按最少可执行场数超出推荐区间的分场剧本，并提供可复用的初始化、范围预规划、批量调度、单集任务包、状态诊断、修复、可信锁对账、检查、外部备用Checker、跳过、发布、manifest锁定、覆盖重写、恢复草稿、恢复Checker待审和清理流程。用户提到“正文转剧本”“转换剧本”“分场剧本”“剧本化适配”“批量转剧本”“先规划再写”“重写剧本”“覆盖剧本”“检查剧本”“恢复未锁正式稿”“恢复Checker”“用deepseek”“清理剧本草稿或备份”“story-script”，或使用 /story-script init|write|plan|range-plan|prepare|next-batch|check|external-check|status|doctor|repair|reconcile-locks|recover-draft|resume-publish|resume-check|skip|unskip|publish|cleanup 时使用。
---

# 正文转分场剧本

把正文转换成干净的15秒分场剧本。剧本只定义发生什么、谁说什么、人物如何行动和站位；不写镜头时间段、景别、机位、运镜或渲染风格。

## Claude Code执行门禁

- `PreToolUse` 必须在 `.claude/settings.json` 或 `.claude/settings.local.json` 注册 `.claude/hooks/guard-formal-artifacts.js`，覆盖 `Bash` 和 `Write|Edit|MultiEdit`。
- Hook禁止Agent直接写正式剧本、进度、状态、运行日志和manifest；Writer只写隐藏草稿，发布器负责完成凭证。
- 缺少Hook时 `doctor/prepare/write` 返回 `CLAUDE_HOOK_MISSING`。运行 `node .claude/skills/story-board/scripts/install-claude-hook.js` 后新开Claude Code会话。

## 双 Agent 强制架构

- **主 Agent（Script Writer）**：分析正文、转换整集、修订问题、维护文件；不得自行批准语义结果。
- **`script-checker`（Checker）**：只读审查整集剧本，覆盖内容质量门，并在 PASS 时输出正式凭证；不得写作或修改文件。

在 Claude Code 中调用 `Agent(subagent_type: "script-checker")`；当前项目不是Git仓库时直接使用 `isolation: "remote"`，不得先尝试 `worktree`。

剧本阶段按整集执行：`Writer转换整集 → script-checker → Writer修复（如有问题）→ 复检 → PASS`。Checker PASS 前不得生成正式剧本。

每次调用 `script-checker` 时显式指定 `model: "sonnet"` 和 `run_in_background: false`，不要在活动审核过程中修改 `.claude/agents/script-checker.md`，否则当前未发布review会失效。已发布manifest中的Checker规则SHA是当时发布版本记录，后续规则升级不追溯破坏旧正式稿锁。单次 Checker 调用最多5分钟；最后一次工具调用或文本活动后180秒仍无新输出，立即终止本次调用。`API Error: Failed to parse JSON`、网络/网关错误、模型过载、子代理提前终止和超时都属于调用失败，不代表 Checker 写出了非法审查JSON；普通文字、缺少 `REVIEW_DECISION_JSON`（旧版兼容凭证除外）或JSON结构不合格则属于 `CHECKER_OUTPUT_INVALID`。调用层不使用 Structured Output；Checker 返回的完整普通文本先保存，再由本地 `extract-review-json.js` 提取并组装凭证。

首次真实调用失败时，只允许启动一个新的独立Checker重试一次。重试仍须保留当前阶段审查范围、全部当前WARNING id、五个SHA和Writer内部候选切场表；缩小上下文只能删除无关历史、重复说明和已由精确路径替代的内联全文，不得改成“直接给JSON”或省略语义检查。用户主动停止、父任务取消或会话中断不计为Checker失败，也不得自动把当前集标为阻塞；保留草稿并在恢复后执行 `resume-check` 刷新当前草稿SHA和packet，再从未完成阶段重新调用。只有同一 Checker 调用两次独立Checker均实际启动且因API、网络、过载、超时或无响应失败时，才执行 `story-script.js block --book "书名" --episode X --reason "script-checker unavailable or non-returning at <STAGE>"`，再报告 `BLOCKED: script-checker unavailable or non-returning at <STAGE>`；不得继续等待、并发启动更多Checker、改用其他职责Agent、手写review或退化为Writer自写自审。若用户在阻塞后明确说“用deepseek”或“走外部Checker”，允许改用 `external-check` 备用通道；它不是其他职责Agent，而是本地脚本直接调用外部模型API，并仍使用同一审查规则、同一发布凭证校验和同一失败即阻塞原则。

### 外部备用Checker

- 仅在用户明确要求“用deepseek/外部Checker/备用审查”时使用；默认流程仍先走 `script-checker`。
- 用户明确说“审查都走deepseek”时，先执行 `story-script.js review-mode --book "书名" --provider deepseek`；说“审查走默认”时，执行 `story-script.js review-mode --book "书名" --provider default`。
- `review-status` 可查看当前模式，`external-check` 会读取当前模式；模式为 `script-checker` 时，外部备用通道不应启动。
- 外部备用Checker通过 `story-script.js external-check` 调用 OpenAI-compatible API，例如 DeepSeek；需要本地环境变量提供 API，不在对话里粘贴密钥。
- 必须先存在当前草稿、最新 `.第XX集.packet.json` 和 Writer内部候选切场表。候选表默认路径为 `剧本/.第XX集.candidates.md`，或通过 `--candidate-file` 指定；缺少候选表时必须阻塞，不得让备用模型只凭草稿反推。
- 外部备用Checker必须覆盖与 `script-checker` 相同的事实、说话人、关系、因果、容量、对白、情绪、衔接、钩子和 warning 语义；PASS 后只生成 `.第XX集.review.json`，仍需再执行 `publish`。
- 默认环境变量：`DEEPSEEK_API_KEY`、`DEEPSEEK_API_BASE`、`DEEPSEEK_MODEL`；也可用通用 `CHECKER_API_KEY`、`CHECKER_API_BASE`、`CHECKER_MODEL`。不要把 key 写进项目文件、命令行参数、草稿或运行日志。
- 外部Checker失败必须区分 `CHECKER_OUTPUT_INVALID`（返回内容但没有合法凭证）、`CHECKER_AUTH_FAILED`（401/403）、`CHECKER_CONFIG_INVALID`（本地配置缺失）、`CHECKER_PACKET_STALE`（packet与当前草稿或warning快照不一致）、`CHECKER_INPUT_CHANGED`（审查期间草稿变化）和 `CHECKER_UNAVAILABLE`（网络、超时、过载或无响应）；不能把这些原因统一记为 `CHECKER_REVIEW_STALE`。
- `CHECKER_OUTPUT_INVALID` 只允许对同一版本草稿重试一次；`CHECKER_AUTH_FAILED` 不自动重试或切换外部服务，先修复本地API配置；任何错误都不得生成、补写或修改review凭证。

### Checker 防卡策略

- 调用Checker前必须先确认 `write` 已输出 `PASS ...草稿已通过确定性内容校验` 和 `PACKET 已刷新`；不要在同一草稿未变化时重复运行 `check/write` 制造循环。
- `script-checker` 一次审查当前整集，覆盖事实、说话人、关系、因果、容量、对白、情绪、衔接、钩子和 warning 语义；PASS 时只输出绑定 `.packet.json` 中 `review_request.request_sha256` 的 `REVIEW_DECISION_JSON`，由本地工具组装正式 `REVIEW_ATTESTATION_JSON`。
- 正文、草稿和规范让Checker按路径读取，不把无关历史、整批内容或多集全文塞进提示。
- 一次Checker调用只审一集、一个草稿SHA。若草稿SHA和packet不一致，先运行 `write` 或 `resume-check`，不得让Checker审过期版本。
- 外部Checker提交前后都必须复核草稿SHA；提交前packet、草稿和warning快照必须一致，返回后草稿发生变化时废弃本次输出，不生成review。
- 单段Checker最多5分钟；最后一次工具调用或文本活动后180秒无新输出，按该段失败处理并立即退出等待。
- 同一 Checker 调用第一次失败只允许用同一packet重试一次；第二次仍失败才标记 `script-checker unavailable or non-returning`，并在原因中写明失败类型。用户中断、父任务取消或会话中断不算失败，恢复时直接 `resume-check`，从未完成阶段继续。
- 如果Checker已经返回PASS但未保存 `.第XX集.review.json`，先把原始输出保存成文本，再用 `publish --checker-output <file>` 提取凭证；不要重新审同一份未变化草稿。
- `CHECKER_REQUIRED` 是进入语义审查的正常信号，不是错误；真正的卡点只按“超时/无响应/调用失败/凭证缺失”四类处理。

### Checker 输入包模板（复用）

- 每次只发送一个最小充分输入包：项目根目录、书目目录、目标集数、正文路径、整集临时剧本路径或完整文本、待检剧本SHA、正文SHA、规范SHA、Checker规则SHA、候选切场表SHA、`.packet.json` 中 `current.validation` 的全部当前 `WARNING id/code/location/message`、上一集必要状态、Writer内部候选切场表。warning快照的draft SHA必须与待检草稿一致，缺失或不一致时先执行 `write/resume-check`，不得从候选表猜warning。
- 候选切场表必须保留最终采用方案，不得只给场数结论；至少覆盖4-6推荐区间和最终采用方案，其他关键候选参与判断时也要记录采用或淘汰理由。
- 允许附带与本集直接相关的追踪信息，但只作冲突兜底；不得塞无关历史、多集全文、上一轮失败解释或重复说明，也不得删掉事实链、说话人、关系、动作因果、容量、警告和候选切场这类判断依据。
- 缺少任一必需字段时，先补齐或返回 `BLOCKED`，不得用推测补空，也不得让Checker从草稿反推。

### Checker 输出硬门槛（复用）

- Checker输出只认 `REVIEW_DECISION_JSON`（旧版完整 `REVIEW_ATTESTATION_JSON` 仅作兼容）。决策必须携带当前 packet 的 `request_sha256`，按 warning 数字索引逐项给出 `decision/reason`，并覆盖候选切场方案、实际采用场数和全部相邻场景边界；本地提取器负责注入不可变SHA、warning ID并组装正式凭证，禁止手写或补改 review。
- PASS时最终输出必须严格为 `REVIEW_DECISION_JSON:` 加一个可解析JSON对象；不得在标记前输出审查表、在JSON外加Markdown围栏或追加任何文字。FAIL/BLOCKED不得输出JSON。
- FAIL/BLOCKED时只输出问题清单和原因，不要混写PASS凭证，不要写修改后的完整剧本。

## 通用性原则

- 本 Skill 不绑定具体书名、题材或集数；默认读取 `正文/第XX集.md`，输出到 `剧本/`。
- `追踪/改编状态.md`、大纲、细纲、对标材料只作为存在时的项目适配输入；不存在时不得阻塞独立项目。
- 完成、跳过、阻塞和发布锁只能通过脚本写入，Agent不得手改 `00_剧本进度.txt`、`00_剧本状态.md`、`00_剧本完成总结.md` 或manifest。
- 过程状态写入 `00_剧本运行日志.md`；最终完成状态以进度、累计状态、完成总结和manifest锁为准。

## 读取顺序

1. 向上查找包含 `剧本规范.md` 的项目根目录，不使用硬编码盘符。
2. 读取根目录 `剧本规范.md` 全文；同一批次只读一次并复用，规范文件变化时立即停止并重读。
3. 读取书目级 `00_正文转剧本再转分镜_实施计划.md`（存在时）。
4. 读取 `正文/第XX集.md` 全文；正文是唯一剧情事实源。
5. 读取上一集正式剧本最后一场，以及 `剧本/00_剧本状态.md` 的上一集审核和当前集审核；不把无关历史集全文装入当前上下文（第1集除外）。

默认以 `正文/第XX集.md` 为当前事实源，不强制 story-adapt 校验。只有用户明确要求原文溯源、忠实度审查、重新整理映射或设置 `STORY_SCRIPT_REQUIRE_ADAPTATION_GATE=1` 时，才运行 story-adapt 的 prose 阶段校验。

大纲、细纲和追踪文件只作辅助。与正文冲突时以正文为准，并在 `00_剧本状态.md` 的本集审核条目中标明；不得用旧材料改写正文事实。

## 命令

| 命令 | 行为 |
|---|---|
| `/story-script init` | 调用统一入口初始化，按正文实际集数创建 `剧本/`、进度、状态和运行日志，不覆盖已有文件 |
| `/story-script status` | 汇总待写、完成、跳过、阻塞数量，并显示伪完成、草稿、review残留等问题 |
| `/story-script doctor` | 只读诊断状态机和正式稿内容问题；存在ERROR时返回非零退出码，不修改文件 |
| `/story-script repair [--apply]` | 默认预览修复；加 `--apply` 后把伪完成降级阻塞、补运行日志、记录草稿状态 |
| `/story-script reconcile-locks [--apply]` | 默认预览可信锁对账；正式稿、正文与manifest当前锁匹配，且manifest保留合法的发布时规范/Checker版本记录时，恢复“已完成”进度并清理同集残留草稿/packet |
| `/story-script write 第X集` | 写作阶段确定性入口；草稿不存在时生成任务包；草稿存在时校验内容。`DIALOGUE_HIGH_LOAD` 等语义容量提示交给Checker判断；只有超过67字等确定性ERROR需先修复，不能为清零提示强行压缩或拆场 |
| `/story-script write 第X-Y集` | 不作为直接生成正式剧本的命令；长范围必须通过 `range-plan/next-batch` 拆批，并逐集执行草稿写入、`write`登记、Checker和publish |
| `/story-script plan 第X-Y集` | 创建可恢复的批量调度计划，默认每批3集，最大3集；只负责拆批和门禁，不替代Writer/Checker写作 |
| `/story-script plan 第X-Y集 --replace` | 创建重写调度计划；把已完成集重新纳入队列，跳过集仍不处理 |
| `/story-script range-plan 第X-Y集` | 先侦察目标范围，生成范围规划、风险表和批量调度计划；适合1-20、1-40、全量等长范围任务 |
| `/story-script range-plan 第X-Y集 --replace` | 创建重写范围规划；已完成集会进入建议批次，发布成功后从重写队列消除 |
| `/story-script next-batch` | 返回固定三集批次、该批待处理集和当前唯一可处理集；普通模式跳过已锁定完成或跳过集，重写模式纳入未完成重写的已完成集 |
| `/story-script batch-status` | 查看当前批量调度计划、完成/跳过/待写/阻塞统计和下一批 |
| `/story-script prepare 第X集` | 为单集生成轻量写作任务包，包含正文、上一集审核/结尾摘录、路径、状态和风险指标 |
| `/story-script write 第X集 --force` | 去重备份已有剧本、归档孤立草稿后重做；不能覆盖“跳过”状态 |
| `/story-script write 第X集 --resume-draft` | 仅在用户明确要求时恢复与正式文件并存的孤立草稿 |
| `/story-script check [第X集]` | 只读执行确定性检查；通过后返回 `CHECKER_REQUIRED` 和退出码2，Claude Code必须继续调用 `script-checker` |
| `/story-script review-mode --provider deepseek|default` | 切换当前项目的审查偏好；`deepseek` 表示后续审查默认走外部备用通道，`default` 表示回到 `script-checker` |
| `/story-script review-status` | 查看当前项目的审查偏好 |
| `/story-script external-check 第X集 --provider deepseek` | 用户明确要求备用审查时，绕过Claude子代理层，直接调用外部模型API审查同一草稿；缺候选切场表、API失败、输出不合格或未生成合法PASS凭证时不发布 |
| `/story-script publish 第X集` | 发布已通过Checker的草稿；缺少 `.第XX集.review.json` 时阻塞并写运行日志；review已过期时自动归档并提示 `resume-check → script-checker`，活动修复由恢复入口自动使用 `write --repair`；正式剧本已存在时拒绝覆盖 |
| `/story-script publish 第X集 --checker-output <file>` | 从本次Checker原始输出提取 `REVIEW_DECISION_JSON`，按当前 packet 组装正式 `REVIEW_ATTESTATION_JSON`；旧 `.review.json` 会先归档，完整旧版凭证仅走兼容校验 |
| `/story-script publish 第X集 --replace` | 覆盖发布已通过Checker的新草稿；发布器先备份旧正式版，且不能覆盖“跳过”状态 |
| `/story-script recover-draft 第X集` | 将未锁正式稿复制回 `.第XX集.draft.md` 供修复，不删除正式稿，并把该集标为阻塞 |
| `/story-script resume-publish 第X集` | 草稿和review已存在时继续发布，默认按 `--replace` 覆盖未锁正式稿 |
| `/story-script skip 第X集` | 通过统一入口标记跳过，不删除文件 |
| `/story-script unskip 第X集` | 通过统一入口取消跳过；正式文件锁定通过才恢复“已完成”，否则为“待写” |
| `/story-script block 第X集 --reason <原因>` | 通过统一入口记录Checker二次失败等不可继续状态；不得用它跳过质量门或继续后续集 |
| `/story-script unblock 第X集 --reason <原因>` | 低层状态恢复命令；有有效正式锁则恢复完成，否则恢复待写，不生成PASS |
| `/story-script resume-check 第X集 --reason <原因>` | 恢复因用户中断、误判Checker不可用、API/网络/超时形成的待审流程阻塞：验证草稿、刷新packet和当前草稿SHA，然后返回必须调用 `script-checker` 的下一步；不生成PASS、不发布、不恢复内容质量失败 |
| `/story-script cleanup --scope batch [--apply]` | 默认只预览；清理已锁定完成或跳过集的可再生成packet，并整理孤立草稿和历史备份；不删除范围调度 |
| `/story-script cleanup --scope range [--apply]` | 仅在整个规划范围完成后清理packet、范围规划和批量调度；未完成时确定性拒绝 |

`skip` 优先级高于 `--force`。`--force` 只覆盖“已有剧本”保护，不能取消跳过；必须先执行 `unskip`。
`--replace` 只用于发布已通过Checker的新草稿，不跳过Writer/Checker质量门；目标集为“跳过”时必须先 `unskip`。

优先使用统一入口：

```powershell
node .claude/skills/story-script/scripts/story-script.js init --book "书名"
node .claude/skills/story-script/scripts/story-script.js status --book "书名"
node .claude/skills/story-script/scripts/story-script.js doctor --book "书名"
node .claude/skills/story-script/scripts/story-script.js repair --book "书名" --apply
node .claude/skills/story-script/scripts/story-script.js reconcile-locks --book "书名" --apply
node .claude/skills/story-script/scripts/story-script.js plan --book "书名" --from 1 --to 60 --batch-size 3
node .claude/skills/story-script/scripts/story-script.js range-plan --book "书名" --from 1 --to 60 --batch-size 3
node .claude/skills/story-script/scripts/story-script.js range-plan --book "书名" --from 1 --to 60 --batch-size 3 --replace
node .claude/skills/story-script/scripts/story-script.js next-batch --book "书名"
node .claude/skills/story-script/scripts/story-script.js batch-status --book "书名"
node .claude/skills/story-script/scripts/story-script.js cleanup --book "书名" --scope batch --apply
node .claude/skills/story-script/scripts/story-script.js cleanup --book "书名" --scope range --apply
node .claude/skills/story-script/scripts/story-script.js prepare --book "书名" --episode X
node .claude/skills/story-script/scripts/story-script.js write --book "书名" --episode X
node .claude/skills/story-script/scripts/story-script.js review-mode --book "书名" --provider deepseek
node .claude/skills/story-script/scripts/story-script.js review-status --book "书名"
node .claude/skills/story-script/scripts/story-script.js check --book "书名" --episode X
node .claude/skills/story-script/scripts/story-script.js external-check --book "书名" --episode X --provider deepseek
node .claude/skills/story-script/scripts/story-script.js skip --book "书名" --episode X --reason "原因"
node .claude/skills/story-script/scripts/story-script.js unskip --book "书名" --episode X
node .claude/skills/story-script/scripts/story-script.js block --book "书名" --episode X --reason "原因"
node .claude/skills/story-script/scripts/story-script.js unblock --book "书名" --episode X --reason "恢复被中断的Checker流程"
node .claude/skills/story-script/scripts/story-script.js resume-check --book "书名" --episode X --reason "恢复被中断的Checker流程"
node .claude/skills/story-script/scripts/story-script.js publish --book "书名" --episode X
node .claude/skills/story-script/scripts/story-script.js publish --book "书名" --episode X --checker-output "书名/剧本/.第XX集.checker.txt"
node .claude/skills/story-script/scripts/story-script.js publish --book "书名" --episode X --replace
node .claude/skills/story-script/scripts/story-script.js recover-draft --book "书名" --episode X
node .claude/skills/story-script/scripts/story-script.js resume-publish --book "书名" --episode X
```

## 重写与覆盖规则

当用户说“重写第X集”“覆盖第X-Y集”“重新生成剧本”时，不要清理完成状态后硬改文件：

1. 单集重写：先按 `write 第X集 --force` 的预检规则备份/归档旧文件，重新完成 `Writer → Checker → 复检PASS`，再执行 `publish --replace`。
2. 批量重写：使用 `plan` 或 `range-plan` 加 `--replace`。调度计划会把“已完成”和“待写”纳入队列，但始终跳过“跳过”集；跳过集必须先 `unskip`。
3. 重写计划中的发布成功后，统一入口会把该集写入 `00_剧本批量调度.json` 的 `completed_episodes`，避免 `next-batch` 反复返回同一集。
4. `publish --replace` 只覆盖正式剧本保护，不覆盖跳过保护；底层发布器直接调用时也必须拒绝“跳过”集。
5. 覆盖前必须备份旧正式版到 `.history/第XX集/`，覆盖后仍执行锁定复验；不得手工移动草稿或手改“已完成”。

## 与 story-review 的衔接

- `story-review` 用于正文或大纲层的结构、角色和文字审查；`script-checker` 用于剧本对正文的事实、说话人、因果和场景可执行性审查。
- 新书、开篇、新故事阶段或重大正文改写使用 `/story-review full`；普通连续集使用 `/story-review lean`；同一正文、规范和 reviewer 规则 SHA 未变化时复用已有报告。
- 已进入剧本草稿阶段后，不对同一草稿重复运行 `story-review`；只执行本 Skill 的确定性校验和 `script-checker`。

## 批量调度

当用户要求转换长范围（如第1-20集、第1-60集、全量剧本）时，不要要求用户手动分段下达。必须由主Agent自动调度：

1. 先运行 `init` 和 `doctor`。存在状态机 `ERROR` 时停止，先 `repair --apply` 或报告用户；不得绕过伪完成、失锁或正式文件/进度不一致问题。
2. 优先创建范围规划；它会同时写入批量调度计划：

```powershell
node .claude/skills/story-script/scripts/story-script.js range-plan --book "书名" --from X --to Y --batch-size 3
```

若只需要恢复已有范围而不重建侦察表，可创建简调度计划：

```powershell
node .claude/skills/story-script/scripts/story-script.js plan --book "书名" --from X --to Y --batch-size 3
```

3. 每轮运行：

```powershell
node .claude/skills/story-script/scripts/story-script.js next-batch --book "书名"
```

4. `next-batch` 使用从范围起点划分的固定批次，默认每批3集，并同时返回当前唯一可处理集。只处理这个当前集；统一入口会用 `SEQUENTIAL_GATE` 拒绝提前准备、写作或发布同批后续集。每写一集前先生成任务包：

```powershell
node .claude/skills/story-script/scripts/story-script.js prepare --book "书名" --episode X
```

5. Writer只能写入 `剧本/.第XX集.draft.md`。草稿写完后立即运行：

```powershell
node .claude/skills/story-script/scripts/story-script.js write --book "书名" --episode X
```

该命令只登记和校验草稿，写入 `WRITE_READY/DRAFT_READY/DRAFT_INVALID/CAPACITY_WARNING_FOR_CHECKER` 运行日志；不得把它当作完成发布。`DIALOGUE_HIGH_LOAD`、`SCENE_COUNT_OVER_PREFERRED` 等语义容量提示保留在草稿中交给Checker判断；只有超过67字等确定性ERROR需要Writer先修复。若根据事件边界判断确需增场，必须重新生成候选切场表；超过6场时必须证明更少场数不可执行，并保留关键剧情，不得为了清零提示强行压回6场，也不得启动Checker替Writer设计新切法。
6. 逐集执行 `Writer写入.draft → write草稿登记 → script-checker → publish`。只有Checker FAIL且实际修改草稿时才执行 `write → script-checker` 复检；PASS后不得无条件重复Checker。只有当前集正式文件、manifest、完成进度、PASS状态和SHA锁全部匹配后，调度器才放行下一集；不得并行写多集后统一补状态。任务包只减少重复读取和整理成本，不能替代正文阅读、Checker审查或发布锁。
   - 草稿内容没有变化时不得重复运行 `write` 或重复计算同一组SHA；只有确定性错误修复或Checker返修实际修改草稿后才重新登记。
   - Checker调用失败时按单 Checker 的错误分类、前台超时和单次重试规则处理，不得同时启动多个Checker审查同一版本草稿。用户主动停止、父任务取消或会话中断时不得 `block`；恢复后直接运行 `resume-check` 刷新当前草稿SHA和packet，再调用独立Checker。只有两次独立Checker均真实启动且因API、网络、过载、超时或无响应失败，才允许 `block`。用户随后明确说“用deepseek”时，先确保 `.第XX集.candidates.md` 存在，再运行 `external-check`；PASS后继续 `publish`，FAIL/BLOCKED/API错误则停在当前集。
   - `prepare/write/publish` 使用当前集顺序门禁；完整范围诊断只在 `doctor/plan/range-plan/next-batch` 等批次级命令执行。`publish` 内部只运行一次最终锁定复验；不得再调用 `/story-script check 第X集`，因为该命令按设计会要求重新启动语义Checker。
   禁止 Writer 直接创建 `剧本/第XX集.md`；若发现正式文件是模型直接写出的，必须视为 `FORMAL_WITH_PENDING_STATUS/COMPLETED_WITHOUT_LOCK`，退回草稿后重新发布。
7. 每集发布锁定成功后统一入口自动重建累计 `00_剧本完成总结.md`，删除该集 `.draft.md`、`.review.json`、`.packet.json` 和同目录 `.checker.txt`，清空本集历史草稿并只保留最近1份旧正式稿。发布失败、阻塞或未锁定时保留恢复所需文件。整个规划范围完成后自动删除范围规划和批量调度文件；`cleanup` 命令只作为中断或旧数据迁移时的补充入口。
8. 任一新处理集出现 `FAIL`、`BLOCKED`、`DURATION_UNDERRUN`、`DURATION_CONFLICT`、`SOURCE_MISSING`、`FORMAL_CONTENT_INVALID`、`COMPLETED_WITHOUT_LOCK`、`FORMAL_WITH_PENDING_STATUS`、`PREVIOUS_EPISODE_STATE_MISSING` 时停止整个长范围调度，并把失败集、原因和已完成批次告知用户。

范围规划产物：

```text
剧本/00_剧本范围规划.md
剧本/00_剧本范围规划.json
剧本/00_剧本批量调度.json
剧本/.第XX集.packet.json
```

`00_剧本范围规划.md/json` 记录正文是否存在、进度状态、正式/草稿状态、基础风险和固定批次。`.第XX集.packet.json` 记录当前集正文、上一集审核条目、上一集结尾摘录和当前草稿SHA。它们都是可再生成的辅助文件，不是完成凭证；草稿改动后必须重新运行 `write` 或 `resume-check` 刷新packet。单集发布后自动清理临时文件并累计更新完成总结，整个范围完成后自动清理规划和调度。完成必须同时满足正式文件、`00_剧本进度.txt`、累计状态、累计完成总结和 `.第XX集.manifest.json` 锁。

## 初始化

从 `正文/第*.md` 推断实际集数，不固定60集。创建：

```text
剧本/
  00_剧本进度.txt
  00_剧本状态.md
  00_剧本完成总结.md（首次正式发布后出现，后续累计更新）
  00_剧本运行日志.md
  00_剧本批量调度.json（仅在创建批量计划后出现）
  00_剧本范围规划.md/json（仅在创建范围规划后出现）
  .第XX集.packet.json（仅在单集prepare后出现）
  .第XX集.manifest.json（仅在正式发布成功后出现）
```

- 进度每集只能有一行：`第XX集：待写 | 已完成 | 跳过 | 阻塞`。
- `00_剧本状态.md` 是全剧累计状态，不是当前命令或当前批次日志；统一保存分集衔接和最小审核记录，同一集只保留一个当前有效条目，重写时原位更新。SHA和锁定字段只保存在 `.manifest.json`，不得重复写入状态Markdown。
- `00_剧本完成总结.md` 是面向总体查看的全书累计结果；每次发布后根据全部已锁定正式剧本重建，新集累计加入，重写旧集原位更新，不生成互相割裂的批次总结。
- `00_剧本运行日志.md` 记录草稿、检查、返修、发布失败、阻塞和修复动作；它不是完成凭证。
- 分集审核条目统一使用 `### 第XX集审核`，记录Checker结论、确认事实、人物/道具变化、结尾状态和下一集约束；四个语义字段必须各有且只有一行，没有变化时写“无”。
- init只创建缺失文件，不覆盖、不重排、不清空已有内容；后续批次不得用本批结果重建或截断累计状态。

执行：

```powershell
node .claude/skills/story-script/scripts/story-script.js init --book "书名"
```

`write` 进入预检时也必须先运行同一命令，确保缺失的状态文件被补成空骨架。若已有正式剧本或进度写“已完成”，初始化脚本不得补造审核条目、`Checker：PASS` 或SHA锁；后续按失锁项目完整复验。`check` 保持只读，发现状态文件缺失时只返回 `STATE_FILES_MISSING` 并提示先执行 `init`。

## 写作流程

### 1. 预检

- 先运行 `story-script.js init --book "书名"`；它只创建缺失状态文件，不改已有进度和审核记录。
- 开始写作前运行 `story-script.js doctor --book "书名"`；存在 `COMPLETED_WITHOUT_LOCK`、`FORMAL_WITH_PENDING_STATUS` 等状态机错误时先执行 `repair --apply` 或报告用户，不得继续批量写作。
- 确认正文存在且可读。
- 默认确认 `正文/第XX集.md` 存在且可读即可进入剧本阶段；不因 `追踪/改编状态.md` 存在而强制阻塞。用户明确要求原文忠实度或设置 `STORY_SCRIPT_REQUIRE_ADAPTATION_GATE=1` 时，才运行 `validate-adaptation.js --stage prose --episode X`。
- 目标集已标记“跳过”时停止；`--force`不能绕过。
- 已有正式剧本且无 `--force` 时先运行 `--lock-only`：当前正文、正式剧本、manifest和状态锁一致即可跳过，不重复调用Checker；manifest中的规范与Checker规则SHA作为发布时版本记录校验格式，不与当前规则文件追溯比对。正文或正式剧本变化、缺锁或状态不一致时才完整复验。旧项目不得在未复验时补锁。
- 正式文件不存在但 `.第XX集.draft.md` 存在时自动恢复：先运行内容校验，修复机械错误后继续Checker流程；不得静默覆盖草稿。
- 正式文件与 `.第XX集.draft.md` 同时存在时标记 `ORPHAN_DRAFT`。默认以正式文件为准，不读取、不覆盖、不删除草稿；只有显式 `--resume-draft` 或 `--force` 才处理。
- 发现 `FORMAL_CONTENT_INVALID`、`FORMAL_WITH_PENDING_STATUS` 或 `COMPLETED_WITHOUT_LOCK` 时，不得把正式文件当成完成品；先报告问题。若用户要保留该稿继续修，复制或恢复到 `.第XX集.draft.md` 后重新走内容校验、Checker和 `publish --replace`。
- `--force` 重做前必须运行文件管理脚本；正式版本按内容去重备份到 `.history/第XX集/`，同内容不重复备份，每集只保留最近2份。与正式文件并存的孤立草稿先归档，草稿独存时不得处理。

```powershell
node .claude/skills/story-script/scripts/manage-script-files.js --directory "书名/剧本" --prepare-force --episode X
```
- 第2集起先检查上一集：状态为“已完成”时必须同时存在正式剧本、唯一审核条目和 `Checker：PASS`；任一缺失时返回 `PREVIOUS_EPISODE_STATE_MISSING`，不得直接续写。上一集明确“跳过”时改读上一集正文结尾并在本集审核条目标明连续性依据。
- 读取上一集最后场景和累计锁定状态；记录地点、时间、人物、道具、未完成动作和钩子。批量写作必须逐集完成“落盘 → 更新累计状态 → 下一集读取”，不得先并行写完多集再补状态。

### 2. 建立内部事件表

逐条提取正文的原子节拍：

- 原文范围；
- 说话人和完整台词；
- 可见动作；
- 内心、画外或闪回信息；
- 人物关系和已知信息；
- 道具获得、交接与状态；
- `原因 → 触发 → 动作 → 结果 → 后果`；
- 影响对白、动作、决定或后续剧情的情绪锚点：触发依据、真实变化、必要掩饰和行为后果；
- 必须保留、可压缩或可省略的重复内容。

锁定不可拆链：完整问答、能力口令与结果、出手与命中、道具交接、揭露与必要反应。一句完整台词不得跨场拆开。

情绪锚点只在影响剧情执行时提取。不得凭空增加人物态度或关系，也不得提前锁定景别、运镜和非剧情必要的眉眼细节；正式稿把必要情绪变化写进自然语言场景描述，不输出固定分析字段。

### 3. 按最少可执行场数切分

每场目标约15秒，总时长通常60-90秒，超过推荐区间时按实际采用场数回写预计总时长。正文中的“幕”不是剧本场景，允许一幕拆多场或多幕合一场。

4-6是推荐可执行区间，不是硬上限、平均配额，也不默认取5场。只完整展开最终采用的切场表；至少对4、5、6场和最终采用场数分别写一行“采用/淘汰+原因”，其他关键候选参与判断时也要记录；不生成多套完整剧本。选择满足以下条件的最少可执行场数：

- 每场只有一个主事件链，通常包含2-4个具有直接因果关系的连续节拍；简单且直接因果的场景最多可到5个，并在结尾形成事件、问答、动作结果或情绪落点；
- 必须保留的因果链完整，地点、时间和人物进出连续；
- 台词、动作、停顿、多人反应、闪回和道具交接合计能在约15秒内演完；
- 不靠空镜、重复反应或拆碎一句话凑场，也不靠超速对白压场。

任一场超过容量、切断完整事件链、并列两个无直接因果关系的主事件、地点或时间明显变化却未切场、只能依赖大量动作同时发生才能塞入15秒、为减少场数删除必要反应，均不算可执行。为增加场数制造空镜、重复反应或无新增信息场景，同样不算可执行。

内部候选切场表至少记录：`场景｜主事件链｜动作节拍｜起点状态｜结束落点｜不可拆链｜台词区间｜复杂度触发项｜容量风险`，并附4-6推荐区间和最终采用场数的逐项“采用/淘汰+一句话依据”；若其他关键候选参与判断，也必须记录。它是Writer提出的待采纳方案，不是PASS凭证；必须交给Checker对照正文和当前草稿独立核对。若任务包带有 `current.accepted_scene_split`，候选表还要明确继续采用上一正式版本的切分逻辑，或说明本次修订的具体边界与容量依据。若4场可执行就用4场；只有容量或事件边界确有需要时才增加场数，超过6场时仍按最少可执行方案记录，不得把6场当封顶。

候选表还必须逐一标出最终方案的相邻场景边界。每个边界说明前一场落点与后一场新起点，确认没有切断能力口令与结果、出手与命中、提问与关键回答、道具交出与接住、揭露与必要反应或完整台词。Checker必须独立复核这些边界，不得照抄Writer结论。

按以下优先级选择切点：

1. 完整事件落地；
2. 动作因果闭合；
3. 一轮问答结束；
4. 情绪落点；
5. 地点、时间或在场人物发生变化；
6. 新钩子已经建立。

不得按字数、正文段落数或固定模板平均切分。不得为了让各集看起来整齐而统一取5场。不得在能力口令与结果、提问与关键回答、道具交出与接住之间切场。

若超过6场才能容纳关键剧情，不得返回失败或强行压回6场；应列出4-6推荐区间不可行原因、最终采用场数的依据和不可删除事件，必要时补充其他关键候选的取舍。只有当前内容无法形成任何可执行切分方案时，才返回 `DURATION_CONFLICT`。不得静默删减、超速塞词或要求Writer把原本更多的必要场景强行压回6场。

若正文关键剧情少于4场即可完整表达，继续拆分只会产生空镜、重复反应、无新增信息场景或破坏完整事件链，返回 `DURATION_UNDERRUN`，列出实际最少场数和不可继续拆分的依据；不得硬拆、补造剧情或发布不足4场的正式剧本。

### 4. 控制场景容量

- 每场净台词67字符为确定性硬上限，但字符数只是机械预警，不是唯一可执行标准：0-40字符通常安全；41-55字符需要控制动作、说话人数和停顿；56-67字符仅适合动作简单、人物较少、以对白为主的场景，必须由Checker额外判断。
- 动作密集、多人反应、闪回或道具交接场景应显著少于硬上限。
- 普通行走、转头、简单拿取和一般表情变化通常可以与对白同步。能力结果、关键道具变化、身份揭露、命中结果和必须看清的情绪反应，不得默认与高信息量对白完全重叠；必须静默展示的动作和停顿需要占用场景容量。
- 单场出现根 `剧本规范.md` 所列复杂度因素中的任意两项时，在候选表标记 `COMPLEXITY_RISK`，由Checker结合实际朗读时长、参与角色、动作链、停顿和时空变化判断是否拆场；背景群众和不承担独立节拍的角色不计入。
- 允许压缩重复叙述和同义表达，不得改变说话人、事实、立场、人物关系和钩子含义。
- 正文中明确说出口的信息必须保留在对应角色的对白中；场景描述只承载可见动作、姿态、空间、道具和必要环境，不得用“解释、告知、表示、反问”等转述代替对白。
- 对白超容时先压缩同义表达，仍不可执行时增加场景并保持完整问答链；不得把对白搬进场景描述来规避67字符校验。
- 说话人、身份和人物关系、阵营、能力触发与结果、关键道具、事件先后或钩子含义存在重大歧义时不得补造，将该集标记 `BLOCKED`。不影响剧情事实的轻微舞台歧义采用最保守、最少新增信息的处理，并只在内部审核记录中标记。

### 5. 输出整集临时稿

按根 `剧本规范.md` 写入 `剧本/.第XX集.draft.md`。Writer不得直接创建或覆盖 `剧本/第XX集.md`；即使用户说“写完/生成剧本”，也必须先写隐藏草稿。正式剧本只能由发布器从草稿安装。正式剧本不得包含事件表、分析、自检、修改说明或镜头语言。
同时把 Writer内部候选切场表写入 `剧本/.第XX集.candidates.md`，作为可复用审查输入；该文件只包含最终采用方案、4-6推荐区间及实际采用场数的采用或淘汰理由、每场主事件链、动作节拍、结束落点、不可拆链、台词区间、复杂度触发项、容量风险和相邻边界说明，不得写入正式剧本。发布成功后统一入口会自动清理该文件，但发布器必须先校验其SHA，并把切分取舍和边界复核永久写入manifest、累计状态与完成总结。

统一格式：

- 标题：`# 第XX集：标题`。
- 场景：`【场景1】（约15秒）`，使用阿拉伯数字并从1连续递增。
- 必填字段：地点时间、出场人物、关键道具、场景描述、人物对白。
- 场景描述按实际发生顺序写出2-5个可执行动作节拍；通常控制在2-4个，只有简单且直接因果的节拍才使用第5个，尽量明确主体、动作对象和动作结果；不得用“气氛紧张”“双方争执”“十分震惊”等抽象概括代替表演。
- 关键情绪变化应有正文触发、可执行反应和后续影响；真实情绪与外在表现不同时写清掩饰行为，但不新增“情绪起点、真实情绪、外在伪装”等字段。
- 台词逐句独立成行，严格写成 `@角色名：“台词”`；允许把弯引号换成 ASCII 直引号 `@角色名："台词"`，但角色名后必须是全角冒号 `：`，冒号后不得留空格。
- 声音类型只使用 `内心`、`画外音`、`闪回音`，严格写成 `@角色名（内心）：“台词”` 等形式。
- 无对白必须在同一行写 `人物对白：无`，不得写成 `人物对白：` 后另起一行 `无`；无道具写 `关键道具：无`。
- 场景之间使用 `---`。
- 可在最后一场之后写一次 `**【本集完】**`；它不属于人物对白，且必须是文件最后一行非空内容。不得重复，也不得在其后追加正文。

### 6. 双重检查

1. 先运行 `validate-script.js --content-only --json`，只检查当前草稿的引号、字段、编号、场景间分隔符、容量和疑似对白漂移；不得因无关历史集状态阻塞当前草稿。存在 `ERROR` 时不得调用Checker。`DIALOGUE_HIGH_LOAD`、`DIALOGUE_MODERATE_LOAD`、省略号和其他必须结合语义判断的WARNING都提交Checker；只有超过67字符的 `DIALOGUE_OVER_CAP` 等ERROR需要Writer先修复。
   优先通过统一入口执行：

```powershell
node .claude/skills/story-script/scripts/story-script.js write --book "书名" --episode X
```

   它会写入运行日志，但不会更新完成进度。
2. 计算正文、临时稿、规范、Checker规则和候选切场表的SHA256，将五个指纹、确定性校验产生的全部 `WARNING id`、上一集状态和内部候选切场表提交给对应阶段 Checker；调用前逐项确认这些输入均存在，缺少候选切场表时由Writer先补齐，不得让Checker从草稿反推。
3. 调用一次 `script-checker` 审查整集。Checker 必须覆盖事实链、说话人、人物关系、因果、容量、对白可执行性、情绪依据、上一集衔接、结尾钩子和 warning 语义，并逐一复核4-6推荐区间及实际采用场数的取舍和全部相邻场景边界。任何边界切断完整事件链时必须FAIL；PASS时输出绑定 `packet.review_request.request_sha256`、包含 `warning_decisions`、`scene_count_decision` 和边界复核的 `REVIEW_DECISION_JSON`，不复制SHA。
   用户明确要求“用deepseek”时，使用同一质量门的备用入口：
```powershell
node .claude/skills/story-script/scripts/story-script.js external-check --book "书名" --episode X --provider deepseek
```
   备用入口只保存合法 PASS 凭证，不修改草稿、不发布正式稿；缺少候选切场表、API错误、输出截断、JSON不合法、SHA不匹配或 warning 未逐条判断时都视为未通过。
4. 任一阶段返回 `FAIL`：Writer一次性修复该阶段完整问题清单，再从受影响阶段提交复检；修复改动影响事实或切场时必须从 `事实链` 重审。同一问题连续两轮仍失败时返回 `BLOCKED: REPEATED_REPAIR_FAILURE`。
5. `正式凭证` 返回 `PASS` 后，主Agent把原始输出交给 `publish --checker-output`；本地提取器用当前 packet 的 request 组装并校验 `剧本/.第XX集.review.json`。主Agent不得自行补写或修改 verdict、issues、warning决定、切分决定和语义状态。字段不一致时只要求Checker重出当前决策，不重新读取和审查未变化的正文、规范与草稿。
6. 再次运行：

```powershell
node .claude/skills/story-script/scripts/validate-script.js --content-only --json "书名/剧本/.第XX集.draft.md"
```

7. 草稿、正文、规范、Checker规则或候选切场表任一内容在审核后变化，旧凭证立即失效；重新执行 `write` 时统一入口会归档过期review，再把当前草稿提交Checker。review只认Checker生成的 `script_sha256`，不得手动增加 `draft_sha256`，也不得补改任何SHA字段。草稿未变化且完整指纹仍匹配时直接发布，不重复Checker。
8. 只允许通过统一入口或发布器发布；不得手工移动草稿、手写PASS、复制草稿为正式稿、直接调用 `update-script-state.js --finalize` 或先标记完成再补锁。

发布成功后立即运行一次 `validate-script.js --lock-only --episode X "书名/剧本"` 并接受其结果；不要再运行 `story-script.js check`、`--help` 或不同路径变体重复验证同一已锁版本。只有复验失败时才进入诊断。

```powershell
node .claude/skills/story-script/scripts/story-script.js publish --book "书名" --episode X
```

若Checker已经返回 `PASS` 但 `.第XX集.review.json` 不存在，先把Checker完整原始输出保存为临时文本，再运行：

```powershell
node .claude/skills/story-script/scripts/story-script.js publish --book "书名" --episode X --checker-output "书名/剧本/.第XX集.checker.txt"
```

统一入口会从 `REVIEW_DECISION_JSON`（或兼容的旧版 `REVIEW_ATTESTATION_JSON`）提取并按当前 request 组装正式凭证；提取失败、request不匹配或缺少凭证时写入 `PUBLISH_BLOCKED` 并把本集标为“阻塞”。此时不得用复制文件、手写状态或重跑 `update-script-state.js --finalize` 兜底；只能重新调用Checker取得当前版本合法决策后再发布。

重做已有正式版时追加 `--replace`。发布器会先去重备份，再在同一事务中安装草稿、更新语义状态和机器字段、生成SHA锁、执行锁定复验，最后清理草稿与审查JSON；任一步失败都会恢复正式剧本、进度和状态。

分镜阶段若因动作可读性、多人调度或生成稳定性返回 `SCRIPT_SCENE_SPLIT_REQUIRED`，不得直接在分镜中静默拆分。应以已有正式PASS版为基准创建同集草稿，按请求只拆分相关场景，不改变剧情事实、事件顺序或总内容，重新经Checker审查后使用 `publish --replace` 发布；状态中的场景数和预计总时长、manifest中的SHA锁必须随新版同步更新。拆分后超过6场时必须证明更少场数不可执行；若仍是最少可执行方案可以发布。

## 文件整理

活跃 `剧本/` 目录只放状态文件、范围规划/调度文件、单集任务包、正式剧本、发布manifest和未完成的唯一草稿。历史文件统一放在 `.history/第XX集/`：

- `正式-时间戳-哈希.md`：覆盖前正式版本；相同内容只保留一份，活动重写期间每集最多2份，成功发布后自动收敛为最近1份。
- `草稿-时间戳-哈希.md`：与正式文件不同的孤立草稿；若内容与正式剧本相同则直接清理。没有正式剧本时，活动草稿留在原位以便续写。
- Checker返修只修改同一个活动草稿，不触发正式备份；只有开始覆盖一个不同的正式版本时才产生新备份。
- 正式发布必须经过统一入口或 `publish-script.js`，成功并锁定复验后不得保留同名 `.draft.md`、`.review.json`、`.packet.json` 或 `.checker.txt`；候选切场表可在其SHA和完整切分结论写入manifest后清理；删除本集历史草稿，只保留最近1份旧正式稿，并永久保留 `.manifest.json`。
- 有效恢复优先级为：匹配当前指纹的正式稿+manifest+PASS状态 > 当前唯一活动草稿 > 与当前草稿指纹匹配的review凭证 > 历史备份。Checker失败后继续修复同一活动草稿；批次中断后根据正式稿、manifest、PASS状态和进度四者识别状态，任一缺失都不得视为完成，也不得覆盖已有正式PASS版。
- 若目录中已经出现未经发布器生成的 `第XX集.md` 或缺少 `.第XX集.manifest.json`，它只是“未锁正式稿”，不是完成凭证；必须通过 `doctor` 定位后执行 `recover-draft`，修复草稿并重新Checker，再用 `resume-publish` 或 `publish --replace` 发布，不得手写状态补完成。
- `.第XX集.packet.json` 在该集锁定发布后删除；`00_剧本范围规划.md/json` 和 `00_剧本批量调度.json` 保留到整个规划范围结束，范围完成后自动删除；单个批次结束但范围未完成时继续保留。

先预览整理结果：

```powershell
node .claude/skills/story-script/scripts/story-script.js cleanup --book "书名" --scope batch
```

用户明确同意后执行：

```powershell
node .claude/skills/story-script/scripts/story-script.js cleanup --book "书名" --scope batch --apply
node .claude/skills/story-script/scripts/story-script.js cleanup --book "书名" --scope range --apply
```

整理不得移动没有对应正式剧本的活动草稿，也不得修改正式剧本、进度或状态文件。

### 7. 更新状态

正式文件只能由发布事务落盘：

- `script-checker` 在审查凭证的 `semantic_state` 中给出本集确认事实、人物/道具变化、结尾状态和下一集约束，并在 `scene_count_decision` 中给出实际采用场数、4-6推荐区间及实际采用场数的逐项理由、全部边界复核；这份结论是Checker采纳后的正式切分锁。发布器确定性写入累计状态、完成总结和manifest，后续剧本任务包和SCRIPT_MODE分镜任务包只读消费，不得让模型在发布后自由改写。
- 进度行只允许 `待写|已完成|跳过|阻塞`；轮次、force和修订说明单独写入 `复检说明`。
- 状态脚本只记录逐集语义审核和衔接信息；`正文SHA256`、`剧本SHA256`、`规范SHA256`、`Checker规则SHA256` 及锁定版本统一记录在 `.第XX集.manifest.json`。未发布review绑定的任一当前输入变化时必须重新Checker；发布后只有正文、正式剧本或状态锁变化会使该集锁失效，规范与Checker规则SHA保留为发布时版本记录，不追溯要求旧集重审。
- 每个正式剧本必须且只能对应一个 `### 第XX集审核`，其中至少包含唯一的 `- 场景数：N`、`- 预计总时长：N秒` 和 `- Checker：PASS`；校验器必须核对记录场景数与正式文件一致、预计总时长等于场景数乘15秒。
- `state-only` 对已完成但缺 manifest 的集数至少给出 `MANIFEST_MISSING` 警告；`lock-only` 和全量审计必须把它作为错误阻塞。

失败、阻塞或未完成时不得标记“已完成”。

发布后可只读复验：

```powershell
node .claude/skills/story-script/scripts/validate-script.js --lock-only --episode X "书名/剧本"
```

或使用统一入口：

```powershell
node .claude/skills/story-script/scripts/story-script.js check --book "书名" --episode X
```

`update-script-state.js --finalize` 是发布器内部实现，不是Agent可直接使用的工作流命令。旧版状态格式仅可使用其 `--normalize-legacy` 迁移。

批量写作普通模式中，“已完成”或“跳过”可单独略过；重写模式中“已完成”会进入重写队列，“跳过”仍略过。任何本次新处理集返回 `FAIL/BLOCKED/DURATION_UNDERRUN/DURATION_CONFLICT` 时立即停止当前批次，不继续后续集。已PASS集保持锁定。

## 检查命令

`check` 必须只读：

- CLI只负责确定性阶段；确定性通过后返回 `BLOCKED CHECKER_REQUIRED` 和退出码2是正常门禁信号，主Agent必须随即调用独立Checker并以其结论完成检查；

- 正式文件不存在但目标草稿存在时检查草稿并标注 `DRAFT_ONLY`，不得宣称完成；
- 正式文件存在但内容校验失败时标注 `FORMAL_CONTENT_INVALID`，不得宣称完成；
- 同时读取正文、目标剧本（正式或草稿）、上一集结尾和 `00_剧本状态.md` 中相关条目；
- 强制调用 `script-checker`；
- 运行确定性校验脚本；
- 单集检查默认只检查目标内容和目标集状态；只有 `/story-script check` 未指定集数或显式全剧审计时运行 `validate-script.js --all`。全量模式必须验证每个“已完成”正式剧本的四类SHA锁和四个语义状态字段；
- 输出完整问题列表和场景位置；
- Checker的 `BLOCKER / MAJOR / MINOR` 均为阻塞性错误；脚本 `ERROR` 阻塞，`WARNING` 需人工判断；
- Checker不可用时返回 `BLOCKED`，不得由Writer替代。

## 完成标准

只有同时满足以下条件才能称为完成：正文关键节拍全部有归属、说话人和因果正确、原文对白未漂移到场景描述、场景数为最少可执行方案、4-6推荐区间及实际采用场数的逐项理由与全部相邻边界复核已进入正式凭证、每场主事件链和落点明确、场景容量可执行、无半句跨场、无镜头语言、Checker整集PASS、确定性校验无错误、正式剧本由发布器落盘、`.第XX集.manifest.json` 存在且匹配当前文件、每个已完成集都有唯一且匹配的累计状态审核记录，且记录的场景数、预计总时长、切分结论和正式文件一致。
### 批量修复稿交接

当 `story-review` 已经完成并产生修复草稿时，先运行：

```powershell
node .claude/skills/story-script/scripts/story-script.js adopt-repair --book "书名" --from X --to Y
node .claude/skills/story-script/scripts/story-script.js adopt-repair --book "书名" --from X --to Y --apply
node .claude/skills/story-script/scripts/story-script.js write --book "书名" --episode X --repair
```

该流程只接管需要重新审查的 `.第XX集.draft.md`。同内容草稿只有在当前正式稿、正文、manifest和状态锁全部可信，且manifest保存合法发布时规范/Checker版本记录时才恢复为 `RESTORED`；旧锁失效时也必须进入重新Checker队列。`--apply` 会按完整SHA判断并归档旧 review、Checker 输出、packet 和 candidates，保留活动草稿，写入 `00_剧本修复计划.json`，并将本集置为“阻塞/待Checker”。修复稿可以并发写作和审查，但 `publish` 必须严格按集号顺序执行；活动修复计划会自动启用 `--replace`，正式剧本、进度、状态、summary 和 manifest 仍只在发布事务成功后更新。`--force` 不得用于接管已有修复草稿。

已标记“跳过”的集不会被 `adopt-repair` 接管，必须先显式 `unskip`。统一入口和底层 `publish-script.js` 都会检查修复发布顺序、修复基线SHA和发布互斥锁；进程异常退出留下的锁，只有在PID已不存在且超过10分钟时才自动回收。

若底层发布事务已经成功，但上层进程在写回 `00_剧本修复计划.json` 前中断，先预览再应用证据对账：

```bash
node .claude/skills/story-script/scripts/story-script.js repair-reconcile --book "书名"
node .claude/skills/story-script/scripts/story-script.js repair-reconcile --book "书名" --apply
```

该命令只有在正式稿、manifest、修复草稿SHA、最终SHA、发布时间和完成锁全部互相吻合，且草稿/review已被发布器收敛时，才补记 `PUBLISHED`；不满足条件只报告，不改内容或状态。
