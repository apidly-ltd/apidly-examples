// A Vercel AI SDK agent that can start GPU servers, only after you approve each one.
// It reads freely (plans, templates, servers, budget). createServer waits for your y/N, and every server it starts
// carries a spend cap and a maximum runtime, so it stops by itself even if this script never comes back.
//
// Run: APIDLY_API_KEY=... APIDLY_ENDPOINT_ID=... APIDLY_MODEL=Qwen/Qwen3-8B node agent.ts            # asks before each launch
//      APIDLY_API_KEY=... APIDLY_ENDPOINT_ID=... APIDLY_MODEL=Qwen/Qwen3-8B node agent.ts --rule     # a rule decides, nobody asks
import { createInterface } from "node:readline/promises";
import { createApidly } from "@apidly/ai-sdk-provider";
import { ruleDecide, runWithApproval, tools, type Decide } from "./approval.ts";

const PROMPT =
  "Find the cheapest available plan with 24 GB of GPU memory and start a PyTorch server on it " +
  "for 1 hour with a spend cap of two dollars. Label it agent-test. " +
  "If a call is refused, report the error and stop; do not try another way around it.";

for (const name of ["APIDLY_API_KEY", "APIDLY_ENDPOINT_ID", "APIDLY_MODEL"]) {
  if (!process.env[name]) {
    console.error(`Set ${name} (the model your endpoint serves, for example Qwen/Qwen3-8B).`);
    process.exit(1);
  }
}
const apidly = createApidly({ apiKey: process.env.APIDLY_API_KEY, endpointId: process.env.APIDLY_ENDPOINT_ID });
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask: Decide = async (call) => {
  console.log(call.toolName, JSON.stringify(call.input));
  return (await rl.question("Approve? (y/N) ")).trim().toLowerCase() === "y";
};

const { text, log } = await runWithApproval({
  model: apidly(process.env.APIDLY_MODEL as string),
  tools: tools(),
  prompt: process.argv.slice(2).filter((a) => a !== "--rule").join(" ") || PROMPT,
  decide: process.argv.includes("--rule") ? ruleDecide : ask,
});
rl.close();
console.log(text);
console.log(`Approval requests: ${log.length}, approved: ${log.filter((l) => l.approved).length}`);
console.log("Check what it started: apidly servers && apidly usage");
