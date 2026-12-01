#!/usr/bin/env bash
# Start or stop the whole Backstage demo in one tmux session named "backstage".
#
#   ./demo.sh start    web app, agent (in Box), Agent-view relay, decision log
#   ./demo.sh stop     Ctrl-C each one, then close the tmux session
#   ./demo.sh attach   look at it (detach with Ctrl-b d)
#   ./demo.sh status   what is running
#
# Stopping keeps everything in DynamoDB; starting again resumes the live session.
# A new session (or Reset session… in the host console) starts a clean Agent view.
# Set AUDIENCE_URL to the Amplify site so the QR code points at it (the default below).
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
name=backstage
audience="${AUDIENCE_URL:-https://main.de7lz6tpoq2a3.amplifyapp.com}"

case "${1:-}" in
start)
  if tmux has-session -t "$name" 2>/dev/null; then
    echo "Already running. ./demo.sh attach, or ./demo.sh stop first." >&2; exit 1
  fi
  aws sts get-caller-identity --profile bedrock >/dev/null \
    || { echo "Refresh the 'bedrock' AWS profile's credentials first." >&2; exit 2; }
  [ -f "$root/web/.next/app-path-routes-manifest.json" ] && grep -q '"/host/page"' "$root/web/.next/app-path-routes-manifest.json" \
    || (cd "$root/web" && npm run build:local)
  tmux new-session -d -s "$name" -n web -c "$root/web" \
    "AWS_PROFILE=bedrock AWS_REGION=us-west-2 AUDIENCE_URL='$audience' PUBLIC_ORIGINS='$audience' npm start; read -p 'web stopped; Enter to close'"
  # Give the web app a moment before the agent and relay start polling it.
  sleep 4
  tmux new-window -t "$name" -n agent -c "$root" "box/run.sh ${BACKSTAGE_SESSION:+--session $BACKSTAGE_SESSION}; read -p 'agent stopped; Enter to close'"
  tmux new-window -t "$name" -n relay -c "$root" "python3 box/relay.py; read -p 'relay stopped; Enter to close'"
  tmux new-window -t "$name" -n decisions -c "$root" "python3 box/decisions.py; read -p 'decisions stopped; Enter to close'"
  echo "Started. Host console: http://127.0.0.1:3001/host · Audience: $audience · Agent view: $audience/agent"
  echo "./demo.sh attach to watch; ./demo.sh stop to shut down."
  ;;
stop)
  tmux has-session -t "$name" 2>/dev/null || { echo "Not running."; exit 0; }
  # Agent first, so it reports itself disconnected while the web app is still up.
  for window in agent relay decisions web; do
    tmux send-keys -t "$name:$window" C-c 2>/dev/null || true
    [ "$window" = agent ] && sleep 6 || sleep 1
  done
  sleep 2
  tmux kill-session -t "$name" 2>/dev/null || true
  echo "Stopped. Sessions, questions, and the Agent view stay in DynamoDB."
  ;;
attach)
  exec tmux attach -t "$name"
  ;;
status)
  tmux list-windows -t "$name" 2>/dev/null || echo "Not running."
  ;;
*)
  sed -n '2,11p' "$0"; exit 2
  ;;
esac
