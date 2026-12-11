import { WorkflowEntrypoint, WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import {
  analyzeSubQuestion,
  decomposeResearchTopic,
  synthesizeResearchReport
} from "./llm";
import type {
  AgentStatePayload,
  Env,
  MemoryFact,
  ResearchWorkflowParams,
  WorkflowStepState
} from "./types";

export function createInitialWorkflowSteps(): WorkflowStepState[] {
  return [
    { name: "load-context", label: "Load Durable Object memory", status: "pending" },
    { name: "decompose-topic", label: "Decompose topic into sub-questions", status: "pending" },
    { name: "analyze-subquestions", label: "Analyze sub-questions with Llama 3.3", status: "pending" },
    { name: "synthesize-report", label: "Synthesize & persist executive brief", status: "pending" }
  ];
}

export class ResearchWorkflow extends WorkflowEntrypoint<Env, ResearchWorkflowParams> {
  private getAgentStub(sessionId: string): DurableObjectStub {
    const id = this.env.RESEARCH_AGENT.idFromName(sessionId);
    return this.env.RESEARCH_AGENT.get(id);
  }

  private async updateAgentWorkflow(
    sessionId: string,
    payload: Record<string, unknown>
  ): Promise<void> {
    const stub = this.getAgentStub(sessionId);
    await stub.fetch("https://agent/workflows/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  }

  async run(
    event: WorkflowEvent<ResearchWorkflowParams>,
    step: WorkflowStep
  ): Promise<{ workflowId: string; status: string; subQuestions: string[] }> {
    const { workflowId, sessionId, topic } = event.payload;
    const steps = createInitialWorkflowSteps();

    const setStep = (
      index: number,
      status: WorkflowStepState["status"],
      detail?: string
    ): WorkflowStepState[] => {
      steps[index] = { ...steps[index], status, detail };
      return steps.map((s) => ({ ...s }));
    };

    try {
      // Step 1: Load user memories from Durable Object
      const memories = await step.do("load-agent-context", async () => {
        await this.updateAgentWorkflow(sessionId, {
          id: workflowId,
          status: "running",
          steps: setStep(0, "running", "Fetching session memory from Durable Object")
        });

        const stub = this.getAgentStub(sessionId);
        const res = await stub.fetch(
          `https://agent/state?sessionId=${encodeURIComponent(sessionId)}`
        );
        const state = (await res.json()) as AgentStatePayload;
        return state.memories ?? ([] as MemoryFact[]);
      });

      setStep(0, "completed", `Loaded ${memories.length} memory fact(s)`);

      // Step 2: Decompose research topic into 3 sub-questions
      const subQuestions = await step.do(
        "decompose-topic",
        { retries: { limit: 2, delay: "2 seconds", backoff: "exponential" } },
        async () => {
          await this.updateAgentWorkflow(sessionId, {
            id: workflowId,
            status: "running",
            steps: setStep(1, "running", "Breaking down topic with Llama 3.3")
          });
          return await decomposeResearchTopic(this.env.AI, topic, memories);
        }
      );

      setStep(1, "completed", `Generated ${subQuestions.length} sub-questions`);

      // Step 3: Analyze each sub-question
      const findings = await step.do(
        "analyze-subquestions",
        { retries: { limit: 2, delay: "3 seconds", backoff: "exponential" } },
        async () => {
          await this.updateAgentWorkflow(sessionId, {
            id: workflowId,
            status: "running",
            subQuestions,
            steps: setStep(2, "running", `Analyzing ${subQuestions.length} angles in parallel`)
          });

          const results = await Promise.all(
            subQuestions.map(async (question) => ({
              question,
              analysis: await analyzeSubQuestion(this.env.AI, topic, question, memories)
            }))
          );
          return results;
        }
      );

      setStep(2, "completed", "All sub-questions analyzed");

      // Step 4: Synthesize report & persist back to Durable Object
      await step.do(
        "synthesize-and-persist",
        { retries: { limit: 2, delay: "3 seconds", backoff: "exponential" } },
        async () => {
          await this.updateAgentWorkflow(sessionId, {
            id: workflowId,
            status: "running",
            steps: setStep(3, "running", "Synthesizing executive brief")
          });

          const { report, takeaway } = await synthesizeResearchReport(
            this.env.AI,
            topic,
            findings,
            memories
          );

          const memoryKey = `research_${topic
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_|_$/g, "")
            .slice(0, 32)}`;

          await this.updateAgentWorkflow(sessionId, {
            id: workflowId,
            status: "complete",
            subQuestions,
            report,
            steps: setStep(3, "completed", "Executive brief saved to session memory"),
            memoryTakeaway: {
              key: memoryKey || "research_brief",
              fact: `${topic}: ${takeaway}`
            },
            postToChat: `**Deep Research Brief Completed: ${topic}**\n\n${report}`
          });
        }
      );

      return { workflowId, status: "complete", subQuestions };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : "Workflow execution failed";
      await this.updateAgentWorkflow(sessionId, {
        id: workflowId,
        status: "errored",
        error: errorMsg,
        steps
      });
      throw err;
    }
  }
}
