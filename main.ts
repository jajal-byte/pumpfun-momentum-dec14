import { runBot, LAMPORTS_PER_SOL, type OrderInput } from './vendor/makefun-bot.ts';

const PRICE_SCALE = 10n ** 18n;
const LOOKBACK_SLOTS = 20;
const HISTORY_KEEP_SLOTS = 40;
const MIN_RESERVE = 5n * LAMPORTS_PER_SOL;
const TARGET_SIZE = LAMPORTS_PER_SOL / 20n;
const MIN_SIZE = LAMPORTS_PER_SOL / 100n;
const histories = new Map<string, { slot: number; price: bigint }[]>();
const attempted = new Set<string>();
const entrySlots = new Map<string, number>();
const sellSent = new Set<string>();

function recordAndPrune(mint: string, slot: number, price: bigint): void {
  let samples = histories.get(mint);
  if (!samples) {
    samples = [];
    histories.set(mint, samples);
  }
  if (samples.length === 0 || samples[samples.length - 1].slot !== slot) samples.push({ slot, price });
  const cutoff = slot - HISTORY_KEEP_SLOTS;
  let anchor = -1;
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].slot <= slot - LOOKBACK_SLOTS) anchor = i;
  }
  const firstRecent = samples.findIndex(sample => sample.slot >= cutoff);
  const keepFrom = anchor < 0 ? Math.max(0, firstRecent) : firstRecent < 0 ? anchor : Math.min(anchor, firstRecent);
  if (keepFrom > 0) samples.splice(0, keepFrom);
}

function priceOf(curve: { virtual_quote_reserves: bigint; virtual_token_reserves: bigint }): bigint | null {
  if (curve.virtual_token_reserves <= 0n || curve.virtual_quote_reserves <= 0n) return null;
  return curve.virtual_quote_reserves * PRICE_SCALE / curve.virtual_token_reserves;
}

await runBot({
  onBatch(state, batch): OrderInput[] {
    const orders: OrderInput[] = [];
    const cap = state.hello.caps.max_orders_per_batch;
    const heldMints = [...state.positions.keys()].sort();

    // Retry a resolved sell that did not fill if the holding remains open.
    for (const fill of batch.fills) {
      if (fill.side === 'sell' && fill.status !== 'filled' && state.positions.has(fill.mint)) {
        sellSent.delete(fill.mint);
      }
    }

    // A disappeared position confirms its prior sell resolved (or otherwise closed).
    for (const mint of [...sellSent]) {
      if (!state.positions.has(mint)) sellSent.delete(mint);
    }

    // Exits have priority and use stable mint ordering.
    for (const mint of heldMints) {
      if (orders.length >= cap || sellSent.has(mint)) continue;
      const position = state.positions.get(mint)!;
      const curve = state.curves.get(mint);
      const price = curve ? priceOf(curve) : null;
      if (!curve || price === null) continue;
      const value = position.token_amount * price / PRICE_SCALE;
      const cost = position.cost_lamports;
      const entrySlot = entrySlots.get(mint);
      const stale = entrySlot !== undefined && state.slot - entrySlot >= 600;
      if (value >= cost * 125n / 100n || value <= cost * 88n / 100n || stale) {
        orders.push({ side: 'sell', mint, token_amount: position.token_amount, max_slippage_bps: 10_000 });
        sellSent.add(mint);
      }
    }

    // Sample event mints after the SDK has applied this batch's events.
    const eventMints = new Set<string>();
    for (const event of batch.events) {
      if (eventMints.has(event.mint)) continue;
      eventMints.add(event.mint);
      const curve = state.curves.get(event.mint);
      const price = curve ? priceOf(curve) : null;
      if (curve && price !== null) recordAndPrune(event.mint, state.slot, price);
    }

    for (const mint of eventMints) {
      if (orders.length >= cap) break;
      if (attempted.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete || curve.real_quote_reserves < MIN_RESERVE) continue;
      const samples = histories.get(mint);
      const current = priceOf(curve);
      if (!samples || current === null) continue;
      let reference: bigint | null = null;
      for (const sample of samples) {
        if (sample.slot <= state.slot - LOOKBACK_SLOTS) reference = sample.price;
        else break;
      }
      if (reference === null || reference <= 0n) continue;
      if (current * 100n < reference * 108n || current * 100n > reference * 125n) continue;
      const buysThisBatch = orders.filter(order => order.side === 'buy');
      if (state.committedPositionCount() + buysThisBatch.length >= state.hello.caps.max_open_positions) continue;
      const size = state.maxBuyLamports(mint) < TARGET_SIZE ? state.maxBuyLamports(mint) : TARGET_SIZE;
      const reservedThisBatch = buysThisBatch.reduce((total, order) => total + order.quote_lamports + state.txFeeLamports(), 0n);
      if (size < MIN_SIZE || state.freeCashLamports() < reservedThisBatch + size + state.txFeeLamports()) continue;
      orders.push({ side: 'buy', mint, quote_lamports: size, max_slippage_bps: 300 });
      attempted.add(mint);
      entrySlots.set(mint, state.slot);
    }
    return orders;
  },
});
