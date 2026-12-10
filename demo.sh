#!/usr/bin/env bash
# Start or stop the whole Backstage demo in one tmux session named "backstage".
#
#   ./demo.sh start    web app, agent (in Box), Agent-view relay, decision log, host tunnel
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
# The host console over a Midway tunnel, reachable only by you (set TUNNEL=0 to skip).
tunnel_name=backstage-host
host_url="https://${USER}-${tunnel_name}.w.tunnels.lab.aws.dev"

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
    "AWS_PROFILE=bedrock AWS_REGION=us-west-2 AUDIENCE_URL='$audience' PUBLIC_ORIGINS='$audience' HOST_ORIGINS='$host_url' npm start; read -p 'web stopped; Enter to close'"
  # Give the web app a moment before the agent and relay start polling it.
  sleep 4
  tmux new-window -t "$name:" -n agent -c "$root" "box/run.sh ${BACKSTAGE_SESSION:+--session $BACKSTAGE_SESSION}; read -p 'agent stopped; Enter to close'"
  tmux new-window -t "$name:" -n relay -c "$root" "python3 box/relay.py; read -p 'relay stopped; Enter to close'"
  tmux new-window -t "$name:" -n decisions -c "$root" "python3 box/decisions.py; read -p 'decisions stopped; Enter to close'"
  if [ "${TUNNEL:-1}" != 0 ] && command -v tunnel >/dev/null; then
    # One tunnel per name: a second one on the same URL cross-wires requests.
    pkill -TERM -f "[t]unnel create 3001 --name $tunnel_name" 2>/dev/null || true
    tmux new-window -t "$name:" -n tunnel "tunnel create 3001 --name $tunnel_name; read -p 'tunnel stopped; Enter to close'"
    echo "Host console (Midway, only you): $host_url/host"
  fi
  echo "Started. Host console: http://127.0.0.1:3001/host · Audience: $audience · Live trace: $audience/#live-trace"
  echo "./demo.sh attach to watch; ./demo.sh stop to shut down."
  ;;
stop)
  tmux has-session -t "$name" 2>/dev/null || { echo "Not running."; exit 0; }
  # Agent first, so it reports itself disconnected while the web app is still up.
  for window in agent relay decisions tunnel web; do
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
