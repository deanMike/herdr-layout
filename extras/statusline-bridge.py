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


if __name__ == "__main__":
    bridge()
