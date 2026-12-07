// The approval round trip, kept apart from the terminal so it can be tested offline.
// generateText stops at a tool that needs approval and returns an approval request. Our code answers it
// (a person, or a rule), appends the answer as a tool message and calls generateText again.
import { apidlyTools } from "@apidly/ai-sdk-provider";
import { generateText, stepCountIs, type LanguageModel, type ModelMessage, type ToolSet } from "ai";

export const MAX_SPEND_CAP_USD = 3; // the model cannot ask for a higher spend cap per server
export const MAX_RUNTIME_HOURS = 2; // ... or a longer runtime. Both become automation rules on every server it starts.
export const MAX_ROUNDS = 4; // approval round trips per task
export const MAX_STEPS = 6; // model steps per round: a model that keeps calling tools stops here

export interface PendingCall {
  approvalId: string;
  toolName: string;
  input: unknown;
}
/** Return true to approve. A person at a prompt, or a rule that only accepts what your own checks allow. */
export type Decide = (call: PendingCall) => Promise<boolean> | boolean;

export function tools(options: { fetch?: typeof fetch; apiKey?: string } = {}): ToolSet {
  // requireApproval stays at its default (on): createServer and deleteServer wait for an answer.
  return apidlyTools({ ...options, allowCreate: true, maxSpendCapUsd: MAX_SPEND_CAP_USD, maxRuntimeHours: MAX_RUNTIME_HOURS });
}

export async function runWithApproval(opts: { model: LanguageModel; tools: ToolSet; prompt: string; decide: Decide }) {
  const messages: ModelMessage[] = [{ role: "user", content: opts.prompt }];
  const log: { toolName: string; input: unknown; approved: boolean }[] = [];
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const result = await generateText({ model: opts.model, tools: opts.tools, stopWhen: stepCountIs(MAX_STEPS), messages });
    messages.push(...result.response.messages);
    const asks = result.content.filter((part) => part.type === "tool-approval-request");
    if (asks.length === 0) return { text: result.text, log, rounds: round + 1 };
    const answers = [];
    for (const ask of asks) {
      const call = { approvalId: ask.approvalId, toolName: ask.toolCall.toolName, input: ask.toolCall.input };
      const approved = await opts.decide(call);
      log.push({ toolName: call.toolName, input: call.input, approved });
      answers.push({ type: "tool-approval-response" as const, approvalId: ask.approvalId, approved });
    }
    messages.push({ role: "tool", content: answers });
  }
  return { text: `Stopped after ${MAX_ROUNDS} approval rounds.`, log, rounds: MAX_ROUNDS };
}

/** A rule for runs nobody watches: approve only what is small, short and labelled. */
export function ruleDecide(call: PendingCall): boolean {
  if (call.toolName !== "createServer") return false; // never approve a delete by rule
  const input = call.input as { spendCapUsd: number; maxRuntimeHours: number; label: string };
  return input.spendCapUsd <= 2 && input.maxRuntimeHours <= 1 && input.label.startsWith("agent-");
}
