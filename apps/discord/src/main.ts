import { loadEnv } from '@mintiny/config';
import { Client, GatewayIntentBits } from 'discord.js';

const env = loadEnv();

const pingCommand = {
  name: 'ping',
  description: 'Check that Mintiny is online',
};

async function start(): Promise<void> {
  if (!env.DISCORD_TOKEN) {
    console.warn('[discord] DISCORD_TOKEN is not set; bot idling (gateway mode is ready).');
    setInterval(() => undefined, 1 << 30);
    return;
  }

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  client.once('ready', async (readyClient) => {
    console.log(`[discord] logged in as ${readyClient.user.tag}`);

    try {
      if (env.DISCORD_GUILD_ID) {
        await readyClient.application.commands.set([pingCommand], env.DISCORD_GUILD_ID);
        console.log(`[discord] registered commands in guild ${env.DISCORD_GUILD_ID}`);
      } else {
        await readyClient.application.commands.set([pingCommand]);
        console.log('[discord] registered global commands');
      }
    } catch (error) {
      console.error('[discord] command registration failed', error);
    }
  });

  client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName !== 'ping') return;

    await interaction.reply({
      content: `Pong. Scheduling mode: ${env.SCHEDULER_HOST_MODE}.`,
      ephemeral: true,
    });
  });

  await client.login(env.DISCORD_TOKEN);
}

start().catch((error: unknown) => {
  console.error('[discord] failed to start', error);
  process.exit(1);
});
