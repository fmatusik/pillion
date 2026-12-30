#!/bin/sh
# Installs build/pillion-agent.tar.gz on a Sprite and restarts the agent. Usage: scripts/deploy.sh SPRITE
set -eu
cd "$(dirname "$0")/.."
sprite="${1:?usage: scripts/deploy.sh SPRITE}"

public_url=$(fly sprites info "$sprite" | sed -n 's/^URL: *//p')
[ -n "$public_url" ] || { echo "no address for $sprite" >&2; exit 1; }

fly sprites file push -s "$sprite" build/pillion-agent.tar.gz /home/sprite/pillion-agent.tar.gz
fly sprites file push -s "$sprite" scripts/on-sprite.sh /home/sprite/on-sprite.sh
fly sprites exec -s "$sprite" -- sh /home/sprite/on-sprite.sh install "$public_url" "${DAILY_MODEL_LIMIT:-45}" "${DEMO_MODEL_LIMIT:-}"
