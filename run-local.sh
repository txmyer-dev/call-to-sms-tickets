#!/usr/bin/env bash
# Throwaway local n8n: imports workflow.json, publishes it, starts on :5678.
# Data lives in .n8n-local/ (gitignored) and is wiped each run: tickets do not survive restarts.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf .n8n-local
export N8N_USER_FOLDER="$PWD/.n8n-local"
export N8N_BLOCK_ENV_ACCESS_IN_NODE=false
export N8N_DIAGNOSTICS_ENABLED=false N8N_PERSONALIZATION_ENABLED=false
export N8N_RUNNERS_ENABLED=true N8N_RUNNERS_BROKER_PORT="${N8N_RUNNERS_BROKER_PORT:-5689}"
export CTS_BUSINESS_NAME="${CTS_BUSINESS_NAME:-Felaniam}"
N8N=runtime/node_modules/.bin/n8n

node build.mjs
"$N8N" import:workflow --input=workflow.json
"$N8N" publish:workflow --id=CallToSmsTickets1 2>/dev/null \
  || "$N8N" update:workflow --id=CallToSmsTickets1 --active=true
exec "$N8N" start
