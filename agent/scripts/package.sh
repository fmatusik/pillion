#!/bin/sh
# Builds build/pillion-agent.tar.gz: the compiled server, the page, the rule schema and production dependencies.
set -eu
cd "$(dirname "$0")/.."

npm run build
rm -rf build
mkdir -p build/pillion-agent
cp -r dist package.json package-lock.json build/pillion-agent/
npm ci --omit=dev --ignore-scripts --no-audit --no-fund --prefix build/pillion-agent
tar -C build -czf build/pillion-agent.tar.gz pillion-agent
rm -rf build/pillion-agent
echo "agent/build/pillion-agent.tar.gz"
