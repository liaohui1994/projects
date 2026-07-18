# 配置与 Manifest

本参考只在创建或修复项目配置、manifest 时读取。

## 资产图配置

每个书目根目录可放置 `资产图配置.json`：

```json
{
  "schema_version": 1,
  "book_title": "书名",
  "book_root": "<书目根目录>",
  "storyboard_dir": "<书目根目录>/分镜脚本",
  "asset_root": "<书目根目录>/资产图",
  "reference_images": {
    "character": "<项目根目录>/资产参考/角色参考.png",
    "scene": "<项目根目录>/资产参考/场景参考.png"
  },
  "style": "3D国风动漫风格，精致CG质感，角色之间脸型、眉眼、年龄感、气质明显区分",
  "image_model": "gpt-image-2",
  "batch_size": 3,
  "crowd_policy": "background_by_default"
}
```

路径可以是绝对路径，也可以是相对书目根目录的路径。缺失时由计划脚本按项目结构创建默认配置。

## Manifest

`资产图/asset_manifest.json` 记录所有已计划或已生成资产：

```json
{
  "schema_version": 1,
  "book_title": "书名",
  "asset_root": "<书目根目录>/资产图",
  "assets": [
    {
      "id": "characters:顾轻言:default",
      "type": "characters",
      "name": "顾轻言",
      "variant": "default",
      "first_episode": "01",
      "source_episodes": ["01"],
      "file": "characters/01_顾轻言.png",
      "status": "generated",
      "prompt_file": "_prompts/01_顾轻言.txt"
    }
  ],
  "episodes": {
    "01": {
      "plan_file": "_plans/asset_plan_第01集.json",
      "status": "planned"
    }
  }
}
```

`status` 可用值：

- `planned`：已识别，尚未出图。
- `generated`：已生成并保存。
- `existing`：扫描到已有文件。
- `skipped`：按规则不单独生成。
- `failed`：出图失败或人工判断失败。

## 断点续跑

区间任务中断后，重新执行同一范围。计划脚本会扫描目录和 manifest，把已存在图片标为 `existing/generated`，只留下缺失项。

## 规范优先级

当配置、manifest、用户命令和 skill 规则冲突时：

1. 用户当前命令。
2. `资产图配置.json`。
3. `asset_manifest.json` 中已生成资产记录。
4. 本 skill 的默认规则。
5. `资产参考/资产图规范.md` 中的旧规范。
