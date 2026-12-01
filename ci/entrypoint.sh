#!/bin/bash
# runner 首次注册 + 启动（同 /opt/gha-runner/entrypoint.sh 的做法）
set -euo pipefail

cd /runner

if [ ! -f .runner ]; then
  : "${REPO_URL:?REPO_URL 未设置}"
  : "${RUNNER_TOKEN:?RUNNER_TOKEN 未设置}"
  ./config.sh \
    --url "$REPO_URL" \
    --token "$RUNNER_TOKEN" \
    --name "${RUNNER_NAME:-$(hostname)}" \
    --labels "${RUNNER_LABELS:-self-hosted,Linux,X64}" \
    --work "${RUNNER_WORKDIR:-_work}" \
    --unattended --replace
fi

exec ./run.sh
