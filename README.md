# EdgeResearch (`cf_ai_edge_research`)

An AI-powered research assistant built on the **Cloudflare Developer Platform** featuring **Workers AI (Llama 3.3)**, **Durable Objects (SQLite)** for persistent memory & state, **Cloudflare Workflows** for durable multi-step AI orchestration, and a **React Chat + Voice UI** served via **Cloudflare Workers Static Assets**.

## Assignment Requirements Coverage

| Requirement | Implementation in EdgeResearch |
| --- | --- |
| **LLM** | **Cloudflare Workers AI** running `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (`src/worker/llm.ts`) for chat, automatic memory extraction, topic decomposition, sub-question analysis, and executive brief synthesis. Includes a clean local fallback mode when running offline without Cloudflare auth. |
| **Workflow / Coordination** | **Cloudflare Workflows** (`ResearchWorkflow` in `src/worker/workflow.ts`) executing a durable, retriable 4-step research pipeline (`load-agent-context` → `decompose-topic` → `analyze-subquestions` → `synthesize-and-persist`), coordinated with per-session **Durable Objects** (`ResearchAgent` in `src/worker/agent.ts`). |
| **User Input (Chat or Voice)** | **React + Vite UI** (`src/client/App.tsx`, `src/client/hooks/useVoice.ts`) supporting both **text chat** and **voice input/output** (Web Speech API speech-to-text + optional text-to-speech replies), served via Cloudflare Workers Static Assets (also Pages-compatible). |
| **Memory or State** | **Durable Objects with SQLite** (`ctx.storage.sql` in `src/worker/agent.ts`) persisting `messages`, long-term `memories` (automatically extracted from conversation + manually editable), and `workflow_runs` per session. |
| **Prompt History** | Documented in [`PROMPTS.md`](./PROMPTS.md). |

## Architecture

```text
┌──────────────────────────────────────────────────────────────────────┐
│                   React + Vite Frontend (Chat + Voice)               │
│     • Text & Web Speech API Voice I/O                                │
│     • Live 4-Step Workflow Tracker                                   │
│     • Durable Object Memory Inspector                                │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ /api/*
┌───────────────────────────────▼──────────────────────────────────────┐
│                   Cloudflare Worker (src/worker/index.ts)            │
│     • Routes /api/session/:id/* → ResearchAgent Durable Object       │
│     • Launches & queries ResearchWorkflow instances                  │
│     • Serves Static Assets (dist/client)                             │
└──────────────┬──────────────────────────────────────┬────────────────┘
               │                                      │
┌──────────────▼────────────────────┐  ┌──────────────▼────────────────┐
│  ResearchAgent (Durable Object)   │  │ ResearchWorkflow (Workflows)  │
│  SQLite Storage:                  │◄─┤ 1. Load DO memories           │
│   • messages                      │  │ 2. Decompose topic (3 Qs)     │
│   • memories (long-term facts)    │  │ 3. Analyze sub-questions      │
│   • workflow_runs                 │  │ 4. Synthesize & persist brief │
└──────────────┬────────────────────┘  └──────────────┬────────────────┘
               │                                      │
               └──────────────┬───────────────────────┘
                              ▼
             ┌────────────────────────────────┐
             │  Cloudflare Workers AI         │
             │  Llama 3.3 70B Instruct FP8    │
             └────────────────────────────────┘
```

## Quick Start (Local Development)

### Prerequisites
- Node.js 20+
- npm 10+
- A Cloudflare account (free tier works) for live Workers AI inference & deployment

### 1. Install dependencies
```bash
npm install
```

### 2. Build the frontend
```bash
npm run build
```

### 3. Run locally with Wrangler
```bash
npx wrangler dev
```
Open `http://localhost:8787` in your browser.

> **Tip:** To run live Llama 3.3 inference on Cloudflare Workers AI during local development, authenticate once with `npx wrangler login`. Without login, the app still runs end-to-end (Durable Objects SQLite + Workflows + Chat/Voice UI) using a clearly labeled local fallback response.

For hot-reloading frontend development alongside the Worker:
```bash
# Terminal 1
npm run dev:worker

# Terminal 2
npm run dev
```

### 4. Run Tests & Typecheck
```bash
npm run typecheck
npm test
```

## Deploy to Cloudflare

```bash
npx wrangler login
npm run deploy
```

Wrangler will automatically provision:
- The `cf-ai-edge-research` Worker + Static Assets
- The `ResearchAgent` Durable Object namespace with SQLite migration (`v1`)
- The `research-workflow` Cloudflare Workflow
- The Workers AI binding (`AI`)

## API Endpoints

- `GET /api/health` — Service health and active component metadata
- `GET /api/session/:sessionId/state` — Fetch messages, persistent memories, and workflow runs for a session
- `POST /api/session/:sessionId/chat` — Send a chat or voice message (`{ message, source }`), get Llama 3.3 response, and auto-extract memories
- `POST /api/session/:sessionId/memories` — Add/update a persistent memory fact (`{ fact, category, key? }`)
- `DELETE /api/session/:sessionId/memories/:id` — Delete a memory fact
- `POST /api/session/:sessionId/clear` — Clear chat history for the session
- `POST /api/session/:sessionId/workflows` — Trigger a 4-step `ResearchWorkflow` (`{ topic }`)
- `GET /api/workflows/:workflowId` — Inspect live Cloudflare Workflow instance status

## Repository Naming Note

If submitting for the Cloudflare AI assignment, consider naming your GitHub repository with the `cf_ai_` prefix (for example, `cf_ai_edge_research`).
