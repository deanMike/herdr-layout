---
name: herdr-switch
description: Switch the running Herdr layout to another branch of the herdr-layout fork, show which branch it runs, or go back. Triggers - "switch herdr to X", "which herdr branch", "go back to the old herdr", "reload herdr".
---

# herdr-switch

Herdr runs the workbench layout from a branch of `~/Code/herdr-layout`, checked out in
`~/Code/herdr-layout-live`. The `herdr-switch` command changes which branch.

- "Which branch?" / "what can I switch to?": run `herdr-switch` and show its output.
- "Switch herdr to X": run `herdr-switch X`. Show the one-line result, and the second line if
  there is one (the branch runs detached because it's checked out elsewhere).
- "Go back": `herdr-switch -`.
- "Reload herdr" / an edit in the live checkout doesn't show: `herdr-switch --reload`.
- Not sure what a switch would do: `herdr-switch X --dry-run`.

On failure, show the error as printed and say that the previous branch was put back. If it
refuses because the live checkout has uncommitted changes, show which files
(`git -C ~/Code/herdr-layout-live status --short`) and ask the owner: commit them, or switch
with `--force`, which stashes them. Never pass `--force` without asking.
