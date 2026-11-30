import { runBars } from './vendor/makefun-bars.ts';
import type { Bar, BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

// Hybrid Trend-Following + Volatility-Filtered Mean-Reversion Strategy
// with constant-product pool-depth-aware tranche execution and layered risk controls.
interface StrategyConfig {
  readonly emaFastPeriod: number;
  readonly emaMidPeriod: number;
  readonly emaSlowPeriod: number;
  readonly rsiPeriod: number;
  readonly bbPeriod: number;
  readonly atrPeriod: number;
  readonly adxPeriod: number;
  readonly minWarmupBars: number;

  // Signal thresholds (in bps or indicator units)
  readonly fmEnterBps: number;
  readonly msEnterBps: number;
  readonly fmStrongBps: number;
  readonly minRevRet20Bps: number;
  readonly pullbackMaxRsi: number;
  readonly pullbackMaxZ: number;
  readonly maxFreshEntryZ: number;
  readonly maxScaleAddZ: number;
  readonly fmExitBps: number;
  readonly crashExit10Bps: number;
  readonly minHoldBars: number;

  // Calm mean-reversion parameters
  readonly mrTargetWeight: number;
  readonly mrMaxAtrBps: number;
  readonly mrMaxMacroNegBps: number;
  readonly mrMaxDrop20Bps: number;
  readonly mrEnterZ: number;
  readonly mrMinDipBps: number;
  readonly mrExitZ: number;
  readonly mrMinTpBps: number;
  readonly mrTpBps: number;
  readonly mrMaxHoldBars: number;

  // Partial profit trim on overbought extensions
  readonly trimZ: number;
  readonly trimRsi: number;
  readonly trimMinPnlBps: number;
  readonly trimFloorWeight: number;
  readonly trimCooldownBars: number;

  // Impact-aware tranche execution
  readonly targetImpactBps: number;
  readonly minTrancheUsdc: number;
  readonly maxTrancheUsdc: number;
  readonly maxSlippageBps: number;

  // Risk management
  readonly stopLossBps: number;
  readonly stopLossAtrMult: number;
  readonly trailingActivateBps: number;
  readonly trailingDrawdownBps: number;
  readonly trailingAtrMult: number;
  readonly softMaxDdPct: number;
  readonly hardMaxDdPct: number;
  readonly stopCooldownBars: number;
  readonly exitCooldownBars: number;
  readonly trailCooldownBars: number;
}

const CONFIG: StrategyConfig = {
  emaFastPeriod: 11,
  emaMidPeriod: 33,
  emaSlowPeriod: 85,
  rsiPeriod: 14,
  bbPeriod: 25,
  atrPeriod: 14,
  adxPeriod: 14,
  minWarmupBars: 16,

  fmEnterBps: 3.0,
  msEnterBps: 2.0,
  fmStrongBps: 5.0,
  minRevRet20Bps: 20.0,
  pullbackMaxRsi: 48,
  pullbackMaxZ: 0.2,
  maxFreshEntryZ: 1.4,
  maxScaleAddZ: 1.8,
  fmExitBps: 6.5,
  crashExit10Bps: 25.0,
  minHoldBars: 6,

  mrTargetWeight: 0.50,
  mrMaxAtrBps: 5.0,
  mrMaxMacroNegBps: 12.0,
  mrMaxDrop20Bps: 22.0,
  mrEnterZ: 1.5,
  mrMinDipBps: 12.0,
  mrExitZ: 0.8,
  mrMinTpBps: 16.0,
  mrTpBps: 32.0,
  mrMaxHoldBars: 50,

  trimZ: 2.2,
  trimRsi: 72,
  trimMinPnlBps: 45.0,
  trimFloorWeight: 0.50,
  trimCooldownBars: 15,

  targetImpactBps: 1.65,
  minTrancheUsdc: 102,
  maxTrancheUsdc: 106,
  maxSlippageBps: 200,

  stopLossBps: 55.0,
  stopLossAtrMult: 4.5,
  trailingActivateBps: 100.0,
  trailingDrawdownBps: 55.0,
  trailingAtrMult: 3.5,
  softMaxDdPct: 0.04,
  hardMaxDdPct: 0.12,
  stopCooldownBars: 8,
  exitCooldownBars: 5,
  trailCooldownBars: 6,
};

interface IndicatorSnapshot {
  readonly close: number;
  readonly prevClose: number;
  readonly high: number;
  readonly low: number;
  readonly depthUsdc: number;
  readonly spreadFmBps: number;
  readonly spreadMsBps: number;
  readonly slopeFastBps: number;
  readonly rsi: number;
  readonly prevRsi: number;
  readonly bbZ: number;
  readonly devMeanBps: number;
  readonly atrBps: number;
  readonly adx: number;
  readonly plusDi: number;
  readonly minusDi: number;
  readonly ret3Bps: number;
  readonly ret10Bps: number;
  readonly ret20Bps: number;
  readonly barCount: number;
}

type EntryMode = 'none' | 'trend' | 'meanrev';

interface BotRuntime {
  symbol: string;
  priceScale: number;
  qtyScale: number;
  quoteScale: number;
  minNotional: bigint;

  barCount: number;
  closes: number[];
  highs: number[];
  lows: number[];
  emaFast: number;
  emaMid: number;
  emaSlow: number;
  prevEmaFast: number;

  rsiAvgGain: number;
  rsiAvgLoss: number;
  rsi: number;
  prevRsi: number;

  atr: number;
  smoothPlusDm: number;
  smoothMinusDm: number;
  smoothTr: number;
  adx: number;
  plusDi: number;
  minusDi: number;
  dxSum: number;
  dxCount: number;

  peakEquity: number;
  entryMode: EntryMode;
  entryBarSeq: number;
  posPeakPrice: number;
  cooldownUntilSeq: number;
  trimCooldownUntilSeq: number;
  unwinding: boolean;
  trailingOut: boolean;
}

function createRuntime(): BotRuntime {
  return {
    symbol: 'CBBTC',
    priceScale: 5,
    qtyScale: 8,
    quoteScale: 6,
    minNotional: 100_000_000n,

    barCount: 0,
    closes: [],
    highs: [],
    lows: [],
    emaFast: 0,
    emaMid: 0,
    emaSlow: 0,
    prevEmaFast: 0,

    rsiAvgGain: 0,
    rsiAvgLoss: 0,
    rsi: 50,
    prevRsi: 50,

    atr: 0,
    smoothPlusDm: 0,
    smoothMinusDm: 0,
    smoothTr: 0,
    adx: 0,
    plusDi: 0,
    minusDi: 0,
    dxSum: 0,
    dxCount: 0,

    peakEquity: 1000,
    entryMode: 'none',
    entryBarSeq: -1,
    posPeakPrice: 0,
    cooldownUntilSeq: -1,
    trimCooldownUntilSeq: -1,
    unwinding: false,
    trailingOut: false,
  };
}

function updateIndicators(rt: BotRuntime, bar: Bar): IndicatorSnapshot {
  const priceDiv = 10 ** rt.priceScale;
  const close = Number(bar.c) / priceDiv;
  const high = Number(bar.h) / priceDiv;
  const low = Number(bar.l) / priceDiv;
  const depthUsdc = bar.c_depth.length > 0 ? Number(bar.c_depth[0]) / 1e6 : 500_000;

  const prevClose = rt.barCount > 0 ? rt.closes[rt.closes.length - 1]! : close;
  const prevHigh = rt.barCount > 0 ? rt.highs[rt.highs.length - 1]! : high;
  const prevLow = rt.barCount > 0 ? rt.lows[rt.lows.length - 1]! : low;

  rt.barCount += 1;
  rt.closes.push(close);
  rt.highs.push(high);
  rt.lows.push(low);
  if (rt.closes.length > 120) {
    rt.closes.shift();
    rt.highs.shift();
    rt.lows.shift();
  }

  // Multi-horizon EMAs
  if (rt.barCount === 1) {
    rt.emaFast = close;
    rt.emaMid = close;
    rt.emaSlow = close;
    rt.prevEmaFast = close;
  } else {
    rt.prevEmaFast = rt.emaFast;
    const kf = 2 / (CONFIG.emaFastPeriod + 1);
    const km = 2 / (CONFIG.emaMidPeriod + 1);
    const ks = 2 / (CONFIG.emaSlowPeriod + 1);
    rt.emaFast += kf * (close - rt.emaFast);
    rt.emaMid += km * (close - rt.emaMid);
    rt.emaSlow += ks * (close - rt.emaSlow);
  }

  // Wilder RSI
  rt.prevRsi = rt.rsi;
  if (rt.barCount > 1) {
    const diff = close - prevClose;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    const p = CONFIG.rsiPeriod;
    if (rt.barCount <= p + 1) {
      rt.rsiAvgGain += gain / p;
      rt.rsiAvgLoss += loss / p;
      if (rt.barCount === p + 1) {
        rt.rsi = rt.rsiAvgLoss === 0 ? 100 : 100 - 100 / (1 + rt.rsiAvgGain / rt.rsiAvgLoss);
      }
    } else {
      rt.rsiAvgGain = (rt.rsiAvgGain * (p - 1) + gain) / p;
      rt.rsiAvgLoss = (rt.rsiAvgLoss * (p - 1) + loss) / p;
      rt.rsi = rt.rsiAvgLoss === 0 ? 100 : 100 - 100 / (1 + rt.rsiAvgGain / rt.rsiAvgLoss);
    }
  }

  // Wilder ATR & ADX
  if (rt.barCount > 1) {
    const tr = Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
    const upMove = high - prevHigh;
    const downMove = prevLow - low;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const p = CONFIG.adxPeriod;

    if (rt.barCount <= p + 1) {
      rt.smoothTr += tr;
      rt.smoothPlusDm += plusDm;
      rt.smoothMinusDm += minusDm;
      if (rt.barCount === p + 1) {
        rt.atr = rt.smoothTr / p;
      }
    } else {
      rt.smoothTr = rt.smoothTr - rt.smoothTr / p + tr;
      rt.smoothPlusDm = rt.smoothPlusDm - rt.smoothPlusDm / p + plusDm;
      rt.smoothMinusDm = rt.smoothMinusDm - rt.smoothMinusDm / p + minusDm;
      rt.atr = (rt.atr * (CONFIG.atrPeriod - 1) + tr) / CONFIG.atrPeriod;
    }

    if (rt.barCount >= p + 1 && rt.smoothTr > 1e-12) {
      rt.plusDi = (100 * rt.smoothPlusDm) / rt.smoothTr;
      rt.minusDi = (100 * rt.smoothMinusDm) / rt.smoothTr;
      const diSum = rt.plusDi + rt.minusDi;
      const dx = diSum > 1e-12 ? (100 * Math.abs(rt.plusDi - rt.minusDi)) / diSum : 0;
      if (rt.dxCount < p) {
        rt.dxSum += dx;
        rt.dxCount += 1;
        if (rt.dxCount === p) rt.adx = rt.dxSum / p;
      } else {
        rt.adx = (rt.adx * (p - 1) + dx) / p;
      }
    }
  }

  // Rolling Bollinger Bands
  const bbLen = Math.min(CONFIG.bbPeriod, rt.closes.length);
  let sum = 0;
  for (let i = rt.closes.length - bbLen; i < rt.closes.length; i++) {
    sum += rt.closes[i]!;
  }
  const bbMid = sum / bbLen;
  let variance = 0;
  for (let i = rt.closes.length - bbLen; i < rt.closes.length; i++) {
    const d = rt.closes[i]! - bbMid;
    variance += d * d;
  }
  const bbStd = Math.sqrt(variance / bbLen);
  const bbZ = bbStd > close * 1e-6 ? (close - bbMid) / bbStd : 0;
  const devMeanBps = bbMid > 0 ? ((close - bbMid) / bbMid) * 10000 : 0;

  const retAt = (lag: number): number => {
    if (rt.closes.length <= lag) return 0;
    const base = rt.closes[rt.closes.length - 1 - lag]!;
    return base > 0 ? ((close - base) / base) * 10000 : 0;
  };

  const spreadFmBps = rt.emaMid > 0 ? ((rt.emaFast - rt.emaMid) / rt.emaMid) * 10000 : 0;
  const spreadMsBps = rt.emaSlow > 0 ? ((rt.emaMid - rt.emaSlow) / rt.emaSlow) * 10000 : 0;
  const slopeFastBps = rt.prevEmaFast > 0 ? ((rt.emaFast - rt.prevEmaFast) / rt.prevEmaFast) * 10000 : 0;
  const atrBps = close > 0 ? (rt.atr / close) * 10000 : 0;

  return {
    close,
    prevClose,
    high,
    low,
    depthUsdc,
    spreadFmBps,
    spreadMsBps,
    slopeFastBps,
    rsi: rt.rsi,
    prevRsi: rt.prevRsi,
    bbZ,
    devMeanBps,
    atrBps,
    adx: rt.adx,
    plusDi: rt.plusDi,
    minusDi: rt.minusDi,
    ret3Bps: retAt(3),
    ret10Bps: retAt(10),
    ret20Bps: retAt(20),
    barCount: rt.barCount,
  };
}

function computeTrancheUsdc(depthUsdc: number, minNotionalUsdc: number): number {
  const depthCapped = (CONFIG.targetImpactBps / 10000) * depthUsdc;
  const floorUsdc = Math.max(minNotionalUsdc + 2, CONFIG.minTrancheUsdc);
  return Math.max(floorUsdc, Math.min(CONFIG.maxTrancheUsdc, depthCapped));
}

function computeSlippageCap(state: BarsState, symbol: string, amountUnits: bigint): number {
  const estImpact = Number(state.impactBps(symbol, amountUnits) ?? 10n);
  const raw = CONFIG.maxSlippageBps + estImpact;
  return Math.max(150, Math.min(300, Math.round(raw)));
}

function makeBuyOrder(
  state: BarsState,
  rt: BotRuntime,
  desiredQuoteUnits: bigint,
): OrderInput | null {
  const room = state.weightRoom(rt.symbol);
  let spend = desiredQuoteUnits;
  if (spend > state.cash) spend = state.cash;
  if (spend > room) spend = room;
  // Avoid leaving unspendable cash dust under minNotional when scaling to full weight
  const remCash = state.cash - spend;
  if (remCash > 0n && remCash < rt.minNotional + 1_500_000n && state.cash <= room) {
    spend = state.cash;
  }
  if (spend < rt.minNotional) return null;
  return {
    side: 'buy',
    symbol: rt.symbol,
    notional_quote_units: spend,
    max_slippage_bps: computeSlippageCap(state, rt.symbol, spend),
  };
}

function makeSellOrder(
  state: BarsState,
  rt: BotRuntime,
  desiredQuoteUnits: bigint,
  sellAll: boolean,
): OrderInput | null {
  const pos = state.positions.get(rt.symbol);
  if (!pos || pos.qty <= 0n) return null;
  const posVal = state.value(rt.symbol, pos.qty);
  if (sellAll) {
    return {
      side: 'sell',
      symbol: rt.symbol,
      qty: pos.qty,
      max_slippage_bps: computeSlippageCap(state, rt.symbol, posVal),
    };
  }
  if (posVal <= 0n) return null;
  const safeMin = (rt.minNotional * 102n) / 100n;
  if (posVal - desiredQuoteUnits < safeMin || desiredQuoteUnits >= posVal) {
    return {
      side: 'sell',
      symbol: rt.symbol,
      qty: pos.qty,
      max_slippage_bps: computeSlippageCap(state, rt.symbol, posVal),
    };
  }
  const targetVal = desiredQuoteUnits < safeMin ? safeMin : desiredQuoteUnits;
  const qty = (pos.qty * targetVal) / posVal;
  if (qty <= 0n) return null;
  if (qty >= pos.qty) {
    return {
      side: 'sell',
      symbol: rt.symbol,
      qty: pos.qty,
      max_slippage_bps: computeSlippageCap(state, rt.symbol, posVal),
    };
  }
  return {
    side: 'sell',
    symbol: rt.symbol,
    qty,
    max_slippage_bps: computeSlippageCap(state, rt.symbol, targetVal),
  };
}

const rt = createRuntime();

await runBars({
  onHello(state: BarsState): void {
    const sym = state.hello.symbols[0];
    if (sym) {
      rt.symbol = sym.symbol;
      rt.priceScale = sym.price_scale;
      rt.qtyScale = sym.qty_scale;
    }
    rt.quoteScale = state.hello.capital.quote_scale;
    rt.minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    rt.peakEquity = Number(state.equity) / 10 ** rt.quoteScale;
  },

  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    const bar = batch.bars.find((b) => b.symbol === rt.symbol);
    if (!bar) return [];

    const ind = updateIndicators(rt, bar);

    const quoteDiv = 10 ** rt.quoteScale;
    const equityUsdc = Number(state.equity) / quoteDiv;
    if (equityUsdc > rt.peakEquity) rt.peakEquity = equityUsdc;
    const drawdownPct = rt.peakEquity > 0 ? (rt.peakEquity - equityUsdc) / rt.peakEquity : 0;

    const pos = state.positions.get(rt.symbol);
    const hasPos = pos !== undefined && pos.qty > 0n;
    const posValBig = hasPos ? state.value(rt.symbol, pos.qty) : 0n;
    const posValUsdc = Number(posValBig) / quoteDiv;
    const posWeight = equityUsdc > 0 ? posValUsdc / equityUsdc : 0;

    if (!hasPos) {
      rt.entryMode = 'none';
      rt.entryBarSeq = -1;
      rt.posPeakPrice = 0;
      rt.unwinding = false;
      rt.trailingOut = false;
    } else {
      if (rt.entryBarSeq < 0) rt.entryBarSeq = batch.seq;
      if (ind.high > rt.posPeakPrice) rt.posPeakPrice = ind.high;
      if (ind.close > rt.posPeakPrice) rt.posPeakPrice = ind.close;
    }

    if (state.warmingUp || ind.barCount < CONFIG.minWarmupBars) {
      return [];
    }

    // 0. Hard Max-Drawdown Circuit Breaker
    if (drawdownPct >= CONFIG.hardMaxDdPct) {
      if (hasPos) {
        const sell = makeSellOrder(state, rt, posValBig, true);
        return sell ? [sell] : [];
      }
      return [];
    }

    const riskScale = drawdownPct >= CONFIG.softMaxDdPct ? 0.5 : 1.0;
    const minNotionalUsdc = Number(rt.minNotional) / quoteDiv;
    const trancheUsdc = computeTrancheUsdc(ind.depthUsdc, minNotionalUsdc);
    const trancheUnits = BigInt(Math.round(trancheUsdc * quoteDiv));

    let pnlBps = 0;
    let peakRetBps = 0;
    let fromPeakBps = 0;
    if (hasPos && pos.cost > 0n) {
      const costUsdc = Number(pos.cost) / quoteDiv;
      const qtyFloat = Number(pos.qty) / 10 ** rt.qtyScale;
      const avgEntry = qtyFloat > 0 ? costUsdc / qtyFloat : 0;
      if (avgEntry > 0) {
        pnlBps = ((ind.close - avgEntry) / avgEntry) * 10000;
        peakRetBps = ((rt.posPeakPrice - avgEntry) / avgEntry) * 10000;
      }
      if (rt.posPeakPrice > 0) {
        fromPeakBps = ((rt.posPeakPrice - ind.close) / rt.posPeakPrice) * 10000;
      }
    }
    const heldBars = rt.entryBarSeq >= 0 ? batch.seq - rt.entryBarSeq : 0;

    // 1. Protective Exits: Hard Stop-Loss and Tranched Trailing / Unwind Exit
    if (hasPos) {
      const dynStopBps = Math.max(CONFIG.stopLossBps, ind.atrBps * CONFIG.stopLossAtrMult);
      if (pnlBps <= -dynStopBps) {
        rt.cooldownUntilSeq = batch.seq + CONFIG.stopCooldownBars;
        const sell = makeSellOrder(state, rt, posValBig, true);
        return sell ? [sell] : [];
      }

      const dynTrailBps = Math.max(CONFIG.trailingDrawdownBps, ind.atrBps * CONFIG.trailingAtrMult);
      if (peakRetBps >= CONFIG.trailingActivateBps && fromPeakBps >= dynTrailBps) {
        rt.trailingOut = true;
        rt.cooldownUntilSeq = batch.seq + CONFIG.trailCooldownBars;
      }

      if (rt.trailingOut || rt.unwinding) {
        const urgent = posValUsdc <= trancheUsdc * 1.4 || ind.ret3Bps < -28;
        const sell = makeSellOrder(state, rt, trancheUnits, urgent);
        return sell ? [sell] : [];
      }
    }

    // 2. Hybrid Trend + Pullback + Calm Mean-Reversion Signals
    const trendAligned =
      ind.spreadFmBps > CONFIG.fmEnterBps &&
      ind.spreadMsBps > CONFIG.msEnterBps &&
      ind.slopeFastBps > 0;

    const trendReversalUp =
      ind.spreadFmBps > CONFIG.fmStrongBps &&
      ind.ret20Bps > CONFIG.minRevRet20Bps &&
      ind.plusDi > ind.minusDi &&
      ind.slopeFastBps > 0.2;

    const trendPullback =
      ind.spreadFmBps > 0 &&
      ind.spreadMsBps > CONFIG.msEnterBps &&
      ind.rsi < CONFIG.pullbackMaxRsi &&
      ind.bbZ < CONFIG.pullbackMaxZ &&
      ind.ret3Bps > -15;

    const calmRegime =
      ind.atrBps < CONFIG.mrMaxAtrBps &&
      ind.spreadMsBps > -CONFIG.mrMaxMacroNegBps &&
      ind.ret20Bps > -CONFIG.mrMaxDrop20Bps;

    const mrBuy =
      calmRegime &&
      ind.bbZ <= -CONFIG.mrEnterZ &&
      ind.devMeanBps <= -CONFIG.mrMinDipBps &&
      ind.close >= ind.prevClose &&
      ind.rsi >= ind.prevRsi;

    const trendBroken =
      (ind.spreadFmBps < -CONFIG.fmExitBps && ind.slopeFastBps < -0.1) ||
      (ind.ret10Bps < -CONFIG.crashExit10Bps && ind.spreadFmBps < 0);

    const mrTakeProfit =
      rt.entryMode === 'meanrev' &&
      ((ind.bbZ >= CONFIG.mrExitZ && pnlBps >= CONFIG.mrMinTpBps) ||
        pnlBps >= CONFIG.mrTpBps ||
        (heldBars >= CONFIG.mrMaxHoldBars && pnlBps >= 8));

    let targetWeight = posWeight;
    let nextMode: EntryMode = rt.entryMode;
    const canBuy = batch.seq >= rt.cooldownUntilSeq;
    const canTrendAdd = batch.seq >= rt.trimCooldownUntilSeq;

    if (trendPullback && canBuy) {
      targetWeight = 1.0 * riskScale;
      nextMode = 'trend';
    } else if ((trendAligned || trendReversalUp) && ind.bbZ <= CONFIG.maxFreshEntryZ && canBuy && canTrendAdd) {
      targetWeight = 1.0 * riskScale;
      nextMode = 'trend';
    } else if (
      hasPos &&
      rt.entryMode === 'trend' &&
      !trendBroken &&
      posWeight < 0.95 * riskScale &&
      ind.spreadFmBps > 0 &&
      ind.bbZ <= CONFIG.maxScaleAddZ &&
      canBuy &&
      canTrendAdd
    ) {
      targetWeight = 1.0 * riskScale;
    } else if (mrBuy && canBuy && !rt.unwinding) {
      targetWeight = Math.max(posWeight, CONFIG.mrTargetWeight * riskScale);
      nextMode = rt.entryMode === 'trend' ? 'trend' : 'meanrev';
    } else if (mrTakeProfit) {
      targetWeight = 0;
      rt.unwinding = true;
    } else if (hasPos && trendBroken && heldBars >= CONFIG.minHoldBars) {
      targetWeight = 0;
      rt.unwinding = true;
      rt.cooldownUntilSeq = batch.seq + CONFIG.exitCooldownBars;
    } else if (
      hasPos &&
      ind.bbZ >= CONFIG.trimZ &&
      ind.rsi >= CONFIG.trimRsi &&
      pnlBps >= CONFIG.trimMinPnlBps &&
      posWeight > CONFIG.trimFloorWeight * riskScale
    ) {
      targetWeight = CONFIG.trimFloorWeight * riskScale;
      rt.trimCooldownUntilSeq = batch.seq + CONFIG.trimCooldownBars;
    }

    if (!canBuy && targetWeight > posWeight) {
      targetWeight = posWeight;
    }

    // 3. Impact-Capped Tranche Execution
    const weightDiff = targetWeight - posWeight;
    const minRebalanceWeight = Math.max(0.102, (minNotionalUsdc + 2) / Math.max(1, equityUsdc));

    if (weightDiff >= minRebalanceWeight) {
      const desiredUsdc = Math.max(minNotionalUsdc + 2, Math.min(trancheUsdc, weightDiff * equityUsdc));
      const desiredUnits = BigInt(Math.round(desiredUsdc * quoteDiv));
      const buy = makeBuyOrder(state, rt, desiredUnits);
      if (buy) {
        if (!hasPos) {
          rt.entryMode = nextMode;
          rt.entryBarSeq = batch.seq;
          rt.posPeakPrice = ind.close;
        } else if (nextMode === 'trend') {
          rt.entryMode = 'trend';
        }
        return [buy];
      }
    } else if (hasPos && (targetWeight === 0 || -weightDiff >= minRebalanceWeight)) {
      const desiredUsdc =
        targetWeight === 0
          ? trancheUsdc
          : Math.max(minNotionalUsdc + 2, Math.min(trancheUsdc, -weightDiff * equityUsdc));
      const desiredUnits = BigInt(Math.round(desiredUsdc * quoteDiv));
      const sellAll = targetWeight === 0 && (posValUsdc <= trancheUsdc * 1.4 || ind.ret3Bps < -28);
      const sell = makeSellOrder(state, rt, desiredUnits, sellAll);
      if (sell) return [sell];
    }

    return [];
  },
});
