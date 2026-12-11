import { describe, expect, it, vi } from "vitest";
import {
  buildSystemPrompt,
  decomposeResearchTopic,
  extractExplicitMemoryRule,
  generateChatReply,
  LLAMA_MODEL,
  synthesizeResearchReport
} from "../src/worker/llm";
import type { Env, MemoryFact } from "../src/worker/types";

describe("EdgeResearch LLM & Memory helpers", () => {
  it("injects persistent memories into the system prompt", () => {
    const memories: MemoryFact[] = [
      {
        id: 1,
        key: "user_role",
        fact: "User is a distributed systems engineer",
        category: "context",
        updatedAt: "2026-01-01T00:00:00.000Z"
      }
    ];
    const prompt = buildSystemPrompt(memories);
    expect(prompt).toContain("Persistent Memory");
    expect(prompt).toContain("[context] user_role: User is a distributed systems engineer");
  });

  it("extracts explicit memory facts from natural user statements", () => {
    const explicit = extractExplicitMemoryRule("Please remember that I prefer concise bullet points.");
    expect(explicit).not.toBeNull();
    expect(explicit?.category).toBe("preference");
    expect(explicit?.fact).toBe("I prefer concise bullet points");

    const nameFact = extractExplicitMemoryRule("Hi, my name is Rohit Arora!");
    expect(nameFact).toEqual({
      key: "user_name",
      fact: "User's name is Rohit Arora",
      category: "context"
    });
  });

  it("calls Workers AI Llama 3.3 and returns parsed assistant text", async () => {
    const run = vi.fn().mockResolvedValue({ response: "Durable Objects give strong consistency." });
    const fakeAi = { run } as unknown as Env["AI"];

    const res = await generateChatReply(fakeAi, "Why Durable Objects?", [], []);
    expect(res.usedFallback).toBe(false);
    expect(res.model).toBe(LLAMA_MODEL);
    expect(res.text).toBe("Durable Objects give strong consistency.");
    expect(run).toHaveBeenCalledWith(LLAMA_MODEL, expect.objectContaining({ messages: expect.any(Array) }));
  });

  it("falls back gracefully when Workers AI binding is unavailable", async () => {
    const res = await generateChatReply(undefined, "Hello edge!", [], []);
    expect(res.usedFallback).toBe(true);
    expect(res.text).toContain("Hello edge!");
  });

  it("decomposes a research topic into 3 sub-questions from Llama JSON output", async () => {
    const run = vi.fn().mockResolvedValue({
      response: '["How does edge caching work?", "What are cold start trade-offs?", "How to monitor Workers?"]'
    });
    const fakeAi = { run } as unknown as Env["AI"];

    const questions = await decomposeResearchTopic(fakeAi, "Cloudflare Workers performance", []);
    expect(questions).toHaveLength(3);
    expect(questions[0]).toBe("How does edge caching work?");
  });

  it("synthesizes a structured executive brief in fallback mode", async () => {
    const result = await synthesizeResearchReport(
      undefined,
      "Edge AI Agents",
      [{ question: "Q1?", analysis: "- Finding A" }],
      []
    );
    expect(result.report).toContain("## Executive Summary");
    expect(result.report).toContain("## Actionable Recommendations");
    expect(result.takeaway).toContain("Edge AI Agents");
  });
});
