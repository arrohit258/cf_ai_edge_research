# AI Prompt History (`PROMPTS.md`)

This file documents the AI-assisted development prompts used to design, build, and verify **EdgeResearch** (`cf_ai_edge_research`) on Cloudflare.

---

## Prompt 1 — Project Requirements & Initial Architecture

**User Prompt:**
> Optional Assignment: Please share GitHub repo URL for the project here
>
> We plan to fast track candidates who complete an assignment to build a type of AI-powered application on Cloudflare. An AI-powered application should include the following components:
> - LLM (recommend using Llama 3.3 on Workers AI), or an external LLM of your choice
> - Workflow / coordination (recommend using Workflows, Workers or Durable Objects)
> - User input via chat or voice (recommend using Pages or Realtime)
> - Memory or state
>
> Note: AI-assisted coding is encouraged, but you have to submit prompt history. can you make this task?

**AI Actions & Design Decisions:**
1. Verified the local environment (Node.js v25, npm 11, empty workspace) and checked current Cloudflare Workers AI, Durable Objects SQLite, and Cloudflare Workflows (`WorkflowEntrypoint` / `WorkflowStep`) configuration syntax.
2. Designed **EdgeResearch**, a Cloudflare-native AI research assistant combining all four required components:
   - **LLM**: Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (`src/worker/llm.ts`) for chat completions, automatic memory extraction, topic decomposition, sub-question analysis, and report synthesis (with an offline local-fallback mode for unauthenticated local runs).
   - **Memory / State**: `ResearchAgent` Durable Object (`src/worker/agent.ts`) using attached SQLite (`ctx.storage.sql`) with `messages`, `memories`, and `workflow_runs` tables.
   - **Workflow / Coordination**: `ResearchWorkflow` (`src/worker/workflow.ts`) running a 4-step durable Cloudflare Workflow with retry policies that reads user context from the Durable Object, decomposes a topic into 3 sub-questions, analyzes them in parallel with Llama 3.3, and persists the synthesized executive brief + memory takeaway back into the Durable Object.
   - **Chat & Voice Frontend**: React + Vite UI (`src/client/`) served via Workers Static Assets, featuring text chat, Web Speech API voice input (STT) and optional voice replies (TTS), a live workflow progress tracker, and a persistent memory inspector.
3. Added Vitest unit tests (`tests/worker.test.ts`), `README.md`, and this `PROMPTS.md`.
4. Validated the full project with TypeScript type-checking (`npm run typecheck`), unit tests (`npm test`), production Vite build (`npm run build`), and live local `wrangler dev` end-to-end API testing.
