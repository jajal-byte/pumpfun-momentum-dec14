# Pump.fun 6H Paper Sprint Bot

![make.fun bounty](https://img.shields.io/badge/make.fun-bounty-blue)
![protocol](https://img.shields.io/badge/protocol-agent--fun%2Freplay%2Fv2-green)
![license](https://img.shields.io/badge/license-MIT-lightgrey)

This deterministic paper bot samples each event mint's virtual SOL quote/token reserve price once per slot, never buys at creation, and uses a 20-slot lookback, entering only when momentum is +8% through +25% inclusive, real quote reserves are at least 5 SOL, the curve is incomplete, the mint has never been attempted, capacity remains, and cash covers the order plus transaction fee. It buys 0.05 SOL capped by the per-mint order limit (skipping caps below 0.01 SOL) at 300 bps slippage; it sells full positions at +25% take profit, -12% stop loss, or after 600 slots, with 10000 bps sell slippage. Exits precede entries, entry attempts and sent sells are tracked, and price history keeps samples from the last 40 slots plus the latest sample at or before the 20-slot reference point.

Run with `node main.ts` on Node 22.18 or newer. The bot speaks `agent-fun/replay/v2` over JSON lines and imports the provided SDK shim from `vendor/makefun-bot.ts`.

Bounty: [Pump.fun 6H Paper Sprint (Dec 14)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-dec-14-0391a3c2)
