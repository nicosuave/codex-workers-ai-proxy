# codex-workers-ai-proxy

Local TypeScript proxy that lets `Codex CLI` talk to Cloudflare Workers AI models through an OpenAI-compatible `Responses API` surface.

## Runtime

- Source is written in strict TypeScript.
- No transpilation step is required.
- `Node.js` runs the `.ts` entrypoints directly.
- `Bun` runs the same `.ts` entrypoints directly.

## What it supports

- `POST /v1/responses`
- `GET /v1/responses/:id`
- `POST /v1/chat/completions`
- `GET /v1/models`
- `GET /codex/model-catalog.json`
- `GET /health`

## Limitations

- This project only exposes Workers AI text generation models.
- `web_search` tools are only translated when `external_web_access=true`.
- The SSE stream is synthesized for compatibility.
- Occasionally pauses during tool calling or thinking; type `go` or `continue` to resume.

## Setup

```bash
git clone https://github.com/pitzcarraldo/codex-workers-ai-proxy.git
cd codex-workers-ai-proxy
cp .env.example .env
```

The proxy reads Cloudflare credentials from environment or `.env`:

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN`

Get credentials from [Cloudflare Dashboard](https://dash.cloudflare.com):

- Account ID: Zone dashboard sidebar
- API Token: Create with `Workers AI:Edit, Workers AI:Read` permission

Start the server:

```bash
npm start

# Or with Bun
npm run start:bun
```

Default address: `http://127.0.0.1:4319`

## Running as a Daemon

### Option 1: Manual background start

```bash
cd /path/to/codex-workers-ai-proxy
nohup npm start >> ~/.codex-workers-ai-proxy.log 2>&1 &
echo $! > ~/.codex-workers-ai-proxy.pid
```

### Option 2: Shell wrapper function

Add to `~/.bashrc` or `~/.zshrc`:

```bash
codexcf_start() {
  local proxy_dir="${1:-$(pwd)}"
  local proxy_port="${CODEXCF_PROXY_PORT:-4319}"
  local proxy_log="${CODEXCF_PROXY_LOG:-$HOME/.codex-workers-ai-proxy.log}"
  local proxy_pid_file="${CODEXCF_PROXY_PID_FILE:-$HOME/.codex-workers-ai-proxy.pid}"

  if command -v lsof >/dev/null 2>&1 && lsof -nP -iTCP:"$proxy_port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Proxy already running on port $proxy_port"
    return 0
  fi

  (
    cd "$proxy_dir" || exit 1
    nohup npm start >> "$proxy_log" 2>&1 &
    echo $! > "$proxy_pid_file"
  )

  echo "Proxy started. Log: $proxy_log"
}
```

Usage:

```bash
source ~/.zshrc
codexcf_start /path/to/codex-workers-ai-proxy
```

## Checking Logs

### Default locations

- `$HOME/.codex-workers-ai-proxy.log`

### View logs

```bash
# Recent lines
tail -n 100 ~/.codex-workers-ai-proxy.log

# Real-time
tail -f ~/.codex-workers-ai-proxy.log

# Search errors
grep "ERROR" ~/.codex-workers-ai-proxy.log
grep -i "unauthorized\|401" ~/.codex-workers-ai-proxy.log
```

### Add timestamps

```bash
# Using ts (moreutils)
npm start 2>&1 | ts '[%Y-%m-%d %H:%M:%S]' >> ~/.codex-workers-ai-proxy.log

# Using awk
npm start 2>&1 | awk '{print "[" strftime("%Y-%m-%d %H:%M:%S") "]", $0}' >> ~/.codex-workers-ai-proxy.log
```

## Debug & Troubleshooting

### Check if proxy is running

```bash
# Linux
ss -tlnp | grep 4319

# macOS
lsof -nP -iTCP:4319 -sTCP:LISTEN

# Quick health check
curl -s http://127.0.0.1:4319/health && echo "OK" || echo "Not responding"
```

### Stop the daemon

```bash
# Using PID file
kill "$(cat ~/.codex-workers-ai-proxy.pid)" 2>/dev/null && rm ~/.codex-workers-ai-proxy.pid

# Kill by port
kill "$(lsof -t -i:4319)" 2>/dev/null
```

### Debug mode (foreground)

```bash
# See all output
npm start

# With debugger
node --inspect src/index.ts
```

Attach debugger:

- Chrome DevTools: `chrome://inspect`
- VS Code: Use "Attach to Process" configuration

### Common issues

| Symptom             | Solution                                                  |
| ------------------- | --------------------------------------------------------- |
| `EADDRINUSE`        | Port 4319 in use. `lsof -i:4319` to check                 |
| `401 Unauthorized`  | Verify `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` |
| `403 Forbidden`     | Token needs `Workers AI:Read` permission                  |
| Empty model catalog | Enable Workers AI in Cloudflare Dashboard                 |
| Connection refused  | Start proxy: `npm start`                                  |

### Testing manually

```bash
BASE_URL="http://127.0.0.1:4319"

# Health
curl -s $BASE_URL/health

# List models
curl -s $BASE_URL/v1/models | jq '.data[].id'

# Chat completion
curl -X POST $BASE_URL/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "@cf/moonshotai/kimi-k2.5",
    "messages": [{"role": "user", "content": "Hello!"}]
  }' | jq .

# Fetch catalog for Codex
curl -fsS $BASE_URL/codex/model-catalog.json -o /tmp/codex-model-catalog.json
```

## Recommended Models (April 12, 2026)

Below is a curated list of Cloudflare Workers AI text generation models optimized for coding tasks as of April 12, 2026, ranked by SWE-bench Verified performance. Each model is mapped to comparable Claude and OpenAI models based on published benchmarks and community evaluations.

| Model                       | SWE-bench Verified | Context Window | Comparable Claude Model       | Comparable OpenAI Model |
| --------------------------- | ------------------ | -------------- | ----------------------------- | ----------------------- |
| `@cf/moonshotai/kimi-k2.5`  | 76.8%              | 256k           | Claude Sonnet 4.5             | GPT-4.1                 |
| `@cf/openai/gpt-oss-120b`   | 62.4%              | 131k           | Claude Sonnet 4 ~ 4.5         | GPT-4.1                 |
| `@cf/zai-org/glm-4.7-flash` | 59.2%              | 200k           | Claude 3.5 Haiku ~ 3.5 Sonnet | GPT-4o-mini             |

## Codex Usage

### 1. Shell wrapper (Recommended)

Add to shell profile:

```bash
codexcf() {
  local proxy_port="${CODEXCF_PROXY_PORT:-4319}"
  local default_model="${CODEXCF_MODEL:-@cf/moonshotai/kimi-k2.5}"
  local proxy_dir="${CODEXCF_PROXY_DIR:-$HOME/codex-workers-ai-proxy}"
  local catalog_path="${CODEXCF_MODEL_CATALOG_PATH:-${TMPDIR:-/tmp}/codexcf-model-catalog.json}"

  codexcf_start "$proxy_dir"

  curl -fsS "http://127.0.0.1:${proxy_port}/codex/model-catalog.json" -o "$catalog_path" 2>/dev/null

  codex \
    -m "$default_model" \
    -c 'model_provider="cloudflare_proxy"' \
    -c "model_catalog_json=\"$catalog_path\"" \
    -c 'model_providers.cloudflare_proxy.name="Cloudflare Proxy"' \
    -c "model_providers.cloudflare_proxy.base_url=\"http://127.0.0.1:${proxy_port}/v1\"" \
    -c 'model_providers.cloudflare_proxy.wire_api="responses"' \
    -c 'model_providers.cloudflare_proxy.supports_websockets=false' \
    "$@"
}
```

Usage:

```bash
codexcf "Hello, how are you?"
codexcf -m @cf/openai/gpt-oss-120b "Explain quantum computing"
```

### 2. config.toml profile

Add to `~/.codex/config.toml`:

```toml
[model_providers.cloudflare_proxy]
name = "Cloudflare Workers AI Proxy"
base_url = "http://127.0.0.1:4319/v1"
wire_api = "responses"
supports_websockets = false

[profiles.kimi]
model_provider = "cloudflare_proxy"
model = "@cf/moonshotai/kimi-k2.5"
model_catalog_json = "/tmp/codex-model-catalog.json"
```

Prepare and run:

```bash
curl -fsS http://127.0.0.1:4319/codex/model-catalog.json -o /tmp/codex-model-catalog.json
codex -p kimi
```

### 3. Inline override (no config files)

```bash
curl -fsS http://127.0.0.1:4319/codex/model-catalog.json -o /tmp/codex-model-catalog.json

codex \
  -m @cf/moonshotai/kimi-k2.5 \
  -c 'model_provider="cloudflare_proxy"' \
  -c 'model_catalog_json="/tmp/codex-model-catalog.json"' \
  -c 'model_providers.cloudflare_proxy.name="Cloudflare Proxy"' \
  -c 'model_providers.cloudflare_proxy.base_url="http://127.0.0.1:4319/v1"' \
  -c 'model_providers.cloudflare_proxy.wire_api="responses"' \
  -c 'model_providers.cloudflare_proxy.supports_websockets=false'
```

## Prompt caching

The proxy forwards a stable `x-session-affinity` value derived from:

1. incoming `x-session-affinity`
2. incoming `session_id`
3. `prompt_cache_key`
4. `x-client-request-id`
5. `previous_response_id`

## Development

```bash
npm run check    # Type checking
npm test         # Run tests
npm run dev      # Dev mode (Node)
npm run dev:bun  # Dev mode (Bun)
```
