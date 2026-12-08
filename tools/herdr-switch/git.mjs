// The git side of herdr-switch: the live checkout and its branches.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const ok = (cwd, ...args) => { try { git(cwd, ...args); return true; } catch { return false; } };

export const isDirty = (live) => git(live, "status", "--porcelain") !== "";

export function head(live) {
  const sha = git(live, "rev-parse", "HEAD");
  let branch = null;
  try { branch = git(live, "symbolic-ref", "--quiet", "--short", "HEAD"); } catch { /* detached */ }
  return { branch, sha };
}

// Is the branch checked out in a worktree other than the live checkout? Git allows a branch in only one.
export function checkedOutElsewhere(live, branch) {
  const me = realpathSync(live);
  let wt = null;
  for (const line of git(live, "worktree", "list", "--porcelain").split("\n")) {
    if (line.startsWith("worktree ")) wt = line.slice(9);
    else if (line === `branch refs/heads/${branch}`) { try { if (realpathSync(wt) !== me) return true; } catch { return true; } }
  }
  return false;
}

// A local branch, or one fetched from origin; throws `unknown branch <b>`.
export function resolveBranch(live, branch) {
  if (!/^[\w./-]+$/.test(branch) || branch.startsWith("-")) throw new Error(`unknown branch ${branch}`);
  if (ok(live, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)) return branch;
  if (ok(live, "fetch", "--quiet", "origin", branch) && ok(live, "branch", "--quiet", "--track", branch, `origin/${branch}`)) return branch;
  throw new Error(`unknown branch ${branch}`);
}

// Is the commit on some branch, remote branch or tag? (A commit made on a detached checkout may be on none.)
export const onSomeRef = (live, sha) => git(live, "for-each-ref", "--count=1", "--contains", sha, "refs/heads", "refs/remotes", "refs/tags") !== "";

export function checkout(live, branch, { detach = false } = {}) {
  git(live, "checkout", "--quiet", ...(detach ? ["--detach"] : []), branch);
}

export function restore(live, { branch, sha }) {
  if (branch && !checkedOutElsewhere(live, branch) && ok(live, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)) checkout(live, branch);
  else checkout(live, sha, { detach: true });
}

export function branchesWithLayouts(live) {
  return git(live, "for-each-ref", "--format=%(refname:short)", "refs/heads")
    .split("\n").filter((b) => b && ok(live, "cat-file", "-e", `${b}:layouts`));
}

// What a branch holds, read without checking it out (for --dry-run).
export const lsTree = (live, ref, dir) => git(live, "ls-tree", "--name-only", `${ref}:${dir}`).split("\n").filter(Boolean);
export const show = (live, ref, file) => { try { return git(live, "show", `${ref}:${file}`); } catch { return null; } };

// Stash everything, with a tag; returns the stash commit so it can be applied by sha (the stash list is shared).
export function stash(live, tag) {
  git(live, "stash", "push", "--include-untracked", "--quiet", "-m", tag);
  return git(live, "rev-parse", "stash@{0}");
}
export const applyStash = (live, sha) => git(live, "stash", "apply", "--quiet", sha);
