import type { AgentStatePayload, ChatResponse, MemoryFact } from "./types";

async function handleJson<T>(res: Response): Promise<T> {
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchSessionState(sessionId: string): Promise<AgentStatePayload> {
  const res = await fetch(`/api/session/${encodeURIComponent(sessionId)}/state`);
  return handleJson<AgentStatePayload>(res);
}

export async function sendChatMessage(
  sessionId: string,
  message: string,
  source: "chat" | "voice" = "chat"
): Promise<ChatResponse> {
  const res = await fetch(`/api/session/${encodeURIComponent(sessionId)}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, source })
  });
  return handleJson<ChatResponse>(res);
}

export async function addMemoryFact(
  sessionId: string,
  fact: string,
  category: MemoryFact["category"],
  key?: string
): Promise<{ memories: MemoryFact[] }> {
  const res = await fetch(`/api/session/${encodeURIComponent(sessionId)}/memories`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fact, category, key })
  });
  return handleJson<{ memories: MemoryFact[] }>(res);
}

export async function deleteMemoryFact(
  sessionId: string,
  id: number
): Promise<{ memories: MemoryFact[] }> {
  const res = await fetch(`/api/session/${encodeURIComponent(sessionId)}/memories/${id}`, {
    method: "DELETE"
  });
  return handleJson<{ memories: MemoryFact[] }>(res);
}

export async function clearSessionChat(
  sessionId: string,
  includeMemories = false
): Promise<AgentStatePayload> {
  const res = await fetch(`/api/session/${encodeURIComponent(sessionId)}/clear`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ includeMemories })
  });
  return handleJson<AgentStatePayload>(res);
}

export async function startResearchWorkflow(
  sessionId: string,
  topic: string
): Promise<{ workflowId: string; status: string }> {
  const res = await fetch(`/api/session/${encodeURIComponent(sessionId)}/workflows`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topic })
  });
  return handleJson<{ workflowId: string; status: string }>(res);
}
