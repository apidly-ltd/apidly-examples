// A Claude Agent SDK agent that can price and start GPU servers through the Apidly MCP server, with limits it cannot edit.
// By default it only reads and prices. Pass --launch to let it start one server (still capped and time-limited).
//
// Run: APIDLY_API_KEY=... ANTHROPIC_API_KEY=... node agent.ts            # read and quote only
//      APIDLY_API_KEY=... ANTHROPIC_API_KEY=... node agent.ts --launch   # may start one capped server
import { query } from "@anthropic-ai/claude-agent-sdk";
import { buildOptions } from "./options.ts";

const QUOTE_PROMPT =
  "Find the cheapest available plan with 24 GB of GPU memory, quote a PyTorch server on it, check it, and report the price. Do not launch anything.";
const LAUNCH_PROMPT =
  "Find the cheapest available plan with 24 GB of GPU memory, quote and check a PyTorch server on it, then launch it " +
  "with a limit of 1 hour and label it agent-test. Report the server id and the hourly price.";

const args = process.argv.slice(2);
const launch = args.includes("--launch");
const own = args.filter((a) => a !== "--launch").join(" ");
for (const name of ["APIDLY_API_KEY", "ANTHROPIC_API_KEY"]) {
  if (!process.env[name]) {
    console.error(`Set ${name}.`);
    process.exit(1);
  }
}

for await (const message of query({
  prompt: own || (launch ? LAUNCH_PROMPT : QUOTE_PROMPT),
  options: buildOptions(launch, process.env.APIDLY_API_KEY as string),
})) {
  if (message.type === "result") {
    console.log(message.subtype === "success" ? message.result : `Stopped: ${message.subtype}`);
  }
}
console.log("Check what it started: apidly servers && apidly usage");
