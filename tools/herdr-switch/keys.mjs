// keys.json handling for herdr-switch. keys.json belongs to the owner: a switch rebuilds it as the owner's base
// keys plus the branch's keys, and folds any edits the owner made since the last switch back into the base first.
// Keys = { [section]: { [key]: action } }. Nothing here touches the disk.

const clone = (keys) => structuredClone(keys ?? {});

// Branch keys added to the base. A global key that would replace a different base key goes under the layout's
// own section instead (it then applies only in that layout); in any other section the base wins.
export function mergeKeys(base, branch, layoutSection = "layout:workbench") {
  const keys = clone(base);
  const moved = [];
  for (const [section, entries] of Object.entries(branch ?? {})) {
    for (const [key, action] of Object.entries(entries)) {
      const have = keys[section]?.[key];
      if (have === undefined || have === action) (keys[section] ??= {})[key] = action;
      else if (section === "global") { (keys[layoutSection] ??= {})[key] = action; moved.push(key); }
    }
  }
  return { keys, moved };
}

// Everything the owner changed in keys.json since herdr-switch last wrote it, carried into the base.
export function foldEdits(base, lastWritten, live) {
  if (lastWritten === null || lastWritten === undefined) return base;
  const next = clone(base);
  for (const [section, entries] of Object.entries(live ?? {})) {
    for (const [key, action] of Object.entries(entries)) {
      if (lastWritten[section]?.[key] !== action) (next[section] ??= {})[key] = action;
    }
  }
  for (const [section, entries] of Object.entries(lastWritten)) {
    for (const key of Object.keys(entries)) {
      if (live?.[section]?.[key] === undefined && next[section]?.[key] !== undefined) delete next[section][key];
    }
    if (next[section] && Object.keys(next[section]).length === 0) delete next[section];
  }
  return next;
}

// How many (section, key) pairs differ: added, removed or changed.
export function countChanged(a, b) {
  let n = 0;
  for (const section of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) {
    const x = a?.[section] ?? {}, y = b?.[section] ?? {};
    for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) if (x[key] !== y[key]) n++;
  }
  return n;
}

// The base keys recovered from a merged keys.json when no pre-install backup exists: every key the branch would
// have put there is dropped. A key the owner had with exactly the branch's action can't be told apart and is
// dropped too.
export function subtractKeys(merged, branch, layoutSection = "layout:workbench") {
  const keys = clone(merged);
  for (const [section, entries] of Object.entries(branch ?? {})) {
    for (const [key, action] of Object.entries(entries)) {
      if (keys[section]?.[key] === action) delete keys[section][key];
      if (section === "global" && keys[layoutSection]?.[key] === action) delete keys[layoutSection][key];
    }
  }
  for (const section of Object.keys(keys)) if (Object.keys(keys[section]).length === 0) delete keys[section];
  return keys;
}
