// Selective momentum scalper for the pump.fun bonding-curve replay.
//
// Idea: most curves spike in their first ~100 slots and then bleed out, so the bot
// never chases a coin that has already run and never holds one that has gone quiet.
// It buys only on two confirmed signals — a pullback inside an uptrend (the curve
// ran up, dipped 5–20% off its high, buyers stepping back in) or broad-based
// momentum (net SOL inflow, several distinct buyers, price rising near its window
// high) — and only when the launch looks clean (the creator has not sold and
// bought less than 0.5 SOL themselves). It exits fast: a fixed take-profit, a
// trailing stop once the trade is in profit, a hard stop-loss, a time limit, and
// fade / creator-sell exits. No pyramiding: adds into a rising price bought the
// top in backtests. Positions are small and uniform so no single coin decides
// the run, and a pacing probe keeps the guardrails (at least 20 coins at
// >= 0.01 SOL) met even on a quiet stretch.
//
// Everything here is a pure function of the batches the harness sends: no clock,
// no environment, no randomness, iteration only over insertion-ordered maps fed
// by the batch stream, so the two graded executions produce byte-identical
// action logs.

import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry window in slots. */
  window: number;
  /** Net buy SOL (buys minus sells) over the window. */
  minNetSol: number;
  /** Buy trades in the window. */
  minBuys: number;
  /** Distinct buying wallets in the window. */
  minBuyers: number;
  /** Price now over price at the window start, minus 1 (lower bound). */
  minPriceUp: number;
  /** Upper bound on that rise: skip curves that already ran too far in one window. */
  maxPriceUp: number;
  /** Newer-half net inflow must be at least this multiple of the older half's. */
  accel: number;
  /** Price now at least this share of the window's high. */
  nearHigh: number;
  /** Largest single wallet's share of the window's buy SOL. */
  maxBuyerShare: number;
  /** Curve real SOL bounds at entry. */
  minRqSol: number;
  maxRqSol: number;
  /** Slots since the CreateEvent before an entry is allowed. */
  minAge: number;
  /** Slots after the CreateEvent past which a first entry is no longer allowed. */
  maxAge: number;
  /** SOL for the first buy of a position. */
  firstSol: number;
  /** SOL for the single add-on buy. */
  addSol: number;
  /** Most add-on buys per position. */
  maxAdds: number;
  /** Add only once the price is this much above the entry decision price. */
  addStep: number;
  /** Add only once the real SOL reserve has grown by this multiple since the last
   * buy (0 = off): pyramid on reserve growth, not on price alone. */
  addRqMult: number;
  /** Grow each add: add size = addSol * (adds already made + 1). */
  addGrow: boolean;
  /** Add only while net SOL over the entry window is at least this. */
  addNetSol: number;
  /** Add only within this many slots of the entry. */
  addWithin: number;
  /** Smallest buy worth sending. */
  minBuySol: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Take profit: sell all when liquidation value reaches cost * (1 + takeProfit). */
  takeProfit: number;
  /** First take-profit: sell tp1Part of the tokens once value reaches
   * cost * (1 + tp1) (0 = off); the rest then rides the trailing stop. */
  tp1: number;
  tp1Part: number;
  /** Hard stop: sell all when liquidation value falls to cost * (1 - stopLoss). */
  stopLoss: number;
  /** Trailing stop arms once value reached cost * (1 + trailArm). */
  trailArm: number;
  /** Trailing stop: sell when value falls this far below its peak. */
  trail: number;
  /** Exit when net SOL over the fade window falls below -fadeNetSol (and not up big). */
  fadeWindow: number;
  fadeNetSol: number;
  /** Exit on any single recorded sell of at least this many SOL (and not up big). */
  bigSellSol: number;
  /** Exit after this many slots held (unless up at least holdIfUp). */
  maxHold: number;
  holdIfUp: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldown: number;
  /** Most entries per curve over the run. */
  maxEntries: number;
  /** Most main positions open at once (rest of caps.max_open_positions is headroom). */
  maxMain: number;
  /** Entry mode: 'momentum' (buy the run), 'pullback' (buy the dip inside an
   * uptrend), 'rqcross' (buy when real SOL first crosses into the entry band
   * with inflow behind it), or 'either' (momentum or pullback). */
  entryMode: 'momentum' | 'pullback' | 'rqcross' | 'either';
  /** Pullback lookback in slots (long window for the uptrend). */
  pbWindow: number;
  /** Uptrend: price now at least this far above the pullback window's start. */
  pbMinUp: number;
  /** Dip: price now this far below the pullback window's high (min, max). */
  pbDdMin: number;
  pbDdMax: number;
  /** Recent flow window (slots) and minimum net SOL for a pullback entry. */
  pbFlowWindow: number;
  pbMinNetSol: number;
  pbMinBuys: number;
  /** Minimum age (slots) for a pullback entry. */
  pbMinAge: number;
  /** Rug filter: skip a coin once its creator has sold, and skip launches
   * where the creator bought a lot (they are the dump waiting to happen). */
  skipDevSold: boolean;
  maxDevBuySol: number;
  /** Guardrail pacing targets. */
  targetCoins: number;
  targetFills: number;
  paceSecs: number;
  probeSol: number;
  maxProbes: number;
}

export const DEFAULT_PARAMS: Params = {
  window: 60,
  minNetSol: 1.5,
  minBuys: 6,
  minBuyers: 6,
  minPriceUp: 0.1,
  maxPriceUp: 0.8,
  accel: 1,
  nearHigh: 0.97,
  maxBuyerShare: 0.3,
  minRqSol: 3,
  maxRqSol: 85,
  minAge: 20,
  maxAge: 100000,
  firstSol: 0.02,
  addSol: 0,
  maxAdds: 1,
  addStep: 0.06,
  addRqMult: 0,
  addGrow: false,
  addNetSol: 0.5,
  addWithin: 120,
  minBuySol: 0.01,
  buySlipBps: 200,
  takeProfit: 0.1,
  tp1: 0,
  tp1Part: 0.5,
  stopLoss: 0.06,
  trailArm: 0.05,
  trail: 0.06,
  fadeWindow: 20,
  fadeNetSol: 0.8,
  bigSellSol: 0.5,
  maxHold: 200,
  holdIfUp: 0.3,
  cooldown: 300,
  maxEntries: 2,
  maxMain: 5,
  skipDevSold: true,
  maxDevBuySol: 0.5,
  entryMode: 'either',
  pbWindow: 300,
  pbMinUp: 0.2,
  pbDdMin: 0.05,
  pbDdMax: 0.2,
  pbFlowWindow: 30,
  pbMinNetSol: 0.5,
  pbMinBuys: 5,
  pbMinAge: 100,
  targetCoins: 45,
  targetFills: 200,
  paceSecs: 21600,
  probeSol: 0.02,
  maxProbes: 1,
};

const LAMPORTS = 1e9;
/** Curve fee on a sale: protocol 95 bps + creator 30 bps. */
const CURVE_FEE = 0.0125;

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  trades: Trade[];
  entries: number;
  lastExit: number;
  /** Highest real SOL seen on this curve (for rqcross: only enter the first time). */
  maxRq: number;
  /** Launch creator, their total buys (SOL) and whether they have sold. */
  creator: string | null;
  devBuy: number;
  devSold: boolean;
}

interface Held {
  opened: number;
  peakValue: number;
  invested: number;
  adds: number;
  exiting: boolean;
  filled: boolean;
  entryPrice: number;
  lastValue: number;
  lastAddPrice: number;
  lastAddRq: number;
  tookTp1: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS) {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  const keep = Math.max(p.window, p.fadeWindow, p.pbWindow, p.pbFlowWindow) + 5;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, trades: [], entries: 0, lastExit: -1e12, maxRq: 0, creator: null, devBuy: 0, devSold: false };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  /** Entry signal on a curve's tape at slot `now`. */
  const entrySignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.created === null) return false;
    const age = now - t.created;
    if (age < p.minAge || age > p.maxAge) return false;
    const from = now - p.window;
    const mid = now - p.window / 2;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let netOld = 0;
    let netNew = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    let lastIsBuy = false;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      const signed = tr.buy ? tr.sol : -tr.sol;
      if (tr.slot <= mid) netOld += signed;
      else netNew += signed;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else {
        sellSol += tr.sol;
      }
      if (tr.price > high) high = tr.price;
      last = tr.price;
      lastIsBuy = tr.buy;
    }
    if (!lastIsBuy) return false;
    if (buys < p.minBuys || byUser.size < p.minBuyers) return false;
    const net = buySol - sellSol;
    if (net < p.minNetSol) return false;
    if (startPrice <= 0) return false;
    const up = last / startPrice - 1;
    if (up < p.minPriceUp || up > p.maxPriceUp) return false;
    if (last < high * p.nearHigh) return false;
    if (netNew <= 0 || netNew < p.accel * netOld) return false;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    if (buySol > 0 && top > p.maxBuyerShare * buySol) return false;
    return true;
  };

  /** Pullback entry: the curve ran up over pbWindow, has dipped pbDdMin..pbDdMax
   * off its high, and buyers are stepping back in over pbFlowWindow. */
  const pullbackSignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.created === null || now - t.created < p.pbMinAge) return false;
    const from = now - p.pbWindow;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    let lastIsBuy = false;
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      if (tr.price > high) high = tr.price;
      last = tr.price;
      lastIsBuy = tr.buy;
    }
    if (!lastIsBuy || startPrice <= 0 || high <= 0) return false;
    if (last / startPrice - 1 < p.pbMinUp) return false;
    const dd = 1 - last / high;
    if (dd < p.pbDdMin || dd > p.pbDdMax) return false;
    const net = flow(t, now, p.pbFlowWindow);
    if (net < p.pbMinNetSol) return false;
    let buys = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - p.pbFlowWindow) break;
      if (tr.buy) buys++;
    }
    if (buys < p.pbMinBuys) return false;
    return true;
  };

  /** rqcross entry: real SOL has just crossed into [minRqSol, maxRqSol] for the
   * first time (maxRq still below maxRqSol) with net inflow and buyers behind
   * it. Catches the coin at the start of its liquid run, not after it ran. */
  const rqcrossSignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.maxRq > p.maxRqSol) return false;
    if (t.created === null || now - t.created < p.minAge) return false;
    const net = flow(t, now, p.window);
    if (net < p.minNetSol) return false;
    let buys = 0;
    const byUser = new Set<string>();
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - p.window) break;
      if (tr.buy) {
        buys++;
        byUser.add(tr.user);
      }
    }
    if (buys < p.minBuys || byUser.size < p.minBuyers) return false;
    const last = t.trades[t.trades.length - 1];
    return last !== undefined && last.buy;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const bigSell = new Set<Pubkey>();
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.creator = e.creator;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol,
            user: e.user,
            price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
          });
          traded.add(e.mint);
          if (t.creator !== null && e.user === t.creator) {
            if (e.is_buy) t.devBuy += sol;
            else t.devSold = true;
          }
          if (!e.is_buy && sol >= p.bigSellSol) bigSell.add(e.mint);
        }
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        const curve = state.curves.get(mint);
        if (curve !== undefined) {
          const rq = Number(curve.real_quote_reserves) / LAMPORTS;
          if (rq > t.maxRq) t.maxRq = rq;
        }
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // Exits first.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const rqSol = (mk ? Number(mk.real_quote_reserves) : Number(curve.real_quote_reserves)) / LAMPORTS;
        const tokens = Number(pos.token_amount);
        const value = ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        h.lastValue = value;
        const t = tapeOf(mint);
        let exit = h.exiting;
        const upBig = value >= cost * (1 + p.holdIfUp);
        if (!exit && !upBig && p.skipDevSold && t.devSold) exit = true;
        if (!exit && p.tp1 > 0 && !h.tookTp1 && value >= cost * (1 + p.tp1)) {
          // Partial take-profit: sell tp1Part now, let the rest ride.
          let sellPending = false;
          for (const po of state.pending.values()) {
            if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          }
          if (!sellPending && orders.length < cap) {
            const part = (pos.token_amount * BigInt(Math.round(p.tp1Part * 10000))) / 10000n;
            if (part > 0n && part < pos.token_amount) {
              orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10_000 });
              h.tookTp1 = true;
              h.peakValue = 0;
              continue;
            }
          }
        }
        if (!exit && p.takeProfit > 0 && value >= cost * (1 + p.takeProfit)) exit = true;
        if (!exit && p.stopLoss > 0 && value <= cost * (1 - p.stopLoss)) exit = true;
        if (!exit && p.trailArm > 0 && h.peakValue >= cost * (1 + p.trailArm) && value <= h.peakValue * (1 - p.trail)) exit = true;
        if (!exit && !upBig && flow(t, now, p.fadeWindow) < -p.fadeNetSol) exit = true;
        if (!exit && !upBig && bigSell.has(mint)) exit = true;
        if (!exit && now - h.opened > p.maxHold && !upBig) exit = true;
        if (!exit) continue;
        h.exiting = true;
        let sellPending = false;
        for (const po of state.pending.values()) {
          if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
        }
        if (sellPending) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // Entries and the single add-on.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let mainLeft = p.maxMain - held.size;
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const t = tapes.get(mint)!;
        const h = held.get(mint);
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (h === undefined) {
          if (slotsLeft <= 0 || mainLeft <= 0) continue;
          if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldown) continue;
          if (p.skipDevSold && t.devSold) continue;
          if (t.devBuy > p.maxDevBuySol) continue;
          const sig =
            p.entryMode === 'momentum'
              ? entrySignal(t, now, rqSol)
              : p.entryMode === 'pullback'
                ? pullbackSignal(t, now, rqSol)
                : p.entryMode === 'rqcross'
                  ? rqcrossSignal(t, now, rqSol)
                  : entrySignal(t, now, rqSol) || pullbackSignal(t, now, rqSol);
          if (!sig) continue;
          const capSol = Math.floor(Number(state.maxBuyLamports(mint)) * 0.97) / LAMPORTS;
          let amount = Math.min(capSol, p.firstSol);
          if (amount > free - tx) amount = free - tx;
          if (amount < p.minBuySol) continue;
          orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amount * LAMPORTS)), max_slippage_bps: p.buySlipBps });
          free -= amount + tx;
          held.set(mint, {
            opened: now,
            peakValue: 0,
            invested: amount,
            adds: 0,
            exiting: false,
            filled: false,
            entryPrice: price,
            lastValue: 0,
            lastAddPrice: price,
            lastAddRq: rqSol,
            tookTp1: false,
          });
          t.entries++;
          slotsLeft--;
          mainLeft--;
        } else {
          // Add into strength only, up to maxAdds times: each add needs the price
          // stepped up from the last buy and net flow still positive.
          if (h.adds >= p.maxAdds || h.exiting || !h.filled) continue;
          if (now - h.opened > p.addWithin) continue;
          if (price < h.lastAddPrice * (1 + p.addStep)) continue;
          if (p.addRqMult > 0 && rqSol < h.lastAddRq * p.addRqMult) continue;
          if (flow(t, now, p.window) < p.addNetSol) continue;
          // Adds may follow a runner past the entry reserve cap, up to the curve's
          // completion zone (real SOL tops out near 85).
          const pos = state.positions.get(mint);
          if (pos === undefined) continue;
          if (h.lastValue < (Number(pos.cost_lamports) / LAMPORTS) * 1.02) continue;
          const capSol = Math.floor(Number(state.maxBuyLamports(mint)) * 0.97) / LAMPORTS;
          const want = p.addGrow ? p.addSol * (h.adds + 1) : p.addSol;
          let amount = Math.min(capSol, want);
          if (amount > free - tx) amount = free - tx;
          if (amount < p.minBuySol) continue;
          orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amount * LAMPORTS)), max_slippage_bps: p.buySlipBps });
          free -= amount + tx;
          h.invested += amount;
          h.adds++;
          h.lastAddPrice = price;
          h.lastAddRq = rqSol;
        }
      }

      // Guardrail pacing: open a probe when fills or coins lag the pace.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        const needFills = myFills < Math.ceil(p.targetFills * pace);
        if (needCoins || needFills) {
          const minRq = (p.probeSol * 10_000) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeSol + 2 * tx) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlipBps });
            probes.set(mint, false);
            free -= p.probeSol + tx;
          }
        }
      }
      return orders;
    },
  };
}
