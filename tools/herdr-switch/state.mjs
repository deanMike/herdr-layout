// Where herdr-switch finds things, and its small JSON state.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export function paths(env = process.env) {
  const home = env.HERDR_APP_HOME || path.join(homedir(), ".config/herdr-app");
  return {
    home,
    repo: env.HERDR_SWITCH_REPO || path.join(homedir(), "Code/herdr-layout"),
    live: env.HERDR_SWITCH_LIVE || path.join(homedir(), "Code/herdr-layout-live"),
    state: path.join(home, "data/herdr-switch.json"),
    base: path.join(home, "data/herdr-switch/base-keys.json"),
    preInstall: path.join(home, "data/herdr-switch/pre-install-keys.json"),
    backup: path.join(home, "data/herdr-switch/backup", new Date().toISOString().replace(/[:.]/g, "-")),
    herdrApp: env.HERDR_SWITCH_HERDR_APP || "herdr-app",
  };
}

export function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return fallback; }
}

// For files whose loss would cost the owner something (keys, state): a missing file is `ifMissing`, a file that
// isn't valid JSON is an error, never an empty object.
export function readJsonStrict(file, ifMissing) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return ifMissing; throw e; }
  try { return JSON.parse(text); } catch (e) { throw new Error(`${path.basename(file)} isn't valid JSON (${file}): ${e.message}`); }
}

export function writeJsonAtomic(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2) + "\n");
  renameSync(`${file}.tmp`, file);
}

// { current, previous, detached, lastKeys }
export const readState = (p) => readJsonStrict(p.state, {});
export const writeState = (p, state) => writeJsonAtomic(p.state, state);
