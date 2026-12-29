#!/bin/sh
# Runs inside the Sprite; deploy.sh and login-link.sh call it.
set -eu
cd "$HOME"
command="$1"
public_url="$2"
data="$HOME/data"

if [ "$command" = login-link ]; then
  cd app/pillion-agent
  DATA_DIR="$data" PUBLIC_URL="$public_url" exec node dist/owner-link.js
fi

connector=$(sprite-env connectors find openrouter | jq -r 'select(.match == "connected") | .connector.gateway_base_url')
[ -n "$connector" ] || { echo "no OpenRouter connector that this Sprite may use" >&2; exit 1; }
node=$(mise which node)

rm -rf app.new
mkdir -p app.new data
chmod 700 data
tar -xzf pillion-agent.tar.gz -C app.new
rm -rf app
mv app.new app

# Creating a service that exists replaces it and restarts the process.
sprite-env services create http --http-port 8080 --restart always \
  --env NODE_ENV=production --env "PUBLIC_URL=$public_url" --env "DATA_DIR=$data" \
  --env "OPENROUTER_BASE_URL=$connector" --env "DAILY_MODEL_LIMIT=$3" \
  --dir "$HOME/app/pillion-agent" -- "$node" dist/server.js >/dev/null

for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1
  curl -fs http://localhost:8080/healthz >/dev/null && { echo "running at $public_url"; exit 0; }
done
echo "the agent does not answer; see: sprite-env services logs http" >&2
exit 1
