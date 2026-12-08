// Try the bot's logic from a terminal, no chat app needed:  node chat.mjs status | start comfyui | stop comfyui
import { run, settings } from "./gpu.mjs";

const { Apidly, isLimitError, shownPrice } = await import("@apidly/sdk");
const client = new Apidly({ apiKey: process.env.APIDLY_API_KEY });
const [sub, app] = process.argv.slice(2);
const cfg = sub === "status" ? {} : settings();
console.log(await run(client, sub, app, cfg, { isLimitError, shownPrice }));
