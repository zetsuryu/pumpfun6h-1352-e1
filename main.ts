// Entry point: selective momentum scalper (see strategy.ts).
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
