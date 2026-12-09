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

    def test_a_hung_status_line_falls_back_within_seconds(self):
        self.wrap("sleep 30")
        start = time.time()
        r = self.bridge()
        self.assertIn("Opus", r.stdout)
        self.assertLess(time.time() - start, 5)


HUD = "node ${CLAUDE_CONFIG_DIR:-$HOME/.claude}/hud/omc-hud.mjs"
BRIDGE_COMMAND = "python3 -I ~/.claude/statusline-bridge.py"
END_HOOK = "python3 -I ~/.claude/claude-statusline.py --session-end"


class Install(Base):
    def setUp(self):
        super().setUp()
        self.settings = self.config / "settings.json"
        self.original = {"model": "opus", "statusLine": {"type": "command", "command": HUD},
                         "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "say done"}]}]}}
        self.settings.write_text(json.dumps(self.original, indent=2))
        self.before = self.settings.read_text()

    def install(self, *args):
        return self.bridge("--install", *args, stdin="", script=BRIDGE)

    def read(self):
        return json.loads(self.settings.read_text())

    def end_hooks(self):
        return [h["command"] for group in self.read()["hooks"].get("SessionEnd", []) for h in group["hooks"]]

    def test_install_wraps_the_current_status_line(self):
        r = self.install()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads((self.config / "statusline-bridge.json").read_text()), {"wrap": HUD})
        self.assertEqual(self.read()["statusLine"], {"type": "command", "command": BRIDGE_COMMAND})
        for path in (self.config / "statusline-bridge.py", self.config / "claude-statusline.py",
                     self.home / ".local" / "bin" / "claude-resume"):
            self.assertTrue(os.access(path, os.X_OK), path)

    def test_install_adds_session_end_hook_once_and_keeps_other_settings(self):
        self.install()
        self.install()
        self.assertEqual(self.end_hooks(), [END_HOOK])
        settings = self.read()
        self.assertEqual(settings["model"], "opus")
        self.assertEqual(settings["hooks"]["Stop"], self.original["hooks"]["Stop"])
        self.assertEqual((self.config / "settings.json.bak-statusline-bridge").read_text(), self.before)

    def test_install_twice_does_not_wrap_itself(self):
        self.install()
        self.install()
        self.assertEqual(json.loads((self.config / "statusline-bridge.json").read_text()), {"wrap": HUD})

    def test_install_over_the_layout_status_line_wraps_nothing(self):
        self.original["statusLine"]["command"] = "python3 -I ~/.claude/claude-statusline.py"
        self.settings.write_text(json.dumps(self.original))
        self.install()
        self.assertFalse((self.config / "statusline-bridge.json").exists())
        self.assertEqual(self.read()["statusLine"]["command"], BRIDGE_COMMAND)

    def test_install_refuses_invalid_settings(self):
        self.settings.write_text("{ not json")
        r = self.install()
        self.assertEqual(r.returncode, 1)
        self.assertIn("isn't valid JSON", r.stderr)
        self.assertEqual(self.settings.read_text(), "{ not json")
        self.assertFalse((self.config / "statusline-bridge.py").exists())

    def test_install_keeps_settings_private(self):
        os.chmod(self.settings, 0o600)
        self.install()
        for path in (self.settings, self.config / "settings.json.bak-statusline-bridge"):
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o600, path)

    def test_a_status_line_with_a_similar_name_is_wrapped(self):
        self.original["statusLine"]["command"] = "python3 ~/bin/my-claude-statusline.py"
        self.settings.write_text(json.dumps(self.original))
        self.install()
        self.assertEqual(json.loads((self.config / "statusline-bridge.json").read_text()),
                         {"wrap": "python3 ~/bin/my-claude-statusline.py"})

    def test_a_symlinked_settings_file_stays_a_symlink(self):
        real = self.home / "dotfiles-settings.json"
        self.settings.rename(real)
        self.settings.symlink_to(real)
        self.install()
        self.assertTrue(self.settings.is_symlink())
        self.assertEqual(json.loads(real.read_text())["statusLine"]["command"], BRIDGE_COMMAND)

    def test_other_status_line_keys_are_kept(self):
        self.original["statusLine"]["padding"] = 2
        self.settings.write_text(json.dumps(self.original))
        self.install()
        self.assertEqual(self.read()["statusLine"], {"type": "command", "command": BRIDGE_COMMAND, "padding": 2})

    def test_hooks_of_an_unexpected_shape_are_refused(self):
        for hooks in ([1, 2], {"SessionEnd": {"x": 1}}):
            self.original["hooks"] = hooks
            self.settings.write_text(json.dumps(self.original))
            before = self.settings.read_text()
            r = self.install()
            self.assertEqual(r.returncode, 1, hooks)
            self.assertEqual(self.settings.read_text(), before)

    def test_settings_are_never_written_readable_by_others(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("bridge", BRIDGE)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        os.chmod(self.settings, 0o600)
        modes, real_replace = [], os.replace
        def spy(src, dst):
            modes.append(os.stat(src).st_mode & 0o777)
            real_replace(src, dst)
        old_umask = os.umask(0o022)
        try:
            mod.os.replace = spy
            mod.write_json(str(self.settings), {"a": 1})
            mod.write_private(str(self.home / "backup"), "secret")
        finally:
            mod.os.replace = real_replace
            os.umask(old_umask)
        self.assertEqual(modes, [0o600])
        self.assertEqual(os.stat(self.home / "backup").st_mode & 0o777, 0o600)

    def test_dry_run_changes_nothing(self):
        r = self.install("--dry-run")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn(HUD, r.stdout)
        self.assertEqual(self.settings.read_text(), self.before)
        self.assertEqual(sorted(p.name for p in self.config.iterdir()), ["settings.json"])


if __name__ == "__main__":
    unittest.main()
