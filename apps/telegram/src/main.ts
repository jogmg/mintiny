import { loadEnv } from '@mintiny/config';
import { Bot } from 'grammy';

const env = loadEnv();

async function start(): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN) {
    console.warn('[telegram] TELEGRAM_BOT_TOKEN is not set; bot idling (long polling is ready).');
    setInterval(() => undefined, 1 << 30);
    return;
  }

  const bot = new Bot(env.TELEGRAM_BOT_TOKEN);

  bot.command('start', async (ctx) => {
    await ctx.reply(
      'Mintiny is online. Send a collection link or use /ping. Private keys and seed phrases are never accepted in chat.',
    );
  });

  bot.command('ping', async (ctx) => {
    await ctx.reply(`Pong. Scheduling mode: ${env.SCHEDULER_HOST_MODE}.`);
  });

  bot.catch((error) => {
    console.error('[telegram] update failed', error);
  });

  // Long polling must not coexist with a registered webhook.
  await bot.api.deleteWebhook({ drop_pending_updates: false }).catch(() => undefined);

  await bot.start({
    onStart: (info) => {
      console.log(`[telegram] long polling as @${info.username}`);
    },
  });
}

start().catch((error: unknown) => {
  console.error('[telegram] failed to start', error);
  process.exit(1);
});
