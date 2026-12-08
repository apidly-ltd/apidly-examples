// Slack front end (Socket Mode). Install: npm install @slack/bolt   Create the slash command /gpu in your Slack app.
import bolt from "@slack/bolt";
import { run, settings } from "./gpu.mjs";

const { Apidly, isLimitError, shownPrice } = await import("@apidly/sdk");
const client = new Apidly({ apiKey: process.env.APIDLY_API_KEY });
const cfg = settings();
const slack = new bolt.App({ token: process.env.SLACK_BOT_TOKEN, appToken: process.env.SLACK_APP_TOKEN, socketMode: true });

slack.command("/gpu", async ({ command, ack, respond }) => {
  await ack(); // Slack wants an answer within three seconds; the result follows
  const [sub, app] = command.text.trim().split(/\s+/);
  await respond(await run(client, sub, app, cfg, { isLimitError, shownPrice }));
});

await slack.start();
