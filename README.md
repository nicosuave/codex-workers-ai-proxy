# codex-workers-ai-proxy

Local TypeScript proxy that lets [Codex CLI](https://github.com/openai/codex) talk to **Cloudflare Workers AI** models through an OpenAI-compatible Responses API surface.

## Table of Contents

- [Quick Start](#quick-start)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Usage with Codex](#usage-with-codex)
  - [Installed launchers (Recommended)](#1-installed-launchers-recommended)
  - [config.toml profile](#2-configtoml-profile)
  - [Inline override](#3-inline-override)
- [Recommended Models](#recommended-models)
- [Running as a Daemon](#running-as-a-daemon)
- [API Endpoints](#api-endpoints)
- [Prompt Caching](#prompt-caching)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [Limitations](#limitations)

## Quick Start

```bash
git clone https://github.com/pitzcarraldo/codex-workers-ai-proxy.git
cd codex-workers-ai-proxy
cp .env.example .env
# Edit .env with your Cloudflare credentials:
#   CLOUDFLARE_ACCOUNT_ID=<your-account-id>
#   CLOUDFLARE_API_TOKEN=<your-api-token>
ln -sf "$PWD/bin/codexcf-launch" ~/.bun/bin/kodex
ln -sf "$PWD/bin/codexcf-launch" ~/.bun/bin/zodex

kodex "Hello from Kimi"
zodex "Hello from GLM"
```

That's it. For a more ergonomic setup, see [Usage with Codex](#usage-with-codex).

## Prerequisites

- **Node.js** (runs `.ts` entrypoints directly, no transpilation needed) or **Bun**
- **Cloudflare account** with Workers AI enabled

### Getting Cloudflare Credentials

1. Go to [Cloudflare Dashboard](https://dash.cloudflare.com)
2. **Account ID** -- found in the zone dashboard sidebar
3. **API Token** -- create one with `Workers AI:Edit, Workers AI:Read` permissions

## Installation

```bash
git clone https://github.com/pitzcarraldo/codex-workers-ai-proxy.git
cd codex-workers-ai-proxy
cp .env.example .env
```

Edit `.env` with your credentials:

```env
CLOUDFLARE_ACCOUNT_ID=<your-account-id>
CLOUDFLARE_API_TOKEN=<your-api-token>
```

Optional settings:

```env
PORT=4319
VALIDATE_MODELS=false
```

`VALIDATE_MODELS=false` is the default. Cloudflare still validates the model on the actual completion request, but the proxy skips a separate metadata lookup before every request so metadata rate limits do not block normal Codex runs.

The installed launchers start the proxy automatically. To run the proxy manually instead:

```bash
npm start          # Node.js
npm run start:bun  # Bun
```

Default address: `http://127.0.0.1:4319`

## Usage with Codex

### 1. Installed launchers (Recommended)

Install the checked-in launcher under command names that select the model:

```bash
ln -sf /path/to/codex-workers-ai-proxy/bin/codexcf-launch ~/.bun/bin/kodex
ln -sf /path/to/codex-workers-ai-proxy/bin/codexcf-launch ~/.bun/bin/zodex
```

Make sure `~/.bun/bin` is on `PATH`, then run:

```bash
kodex "Implement the failing test"
zodex "Review this diff"
```

`kodex` uses `@cf/moonshotai/kimi-k2.7-code`. `zodex` uses `@cf/zai-org/glm-5.2`.

The launcher reads credentials from the shell environment, `CODEXCF_*` environment variables, or `.env` in the proxy checkout. It starts the proxy on demand, refreshes the Codex model catalog, and passes the required Codex provider overrides. It also checks `/health/upstream` so stale local daemons with bad Cloudflare auth are restarted instead of silently reused. If the Cloudflare model metadata endpoint returns `429`, the launcher continues with the cached/static catalog because the actual completion endpoint can still work.

Useful overrides:

```bash
CODEXCF_PROXY_DIR="$HOME/Code/codex-workers-ai-proxy"
CODEXCF_PROXY_PORT=4319
CODEXCF_MODEL_CATALOG_PATH=/tmp/codexcf-model-catalog.json
CODEXCF_HEALTH_MODEL=@cf/moonshotai/kimi-k2.7-code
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
model = "@cf/moonshotai/kimi-k2.7-code"
model_catalog_json = "/tmp/codex-model-catalog.json"
```

Prepare and run:

```bash
curl -fsS http://127.0.0.1:4319/codex/model-catalog.json -o /tmp/codex-model-catalog.json
codex -p kimi
```

### 3. Inline override

```bash
curl -fsS http://127.0.0.1:4319/codex/model-catalog.json -o /tmp/codex-model-catalog.json

codex \
  -m @cf/moonshotai/kimi-k2.7-code \
  -c 'model_provider="cloudflare_proxy"' \
  -c 'model_catalog_json="/tmp/codex-model-catalog.json"' \
  -c 'model_providers.cloudflare_proxy.name="Cloudflare Proxy"' \
  -c 'model_providers.cloudflare_proxy.base_url="http://127.0.0.1:4319/v1"' \
  -c 'model_providers.cloudflare_proxy.wire_api="responses"' \
  -c 'model_providers.cloudflare_proxy.supports_websockets=false'
```

## Recommended Models

Cloudflare Workers AI text generation models ranked by coding-agent fit:

| Model                | [LiveCodeBench](https://livecodebench.github.io/) | [AA Index](https://artificialanalysis.ai/leaderboards/models) | Context | Comparable Claude | Comparable GPT | Cost (Sonnet 4.5=100%) |
| -------------------- | :-----------------------------------------------: | :-----------------------------------------------------------: | :-----: | ----------------- | -------------- | :--------------------: |
| `kimi-k2.7-code`     |                 Cloudflare coding model           |                               -                               |  262k   | Claude Sonnet 4.5 | GPT-5.2        |        **low**         |
| `kimi-k2.6`          |                       newer Kimi                  |                               -                               |  262k   | Claude Sonnet 4.5 | GPT-5.2        |        **low**         |
| `kimi-k2.5`          |                       ~85%                        |                              47                               |  256k   | Claude Sonnet 4.5 | GPT-5.2        |        **20%**         |
| `gemma-4-26b-a4b-it` |                       ~77%                        |                              ~33                              |  256k   | Claude Sonnet 4   | GPT-5 mini     |        **2.5%**        |
| `gpt-oss-120b`       |                       ~70%                        |                              ~37                              |  131k   | Claude Sonnet 3.7 | o4-mini        |        **7.5%**        |
| `glm-5.2`            |                       coding-capable              |                               -                               |  262k   | Claude Sonnet 4.x | GPT-5-class    |        **low**         |
| `glm-4.7-flash`      |                       ~65%                        |                              30                               |  200k   | Claude 3.5 Sonnet | GPT-4.1        |        **2.5%**        |

## Running as a Daemon

### Manual background start

```bash
cd /path/to/codex-workers-ai-proxy
nohup npm start >> ~/.codex-workers-ai-proxy.log 2>&1 &
echo $! > ~/.codex-workers-ai-proxy.pid
```

### Stop the daemon

```bash
# Using PID file
kill "$(cat ~/.codex-workers-ai-proxy.pid)" 2>/dev/null && rm ~/.codex-workers-ai-proxy.pid

# Or kill by port
kill "$(lsof -t -i:4319)" 2>/dev/null
```

### View logs

```bash
tail -f ~/.codex-workers-ai-proxy.log           # Real-time
tail -n 100 ~/.codex-workers-ai-proxy.log       # Recent lines
grep "ERROR" ~/.codex-workers-ai-proxy.log      # Search errors
```

> **Tip:** If using the [installed launchers](#1-installed-launchers-recommended), daemon management is handled automatically by `bin/codexcf-launch`.

## API Endpoints

| Method | Path                        | Description                        |
| ------ | --------------------------- | ---------------------------------- |
| POST   | `/v1/responses`             | Create a response (Responses API)  |
| GET    | `/v1/responses/:id`         | Retrieve a response                |
| POST   | `/v1/chat/completions`      | Chat completion (OpenAI compat)    |
| GET    | `/v1/models`                | List available models              |
| GET    | `/codex/model-catalog.json` | Model catalog for Codex CLI        |
| GET    | `/health`                   | Health check                       |
| GET    | `/health/upstream`          | Cloudflare auth/model health check |

### Testing the API

```bash
BASE_URL="http://127.0.0.1:4319"

# Health check
curl -s $BASE_URL/health

# Upstream Cloudflare auth/model check
curl -s "$BASE_URL/health/upstream?model=@cf/moonshotai/kimi-k2.7-code"

# List models
curl -s $BASE_URL/v1/models | jq '.data[].id'

# Chat completion
curl -X POST $BASE_URL/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "@cf/moonshotai/kimi-k2.7-code",
    "messages": [{"role": "user", "content": "Hello!"}]
  }' | jq .
```

## Prompt Caching

The proxy forwards a stable `x-session-affinity` value derived from (in priority order):

1. Incoming `x-session-affinity` header
2. Incoming `session_id`
3. `prompt_cache_key`
4. `x-client-request-id`
5. `previous_response_id`

## Troubleshooting

| Symptom             | Solution                                                  |
| ------------------- | --------------------------------------------------------- |
| `EADDRINUSE`        | Port 4319 in use. `lsof -i:4319` to check                 |
| `401 Unauthorized`  | Verify `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` |
| `403 Forbidden`     | Token needs `Workers AI:Read` permission                  |
| `429` from catalog or models | Use the launchers or retry; static fallback catalog covers `kodex` and `zodex` |
| Empty model catalog | Enable Workers AI in Cloudflare Dashboard                 |
| Connection refused  | Start proxy: `npm start`                                  |

### Debug mode

```bash
npm start                    # Foreground with full output
node --inspect src/index.ts  # With Node.js debugger
```

Attach debugger via Chrome DevTools (`chrome://inspect`) or VS Code "Attach to Process".

### Check if proxy is running

```bash
# macOS
lsof -nP -iTCP:4319 -sTCP:LISTEN

# Linux
ss -tlnp | grep 4319

# Quick health check
curl -s http://127.0.0.1:4319/health && echo "OK" || echo "Not responding"

# Check Cloudflare auth/model lookup
curl -s "http://127.0.0.1:4319/health/upstream?model=@cf/moonshotai/kimi-k2.7-code"
```

## Development

```bash
npm run check    # Type checking
npm test         # Run tests
npm run dev      # Dev mode (Node)
npm run dev:bun  # Dev mode (Bun)
```

## Limitations

- Only exposes Workers AI text generation models.
- Static fallback catalog includes the launcher models and `@cf/openai/gpt-oss-120b`; other models still depend on Cloudflare model metadata discovery.
- `web_search` tools are only translated when `external_web_access=true`.
- `Responses API` streaming is translated from Workers AI chat-completions SSE in real time.
- Kimi thinking turns keep reasoning in proxy-side history for the next turn and stream live reasoning deltas to Codex when available. K2.5 uses `enable_thinking`/`reasoning_content`; K2.6 and K2.7 use `thinking`/`reasoning`, with fallback handling for Cloudflare responses that still emit `reasoning_content`.
