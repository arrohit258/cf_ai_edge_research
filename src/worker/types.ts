export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  source: "chat" | "voice" | "workflow";
  createdAt: string;
}

export interface MemoryFact {
  id: number;
  key: string;
  fact: string;
  category: "preference" | "context" | "research" | "general";
  updatedAt: string;
}

export interface WorkflowStepState {
  name: string;
  label: string;
  status: "pending" | "running" | "completed" | "failed";
  detail?: string;
}

export interface WorkflowRun {
  id: string;
  topic: string;
  status: "queued" | "running" | "complete" | "errored";
  steps: WorkflowStepState[];
  subQuestions: string[];
  report: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentStatePayload {
  sessionId: string;
  messages: ChatMessage[];
  memories: MemoryFact[];
  workflows: WorkflowRun[];
}

export interface ResearchWorkflowParams {
  workflowId: string;
  sessionId: string;
  topic: string;
}

export interface Env {
  AI: Ai;
  ASSETS: Fetcher;
  RESEARCH_AGENT: DurableObjectNamespace;
  RESEARCH_WORKFLOW: Workflow<ResearchWorkflowParams>;
}
