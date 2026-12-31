#!/usr/bin/env bash
# Container entrypoint: first-run data repository, the OpenCode Go provider file, then the image's
# command (npm run serve).
set -euo pipefail

if [ ! -d /finance/.git ]; then
  echo "Creating data repository in /finance"
  npm run init-data -- /finance
fi

cat > /app/providers.json <<JSON
{
  "providers": [
    {
      "id": "opencode-go",
      "label": "OpenCode Go",
      "driver": "openai-compat",
      "baseUrl": "https://opencode.ai/inference/go/openai/v1",
      "destination": "OpenCode Go",
      "apiKeyEnv": "OPENCODE_API_KEY",
      "vision": true,
      "headers": {
        "User-Agent": "countinghouse/0.1",
        "x-opencode-session": "${OPENCODE_SESSION:?}"
      },
      "models": [
        { "id": "deepseek-v4.1-flash", "label": "DeepSeek V4.1 Flash (Go)", "vision": true },
        { "id": "gemini-4-argon", "label": "Gemini 4 Argon (Go)", "vision": true },
        { "id": "claude-haiku-5-5", "label": "Claude Haiku 5.5 (Go)", "vision": true }
      ]
    }
  ]
}
JSON

exec "$@"
