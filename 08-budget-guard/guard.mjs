// Budget guard: compare what running servers cost per hour and this month's spend with limits, and optionally stop servers.
// Read-only unless --stop is given. Exit code 0 = within limits, 3 = a limit is exceeded, 1 = the check failed.
// Run: APIDLY_API_KEY=... MAX_HOURLY_USD=2 MAX_MONTHLY_USD=100 node guard.mjs [--stop]
import { Apidly, ApidlyError } from "@apidly/sdk";

const maxHourly = Number(process.env.MAX_HOURLY_USD ?? "2");
const maxMonthly = Number(process.env.MAX_MONTHLY_USD ?? "100");
const stop = process.argv.includes("--stop");

const apidly = new Apidly({ apiKey: process.env.APIDLY_API_KEY });

try {
  const { balance } = await apidly.billing.balance();
  const burn = Number(balance.burnPerHourUsd);
  const month = Number(balance.monthToDateUsd);
  console.log(
    `balance $${balance.balanceUsd}, burn $${balance.burnPerHourUsd}/h, month to date $${balance.monthToDateUsd}, state ${balance.state}`
  );

  const problems = [];
  if (burn > maxHourly) problems.push(`running servers cost $${burn}/h, limit $${maxHourly}/h`);
  if (month > maxMonthly) problems.push(`month to date $${month}, limit $${maxMonthly}`);

  if (problems.length === 0) {
    console.log("Within limits.");
    process.exit(0);
  }
  for (const p of problems) console.error(`OVER: ${p}`);

  if (stop) {
    // Every running server, across pages; one that refuses to stop must not leave the rest running.
    let failed = 0;
    for await (const s of apidly.servers.iter({ status: "running" })) {
      console.error(`stopping ${s.id} (${s.label}, $${s.hourlyPriceUsd}/h)`);
      try {
        await apidly.servers.stop(s.id); // the disk is kept, and still charged, while stopped
      } catch (e) {
        failed += 1;
        console.error(`could not stop ${s.id}: ${e instanceof ApidlyError ? e.message : e}`);
      }
    }
    if (failed > 0) console.error(`${failed} server(s) are still running: stop them by hand (apidly stop ID).`);
  } else {
    console.error("Pass --stop to stop the running servers.");
  }
  process.exit(3);
} catch (e) {
  console.error(e instanceof ApidlyError ? e.message : e);
  process.exit(1);
}
