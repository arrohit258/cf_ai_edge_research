import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  addMemoryFact,
  clearSessionChat,
  deleteMemoryFact,
  fetchSessionState,
  sendChatMessage,
  startResearchWorkflow
} from "./api";
import { useVoice } from "./hooks/useVoice";
import type { ChatMessage, MemoryFact, WorkflowRun } from "./types";

const STORAGE_SESSION_KEY = "cf_ai_edge_research_session";

const STARTER_PROMPTS = [
  "Remember that I'm a full-stack engineer focused on edge computing and TypeScript.",
  "Compare Cloudflare Durable Objects SQLite vs Workers KV for AI agent memory.",
  "How do Cloudflare Workflows make multi-step LLM pipelines more reliable?",
  "Summarize what you remember about me so far."
];

function getInitialSessionId(): string {
  const existing = localStorage.getItem(STORAGE_SESSION_KEY);
  if (existing) return existing;
  const created = `session-${Math.random().toString(36).slice(2, 8)}`;
  localStorage.setItem(STORAGE_SESSION_KEY, created);
  return created;
}

function renderSimpleMarkdown(content: string): React.ReactNode {
  const lines = content.split("\n");
  return lines.map((line, idx) => {
    if (line.startsWith("### ")) {
      return <h3 key={idx}>{line.slice(4)}</h3>;
    }
    if (line.startsWith("## ")) {
      return <h2 key={idx}>{line.slice(3)}</h2>;
    }
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, pIdx) => {
      if (part.startsWith("**") && part.endsWith("**")) {
        return <strong key={pIdx}>{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith("`") && part.endsWith("`")) {
        return (
          <code
            key={pIdx}
            style={{
              background: "rgba(255,255,255,0.08)",
              padding: "1px 5px",
              borderRadius: "4px"
            }}
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      return part;
    });
    return (
      <p key={idx} style={{ minHeight: line ? undefined : "6px" }}>
        {parts}
      </p>
    );
  });
}

export function App() {
  const [sessionId, setSessionId] = useState<string>(getInitialSessionId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [memories, setMemories] = useState<MemoryFact[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowRun[]>([]);

  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [activeTab, setActiveTab] = useState<"workflows" | "memory">("workflows");
  const [error, setError] = useState<string | null>(null);
  const [activeModel, setActiveModel] = useState("Llama 3.3 70B");

  // Workflow form state
  const [topic, setTopic] = useState("");
  const [launchingWorkflow, setLaunchingWorkflow] = useState(false);
  const [expandedReportId, setExpandedReportId] = useState<string | null>(null);

  // Manual memory form state
  const [newFact, setNewFact] = useState("");
  const [newCategory, setNewCategory] = useState<MemoryFact["category"]>("preference");

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const loadState = useCallback(async (sid: string) => {
    try {
      const state = await fetchSessionState(sid);
      setMessages(state.messages);
      setMemories(state.memories);
      setWorkflows(state.workflows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load session state");
    }
  }, []);

  useEffect(() => {
    void loadState(sessionId);
  }, [sessionId, loadState]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Poll session state while any workflow is queued or running
  const hasActiveWorkflow = workflows.some(
    (w) => w.status === "queued" || w.status === "running"
  );

  useEffect(() => {
    if (!hasActiveWorkflow) return;
    const timer = window.setInterval(() => {
      void loadState(sessionId);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveWorkflow, sessionId, loadState]);

  const submitMessage = useCallback(
    async (text: string, source: "chat" | "voice" = "chat") => {
      const trimmed = text.trim();
      if (!trimmed || sending) return;

      setSending(true);
      setError(null);
      setInput("");

      try {
        const res = await sendChatMessage(sessionId, trimmed, source);
        setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
        setMemories(res.memories);
        if (res.model) {
          setActiveModel(res.usedFallback ? "Llama 3.3 (Local Fallback)" : "Llama 3.3 70B");
        }
        return res.assistantMessage.content;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to send message");
        return null;
      } finally {
        setSending(false);
      }
    },
    [sessionId, sending]
  );

  const voice = useVoice((transcript) => {
    void submitMessage(transcript, "voice").then((reply) => {
      if (reply) voice.speak(reply);
    });
  });

  const handleChatSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const reply = await submitMessage(input, "chat");
    if (reply) voice.speak(reply);
  };

  const handleLaunchWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = topic.trim();
    if (!trimmed || launchingWorkflow) return;

    setLaunchingWorkflow(true);
    setError(null);
    try {
      const res = await startResearchWorkflow(sessionId, trimmed);
      setTopic("");
      setExpandedReportId(res.workflowId);
      await loadState(sessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to launch workflow");
    } finally {
      setLaunchingWorkflow(false);
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFact.trim()) return;
    try {
      const res = await addMemoryFact(sessionId, newFact.trim(), newCategory);
      setMemories(res.memories);
      setNewFact("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save memory");
    }
  };

  const handleDeleteMemory = async (id: number) => {
    try {
      const res = await deleteMemoryFact(sessionId, id);
      setMemories(res.memories);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete memory");
    }
  };

  const handleNewSession = () => {
    const next = `session-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(STORAGE_SESSION_KEY, next);
    setSessionId(next);
    setExpandedReportId(null);
  };

  const handleClearChat = async () => {
    try {
      const state = await clearSessionChat(sessionId, false);
      setMessages(state.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear chat");
    }
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" />
          <div>
            <h1>EdgeResearch</h1>
            <div className="brand-sub">
              Cloudflare Workers AI · Durable Objects SQLite · Workflows · Chat &amp; Voice
            </div>
          </div>
        </div>

        <div className="topbar-controls">
          <span className="badge badge-accent">{activeModel}</span>
          <span className="badge">Session: {sessionId}</span>
          {voice.ttsSupported && (
            <button
              type="button"
              className="btn"
              onClick={() => voice.setTtsEnabled(!voice.ttsEnabled)}
            >
              {voice.ttsEnabled ? "Voice Reply: ON" : "Voice Reply: OFF"}
            </button>
          )}
          <button type="button" className="btn" onClick={handleNewSession}>
            New Session
          </button>
        </div>
      </header>

      <main className="workspace">
        <section className="chat-pane">
          <div className="messages-list">
            {error && <div className="error-banner">{error}</div>}
            {voice.voiceError && <div className="error-banner">{voice.voiceError}</div>}

            {messages.length === 0 ? (
              <div className="empty-state">
                <h2>Ask anything via Chat or Voice</h2>
                <p>
                  Your conversation and extracted long-term memory are persisted in a
                  SQLite-backed Cloudflare Durable Object. Launch a multi-step Cloudflare
                  Workflow on the right for deep executive briefs.
                </p>
                <div className="starter-grid">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="starter-card"
                      onClick={() => void submitMessage(prompt, "chat")}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <article
                  key={m.id}
                  className={`msg ${m.role === "user" ? "msg-user" : "msg-assistant"}`}
                >
                  <div className="msg-meta">
                    <strong>{m.role === "user" ? "You" : "EdgeResearch"}</strong>
                    <span>·</span>
                    <span>{m.source}</span>
                  </div>
                  <div className="msg-body">{renderSimpleMarkdown(m.content)}</div>
                </article>
              ))
            )}

            {sending && (
              <article className="msg msg-assistant">
                <div className="msg-meta">
                  <strong>EdgeResearch</strong>
                  <span>· thinking with Llama 3.3…</span>
                </div>
              </article>
            )}
            <div ref={messagesEndRef} />
          </div>

          <form className="composer" onSubmit={handleChatSubmit}>
            <div className="composer-row">
              <textarea
                rows={1}
                value={voice.isListening ? voice.interimTranscript || "Listening…" : input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleChatSubmit(e);
                  }
                }}
                placeholder="Ask a question, or say 'Remember that ...' to save persistent memory"
                disabled={sending || voice.isListening}
              />
              {voice.sttSupported && (
                <button
                  type="button"
                  className={`btn ${voice.isListening ? "btn-mic-active" : ""}`}
                  onClick={voice.toggleListening}
                  disabled={sending}
                  title="Speak your message"
                >
                  {voice.isListening ? "Stop Mic" : "Voice"}
                </button>
              )}
              <button
                type="submit"
                className="btn btn-primary"
                disabled={sending || !input.trim()}
              >
                Send
              </button>
            </div>
            <div className="composer-hint">
              <span>Press Enter to send · Shift+Enter for newline</span>
              <button
                type="button"
                className="btn"
                style={{ padding: "2px 8px", fontSize: "0.72rem" }}
                onClick={() => void handleClearChat()}
              >
                Clear Chat
              </button>
            </div>
          </form>
        </section>

        <aside className="side-pane">
          <div className="tabs">
            <button
              type="button"
              className={`tab-btn ${activeTab === "workflows" ? "active" : ""}`}
              onClick={() => setActiveTab("workflows")}
            >
              Workflows ({workflows.length})
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === "memory" ? "active" : ""}`}
              onClick={() => setActiveTab("memory")}
            >
              Memory ({memories.length})
            </button>
          </div>

          <div className="side-content">
            {activeTab === "workflows" ? (
              <>
                <div className="card">
                  <h3>Deep Research Workflow (4 Steps)</h3>
                  <form className="form-stack" onSubmit={handleLaunchWorkflow}>
                    <input
                      className="input"
                      value={topic}
                      onChange={(e) => setTopic(e.target.value)}
                      placeholder="e.g., Zero-trust edge authentication with Workers"
                      disabled={launchingWorkflow}
                    />
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={launchingWorkflow || topic.trim().length < 3}
                    >
                      {launchingWorkflow ? "Starting Workflow…" : "Run Research Workflow"}
                    </button>
                  </form>
                </div>

                {workflows.length === 0 ? (
                  <div className="card" style={{ color: "var(--text-muted)", fontSize: "0.84rem" }}>
                    No workflow runs yet. Start a topic above to coordinate a durable 4-step
                    Llama 3.3 research pipeline via Cloudflare Workflows.
                  </div>
                ) : (
                  workflows.map((wf) => (
                    <div key={wf.id} className="card workflow-run">
                      <div className="workflow-header">
                        <strong style={{ fontSize: "0.86rem" }}>{wf.topic}</strong>
                        <span className={`status-pill status-${wf.status}`}>{wf.status}</span>
                      </div>

                      <ul className="step-list">
                        {wf.steps.map((st) => (
                          <li key={st.name} className="step-item">
                            <span className={`step-dot ${st.status}`} />
                            <div>
                              <div>{st.label}</div>
                              {st.detail && <div className="step-detail">{st.detail}</div>}
                            </div>
                          </li>
                        ))}
                      </ul>

                      {wf.error && <div className="error-banner">{wf.error}</div>}

                      {wf.report && (
                        <>
                          <button
                            type="button"
                            className="btn"
                            onClick={() =>
                              setExpandedReportId(expandedReportId === wf.id ? null : wf.id)
                            }
                          >
                            {expandedReportId === wf.id
                              ? "Hide Executive Brief"
                              : "View Executive Brief"}
                          </button>
                          {expandedReportId === wf.id && (
                            <div className="report-preview">{wf.report}</div>
                          )}
                        </>
                      )}
                    </div>
                  ))
                )}
              </>
            ) : (
              <>
                <div className="card">
                  <h3>Add Persistent Memory Fact</h3>
                  <form className="form-stack" onSubmit={handleAddMemory}>
                    <input
                      className="input"
                      value={newFact}
                      onChange={(e) => setNewFact(e.target.value)}
                      placeholder="e.g., Prefer concise bullet-point answers"
                    />
                    <select
                      className="select"
                      value={newCategory}
                      onChange={(e) =>
                        setNewCategory(e.target.value as MemoryFact["category"])
                      }
                    >
                      <option value="preference">Preference</option>
                      <option value="context">Context</option>
                      <option value="research">Research</option>
                      <option value="general">General</option>
                    </select>
                    <button type="submit" className="btn btn-primary" disabled={!newFact.trim()}>
                      Save to Durable Object
                    </button>
                  </form>
                </div>

                {memories.length === 0 ? (
                  <div className="card" style={{ color: "var(--text-muted)", fontSize: "0.84rem" }}>
                    No saved memories yet. Tell the assistant &ldquo;Remember that…&rdquo; or add
                    one above. Facts are persisted in Durable Object SQLite and injected into
                    every LLM &amp; Workflow call.
                  </div>
                ) : (
                  memories.map((mem) => (
                    <div key={mem.id} className="memory-item">
                      <div>
                        <div className="memory-key">
                          [{mem.category}] {mem.key}
                        </div>
                        <div className="memory-fact">{mem.fact}</div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-danger"
                        style={{ padding: "3px 8px", fontSize: "0.72rem" }}
                        onClick={() => void handleDeleteMemory(mem.id)}
                      >
                        Remove
                      </button>
                    </div>
                  ))
                )}
              </>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
