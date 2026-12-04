// List plans, price a launch, then start a server with a spend cap and a maximum runtime.
// Starts a billed server only when you pass --launch. Run: APIDLY_API_KEY=... node launch.mjs [--launch]
import { Apidly, ApiError, shownPrice } from "@apidly/sdk";

const MAX_HOURLY_USD = Number(process.env.MAX_HOURLY_USD ?? "0.80"); // refuse anything dearer per running hour
const SPEND_CAP_USD = Number(process.env.SPEND_CAP_USD ?? "2"); // the server stops after this much spend
const MAX_RUNTIME_HOURS = Number(process.env.MAX_RUNTIME_HOURS ?? "2");
const launch = process.argv.includes("--launch");

const apidly = new Apidly({ apiKey: process.env.APIDLY_API_KEY });

// 1. Plans that can be started now, cheapest first.
const { plans } = await apidly.plans.list({
  availability: "available",
  minVramGb: 24,
  maxPriceUsd: MAX_HOURLY_USD,
  sort: "price",
  limit: 5,
});
for (const p of plans) {
  console.log(`${p.slug}  ${p.gpuCount}x ${p.gpuModel}  ${p.vramGb} GB  $${p.hourlyPriceUsd}/h`);
}
if (plans.length === 0) {
  console.error("No available plan within the price limit.");
  process.exit(1);
}

const { templates } = await apidly.templates.list();
const template = templates.find((t) => t.slug === "pytorch") ?? templates[0];
const { keys } = await apidly.sshKeys.list();

const request = {
  planId: plans[0].id,
  templateId: template.id,
  label: "sdk-spend-cap",
  diskGb: 40,
  sshKeyIds: keys.slice(0, 1).map((k) => k.id),
  // Applied once the server exists: stop after the runtime or the spend, whichever comes first.
  automation: { maxRuntimeHours: MAX_RUNTIME_HOURS, spendCapCents: Math.round(SPEND_CAP_USD * 100) },
};

// 2. Price it without creating anything.
const { quote } = await apidly.servers.estimate(request);
console.log(`per running hour, disk included: $${quote.totalHourlyUsd}; blockers: ${quote.blockers.join(", ") || "none"}`);
if (quote.blockers.length > 0 || Number(quote.totalHourlyUsd) > MAX_HOURLY_USD) {
  console.error("Not launching: blocked or above MAX_HOURLY_USD.");
  process.exit(1);
}
if (!launch) {
  console.log("Dry run only. Pass --launch to start the server.");
  process.exit(0);
}

// 3. Launch at exactly that price: the API refuses (price_changed) and creates nothing if it rose meanwhile.
try {
  const { server, deployment } = await apidly.servers.create({ ...request, ...shownPrice(quote) });
  if (!server) {
    console.log("Waiting for approval, deployment status:", deployment.status);
  } else {
    console.log(`Started ${server.id} (${server.status}). It stops by itself after ${MAX_RUNTIME_HOURS} h or $${SPEND_CAP_USD}.`);
    console.log(`Delete it when done: apidly destroy ${server.id}`);
  }
} catch (e) {
  if (e instanceof ApiError) {
    console.error(`${e.code}: ${e.message}`);
    process.exit(1);
  }
  throw e;
}
