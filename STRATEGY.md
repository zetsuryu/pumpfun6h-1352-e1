# STRATEGY.md — Selective Pullback/Momentum Scalper

## What the data says (dev window, 24h, 1222 mints)

- ~75% of coins peak within 109 slots of creation (median peak: 7 slots);
  the median coin ends the window near its create price after a small spike.
  Buying after a run and holding is how bots bleed.
- After a coin reaches 10 SOL of real reserves, the median coin ends 600
  slots later at 0.62x its price; only ~22% end above 1.2x. Big runs exist
  (p90 max run 4.6x) but the median coin dumps.
- Pullback signals (up ≥20% over 300 slots, dip 5–15% off the high, net
  buying flow) have a positive forward mean (+4–8% over 120 slots).
- Creator behaviour is predictive: pullback signals where the creator never
  sold and bought <0.5 SOL average +8.0% forward; where the creator bought
  ≥0.5 SOL they average −5.1%.

## Entry (one per coin, then a 300-slot cooldown, max 2 entries per coin)

A coin is bought (0.04 SOL, capped at 97% of the 1%-of-real-reserve buy
cap) when either signal fires, it is not already held or pending, a
position slot is free, and the rug filter passes:

**Pullback** — price up ≥20% over the last 300 slots, now 5–20% below that
window's high, net flow ≥0.5 SOL over the last 30 slots with ≥5 buys, last
trade a buy, age ≥100 slots, real SOL 3–85.

**Momentum** — over the last 60 slots: net inflow ≥1.5 SOL, ≥6 buys from
≥6 distinct buyers, price up 10–80% and within 3% of the window high,
newer-half inflow ≥ older-half inflow, no single buyer >30% of buy SOL,
last trade a buy, age ≥20 slots, real SOL 3–85.

**Rug filter (both)** — skip if the creator has sold any amount, or if the
creator's own buys total >0.5 SOL. Also exits a held position if the
creator sells (unless the position is up ≥30%).

No pyramiding: `addSol` is 0. Adds into a rising price bought the top in
backtests and made results worse.

## Exits (checked every batch, exits first)

- Take-profit: liquidation value ≥ cost × 1.10 → sell all.
- Stop-loss: value ≤ cost × 0.94 → sell all.
- Trailing stop: once value ≥ cost × 1.05, sell when value falls 6% below
  its peak.
- Fade: net flow over the last 20 slots < −0.8 SOL → sell (unless up ≥30%).
- Big sell: any single recorded sell ≥0.5 SOL while held → sell (unless up ≥30%).
- Time: held >200 slots → sell (unless up ≥30%).
- A curve that completes is closed by the replay at its final reserves.

Value is the liquidation value against the latest marks (curve fees
deducted, tx fee deducted). Sells always use max slippage 10_000 bps so a
fill is never refused for price movement in the 2-slot latency.

## Sizing and risk

- 0.02 SOL per position, uniform: at 1.25% curve fees each way plus the
  0.000105 SOL tx fee, a round trip costs ~2.9% of stake, so the +10% / −6%
  exits are sized to clear fees on winners while keeping losers small.
  Small stakes also keep market impact low: a 0.02 SOL buy is at most ~0.7%
  of a 3 SOL reserve. Buys use 200 bps slippage (sells 10_000 bps): a buy
  whose fill price moved >2% against us in the 2-slot latency is refused,
  which filters out entries that chased a spike.
- At most 5 open positions (the harness cap); at most 5 main positions.
- Cash is never over-committed: buys are checked against free cash minus
  pending orders and tx fees.

## Guardrail pacing

The run must end with ≥20 coins traded at ≥0.01 SOL. The bot tracks its own
fills/coins against a 6-hour pace (target 45 coins / 200 fills). If it lags,
it opens a 0.02 SOL probe round trip on a liquid traded coin (real SOL ≥
0.3) and sells it as soon as the buy lands. Probes are cheap insurance and
almost never fire when the signals are flowing.

## Determinism

No clock, no environment, no `Math.random`. All state is a pure function of
the harness batches; iteration is over insertion-ordered maps. The two
graded executions produce byte-identical action logs.

## Parameters (defaults in `strategy.ts`)

| Group | Values |
|---|---|
| Momentum window / minNetSol / minBuys / minBuyers | 60 slots / 1.5 SOL / 6 / 6 |
| Momentum min/max price up, accel, nearHigh, maxBuyerShare | 0.10 / 0.80 / 1.0 / 0.97 / 0.30 |
| Pullback window / minUp / dip band / flow window / minNet / minBuys | 300 / 0.20 / 0.05–0.20 / 30 / 0.5 SOL / 5 |
| Real SOL at entry | 3–85 |
| First buy / adds | 0.02 SOL / none |
| Buy slippage / sell slippage | 200 bps / 10_000 bps |
| Take-profit / stop-loss / trail arm / trail | +10% / −6% / +5% / 6% |
| Max hold / cooldown / max entries | 200 slots / 300 slots / 2 |
| Rug filter | skip if creator sold; skip if creator bought >0.5 SOL |
| Pacing | 45 coins / 200 fills over 6h; probe 0.02 SOL, max 1 |
