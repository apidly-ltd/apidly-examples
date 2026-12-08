// Discord front end. Install: npm install discord.js   Register the command once: node --env-file=.env discord.mjs register
import { APPS, run, settings } from "./gpu.mjs";
import { Client, Events, GatewayIntentBits, REST, Routes, SlashCommandBuilder } from "discord.js";

const app = (o) =>
  o.setName("app").setDescription("What to run").setRequired(true).addChoices(
    ...Object.entries(APPS).map(([value, { name }]) => ({ name, value })),
  );
const command = new SlashCommandBuilder()
  .setName("gpu")
  .setDescription("Start and stop the team's GPU")
  .addSubcommand((s) => s.setName("start").setDescription("Start a server").addStringOption(app))
  .addSubcommand((s) => s.setName("stop").setDescription("Stop a server").addStringOption(app))
  .addSubcommand((s) => s.setName("status").setDescription("What is running"));

if (process.argv[2] === "register") {
  const rest = new REST().setToken(process.env.DISCORD_TOKEN);
  await rest.put(Routes.applicationGuildCommands(process.env.DISCORD_APP_ID, process.env.DISCORD_GUILD_ID), {
    body: [command.toJSON()],
  });
  console.log("registered");
  process.exit(0);
}

const { Apidly, isLimitError, shownPrice } = await import("@apidly/sdk");
const client = new Apidly({ apiKey: process.env.APIDLY_API_KEY });
const cfg = settings();
const discord = new Client({ intents: [GatewayIntentBits.Guilds] });

discord.on(Events.InteractionCreate, async (i) => {
  if (!i.isChatInputCommand() || i.commandName !== "gpu") return;
  if (!i.member.roles.cache.has(process.env.DISCORD_ROLE_ID)) {
    await i.reply("You are not allowed to use this command.");
    return;
  }
  await i.deferReply(); // Discord allows three seconds for an answer
  await i.editReply(await run(client, i.options.getSubcommand(), i.options.getString("app"), cfg, { isLimitError, shownPrice }));
});

await discord.login(process.env.DISCORD_TOKEN);
