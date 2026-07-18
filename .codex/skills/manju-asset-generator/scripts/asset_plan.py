#!/usr/bin/env python3
"""Create lightweight asset plans from comic-drama storyboard files."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
from pathlib import Path
from typing import Any


ASSET_TYPES = {
    "characters": "characters",
    "backgrounds": "backgrounds",
    "props": "props",
    "animals": "animals",
    "divine": "divine",
    "extras": "extras",
    "ui": "ui",
}

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def read_text(path: Path) -> str:
    data = path.read_bytes()
    for enc in ("utf-8-sig", "utf-8", "gb18030", "cp936"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def normalize_episode(n: int | str) -> str:
    return f"{int(n):02d}"


def parse_scope(scope: str, available: list[str] | None = None) -> list[str] | None:
    s = scope.strip().lower()
    if s in {"all", "全部", "全量"}:
        return available

    nums: list[int] = []
    range_match = re.search(r"第?\s*(\d{1,3})\s*[-~到至]\s*(\d{1,3})\s*集?", s)
    if range_match:
        start, end = int(range_match.group(1)), int(range_match.group(2))
        if start > end:
            start, end = end, start
        nums.extend(range(start, end + 1))
    else:
        nums.extend(int(x) for x in re.findall(r"\d{1,3}", s))

    if not nums:
        raise SystemExit(f"Cannot parse episode scope: {scope}")
    return [normalize_episode(n) for n in nums]


def sanitize_name(name: str) -> str:
    value = name.strip()
    value = re.sub(r"^第?\d{1,3}_?", "", value)
    value = re.sub(r"\.(png|jpe?g|webp)$", "", value, flags=re.I)
    value = re.sub(r"[\\/:*?\"<>|()\[\]（）【】「」『』《》]", "", value)
    value = re.sub(r"\s+", "", value)
    return value


def canonical_match_key(name: str) -> str:
    value = sanitize_name(name)
    value = re.sub(r"^\d{2}_", "", value)
    value = value.replace("_default", "")
    return value.lower()


def find_project_root(start: Path) -> Path:
    cur = start.resolve()
    for candidate in [cur, *cur.parents]:
        if (candidate / "资产参考").exists() or (candidate / ".active-book").exists():
            return candidate
    return cur


def read_active_book(project_root: Path) -> str | None:
    path = project_root / ".active-book"
    if not path.exists():
        return None
    text = read_text(path).strip()
    return text or None


def resolve_book(project_root: Path, book_arg: str | None) -> Path:
    if book_arg:
        p = Path(book_arg)
        if p.exists():
            return p.resolve()
        p = project_root / book_arg
        if p.exists():
            return p.resolve()
        raise SystemExit(f"Book not found: {book_arg}")

    active = read_active_book(project_root)
    if active:
        p = project_root / active
        if p.exists():
            return p.resolve()

    dirs = [p for p in project_root.iterdir() if p.is_dir() and not p.name.startswith(".")]
    book_dirs = [p for p in dirs if any((p / d).exists() for d in ("分镜脚本", "分镜稿", "分镜", "剧本"))]
    if len(book_dirs) == 1:
        return book_dirs[0].resolve()
    raise SystemExit("Cannot determine book. Pass --book with a folder name or path.")


def resolve_config(book_root: Path, project_root: Path, storyboard_dir: Path | None, asset_root_arg: Path | None) -> dict[str, Any]:
    config_path = book_root / "资产图配置.json"
    config: dict[str, Any] = {}
    if config_path.exists():
        config = json.loads(read_text(config_path))

    asset_root_value = config.get("asset_root") or book_root / "资产图"
    asset_root = asset_root_arg or Path(asset_root_value)
    if not asset_root.is_absolute():
        asset_root = book_root / asset_root

    storyboard_value = config.get("storyboard_dir")
    sb_dir = storyboard_dir or (Path(storyboard_value) if storyboard_value else None)
    if sb_dir is None:
        for name in ("分镜脚本", "分镜稿", "分镜"):
            candidate = book_root / name
            if candidate.exists():
                sb_dir = candidate
                break
    if sb_dir is None:
        raise SystemExit("Cannot determine storyboard directory. Pass --storyboard-dir.")
    if not sb_dir.is_absolute():
        sb_dir = book_root / sb_dir

    ref_root = project_root / "资产参考"
    character_ref = config.get("reference_images", {}).get("character") or str(ref_root / "角色参考.png")
    scene_ref = config.get("reference_images", {}).get("scene") or str(ref_root / "场景参考.png")

    merged = {
        "schema_version": 1,
        "book_title": config.get("book_title") or book_root.name,
        "book_root": str(book_root),
        "storyboard_dir": str(sb_dir),
        "asset_root": str(asset_root),
        "reference_images": {
            "character": character_ref,
            "scene": scene_ref,
        },
        "style": config.get(
            "style",
            "3D国风动漫风格，精致CG质感，角色之间脸型、眉眼、年龄感、气质明显区分",
        ),
        "image_model": config.get("image_model", "gpt-image-2"),
        "batch_size": int(config.get("batch_size", 3)),
        "crowd_policy": config.get("crowd_policy", "background_by_default"),
    }
    write_json(config_path, merged)
    return merged


def ensure_asset_dirs(asset_root: Path) -> None:
    for name in [*ASSET_TYPES.values(), "_plans", "_prompts"]:
        (asset_root / name).mkdir(parents=True, exist_ok=True)


def load_manifest(asset_root: Path, book_title: str) -> dict[str, Any]:
    path = asset_root / "asset_manifest.json"
    if path.exists():
        return json.loads(read_text(path))
    return {
        "schema_version": 1,
        "book_title": book_title,
        "asset_root": str(asset_root),
        "assets": [],
        "episodes": {},
    }


def scan_existing(asset_root: Path) -> dict[str, dict[str, str]]:
    existing: dict[str, dict[str, str]] = {}
    for asset_type in ASSET_TYPES.values():
        folder = asset_root / asset_type
        existing[asset_type] = {}
        if not folder.exists():
            continue
        for path in folder.iterdir():
            if path.is_file() and path.suffix.lower() in IMAGE_EXTS:
                key = canonical_match_key(path.stem)
                existing[asset_type][key] = str(path.relative_to(asset_root))
    return existing


def infer_available_episodes(storyboard_dir: Path) -> list[str]:
    episodes = set()
    for path in storyboard_dir.rglob("*"):
        if path.is_file() and path.suffix.lower() in {".md", ".txt"}:
            m = re.search(r"第\s*(\d{1,3})\s*集", path.name)
            if m:
                episodes.add(normalize_episode(m.group(1)))
    return sorted(episodes, key=int)


def find_episode_file(storyboard_dir: Path, episode: str) -> Path:
    patterns = [
        f"第{episode}集.md",
        f"第{int(episode)}集.md",
        f"第{episode}集.txt",
        f"第{int(episode)}集.txt",
    ]
    for pattern in patterns:
        candidate = storyboard_dir / pattern
        if candidate.exists():
            return candidate

    candidates = []
    rx = re.compile(rf"第\s*0*{int(episode)}\s*集")
    for path in storyboard_dir.rglob("*"):
        if path.is_file() and path.suffix.lower() in {".md", ".txt"} and rx.search(path.name):
            candidates.append(path)
    if not candidates:
        raise SystemExit(f"Episode file not found for 第{episode}集 in {storyboard_dir}")
    return sorted(candidates, key=lambda p: len(str(p)))[0]


def split_list(text: str) -> list[str]:
    text = text.strip()
    text = re.sub(r"[。；;]+$", "", text)
    parts: list[str] = []
    buf: list[str] = []
    depth = 0
    for ch in text:
        if ch in "（(":
            depth += 1
        elif ch in "）)" and depth > 0:
            depth -= 1

        if depth == 0 and ch in "、,，；;":
            part = "".join(buf).strip()
            if part:
                parts.append(part)
            buf = []
        else:
            buf.append(ch)
    part = "".join(buf).strip()
    if part:
        parts.append(part)
    return parts


def strip_note(text: str) -> str:
    return re.sub(r"[（(].*?[）)]", "", text).strip()


def canonical_prop_name(text: str) -> str:
    value = strip_note(text)
    value = re.sub(r"^(一|二|三|四|五|六|七|八|九|十|两|几|数|\d+)[把柄枚个只件本张封壶块颗瓶坛支条]", "", value)
    value = re.sub(r"^多[把柄枚个只件本张封壶块颗瓶坛支条]", "", value)
    return value.strip() or strip_note(text)


def scene_asset_name(location_time: str) -> str:
    cleaned = strip_note(location_time)
    parts = [p.strip() for p in re.split(r"[·/／|｜]", cleaned) if p.strip()]
    if not parts:
        return sanitize_name(cleaned)
    if len(parts) == 1:
        return sanitize_name(parts[0])
    location = sanitize_name(parts[0])
    visual_state = sanitize_name("".join(parts[1:]))
    return f"{location}_{visual_state}" if visual_state else location


def parse_episode(path: Path, episode: str) -> dict[str, Any]:
    text = read_text(path)
    characters: dict[str, dict[str, Any]] = {}
    scenes: dict[str, dict[str, Any]] = {}
    props: dict[str, dict[str, Any]] = {}

    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue

        if line.startswith("出场人物"):
            raw = line.split("：", 1)[-1] if "：" in line else line.split(":", 1)[-1]
            at_names = re.findall(r"@([\w\u4e00-\u9fff·・]+)", raw)
            names = at_names or [strip_note(p).lstrip("@") for p in split_list(raw)]
            for name in names:
                name = sanitize_name(name)
                if name:
                    characters[name] = {"name": name, "reason": "出场人物"}

        if line.startswith("地点时间"):
            raw = line.split("：", 1)[-1] if "：" in line else line.split(":", 1)[-1]
            name = scene_asset_name(raw)
            if name:
                scenes[name] = {"name": name, "source": raw, "reason": "地点时间"}

        if line.startswith("关键道具"):
            raw = line.split("：", 1)[-1] if "：" in line else line.split(":", 1)[-1]
            for part in split_list(raw):
                name = sanitize_name(canonical_prop_name(part))
                if name:
                    props[name] = {"name": name, "source": part, "reason": "关键道具"}

    return {
        "episode": episode,
        "source_file": str(path),
        "characters": list(characters.values()),
        "backgrounds": list(scenes.values()),
        "props": list(props.values()),
        "animals": [],
        "divine": [],
        "extras": [],
        "ui": [],
    }


def filename_for(asset_type: str, episode: str, name: str) -> str:
    safe = sanitize_name(name)
    if asset_type == "backgrounds":
        return f"{safe}.png"
    if asset_type in {"extras", "ui"}:
        return f"{safe}.png"
    return f"{episode}_{safe}.png"


def asset_id(asset_type: str, name: str, variant: str = "default") -> str:
    return f"{asset_type}:{sanitize_name(name)}:{sanitize_name(variant)}"


def classify_status(asset_type: str, name: str, existing: dict[str, dict[str, str]]) -> tuple[str, str | None]:
    key = canonical_match_key(name)
    match = existing.get(asset_type, {}).get(key)
    if match:
        return "existing", match
    return "planned", None


def merge_manifest_asset(manifest: dict[str, Any], item: dict[str, Any]) -> None:
    assets = manifest.setdefault("assets", [])
    by_id = {asset.get("id"): asset for asset in assets}
    current = by_id.get(item["id"])
    if current:
        episodes = set(current.get("source_episodes", []))
        episodes.update(item.get("source_episodes", []))
        current["source_episodes"] = sorted(episodes, key=int)
        if current.get("status") in {None, "planned"}:
            current.update({k: v for k, v in item.items() if k != "source_episodes"})
    else:
        assets.append(item)


def build_plan(config: dict[str, Any], episodes: list[str]) -> dict[str, Any]:
    asset_root = Path(config["asset_root"])
    storyboard_dir = Path(config["storyboard_dir"])
    ensure_asset_dirs(asset_root)
    manifest = load_manifest(asset_root, config["book_title"])
    existing = scan_existing(asset_root)

    plan: dict[str, Any] = {
        "schema_version": 1,
        "generated_at": dt.datetime.now().isoformat(timespec="seconds"),
        "book_title": config["book_title"],
        "book_root": config["book_root"],
        "storyboard_dir": str(storyboard_dir),
        "asset_root": str(asset_root),
        "scope": [f"第{ep}集" for ep in episodes],
        "episodes": [],
        "totals": {"planned": 0, "existing": 0, "skipped": 0},
    }

    for episode in episodes:
        ep_file = find_episode_file(storyboard_dir, episode)
        parsed = parse_episode(ep_file, episode)
        ep_plan: dict[str, Any] = {
            "episode": episode,
            "source_file": parsed["source_file"],
            "new_assets": [],
            "existing_assets": [],
            "skipped_assets": [],
        }

        for asset_type in ASSET_TYPES.values():
            for candidate in parsed[asset_type]:
                name = candidate["name"]
                status, existing_file = classify_status(asset_type, name, existing)
                file_name = existing_file or f"{asset_type}/{filename_for(asset_type, episode, name)}"
                prompt_file = f"_prompts/{Path(file_name).stem}.txt"
                item = {
                    "id": asset_id(asset_type, name),
                    "type": asset_type,
                    "name": name,
                    "variant": "default",
                    "first_episode": episode,
                    "source_episodes": [episode],
                    "file": file_name,
                    "status": status,
                    "prompt_file": prompt_file,
                    "reason": candidate.get("reason", ""),
                    "source": candidate.get("source", ""),
                }
                merge_manifest_asset(manifest, item)
                if status == "existing":
                    ep_plan["existing_assets"].append(item)
                    plan["totals"]["existing"] += 1
                else:
                    ep_plan["new_assets"].append(item)
                    plan["totals"]["planned"] += 1

        ep_plan_path = asset_root / "_plans" / f"asset_plan_第{episode}集.json"
        write_json(ep_plan_path, ep_plan)
        manifest.setdefault("episodes", {})[episode] = {
            "plan_file": str(ep_plan_path.relative_to(asset_root)),
            "status": "planned",
        }
        plan["episodes"].append(ep_plan)

    if len(episodes) == 1:
        plan_name = f"asset_plan_第{episodes[0]}集.json"
    else:
        plan_name = f"asset_plan_第{episodes[0]}-第{episodes[-1]}集.json"
    write_json(asset_root / "_plans" / plan_name, plan)
    write_json(asset_root / "asset_manifest.json", manifest)
    return plan


def main() -> int:
    parser = argparse.ArgumentParser(description="Create asset plans from storyboard scripts.")
    parser.add_argument("--project-root", default=".", help="Project root. Defaults to current directory.")
    parser.add_argument("--book", help="Book folder name or path.")
    parser.add_argument("--scope", required=True, help='Episode scope, e.g. "第01集", "第01-03集", "1,3,5", "all".')
    parser.add_argument("--storyboard-dir", help="Override storyboard directory.")
    parser.add_argument("--asset-root", help="Override asset root.")
    args = parser.parse_args()

    project_root = find_project_root(Path(args.project_root))
    book_root = resolve_book(project_root, args.book)
    config = resolve_config(
        book_root=book_root,
        project_root=project_root,
        storyboard_dir=Path(args.storyboard_dir).resolve() if args.storyboard_dir else None,
        asset_root_arg=Path(args.asset_root).resolve() if args.asset_root else None,
    )

    available = infer_available_episodes(Path(config["storyboard_dir"]))
    episodes = parse_scope(args.scope, available)
    if episodes is None:
        episodes = available
    if not episodes:
        raise SystemExit("No episodes found for the requested scope.")

    plan = build_plan(config, episodes)
    print(json.dumps(
        {
            "book_title": plan["book_title"],
            "scope": plan["scope"],
            "asset_root": plan["asset_root"],
            "totals": plan["totals"],
            "plan_dir": str(Path(plan["asset_root"]) / "_plans"),
        },
        ensure_ascii=False,
        indent=2,
    ))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
