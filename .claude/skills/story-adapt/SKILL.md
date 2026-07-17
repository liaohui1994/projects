---
name: story-adapt
description: 将小说原作、拆文材料、已有大纲或旧版正文稳定改编为漫剧集级细纲与正文，使用事实库、改编契约、集级映射、分阶段独立 Checker、内容质量门和确定性校验防止剧情偏离与低质量扩写。用户提到“小说改漫剧”“原作改编”“拆文后写正文”“按原作写第X集”“仿写”“骨架复用”“换皮改编”“改编偏离”“检查改编”“迁移旧细纲/旧正文”“现有版本作为基准”“story-adapt”，或使用 /story-adapt init|analyze|map|write|check|migrate 时使用。
---

# 漫剧改编

把权威事实转换为集级正文，再交给 `story-script` 和 `story-board`。本 Skill 负责“改什么”；剧本和分镜 Skill 分别负责“怎么演”和“怎么拍”。

## 硬边界

- 不把拆文报告当事实证据。
- 不从拆文直接跳正文。依次完成：`权威事实库 → 改编契约 → 映射审查 → 细纲审查 → 正文忠实度审查 → 正文质量审查 → 确定性校验`。
- 不写入没有事实 ID、基准 ID 或契约授权的主事件、人物关系、能力结果、关键道具和反转。
- 信息不足时返回 `SOURCE_GAP`、`CONTRACT_GAP` 或 `BASELINE_GAP`，不靠合理推测补造。
- 每批处理 1-3 集，逐集锁定；任一门禁失败立即停止。
- 不覆盖已有正式细纲和正文。写入临时稿，全部门禁通过后再原子替换；目标已存在时先生成同目录时间戳备份。

## 三种模式

| 模式 | 事实来源 | 适用条件 | 声明边界 |
|---|---|---|---|
| `忠实改编` | 原作事实 `Fxxxx` | 默认；保持原作核心事实 | 可以声明忠于已核对的原作范围 |
| `受启发原创` | 原作事实 `Fxxxx` + 替换授权 | 用户明确要求仿写、换角色/世界观/事件素材 | 只声明保留已授权功能位和因果功能 |
| `现有版本基准` | 已有设定/细纲/正文提取的基准事实 `Bxxxx` | 用户明确接受现有版本为后续权威 | 只保证后续不偏离当前基准，不声明忠于原作 |

不要从“参考、借鉴、对标”等模糊词推断模式。默认写入 `忠实改编`；另外两种模式必须由用户明确选择。模式锁定后，切换模式必须修改契约并使未完成映射和下游门禁失效。

`现有版本基准` 不是绕过审查的快捷方式。先运行 `BASELINE_CHECK` 解决已有文件间的冲突，再锁定 `Bxxxx`；未经裁决的冲突标记 `BASELINE_CONFLICT`。

## 分阶段 Checker

主 Agent 负责提取、映射、写作和修复，不得批准自己的结果。`adaptation-checker` 只读审查，不修改文件。

每次调用必须明确一个阶段，并只提供该阶段所需输入：

| 阶段 | 必需输入 | 通过标记 |
|---|---|---|
| `FACT_CHECK` | 契约、原作、事实库、检查范围 | `FACT_PASS` |
| `BASELINE_CHECK` | 契约、现有设定/细纲/正文、基准库草稿 | `BASELINE_PASS` |
| `MAPPING_CHECK` | 契约、权威事实库、映射草稿、上一集状态 | `MAPPING_PASS` |
| `OUTLINE_CHECK` | 已锁定映射、细纲草稿、上一集状态 | `OUTLINE_PASS` |
| `PROSE_FIDELITY` | 权威事实库、契约、映射、细纲、正文草稿、上一集状态 | `FIDELITY_PASS` |
| `PROSE_QUALITY` | 已通过忠实度的正文草稿、细纲、契约、目标时长/平台 | `QUALITY_PASS` 或 `QUALITY_PASS_WITH_NOTES` |

禁止要求 `MAPPING_CHECK` 读取尚不存在的细纲或正文，也禁止跳过忠实度直接进行质量审查。质量修改不得新增映射外事件；如果提升质量必须改变事实或映射，返回 `RETURN_TO_MAPPING`。

在 Claude Code 中调用 `Agent(subagent_type: "adaptation-checker")`。其他支持子代理的环境启动独立 Checker 并完整加载 `.claude/agents/adaptation-checker.md`。Checker 不可用或第二次仍无响应时返回 `BLOCKED: adaptation-checker unavailable or non-returning`，不得退化为自写自审。

执行 `init` 时若 `.claude/agents/adaptation-checker.md` 缺失，从本 Skill 的 `references/adaptation-checker.md` 复制；已存在时不覆盖。上游部署或更新必须保留本地 Checker。

## 命令

| 命令 | 行为 |
|---|---|
| `/story-adapt init` | 发现来源并创建缺失的契约、权威库、映射和状态文件；不覆盖已有文件 |
| `/story-adapt analyze [来源路径]` | 增量建立 `Fxxxx` 或 `Bxxxx`，运行 `FACT_CHECK` 或 `BASELINE_CHECK` |
| `/story-adapt map 第X-Y集` | 依次生成映射草稿、审查并锁定，再生成细纲草稿、审查并锁定；不写正文 |
| `/story-adapt write 第X集` | 写一集临时正文，依次通过忠实度门、质量门和确定性校验后转正 |
| `/story-adapt write 第X-Y集` | 顺序处理 1-3 集；任一集失败立即停止 |
| `/story-adapt check <阶段> [第X集]` | 只读执行指定阶段；不自动把失败结果改成 PASS |
| `/story-adapt migrate 第X-Y集 --to-source` | 将旧细纲/正文回溯到原作 `Fxxxx`，只生成迁移报告和待审映射，不覆盖旧文件 |
| `/story-adapt migrate 第X-Y集 --as-baseline` | 把用户接受的现有内容提取为 `Bxxxx`，先解决冲突再锁定；不声明忠于原作 |

迁移范围超过 3 集时拆成连续批次。先运行 `scripts/prepare-migration.js` 生成旧文件清单、SHA256 和编码风险，再由主 Agent 补充事实对应、无授权新增、冲突和建议处置。迁移报告写入 `追踪/迁移报告_第XX-YY集.md`；脚本发现同名报告时拒绝覆盖。没有 Checker PASS 时不修改正式文件。

## 文件契约

执行前完整读取 [references/adaptation-contract.md](references/adaptation-contract.md)。项目最少包含：

```text
设定/改编契约.md
对标/{原作名}/事实库.md 或 设定/版本基准库.md
大纲/改编映射.md
大纲/细纲_第XX集.md
正文/第XX集.md
追踪/改编状态.md
```

同一项目只指定一个权威库，严格使用契约中的相对路径；不得搜索并拼接多个事实库。

## 初始化与来源指纹

1. 向上查找同时含 `设定/`、`大纲/`、`正文/` 的书目根目录。
2. 按顺序发现原作：契约路径 → `对标/*/_progress.md.source_path` 或 `对标/*/_meta.json.source_path` → `原著/*.{txt,md}` 唯一文件 → `对标/*/原文/*.{txt,md}` 唯一文件 → 书目根目录同名文件（legacy）。保留实际文件名，不猜 `原文.txt`；无法唯一判断时返回 `SOURCE_AMBIGUOUS`。
3. 只创建缺失文件，不清空已有内容；已有大纲或正文先标记 `待迁移`。
4. 在契约记录来源路径、来源 SHA256、权威库路径和契约状态。
5. 在每条 `Fxxxx/Bxxxx` 记录来源文件、行号、来源 SHA256 和状态。ID 创建后永不重编号；废弃时使用 `SUPERSEDED` 或 `RETIRED`。
6. 来源、契约、权威库或已锁定映射的 SHA256 变化时，使全部受影响的下游阶段失效并从最早变化阶段重审。

## 事实与基准提取

### 原作事实 `Fxxxx`

逐段读取原作，记录短证据、类型、角色、时间地点、前置、触发、动作、结果、后果、不可变项和可变项。重大事实缺原文行号或来源 SHA256 时标记 `UNVERIFIED`，不得进入映射。

使用事实 ID 记录 `前置 → 触发 → 行动 → 结果 → 后果`。问答、能力口令与效果、出手与命中、道具交接、揭露与反应属于不可拆链。

### 现有基准 `Bxxxx`

从用户明确接受的现有设定、细纲或正文提取。每条记录来源文件、行号、来源 SHA256、适用起始集、不可变项和允许演化项。不同文件冲突时不自行选择，返回 `BASELINE_CONFLICT`。

## 映射与细纲

1. 只选择权威库中的连续有效 ID。
2. 先写映射草稿并运行 `MAPPING_CHECK`；PASS 后记录映射 SHA256 并标记 `已锁定`。
3. 再从已锁定映射生成细纲草稿并运行 `OUTLINE_CHECK`；PASS 后记录细纲 SHA256。
4. 每集记录来源范围、事实/基准 ID、起止状态、核心事件、不可拆链、钩子、允许压缩、禁止偏移和状态。
5. `受启发原创` 额外记录：原作功能位、新素材、保留情绪、保留因果和契约授权项。缺任一项返回 `CONTRACT_GAP`。
6. 重大事实跨集时标记“建立/兑现”；容量不足返回 `MAPPING_OVERLOAD`，不在正文阶段删除关键因果。

## 正文与双质量门

写作前确认映射和细纲均已锁定，并读取上一集结束状态。正文只展开本集授权事实和必要过渡动作，不提前消费后续事实，不新增无授权反派、关系、能力、任务、道具或反转。

保存 `.第XX集.adapt-draft.md` 后依次执行：

1. `PROSE_FIDELITY`：检查事实覆盖、授权边界、因果、知识状态和跨集连续性；任何问题都修复后复检。
2. `PROSE_QUALITY`：检查单集目标、冲突递进、动作—反应、画面可演性、人物声线、信息密度、情绪兑现和诚实钩子。`BLOCKER/MAJOR` 阻塞；只有 `MINOR` 时允许 `QUALITY_PASS_WITH_NOTES`。
3. 运行确定性脚本；全部通过后再备份并替换正式正文。

现有事实不足以达到目标篇幅时返回 `SOURCE_UNDERFILLED`；质量审查不得以“增加新支线”作为修复方案。

## 状态与确定性校验

在 `追踪/改编状态.md` 记录模式、阶段、ID、各门禁结论，以及来源、契约、本集事实快照、本集映射、细纲、忠实度正文、质量正文和正式正文的 SHA256。正式完成状态为 `FINAL`。只计算本集使用的事实块和映射片段，避免追加后续事实或集数时让已完成集无故失效。

按阶段运行：

```powershell
node .claude/skills/story-adapt/scripts/validate-adaptation.js --project "书目目录" --stage facts
node .claude/skills/story-adapt/scripts/validate-adaptation.js --project "书目目录" --stage mapping --episode 1
node .claude/skills/story-adapt/scripts/validate-adaptation.js --project "书目目录" --stage outline --episode 1
node .claude/skills/story-adapt/scripts/validate-adaptation.js --project "书目目录" --stage prose --episode 1
```

脚本 `ERROR` 阻塞完成；`WARNING` 必须记录判断。Writer 一次性修复 Checker 的完整问题清单并复检；同一问题连续两轮失败时返回 `BLOCKED: REPEATED_REPAIR_FAILURE`。

## 下游交接

只有状态为 `FINAL` 且同时记录 `FIDELITY_PASS` 与 `QUALITY_PASS/QUALITY_PASS_WITH_NOTES`，才能调用 `/story-script write 第X集`。剧本或分镜发现容量冲突时退回本 Skill 的映射阶段，重审后再继续。
