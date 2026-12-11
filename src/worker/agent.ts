import { DurableObject } from "cloudflare:workers";
import { extractMemoryFacts, generateChatReply } from "./llm";
import type {
  AgentStatePayload,
  ChatMessage,
  Env,
  MemoryFact,
  WorkflowRun,
  WorkflowStepState
} from "./types";

export class ResearchAgent extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.initSchema();
  }

  private initSchema(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'chat',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT NOT NULL UNIQUE,
        fact TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        topic TEXT NOT NULL,
        status TEXT NOT NULL,
        steps_json TEXT NOT NULL,
        sub_questions_json TEXT NOT NULL,
        report TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  private getMessages(): ChatMessage[] {
    const rows = this.sql
      .exec<{
        id: number;
        role: string;
        content: string;
        source: string;
        created_at: string;
      }>("SELECT id, role, content, source, created_at FROM messages ORDER BY id ASC LIMIT 100")
      .toArray();

    return rows.map((r) => ({
      id: r.id,
      role: r.role as ChatMessage["role"],
      content: r.content,
      source: r.source as ChatMessage["source"],
      createdAt: r.created_at
    }));
  }

  private getMemories(): MemoryFact[] {
    const rows = this.sql
      .exec<{
        id: number;
        key: string;
        fact: string;
        category: string;
        updated_at: string;
      }>("SELECT id, key, fact, category, updated_at FROM memories ORDER BY updated_at DESC LIMIT 50")
      .toArray();

    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      fact: r.fact,
      category: r.category as MemoryFact["category"],
      updatedAt: r.updated_at
    }));
  }

  private getWorkflows(): WorkflowRun[] {
    const rows = this.sql
      .exec<{
        id: string;
        topic: string;
        status: string;
        steps_json: string;
        sub_questions_json: string;
        report: string | null;
        error: string | null;
        created_at: string;
        updated_at: string;
      }>("SELECT * FROM workflow_runs ORDER BY created_at DESC LIMIT 20")
      .toArray();

    return rows.map((r) => ({
      id: r.id,
      topic: r.topic,
      status: r.status as WorkflowRun["status"],
      steps: JSON.parse(r.steps_json) as WorkflowStepState[],
      subQuestions: JSON.parse(r.sub_questions_json) as string[],
      report: r.report,
      error: r.error,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  private insertMessage(
    role: ChatMessage["role"],
    content: string,
    source: ChatMessage["source"]
  ): ChatMessage {
    const now = new Date().toISOString();
    this.sql.exec(
      "INSERT INTO messages (role, content, source, created_at) VALUES (?, ?, ?, ?)",
      role,
      content,
      source,
      now
    );
    const row = this.sql
      .exec<{ id: number }>("SELECT last_insert_rowid() AS id")
      .one();

    return {
      id: row.id,
      role,
      content,
      source,
      createdAt: now
    };
  }

  private upsertMemory(
    key: string,
    fact: string,
    category: MemoryFact["category"] = "general"
  ): void {
    const now = new Date().toISOString();
    const normalizedKey = key
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_")
      .slice(0, 48);

    if (!normalizedKey || !fact.trim()) return;

    this.sql.exec(
      `INSERT INTO memories (key, fact, category, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         fact = excluded.fact,
         category = excluded.category,
         updated_at = excluded.updated_at`,
      normalizedKey,
      fact.trim().slice(0, 300),
      category,
      now
    );
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const sessionId = url.searchParams.get("sessionId") ?? "default";

    try {
      if (request.method === "GET" && url.pathname === "/state") {
        const payload: AgentStatePayload = {
          sessionId,
          messages: this.getMessages(),
          memories: this.getMemories(),
          workflows: this.getWorkflows()
        };
        return Response.json(payload);
      }

      if (request.method === "POST" && url.pathname === "/chat") {
        const body = (await request.json()) as {
          message?: string;
          source?: "chat" | "voice";
        };
        const content = body.message?.trim() ?? "";
        if (!content) {
          return Response.json({ error: "Message is required" }, { status: 400 });
        }

        const source = body.source === "voice" ? "voice" : "chat";
        const historyBefore = this.getMessages();
        const memoriesBefore = this.getMemories();

        const userMsg = this.insertMessage("user", content, source);

        const [llmResult, extractedMemories] = await Promise.all([
          generateChatReply(this.env.AI, content, historyBefore, memoriesBefore),
          extractMemoryFacts(this.env.AI, content)
        ]);

        for (const mem of extractedMemories) {
          this.upsertMemory(mem.key, mem.fact, mem.category);
        }

        const assistantMsg = this.insertMessage("assistant", llmResult.text, source);

        return Response.json({
          userMessage: userMsg,
          assistantMessage: assistantMsg,
          memories: this.getMemories(),
          newMemoriesCount: extractedMemories.length,
          model: llmResult.model,
          usedFallback: llmResult.usedFallback
        });
      }

      if (request.method === "POST" && url.pathname === "/memories") {
        const body = (await request.json()) as {
          key?: string;
          fact?: string;
          category?: MemoryFact["category"];
        };
        const fact = body.fact?.trim() ?? "";
        if (!fact) {
          return Response.json({ error: "Fact is required" }, { status: 400 });
        }
        const key =
          body.key?.trim() ||
          fact
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, "")
            .split(/\s+/)
            .slice(0, 3)
            .join("_") ||
          "note";
        const category = body.category ?? "general";

        this.upsertMemory(key, fact, category);
        return Response.json({ memories: this.getMemories() }, { status: 201 });
      }

      if (request.method === "DELETE" && url.pathname.startsWith("/memories/")) {
        const idStr = url.pathname.slice("/memories/".length);
        const id = Number(idStr);
        if (!Number.isInteger(id)) {
          return Response.json({ error: "Invalid memory id" }, { status: 400 });
        }
        this.sql.exec("DELETE FROM memories WHERE id = ?", id);
        return Response.json({ memories: this.getMemories() });
      }

      if (request.method === "POST" && url.pathname === "/clear") {
        const body = (await request.json().catch(() => ({}))) as {
          includeMemories?: boolean;
        };
        this.sql.exec("DELETE FROM messages");
        if (body.includeMemories) {
          this.sql.exec("DELETE FROM memories");
        }
        return Response.json({
          messages: this.getMessages(),
          memories: this.getMemories(),
          workflows: this.getWorkflows()
        });
      }

      if (request.method === "POST" && url.pathname === "/workflows/register") {
        const body = (await request.json()) as {
          id: string;
          topic: string;
          steps: WorkflowStepState[];
        };
        const now = new Date().toISOString();
        this.sql.exec(
          `INSERT INTO workflow_runs
           (id, topic, status, steps_json, sub_questions_json, report, error, created_at, updated_at)
           VALUES (?, ?, 'queued', ?, '[]', NULL, NULL, ?, ?)`,
          body.id,
          body.topic,
          JSON.stringify(body.steps),
          now,
          now
        );
        return Response.json({ workflows: this.getWorkflows() }, { status: 201 });
      }

      if (request.method === "POST" && url.pathname === "/workflows/update") {
        const body = (await request.json()) as {
          id: string;
          status?: WorkflowRun["status"];
          steps?: WorkflowStepState[];
          subQuestions?: string[];
          report?: string | null;
          error?: string | null;
          memoryTakeaway?: { key: string; fact: string };
          postToChat?: string;
        };
        const now = new Date().toISOString();
        const existing = this.sql
          .exec<{
            status: string;
            steps_json: string;
            sub_questions_json: string;
            report: string | null;
            error: string | null;
          }>("SELECT status, steps_json, sub_questions_json, report, error FROM workflow_runs WHERE id = ?", body.id)
          .toArray();

        if (existing.length === 0) {
          return Response.json({ error: "Workflow run not found" }, { status: 404 });
        }

        const current = existing[0];
        this.sql.exec(
          `UPDATE workflow_runs
           SET status = ?, steps_json = ?, sub_questions_json = ?, report = ?, error = ?, updated_at = ?
           WHERE id = ?`,
          body.status ?? current.status,
          body.steps ? JSON.stringify(body.steps) : current.steps_json,
          body.subQuestions ? JSON.stringify(body.subQuestions) : current.sub_questions_json,
          body.report !== undefined ? body.report : current.report,
          body.error !== undefined ? body.error : current.error,
          now,
          body.id
        );

        if (body.memoryTakeaway) {
          this.upsertMemory(body.memoryTakeaway.key, body.memoryTakeaway.fact, "research");
        }
        if (body.postToChat) {
          this.insertMessage("assistant", body.postToChat, "workflow");
        }

        return Response.json({ ok: true });
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Internal Durable Object error";
      return Response.json({ error: message }, { status: 500 });
    }
  }
}
