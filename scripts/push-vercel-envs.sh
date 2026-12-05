#!/usr/bin/env bash
# Push elbuenmaestro production secrets to Vercel without printing values.
# Usage: bash scripts/push-vercel-envs.sh [path-to-secrets-file]
set -euo pipefail

SECRETS_FILE="${1:-$HOME/.config/elbuenmaestro/production-secrets.env}"
TARGETS=(production preview)

if ! vercel whoami >/dev/null 2>&1; then
  echo "Vercel CLI is not authenticated. Run 'vercel login' or export VERCEL_TOKEN first." >&2
  exit 1
fi

if [ ! -f .vercel/project.json ]; then
  echo "Project not linked. Running 'vercel link'..."
  vercel link
fi

while IFS='=' read -r key value; do
  [ -z "${key}" ] && continue
  case "${key}" in \#*) continue ;; esac
  if [ -z "${value}" ]; then
    echo "SKIP ${key}: empty value"
    continue
  fi
  for target in "${TARGETS[@]}"; do
    vercel env rm "${key}" "${target}" --yes >/dev/null 2>&1 || true
    printf '%s' "${value}" | vercel env add "${key}" "${target}" >/dev/null
    echo "SET  ${key} -> ${target}"
  done
done < "${SECRETS_FILE}"

echo "Done. Env changes apply on the next deployment."
