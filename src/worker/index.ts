import { ResearchAgent } from "./agent";
import { LLAMA_MODEL } from "./llm";
import { createInitialWorkflowSteps, ResearchWorkflow } from "./workflow";
import type { Env } from "./types";

export { ResearchAgent, ResearchWorkflow };

function sanitizeSessionId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  return cleaned || "default";
}

function getAgentStub(env: Env, sessionId: string): DurableObjectStub {
  const id = env.RESEARCH_AGENT.idFromName(sessionId);
  return env.RESEARCH_AGENT.get(id);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Health endpoint
    if (url.pathname === "/api/health") {
      return Response.json({
        status: "ok",
        service: "cf-ai-edge-research",
        model: LLAMA_MODEL,
        components: {
          llm: "Workers AI (Llama 3.3)",
          coordination: "Cloudflare Workflows + Durable Objects",
          memory: "Durable Objects SQLite",
          interface: "Chat + Voice (Web Speech API)"
        }
      });
    }

    // Live Cloudflare Workflow status check
    const workflowStatusMatch = url.pathname.match(/^\/api\/workflows\/([^/]+)$/);
    if (workflowStatusMatch && request.method === "GET") {
      const workflowId = decodeURIComponent(workflowStatusMatch[1]);
      try {
        const instance = await env.RESEARCH_WORKFLOW.get(workflowId);
        const status = await instance.status();
        return Response.json({ workflowId, ...status });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Workflow not found";
        return Response.json({ error: msg }, { status: 404 });
      }
    }

    // Session-scoped routes backed by ResearchAgent Durable Object
    const sessionMatch = url.pathname.match(/^\/api\/session\/([^/]+)(\/.*)?$/);
    if (sessionMatch) {
      const sessionId = sanitizeSessionId(decodeURIComponent(sessionMatch[1]));
      const subPath = sessionMatch[2] || "/state";
      const stub = getAgentStub(env, sessionId);

      // Trigger a multi-step Cloudflare Workflow
      if (subPath === "/workflows" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { topic?: string };
        const topic = body.topic?.trim() ?? "";
        if (!topic || topic.length < 3) {
          return Response.json(
            { error: "Please provide a research topic (at least 3 characters)." },
            { status: 400 }
          );
        }

        const workflowId = `rw-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
        const initialSteps = createInitialWorkflowSteps();

        // Register in Durable Object SQLite first so UI sees it immediately
        await stub.fetch("https://agent/workflows/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: workflowId, topic, steps: initialSteps })
        });

        // Launch durable Cloudflare Workflow
        const instance = await env.RESEARCH_WORKFLOW.create({
          id: workflowId,
          params: { workflowId, sessionId, topic }
        });

        return Response.json(
          {
            workflowId: instance.id,
            sessionId,
            topic,
            status: "queued"
          },
          { status: 202 }
        );
      }

      // Proxy all other session endpoints (/state, /chat, /memories, /memories/:id, /clear)
      const forwardUrl = new URL(`https://agent${subPath}`);
      forwardUrl.searchParams.set("sessionId", sessionId);

      return stub.fetch(
        new Request(forwardUrl.toString(), {
          method: request.method,
          headers: request.headers,
          body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body
        })
      );
    }

    // Serve static React frontend assets
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return Response.json({ error: "Not found" }, { status: 404 });
  }
};
