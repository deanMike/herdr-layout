#!/bin/sh
# Stands in for herdr-app in herdr-switch's tests: logs its arguments, and fails `check` on the mod named in
# $STUB_FAIL_ON_CHECK.
echo "$*" >> "$STUB_LOG"
if [ "$1" = check ] && [ -n "$STUB_FAIL_ON_CHECK" ] && [ "$(basename "$2")" = "$STUB_FAIL_ON_CHECK" ]; then
  echo "check failed: $2: SyntaxError" >&2; exit 1
fi
echo "check passed: $2"
