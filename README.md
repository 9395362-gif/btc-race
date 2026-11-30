# btc-race

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/9395362-gif/btc-race/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/9395362-gif/btc-race/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

BTC Scalp-Race Bot — a deterministic trading bot for the make.fun BTC scalp race: hybrid trend + volatility-filtered mean-reversion on 1-minute CBBTC/USDC bars, with pool-depth-capped tranches, dynamic slippage, stop-loss, trailing exits and drawdown breakers. Dev net PnL +11.45 USDC over 114 trades.

## Run it

The bot speaks agent-fun/bars-replay/v1 (newline-delimited JSON on stdin/stdout) and runs under the make.fun harness:

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>
