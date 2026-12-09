/**
 * Remap lockfile "resolved" tarball URLs onto the project's configured registry.
 * replace-registry-host=always doubles path prefixes when both old and new registries
 * use path-based URLs (e.g. Nexus → Artifactory).
 */
import { execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

const TARBALL_SUFFIX = /\/((?:@[^/]+\/)?[^/]+\/-\/[^/]+\.tgz)$/;
const LOCK_FILES = ["package-lock.json", "npm-shrinkwrap.json"];

export const rewriteResolvedUrl = (resolved: string, registry: string): string => {
  const base = registry.replace(/\/+$/, "");
  let u: URL;
  try {
    u = new URL(resolved);
  } catch {
    return resolved;
  }
  const match = u.pathname.match(TARBALL_SUFFIX);
  if (!match) return resolved;
  return `${base}/${match[1]}`;
};

export const rewriteLockfileResolvedUrls = (projectPath: string): boolean => {
  let registry: string;
  try {
    registry = execSync("npm config get registry", {
      cwd: projectPath,
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"]
    }).trim();
  } catch {
    return false;
  }
  if (!registry || registry === "null") return false;

  let changed = false;
  for (const name of LOCK_FILES) {
    const lockPath = path.join(projectPath, name);
    if (!fs.existsSync(lockPath)) continue;

    const raw = fs.readFileSync(lockPath, "utf-8");
    const updated = raw.replace(/"resolved"\s*:\s*"(https?:\/\/[^"]+)"/g, (full, resolved: string) => {
      const next = rewriteResolvedUrl(resolved, registry);
      return next === resolved ? full : `"resolved": "${next}"`;
    });

    if (updated !== raw) {
      fs.writeFileSync(lockPath, updated, "utf-8");
      changed = true;
    }
  }
  return changed;
};
