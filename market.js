const BINANCE_API = 'https://api.binance.com';

export function calculateEMA(values, period) {
  if (values.length < period) return [];
  const k = 2 / (period + 1);
  const ema = [];
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  ema.push(prev);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    ema.push(prev);
  }
  return ema;
}

export function calculateRSI(closes, period = 14) {
  if (closes.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export async function fetchMarketSnapshot(symbol) {
  const [tickerRes, klines1hRes, klines15mRes, klines1dRes] = await Promise.all([
    fetch(`${BINANCE_API}/api/v3/ticker/24hr?symbol=${symbol}`),
    fetch(`${BINANCE_API}/api/v3/klines?symbol=${symbol}&interval=1h&limit=100`),
    fetch(`${BINANCE_API}/api/v3/klines?symbol=${symbol}&interval=15m&limit=60`),
    fetch(`${BINANCE_API}/api/v3/klines?symbol=${symbol}&interval=1d&limit=30`),
  ]);

  if (!tickerRes.ok) {
    throw new Error(`Binance ticker error (${symbol}): HTTP ${tickerRes.status}`);
  }
  if (!klines1hRes.ok) {
    throw new Error(`Binance klines error (${symbol}): HTTP ${klines1hRes.status}`);
  }

  const ticker = await tickerRes.json();
  const klines1h = await klines1hRes.json();
  const klines15m = klines15mRes.ok ? await klines15mRes.json() : [];
  const klines1d = klines1dRes.ok ? await klines1dRes.json() : [];

  const closes = klines1h.map((k) => Number(k[4]));
  const volumes = klines1h.map((k) => Number(k[5]));
  const closes15m = klines15m.map((k) => Number(k[4]));
  const closes1d = klines1d.map((k) => Number(k[4]));
  const highs7d = klines1d.slice(-7).map((k) => Number(k[2]));
  const lows7d = klines1d.slice(-7).map((k) => Number(k[3]));

  const currentPrice = Number(ticker.lastPrice);
  const change24hPct = Number(ticker.priceChangePercent);
  const high24h = Number(ticker.highPrice);
  const low24h = Number(ticker.lowPrice);

  const prevHourClose = closes.length >= 2 ? closes[closes.length - 2] : currentPrice;
  const change1hPct = prevHourClose > 0 ? ((currentPrice - prevHourClose) / prevHourClose) * 100 : 0;

  const rsi14 = calculateRSI(closes, 14);
  const rsi15m = closes15m.length > 14 ? calculateRSI(closes15m, 14) : null;
  const rsi1d = closes1d.length > 14 ? calculateRSI(closes1d, 14) : null;

  const ema9Series = calculateEMA(closes, 9);
  const ema21Series = calculateEMA(closes, 21);
  const ema12Series = calculateEMA(closes, 12);
  const ema26Series = calculateEMA(closes, 26);

  const ema9 = ema9Series.at(-1) ?? null;
  const ema9Prev = ema9Series.at(-2) ?? null;
  const ema21 = ema21Series.at(-1) ?? null;
  const ema21Prev = ema21Series.at(-2) ?? null;

  // MACD (12, 26)
  let macdHist = null;
  if (ema12Series.length > 0 && ema26Series.length > 0) {
    const offset = ema12Series.length - ema26Series.length;
    const macdLine = ema26Series.map((v, i) => ema12Series[i + offset] - v);
    const signalLine = calculateEMA(macdLine, 9);
    if (signalLine.length > 0) {
      macdHist = macdLine.at(-1) - signalLine.at(-1);
    }
  }

  // Volume spike check
  const avgVol20 = volumes.length >= 20
    ? volumes.slice(-21, -1).reduce((a, b) => a + b, 0) / 20
    : null;
  const lastVol = volumes.at(-1) ?? null;
  const volumeRatio = avgVol20 && lastVol ? lastVol / avgVol20 : 1;

  // 7-day support & resistance
  const support7d = lows7d.length > 0 ? Math.min(...lows7d) : low24h;
  const resistance7d = highs7d.length > 0 ? Math.max(...highs7d) : high24h;

  // 30-day trend
  const ema7d = calculateEMA(closes1d, 7).at(-1) ?? null;
  const ema25d = calculateEMA(closes1d, 25).at(-1) ?? null;
  const macroTrend = ema7d && ema25d ? (ema7d > ema25d ? 'ขาขึ้น (ภาพใหญ่ดี)' : 'ขาลง (ต้องระวัง)') : 'ทรงตัว';

  let emaSignal = null;
  if (ema9 !== null && ema9Prev !== null && ema21 !== null && ema21Prev !== null) {
    if (ema9Prev <= ema21Prev && ema9 > ema21) {
      emaSignal = 'GOLDEN_CROSS';
    } else if (ema9Prev >= ema21Prev && ema9 < ema21) {
      emaSignal = 'DEATH_CROSS';
    }
  }

  return {
    symbol,
    price: currentPrice,
    change1hPct,
    change24hPct,
    high24h,
    low24h,
    rsi14,
    rsi15m,
    rsi1d,
    ema9,
    ema21,
    emaSignal,
    macdHist,
    volumeRatio,
    support7d,
    resistance7d,
    macroTrend,
    trend: ema9 && ema21 ? (ema9 > ema21 ? 'ขาขึ้นระยะสั้น' : 'ขาลงระยะสั้น') : 'ทรงตัว',
  };
}

export function deepAnalyze(m, newsSentiment = { score: 0, label: 'กลาง ๆ' }) {
  let score = 50;
  const reasons = [];

  // 1. RSI 1H & 15m
  if (m.rsi14 !== null) {
    if (m.rsi14 <= 30) {
      score += 18;
      reasons.push(`กราฟ 1 ชม. ขายมากเกินไป (RSI ${m.rsi14.toFixed(1)}) มีโอกาสเด้งกลับสูง`);
    } else if (m.rsi14 <= 42) {
      score += 8;
      reasons.push(`กราฟ 1 ชม. ราคาอยู่โซนค่อนข้างต่ำ (RSI ${m.rsi14.toFixed(1)})`);
    } else if (m.rsi14 >= 70) {
      score -= 20;
      reasons.push(`กราฟ 1 ชม. ซื้อมากเกินไป (RSI ${m.rsi14.toFixed(1)}) เสี่ยงย่อตัวแรง`);
    } else if (m.rsi14 >= 60) {
      score -= 8;
      reasons.push(`กราฟ 1 ชม. เริ่มตึงตัว (RSI ${m.rsi14.toFixed(1)})`);
    }
  }

  if (m.rsi15m !== null) {
    if (m.rsi15m <= 30) {
      score += 8;
      reasons.push(`กราฟสั้น 15 นาทีเริ่มลงสุด (RSI ${m.rsi15m.toFixed(1)}) ลุ้นรีบาวด์ระยะสั้น`);
    } else if (m.rsi15m >= 72) {
      score -= 8;
      reasons.push(`กราฟสั้น 15 นาทีขึ้นแรงเกินไป (RSI ${m.rsi15m.toFixed(1)}) ระวังพักตัว`);
    }
  }

  // 2. EMA & MACD Momentum
  if (m.emaSignal === 'GOLDEN_CROSS') {
    score += 14;
    reasons.push('เส้น EMA9 เพิ่งตัดขึ้น EMA21 (สัญญาณกลับตัวขาขึ้น)');
  } else if (m.emaSignal === 'DEATH_CROSS') {
    score -= 14;
    reasons.push('เส้น EMA9 เพิ่งตัดลง EMA21 (สัญญาณอ่อนแรง)');
  } else if (m.ema9 && m.ema21) {
    if (m.ema9 > m.ema21) score += 5;
    else score -= 5;
  }

  if (m.macdHist !== null) {
    if (m.macdHist > 0) {
      score += 6;
      reasons.push('แรงส่ง (MACD) เป็นบวก ฝั่งซื้อเริ่มคุมเกม');
    } else {
      score -= 6;
      reasons.push('แรงส่ง (MACD) ยังเป็นลบ ฝั่งขายยังกดดันอยู่');
    }
  }

  // 3. Support / Resistance 7d
  const range7d = m.resistance7d - m.support7d;
  if (range7d > 0) {
    const pos = (m.price - m.support7d) / range7d;
    if (pos <= 0.2) {
      score += 10;
      reasons.push('ราคาอยู่ใกล้แนวรับ 7 วัน (โซนราคาถูกของสัปดาห์)');
    } else if (pos >= 0.85) {
      score -= 10;
      reasons.push('ราคาอยู่ใกล้แนวต้าน 7 วัน (ระวังติดแนวต้านแล้วย่อ)');
    }
  }

  // 4. Volume confirmation
  if (m.volumeRatio >= 1.5) {
    reasons.push(`วอลุ่มซื้อขายพุ่งสูงกว่าปกติ ${m.volumeRatio.toFixed(1)} เท่า (ตลาดคึกคัก)`);
  }

  // 5. News sentiment
  if (newsSentiment.score > 0) {
    score += 6;
    reasons.push('กระแสข่าวต่างประเทศล่าสุดเป็นเชิงบวก');
  } else if (newsSentiment.score < 0) {
    score -= 6;
    reasons.push('กระแสข่าวต่างประเทศล่าสุดมีแรงกดดันเชิงลบ');
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  let action = 'WAIT';
  let label = '🟡 รอดูอาการ (ยังไม่ควรรีบเข้า)';
  if (score >= 68) {
    action = 'BUY_WATCH';
    label = '🟢 น่าเข้าซื้อ (สัญญาณดีมาก)';
  } else if (score >= 56) {
    action = 'BUY_WATCH';
    label = '🟢 ทยอยแบ่งซื้อได้ (Buy Watch)';
  } else if (score <= 32) {
    action = 'SELL_CAUTION';
    label = '🔴 แนะนำแบ่งขาย / หลีกเลี่ยง';
  } else if (score <= 43) {
    action = 'SELL_CAUTION';
    label = '🔴 ระวังย่อตัว (ยังไม่น่าซื้อ)';
  }

  return {
    score,
    action,
    label,
    reasons: reasons.slice(0, 4),
    macroTrend: m.macroTrend,
    support7d: m.support7d,
    resistance7d: m.resistance7d,
  };
}

export function formatPrice(price) {
  if (price >= 1000) return price.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (price >= 1) return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return price.toPrecision(4);
}

export function evaluateDecision(m, { rsiOversold = 30, rsiOverbought = 70 } = {}) {
  const rsi = m.rsi14;
  const isUptrend = m.ema9 !== null && m.ema21 !== null && m.ema9 > m.ema21;
  const tpPrice = m.price * 1.015; // เป้าทำกำไร +1.5%
  const slPrice = m.price * 0.99;  // จุดตัดขาดทุน -1.0%

  if (m.emaSignal === 'GOLDEN_CROSS' || (rsi !== null && rsi <= rsiOversold)) {
    return {
      action: 'BUY_WATCH',
      label: '🟢 น่าจับตาเข้าซื้อ (Buy Watch)',
      reason:
        m.emaSignal === 'GOLDEN_CROSS'
          ? 'EMA9 เพิ่งตัดขึ้น EMA21 โมเมนตัมระยะสั้นเริ่มเป็นขาขึ้น'
          : `RSI ต่ำ (${rsi.toFixed(1)}) แรงขายเริ่มตึง มีโอกาสเด้งกลับ`,
      tpPrice,
      slPrice,
    };
  }

  if (m.emaSignal === 'DEATH_CROSS' || (rsi !== null && rsi >= rsiOverbought)) {
    return {
      action: 'SELL_CAUTION',
      label: '🔴 ระวังย่อ / น่าแบ่งขาย (Caution)',
      reason:
        m.emaSignal === 'DEATH_CROSS'
          ? 'EMA9 ตัดลง EMA21 โมเมนตัมระยะสั้นเริ่มอ่อนแรง'
          : `RSI สูง (${rsi.toFixed(1)}) ราคาขึ้นมาตึง ระวังแรงขายทำกำไร`,
      tpPrice: null,
      slPrice: null,
    };
  }

  if (isUptrend && rsi !== null && rsi >= 45 && rsi <= 60) {
    return {
      action: 'BUY_WATCH',
      label: '🟢 แนวโน้มดี พอย่อซื้อได้',
      reason: `กราฟ 1H เป็นขาขึ้นระยะสั้น และ RSI (${rsi.toFixed(1)}) ยังไม่สูงเกินไป`,
      tpPrice,
      slPrice,
    };
  }

  return {
    action: 'WAIT',
    label: '🟡 รอดูอาการ (ยังไม่ควรรีบเข้า)',
    reason: 'ราคายังวิ่งออกข้างหรือยังไม่มีสัญญาณชัด รอจังหวะที่ได้เปรียบกว่านี้',
    tpPrice: null,
    slPrice: null,
  };
}
