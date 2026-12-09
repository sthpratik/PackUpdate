"""
Discover Node.js project targets inside a repository (single app, npm workspaces, or independent sub-apps)
"""
import json
import os

IGNORED_DIRS = {
    "node_modules",
    ".git",
    "dist",
    "build",
    "coverage",
    ".next",
    "out",
    "logs",
    "temp-updates",
    ".cache",
}


def _read_json(file_path):
    try:
        with open(file_path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def _normalize_rel(repo_root, abs_path):
    rel = os.path.relpath(abs_path, repo_root).replace(os.sep, "/")
    return "." if rel in ("", ".") else rel


def _expand_workspace_pattern(repo_root, pattern):
    cleaned = str(pattern).lstrip("./").rstrip("/")
    if not cleaned or cleaned.startswith("!"):
        return []

    if "*" not in cleaned:
        abs_path = os.path.abspath(os.path.join(repo_root, cleaned))
        return [abs_path] if os.path.isfile(os.path.join(abs_path, "package.json")) else []

    base = cleaned[:-2] if cleaned.endswith("/*") else cleaned.rstrip("*")
    base_dir = os.path.abspath(os.path.join(repo_root, base))
    if not os.path.isdir(base_dir):
        return []

    matches = []
    for entry in os.scandir(base_dir):
        if entry.is_dir() and entry.name not in IGNORED_DIRS:
            if os.path.isfile(os.path.join(entry.path, "package.json")):
                matches.append(entry.path)
    return matches


def _walk_package_dirs(directory, depth, max_depth, out):
    if os.path.isfile(os.path.join(directory, "package.json")):
        out.append(directory)
    if depth >= max_depth:
        return

    try:
        entries = list(os.scandir(directory))
    except OSError:
        return

    for entry in entries:
        if not entry.is_dir() or entry.name.startswith(".") or entry.name in IGNORED_DIRS:
            continue
        _walk_package_dirs(entry.path, depth + 1, max_depth, out)


def _filter_requested(targets, requested):
    if not requested:
        return targets
    normalized = {
        s.strip().lstrip("./").rstrip("/")
        for s in requested
        if s and s.strip()
    }
    if not normalized:
        return targets
    return [
        t for t in targets
        if t["label"] in normalized or os.path.basename(t["path"]) in normalized
    ]


def discover_project_targets(repo_root, requested_subprojects=None, max_depth=3):
    """
    Discover all package.json targets in a repository.
    Returns list of dicts: {label, path, cwd, workspace}.
    """
    abs_root = os.path.abspath(repo_root)
    root_pkg_path = os.path.join(abs_root, "package.json")
    root_pkg = _read_json(root_pkg_path) if os.path.isfile(root_pkg_path) else None

    raw_workspaces = None
    if isinstance(root_pkg, dict):
        ws = root_pkg.get("workspaces")
        if isinstance(ws, list):
            raw_workspaces = ws
        elif isinstance(ws, dict) and isinstance(ws.get("packages"), list):
            raw_workspaces = ws["packages"]

    if raw_workspaces:
        targets = []
        has_root_deps = bool(root_pkg.get("dependencies")) or bool(root_pkg.get("devDependencies"))
        if has_root_deps:
            targets.append({"label": ".", "path": abs_root, "cwd": abs_root, "workspace": None})

        seen = set()
        for pattern in raw_workspaces:
            for ws_dir in _expand_workspace_pattern(abs_root, pattern):
                rel = _normalize_rel(abs_root, ws_dir)
                if rel in seen:
                    continue
                seen.add(rel)
                targets.append({
                    "label": rel,
                    "path": ws_dir,
                    "cwd": abs_root,
                    "workspace": rel,
                })

        targets.sort(key=lambda t: (0 if t["label"] == "." else 1, t["label"]))
        return _filter_requested(targets, requested_subprojects)

    dirs = []
    _walk_package_dirs(abs_root, 0, max_depth, dirs)
    targets = [
        {
            "label": _normalize_rel(abs_root, d),
            "path": d,
            "cwd": d,
            "workspace": None,
        }
        for d in dirs
    ]
    targets.sort(key=lambda t: (0 if t["label"] == "." else 1, t["label"]))
    return _filter_requested(targets, requested_subprojects)
