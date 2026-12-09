#!/usr/bin/python3 -I
"""Claude Code status line bridge: keep the status line you have, and still feed herdr-layout.

Claude Code hands its status line JSON (model, context, rate limits) only to the one
status line command. This bridge is that command: it runs your own status line (the
"wrapped" command) with the JSON and prints its output unchanged, then runs
claude-statusline.py --save-only with the same JSON in the background, so the status
bar's usage, the agents sidebar's context bar and claude-resume work too.

The wrapped command is in ~/.claude/statusline-bridge.json ({"wrap": "<command>"}; the
folder is $CLAUDE_CONFIG_DIR when set). Without one, or when it prints nothing, the
footer is claude-statusline.py's own line, so it is never empty.

  statusline-bridge.py --install [--dry-run]

copies this script and claude-statusline.py into ~/.claude and claude-resume into
~/.local/bin, makes the current status line the wrapped one, points the status line at
the bridge and adds claude-statusline.py's SessionEnd hook, after saving
settings.json as settings.json.bak-statusline-bridge.
"""
import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
STATUSLINE = os.path.join(HERE, "claude-statusline.py")
WRAP_TIMEOUT = 10


def config_dir():
    return os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")


def wrapped_command():
    try:
        with open(os.path.join(config_dir(), "statusline-bridge.json"), encoding="utf-8") as f:
            wrap = json.load(f).get("wrap")
    except (OSError, ValueError, AttributeError):
        return None
    return wrap if isinstance(wrap, str) and wrap.strip() else None


def run_wrapped(command, raw):
    """The wrapped status line's output, or None when it printed nothing or couldn't run."""
    try:
        r = subprocess.run(command, shell=True, input=raw, capture_output=True, timeout=WRAP_TIMEOUT)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return r.stdout if r.stdout.strip() else None


def save_in_background(raw):
    """claude-statusline.py --save-only, detached: its output goes nowhere, so Claude Code
    doesn't wait for it, and it outlives this process."""
    try:
        child = subprocess.Popen([sys.executable, "-I", STATUSLINE, "--save-only"], stdin=subprocess.PIPE,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        child.stdin.write(raw)
        child.stdin.close()
    except OSError:
        pass


def bridge():
    raw = sys.stdin.buffer.read()
    command = wrapped_command()
    out = run_wrapped(command, raw) if command else None
    if out is None:
        # The layout's own line, which also saves: the footer is never empty.
        try:
            out = subprocess.run([sys.executable, "-I", STATUSLINE], input=raw, capture_output=True,
                                 timeout=WRAP_TIMEOUT).stdout
        except (OSError, subprocess.TimeoutExpired):
            out = os.path.basename(os.getcwd()).encode() + b"\n"
        sys.stdout.buffer.write(out)
        sys.stdout.buffer.flush()
        return
    sys.stdout.buffer.write(out)
    sys.stdout.buffer.flush()
    save_in_background(raw)


END_HOOK = "claude-statusline.py --session-end"


def home_path(path):
    """~/… for a path under the home folder: shorter in settings.json, and the shell expands it."""
    home = os.path.expanduser("~")
    return "~" + path[len(home):] if path.startswith(home + os.sep) else path


def install(dry_run=False):
    """One-time setup in the owner's Claude Code config (see the docstring). Returns the exit code."""
    config = config_dir()
    settings_path = os.path.join(config, "settings.json")
    resume = os.path.join(HERE, "claude-resume")
    if not os.path.exists(resume):
        print("run --install from the herdr-layout clone (extras/statusline-bridge.py)", file=sys.stderr)
        return 1
    try:
        with open(settings_path, encoding="utf-8") as f:
            original = f.read()
        settings = json.loads(original)
    except FileNotFoundError:
        original, settings = None, {}
    except (OSError, ValueError):
        print(f"{settings_path} isn't valid JSON; nothing changed", file=sys.stderr)
        return 1
    if not isinstance(settings, dict):
        print(f"{settings_path} isn't a JSON object; nothing changed", file=sys.stderr)
        return 1

    bridge_dest = os.path.join(config, "statusline-bridge.py")
    status_dest = os.path.join(config, "claude-statusline.py")
    resume_dest = os.path.join(os.path.expanduser("~/.local/bin"), "claude-resume")
    command = f"python3 -I {home_path(bridge_dest)}"
    end_command = f"python3 -I {home_path(status_dest)} --session-end"

    current = settings.get("statusLine") or {}
    old = current.get("command") if isinstance(current, dict) and current.get("type") == "command" else None
    wrap_path = os.path.join(config, "statusline-bridge.json")
    if old and "statusline-bridge.py" in old:
        wrap = "keep"  # installed before: what it wraps stays
    elif old and "claude-statusline.py" not in old:
        wrap = old
    else:
        wrap = None  # no status line, or the layout's own: the bridge's fallback is that line

    hooks = settings.get("hooks") if isinstance(settings.get("hooks"), dict) else {}
    groups = hooks.get("SessionEnd") if isinstance(hooks.get("SessionEnd"), list) else []
    has_hook = any(END_HOOK in (h.get("command") or "") for g in groups if isinstance(g, dict)
                   for h in g.get("hooks") or [] if isinstance(h, dict))

    steps = [f"copy statusline-bridge.py and claude-statusline.py to {config}",
             f"copy claude-resume to {os.path.dirname(resume_dest)}",
             f"status line: {command}"
             + (f" (wrapping {wrap})" if wrap not in (None, "keep") else
                " (keeping what it wraps)" if wrap == "keep" else " (its own line)")]
    if not has_hook:
        steps.append(f"SessionEnd hook: {end_command}")
    if dry_run:
        print("would " + "\n      ".join(steps))
        return 0

    os.makedirs(config, exist_ok=True)
    os.makedirs(os.path.dirname(resume_dest), exist_ok=True)
    for src, dest in ((__file__, bridge_dest), (STATUSLINE, status_dest), (resume, resume_dest)):
        if os.path.abspath(src) != os.path.abspath(dest):
            shutil.copyfile(src, dest)
        os.chmod(dest, 0o755)
    backup = settings_path + ".bak-statusline-bridge"
    if original is not None and not os.path.exists(backup):
        with open(backup, "w", encoding="utf-8") as f:
            f.write(original)
        shutil.copymode(settings_path, backup)
    if wrap is None:
        if os.path.exists(wrap_path):
            os.remove(wrap_path)
    elif wrap != "keep":
        write_json(wrap_path, {"wrap": wrap})
    settings["statusLine"] = {"type": "command", "command": command}
    if not has_hook:
        groups.append({"hooks": [{"type": "command", "command": end_command}]})
        hooks["SessionEnd"] = groups
        settings["hooks"] = hooks
    write_json(settings_path, settings)
    print("\n".join(steps) + (f"\nsettings.json saved first as {home_path(backup)}" if original else ""))
    return 0


def write_json(path, value):
    """Written atomically, keeping the file's permissions (settings.json can hold keys)."""
    tmp = f"{path}.{os.getpid()}"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(value, f, indent=2, ensure_ascii=False)
        f.write("\n")
    if os.path.exists(path):
        shutil.copymode(path, tmp)
    os.replace(tmp, path)


if __name__ == "__main__":
    if "--install" in sys.argv:
        sys.exit(install(dry_run="--dry-run" in sys.argv))
    bridge()
