# Pump.fun 6H Paper Bot — Selective Pullback/Momentum Scalper

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/zetsuryu/pumpfun6h-1352-e1/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/zetsuryu/pumpfun6h-1352-e1/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

A deterministic paper-trading bot for the [Pump.fun 6H Paper Bot Sprint](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
bounty on make.fun. It trades 10 SOL of paper money on a live 6-hour replay
of pump.fun bonding-curve events (`pumpfun-replay/v2`, template
`pumpfun-forward-6h`), scored by net PnL.

## Strategy in one paragraph

Most pump.fun curves spike in their first minutes and then bleed out, so the
bot never chases a coin that has already run and never holds one that has
gone quiet. It buys only on two confirmed signals — a pullback inside an
uptrend (price ran up, dipped 5–20% off its high, buyers stepping back in)
or broad-based momentum (net SOL inflow, several distinct buyers, price
rising near its window high) — and only when the launch looks clean: the
creator has not sold and bought less than 0.5 SOL themselves. Positions are
small and uniform (0.02 SOL), exits are fast (take-profit +10%, stop-loss
−6%, trailing stop once in profit, 200-slot time limit, fade and
creator-sell exits), so no single coin decides the run. Buys use tight
200 bps slippage, which rejects fills whose price ran away in the 2-slot
latency — buying into a spike is how bots buy the top. A pacing probe keeps
the guardrails met (≥20 coins at ≥0.01 SOL) even on a quiet stretch.

## Files

- `main.ts` — entry point, runs the strategy through the SDK shim.
- `strategy.ts` — the whole strategy (entry signals, exits, sizing, pacing).
- `vendor/makefun-bot.ts` — byte-identical copy of the kit's SDK shim.
- `STRATEGY.md` — entry/exit rules and parameters in detail.

## Run

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

The bot is deterministic by construction: no clock, no environment, no
randomness — every decision is a pure function of the batches the harness
sends, so the two graded executions produce byte-identical action logs.

## License

MIT — see `LICENSE`.
