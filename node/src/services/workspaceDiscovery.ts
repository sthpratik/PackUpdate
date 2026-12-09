/**
 * Discover Node.js project targets inside a repository (single app, npm workspaces, or independent sub-apps)
 */
import * as fs from "fs";
import * as path from "path";
import { ProjectTarget } from "../types";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".next",
  "out",
  "logs",
  "temp-updates",
  ".cache"
]);

const readJson = (filePath: string): any | null => {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8"));
  } catch {
    return null;
  }
};

const normalizeRel = (repoRoot: string, absPath: string): string => {
  const rel = path.relative(repoRoot, absPath).split(path.sep).join("/");
  return rel === "" ? "." : rel;
};

const expandWorkspacePattern = (repoRoot: string, pattern: string): string[] => {
  const cleaned = pattern.replace(/^\.\//, "").replace(/\/+$/, "");
  if (!cleaned || cleaned.startsWith("!")) return [];

  if (!cleaned.includes("*")) {
    const abs = path.resolve(repoRoot, cleaned);
    return fs.existsSync(path.join(abs, "package.json")) ? [abs] : [];
  }

  // Handle single-level globs like "packages/*" or "apps/*"
  const base = cleaned.replace(/\/\*$/, "");
  const baseDir = path.resolve(repoRoot, base);
  if (!fs.existsSync(baseDir) || !fs.statSync(baseDir).isDirectory()) return [];

  return fs.readdirSync(baseDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !IGNORED_DIRS.has(entry.name))
    .map((entry) => path.join(baseDir, entry.name))
    .filter((dir) => fs.existsSync(path.join(dir, "package.json")));
};

const walkPackageDirs = (dir: string, depth: number, maxDepth: number, out: string[]): void => {
  if (fs.existsSync(path.join(dir, "package.json"))) {
    out.push(dir);
  }
  if (depth >= maxDepth) return;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || IGNORED_DIRS.has(entry.name)) {
      continue;
    }
    walkPackageDirs(path.join(dir, entry.name), depth + 1, maxDepth, out);
  }
};

const filterByRequested = (targets: ProjectTarget[], requested?: string[]): ProjectTarget[] => {
  if (!requested || requested.length === 0) return targets;
  const normalized = new Set(requested.map((s) => s.trim().replace(/^\.\//, "").replace(/\/+$/, "")).filter(Boolean));
  if (normalized.size === 0) return targets;
  return targets.filter((t) => normalized.has(t.label) || normalized.has(path.basename(t.path)));
};

/**
 * Discover all package.json targets in a repository.
 * - npm workspaces monorepo: returns workspace targets with `cwd = repoRoot` and `workspace = <relPath>` (plus root if it has deps).
 * - Independent sub-apps / single app: returns each directory with `package.json` using its own `cwd`.
 */
export const discoverProjectTargets = (
  repoRoot: string,
  requestedSubprojects?: string[],
  maxDepth: number = 3
): ProjectTarget[] => {
  const absRoot = path.resolve(repoRoot);
  const rootPkgPath = path.join(absRoot, "package.json");
  const rootPkg = fs.existsSync(rootPkgPath) ? readJson(rootPkgPath) : null;

  const rawWorkspaces = Array.isArray(rootPkg?.workspaces)
    ? rootPkg.workspaces
    : Array.isArray(rootPkg?.workspaces?.packages)
      ? rootPkg.workspaces.packages
      : null;

  if (rawWorkspaces && rawWorkspaces.length > 0) {
    const targets: ProjectTarget[] = [];
    const hasRootDeps =
      Object.keys(rootPkg.dependencies || {}).length > 0 ||
      Object.keys(rootPkg.devDependencies || {}).length > 0;

    if (hasRootDeps) {
      targets.push({ label: ".", path: absRoot, cwd: absRoot });
    }

    const seen = new Set<string>();
    for (const pattern of rawWorkspaces) {
      for (const wsDir of expandWorkspacePattern(absRoot, String(pattern))) {
        const rel = normalizeRel(absRoot, wsDir);
        if (seen.has(rel)) continue;
        seen.add(rel);
        targets.push({
          label: rel,
          path: wsDir,
          cwd: absRoot,
          workspace: rel
        });
      }
    }

    targets.sort((a, b) => (a.label === "." ? -1 : b.label === "." ? 1 : a.label.localeCompare(b.label)));
    return filterByRequested(targets, requestedSubprojects);
  }

  // Independent sub-apps (e.g. client/ + server/ with no root package.json) or single app
  const dirs: string[] = [];
  walkPackageDirs(absRoot, 0, maxDepth, dirs);

  const targets: ProjectTarget[] = dirs
    .map((dir) => ({
      label: normalizeRel(absRoot, dir),
      path: dir,
      cwd: dir
    }))
    .sort((a, b) => (a.label === "." ? -1 : b.label === "." ? 1 : a.label.localeCompare(b.label)));

  return filterByRequested(targets, requestedSubprojects);
};
