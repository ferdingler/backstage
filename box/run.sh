#!/usr/bin/env bash
# Start the Backstage agent inside Strands Box, with the Box CLI (`box`, 0.3+).
#
#   box/run.sh                      follow whichever session is live
#   box/run.sh --session ID         serve one session (ID from the host page)
#   box/run.sh --check              build the agent without calling the model
#   box/run.sh --once               run one real batch, then exit
#   box/run.sh --probe-command CMD  run one shell command through Box's policy
#
# agent/scratch is the box's project: the only folder its shell can read. It is read-only.
# The profile is box/profile/profile.toml; its policy is box/profile/policy.dw.
# Every start is a fresh box (new box ID, fresh policy history). Ctrl-C stops it.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
command -v box >/dev/null || { echo "Install the Box CLI first (box 0.3+)." >&2; exit 2; }
[ -x "$root/agent/.venv/bin/python" ] || { echo "Install the agent first: (cd agent && uv sync --frozen)" >&2; exit 2; }
aws sts get-caller-identity --profile bedrock >/dev/null 2>&1 \
  || { echo "The 'bedrock' AWS profile has no working credentials. Refresh them and retry." >&2; exit 2; }
mkdir -p "$root/agent/scratch"
cd "$root/agent/scratch"
# Box's shell has no memory limit of its own, so the whole box runs under a 6 GB cap: a
# command that outgrows it ends this agent instead of starving the machine.
cap=()
if systemd-run --user --scope -q -p MemoryMax=6G true 2>/dev/null; then
  cap=(systemd-run --user --scope -q -p MemoryMax=6G -p MemorySwapMax=0)
else
  echo "No user systemd scope here: the box runs without a memory cap." >&2
fi
exec "${cap[@]}" box run "$root/box/profile/profile.toml" --no-banner -- "$@"
