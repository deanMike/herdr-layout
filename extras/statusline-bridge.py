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
import shlex
import shutil
import signal
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
STATUSLINE = os.path.join(HERE, "claude-statusline.py")
WRAP_TIMEOUT = 3  # seconds; a status line that takes longer gets the fallback line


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
        # Its own process group, so a timeout stops the command and anything it started.
        child = subprocess.Popen(command, shell=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, start_new_session=True)
    except OSError:
        return None
    try:
        out, _ = child.communicate(raw, timeout=WRAP_TIMEOUT)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except OSError:
            pass
        child.communicate()
        return None
    except OSError:
        return None
    return out if out.strip() else None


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


def runs_script(command, name):
    """Whether the shell command runs a file called name (not just mentions it)."""
    try:
        words = shlex.split(command)
    except ValueError:
        words = command.split()
    return any(os.path.basename(word) == name for word in words)


def home_path(path):
    """~/… for a path under the home folder: shorter in settings.json, and the shell expands it."""
    home = os.path.expanduser("~")
    if path.startswith(home + os.sep) and " " not in path:
        return "~" + path[len(home):]
    return shlex.quote(path)


def install(dry_run=False):
    """One-time setup in the owner's Claude Code config (see the docstring). Returns the exit code."""
    config = config_dir()
    # A settings.json that links to a dotfiles copy: write the copy, keep the link.
    settings_path = os.path.realpath(os.path.join(config, "settings.json"))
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
    except ValueError:
        print(f"{settings_path} isn't valid JSON; nothing changed", file=sys.stderr)
        return 1
    except OSError as e:
        print(f"can't read {settings_path} ({e.strerror}); nothing changed", file=sys.stderr)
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
    old = old if isinstance(old, str) and old.strip() else None
    wrap_path = os.path.join(config, "statusline-bridge.json")
    if old and runs_script(old, "statusline-bridge.py"):
        wrap = "keep"  # installed before: what it wraps stays
    elif old and not runs_script(old, "claude-statusline.py"):
        wrap = old
    else:
        wrap = None  # no status line, or the layout's own: the bridge's fallback is that line

    hooks = settings.get("hooks", {})
    groups = hooks.get("SessionEnd", []) if isinstance(hooks, dict) else None
    if not isinstance(hooks, dict) or not isinstance(groups, list):
        print(f"{settings_path}: hooks aren't in the shape Claude Code uses; nothing changed", file=sys.stderr)
        return 1
    has_hook = any(isinstance(h.get("command"), str) and END_HOOK in h["command"]
                   for g in groups if isinstance(g, dict)
                   for h in (g.get("hooks") if isinstance(g.get("hooks"), list) else []) if isinstance(h, dict))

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
        write_private(backup, original)
        shutil.copymode(settings_path, backup)
    if wrap is None:
        if os.path.exists(wrap_path):
            os.remove(wrap_path)
    elif wrap != "keep":
        write_json(wrap_path, {"wrap": wrap})
    settings["statusLine"] = {**(current if isinstance(current, dict) else {}), "type": "command", "command": command}
    if not has_hook:
        groups.append({"hooks": [{"type": "command", "command": end_command}]})
        hooks["SessionEnd"] = groups
        settings["hooks"] = hooks
    write_json(settings_path, settings)
    print("\n".join(steps) + (f"\nsettings.json saved first as {home_path(backup)}" if original else ""))
    return 0


def write_private(path, text):
    """A new file only its owner can read, from the first byte (settings.json can hold keys)."""
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)


def write_json(path, value):
    """Written atomically and privately, then given the old file's permissions."""
    tmp = f"{path}.{os.getpid()}"
    write_private(tmp, json.dumps(value, indent=2, ensure_ascii=False) + "\n")
    if os.path.exists(path):
        shutil.copymode(path, tmp)
    os.replace(tmp, path)


if __name__ == "__main__":
    if "--install" in sys.argv:
        sys.exit(install(dry_run="--dry-run" in sys.argv))
    bridge()
