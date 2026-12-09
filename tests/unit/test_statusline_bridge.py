"""statusline-bridge.py: run with `python3 -m unittest discover -s tests/unit -p 'test_*.py'`."""
import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import time
import unittest

EXTRAS = pathlib.Path(__file__).resolve().parents[2] / "extras"
BRIDGE = EXTRAS / "statusline-bridge.py"
STATUS = json.dumps({"session_id": "s1", "model": {"display_name": "Opus"},
                     "rate_limits": {"seven_day": {"used_percentage": 42, "resets_at": 1_900_000_000}}})


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = pathlib.Path(tmp.name)
        self.config = self.home / ".claude"
        self.config.mkdir()
        # The bridge finds claude-statusline.py next to itself, so each test runs its own copy.
        self.bin = self.home / "bin"
        self.bin.mkdir()
        shutil.copy(BRIDGE, self.bin / "statusline-bridge.py")
        shutil.copy(EXTRAS / "claude-statusline.py", self.bin / "claude-statusline.py")
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("HC_") and k != "CLAUDE_CONFIG_DIR"}
        self.env["HOME"] = str(self.home)
        self.usage = self.home / ".local" / "state" / "claude-usage.json"

    def wrap(self, command):
        (self.config / "statusline-bridge.json").write_text(json.dumps({"wrap": command}))

    def bridge(self, *args, stdin=STATUS, script=None):
        return subprocess.run(["python3", "-I", str(script or self.bin / "statusline-bridge.py"), *args],
                              input=stdin, env=self.env, capture_output=True, text=True, timeout=10)


class Bridge(Base):
    def test_prints_wrapped_output_unchanged(self):
        self.wrap("printf 'a\\033[1mb\\nc'")
        r = self.bridge()
        self.assertEqual(r.stdout, "a\033[1mb\nc")

    def test_wrapped_command_gets_the_status_json(self):
        self.wrap("cat")
        self.assertEqual(json.loads(self.bridge().stdout), json.loads(STATUS))

    def test_saves_usage_in_background(self):
        self.wrap("echo hud")
        self.bridge()
        for _ in range(30):
            if self.usage.exists():
                break
            time.sleep(0.1)
        self.assertEqual(json.loads(self.usage.read_text())["rate_limits"]["seven_day"]["used_percentage"], 42)

    def test_falls_back_when_wrap_fails(self):
        self.wrap("exit 3")
        r = self.bridge()
        self.assertIn("Opus", r.stdout)

    def test_falls_back_without_a_config(self):
        r = self.bridge()
        self.assertIn("Opus", r.stdout)

    def test_returns_before_a_slow_save(self):
        (self.bin / "claude-statusline.py").write_text(
            "import sys, time\nif '--save-only' in sys.argv:\n    sys.stdin.read(); time.sleep(2)\n")
        self.wrap("echo hud")
        start = time.time()
        r = self.bridge()
        self.assertEqual(r.stdout, "hud\n")
        self.assertLess(time.time() - start, 1.0)


if __name__ == "__main__":
    unittest.main()
