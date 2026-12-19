import http from 'node:http';
import { config } from './config.js';
import { fetchMarketSnapshot, deepAnalyze } from './market.js';
import { fetchLatestNews, summarizeNewsSentiment } from './news.js';

const PORT = process.env.PORT || 3456;

async function fetchUsdThbRate() {
  try {
    const res = await fetch('https://api.binance.com/api/v3/ticker/price?symbol=USDTTHB');
    if (res.ok) {
      const data = await res.json();
      const rate = Number(data.price);
      if (rate > 20 && rate < 60) return rate;
    }
  } catch {
    // fallback
  }
  return 34.0;
}

async function fetchBinanceThPrice(thbSymbol) {
  try {
    const res = await fetch(`https://api.binance.th/api/v1/ticker/price?symbol=${thbSymbol}`);
    if (res.ok) {
      const data = await res.json();
      const price = Number(data.price);
      if (price > 0) return price;
    }
  } catch {
    // fallback
  }
  return null;
}

function explainRsi(rsi) {
  if (rsi === null) return { label: 'กำลังคำนวณ', color: '#94a3b8' };
  if (rsi <= 30) return { label: 'คนเทขายเยอะมาก (ราคาค่อนข้างถูก)', color: '#22c55e' };
  if (rsi <= 45) return { label: 'แรงขายเริ่มเยอะ (ค่อนข้างต่ำ)', color: '#4ade80' };
  if (rsi < 60) return { label: 'ปกติ กลาง ๆ (ยังไม่ถูกไม่แพง)', color: '#facc15' };
  if (rsi < 70) return { label: 'คนเริ่มไล่ซื้อ (เริ่มแพง)', color: '#fb923c' };
  return { label: 'คนแห่ซื้อหนักมาก (ระวังดอย!)', color: '#ef4444' };
}

const COIN_NAMES = {
  BTCUSDT: 'บิทคอยน์ (Bitcoin)',
  ETHUSDT: 'อีเธอเรียม (Ethereum)',
  SOLUSDT: 'โซลานา (Solana)',
};

async function getFastPrices() {
  const prices = {};
  await Promise.all(
    config.symbols.map(async (symbol) => {
      const thbSymbol = symbol.replace(/USDT$/, 'THB');
      const p = await fetchBinanceThPrice(thbSymbol);
      if (p !== null) prices[symbol] = p;
    })
  );
  return {
    time: new Date().toLocaleTimeString('th-TH'),
    prices,
  };
}

async function getDashboardData() {
  const [thbRate, news] = await Promise.all([
    fetchUsdThbRate(),
    fetchLatestNews(3),
  ]);

  const newsSentiment = summarizeNewsSentiment(news);
  const coins = [];
  for (const symbol of config.symbols) {
    try {
      const thbSymbol = symbol.replace(/USDT$/, 'THB');
      const [m, directThbPrice] = await Promise.all([
        fetchMarketSnapshot(symbol),
        fetchBinanceThPrice(thbSymbol),
      ]);
      const deep = deepAnalyze(m, newsSentiment);
      const rsiInfo = explainRsi(m.rsi14);
      const priceThb = directThbPrice ?? m.price * thbRate;
      const ratio = m.price > 0 ? priceThb / m.price : thbRate;
      coins.push({
        id: symbol,
        symbol: directThbPrice ? thbSymbol : symbol,
        name: COIN_NAMES[symbol] || symbol,
        priceUsd: m.price,
        priceThb,
        change1hPct: m.change1hPct,
        change24hPct: m.change24hPct,
        rsi: m.rsi14,
        rsi15m: m.rsi15m,
        rsiLabel: rsiInfo.label,
        rsiColor: rsiInfo.color,
        trend: m.trend,
        macroTrend: deep.macroTrend,
        support7dThb: deep.support7d * ratio,
        resistance7dThb: deep.resistance7d * ratio,
        decision: {
          score: deep.score,
          action: deep.action,
          label: deep.label,
          reasons: deep.reasons,
          reason: deep.reasons[0] || '',
          tpThb: deep.action === 'BUY_WATCH' ? priceThb * 1.015 : null,
          slThb: deep.action === 'BUY_WATCH' ? priceThb * 0.99 : null,
        },
      });
    } catch (err) {
      coins.push({ id: symbol, symbol, name: COIN_NAMES[symbol] || symbol, error: err.message });
    }
  }

  return {
    updatedAt: new Date().toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'medium' }),
    thbRate,
    newsSentiment,
    coins,
    news: news.slice(0, 6),
  };
}

let cachedDashboard = null;
let cachedAt = 0;

async function getCachedDashboardData() {
  if (cachedDashboard && Date.now() - cachedAt < 20000) {
    return cachedDashboard;
  }
  cachedDashboard = await getDashboardData();
  cachedAt = Date.now();
  return cachedDashboard;
}

function answerQuestion(question, data) {
  const q = String(question || '').trim().toLowerCase();
  const fmt = (n) => '฿' + Math.round(n).toLocaleString('th-TH');
  const coins = data.coins.filter((c) => !c.error);

  if (!q) return 'พิมพ์คำถามได้เลยครับ เช่น "เงินเหลือเท่าไหร่", "ตอนนี้ควรซื้อบิทคอยน์ไหม" หรือ "เหรียญไหนน่าซื้อสุด"';

  // 0. ถามยอดเงินคงเหลือ / พอร์ตของฉัน (คำนวณจาก 0.00012967 BTC + ฿2.13 ทุน ฿200)
  if (
    q.includes('เงินเหลือ') ||
    q.includes('เหลือเท่าไหร่') ||
    q.includes('ตังเหลือ') ||
    q.includes('พอร์ต') ||
    q.includes('ยอดเงิน')
  ) {
    const btc = coins.find((c) => c.id === 'BTCUSDT');
    if (btc) {
      const myBtc = 0.00012937;
      const myCash = 4.4809145;
      const myCost = 200;
      const btcVal = myBtc * btc.priceThb;
      const total = btcVal + myCash;
      const pnl = total - myCost;
      const pnlPct = (pnl / myCost) * 100;
      const sign = pnl >= 0 ? '+' : '';
      return `💼 ยอดเงินในพอร์ตของคุณตอนนี้ (คำนวณจากราคา BTC สด):\n• มูลค่า BTC (${myBtc} BTC): ฿${btcVal.toFixed(2)}\n• เศษเงินบาทในกระเป๋า: ฿${myCash.toFixed(2)}\n• รวมทั้งหมด: ฿${total.toFixed(2)}\n• เทียบกับทุน ฿${myCost}: ${pnl >= 0 ? '🟢' : '🔴'} ${sign}฿${pnl.toFixed(2)} (${sign}${pnlPct.toFixed(2)}%)\n*(หมายเหตุ: ถ้ามีการซื้อ/ขายเพิ่มในอนาคต บอกผมมาอัปเดตตัวเลขพอร์ตได้ครับ)*`;
    }
  }

  // 1. เช็กคำนวณกำไร/ขาดทุนจากเลขราคาที่ผู้ใช้พิมพ์มา
  const numMatch = q.replace(/,/g, '').match(/\b(\d{4,7})\b/);
  if (numMatch && (q.includes('ซื้อ') || q.includes('ทุน') || q.includes('กำไร') || q.includes('ขาดทุน'))) {
    const entry = Number(numMatch[1]);
    const btc = coins.find((c) => c.id === 'BTCUSDT');
    if (btc && entry > 500000) {
      const diffPct = ((btc.priceThb - entry) / entry) * 100;
      const sign = diffPct >= 0 ? '+' : '';
      const status = diffPct >= 0 ? '🟢 ตอนนี้กำลังกำไรอยู่ครับ!' : '🔴 ตอนนี้ยังติดลบอยู่นิดหน่อยครับ';
      const per200 = (200 * diffPct) / 100;
      return `${status}\n• ทุนที่คุณซื้อ: ${fmt(entry)}\n• ราคา BTC ตอนนี้: ${fmt(btc.priceThb)} (${sign}${diffPct.toFixed(2)}%)\n• ถ้าทุน 200 บาท = ${sign}${per200.toFixed(2)} บาท\n• เป้ากำไร (+1.5%): ${fmt(entry * 1.015)} | จุดหนี (-1%): ${fmt(entry * 0.99)}`;
    }
  }

  // 2. ถามเรื่องข่าว
  if (q.includes('ข่าว') || q.includes('news')) {
    const topNews = (data.news || [])
      .slice(0, 3)
      .map((n, i) => `${i + 1}. ${n.titleTh || n.title}`)
      .join('\n');
    return `📰 สรุปข่าวตลาดวันนี้: ${data.newsSentiment?.label || 'กลาง ๆ'}\n${topNews || 'ยังไม่มีข่าวใหม่'}`;
  }

  // 3. ถามว่าเหรียญไหนน่าสนใจสุด
  if (q.includes('ไหนดี') || q.includes('น่าสนใจ') || q.includes('ตัวไหน') || q.includes('แนะนำเหรียญ')) {
    const sorted = [...coins].sort((a, b) => b.decision.score - a.decision.score);
    const best = sorted[0];
    if (!best) return 'กำลังโหลดข้อมูลเหรียญอยู่ครับ ลองถามใหม่อีกทีนะ';
    const ranking = sorted
      .map((c, i) => `${i + 1}. ${c.name}: ${c.decision.score}/100 (${c.decision.label})`)
      .join('\n');
    return `🏆 อันดับความน่าสนใจตอนนี้:\n${ranking}\n\n👉 ตัวที่คะแนนสูงสุดตอนนี้คือ ${best.name} ที่ราคา ${fmt(best.priceThb)} ครับ`;
  }

  // 4. ถามเรื่องคำศัพท์ / วิธีใช้
  if (q.includes('rsi')) {
    return '📘 RSI คือตัววัดความร้อนแรงตลาด (0–100):\n• ต่ำกว่า 30 = คนเทขายเยอะ ราคาถูก มีลุ้นเด้ง\n• 30–70 = ปกติ กลาง ๆ\n• สูงกว่า 70 = คนแห่ซื้อเยอะ ระวังดอย/ย่อตัว';
  }
  if (q.includes('แนวรับ') || q.includes('แนวต้าน')) {
    return '📘 แนวรับ = โซนราคาต่ำที่มีคนมารอรับซื้อเยอะ (มักเด้งขึ้น)\nแนวต้าน = โซนราคาสูงที่มีคนรอขายเยอะ (มักชนแล้วย่อ)';
  }
  if (q.includes('ตั้งขาย') || q.includes('ลิมิต') || q.includes('มาร์เก็ต')) {
    return '📘 วิธีซื้อ-ขายบน Binance TH:\n• มาร์เก็ตออเดอร์ = ซื้อ/ขายทันทีตามราคาตลาดตอนนี้\n• ลิมิตออเดอร์ = ตั้งราคาที่อยากขายรอไว้ พอกราฟวิ่งไปถึงระบบจะขายให้เองอัตโนมัติครับ';
  }

  // 5. ถามเจาะจงเหรียญ (BTC / ETH / SOL) หรือถามว่าควรซื้อไหม
  let target = null;
  if (q.includes('eth') || q.includes('อีเธอ')) target = coins.find((c) => c.id === 'ETHUSDT');
  else if (q.includes('sol') || q.includes('โซลานา')) target = coins.find((c) => c.id === 'SOLUSDT');
  else if (q.includes('btc') || q.includes('บิท') || q.includes('บิด') || q.includes('ซื้อ') || q.includes('ขาย')) {
    target = coins.find((c) => c.id === 'BTCUSDT');
  }

  if (target) {
    const reasons = (target.decision.reasons || []).map((r) => `• ${r}`).join('\n');
    const tpLine = target.decision.tpThb
      ? `\n🎯 เป้ากำไร: ${fmt(target.decision.tpThb)} | 🛑 จุดหนี: ${fmt(target.decision.slThb)}`
      : '';
    return `📊 วิเคราะห์ ${target.name} ตอนนี้:\n• ราคา: ${fmt(target.priceThb)} (24ชม. ${target.change24hPct >= 0 ? '+' : ''}${target.change24hPct.toFixed(2)}%)\n• คะแนนความน่าซื้อ: ${target.decision.score}/100 → ${target.decision.label}\n${reasons}${tpLine}`;
  }

  return 'ผมช่วยดูได้หลายเรื่องเลยครับ ลองถามเช่น:\n• "ตอนนี้ควรซื้อบิทคอยน์ไหม"\n• "เหรียญไหนน่าสนใจสุด"\n• "สรุปข่าววันนี้"\n• "ซื้อ 1522053 ตอนนี้กำไรหรือยัง"\n• "RSI คืออะไร"';
}

const HTML_PAGE = `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="theme-color" content="#0b1120" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="Crypto Signal" />
  <link rel="manifest" href="/manifest.json" />
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <link rel="apple-touch-icon" href="/icon.svg" />
  <title>Crypto Signal Pro — ผู้ช่วยดูตลาดคริปโต</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Segoe UI', Tahoma, sans-serif;
      background: #0b1120;
      color: #e2e8f0;
      padding: 20px 18px 40px;
      line-height: 1.5;
    }
    .container { max-width: 1100px; margin: 0 auto; }
    header {
      display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center;
      gap: 12px; margin-bottom: 20px;
    }
    h1 { font-size: 1.45rem; color: #f8fafc; display: flex; align-items: center; gap: 10px; }
    .live-dot {
      display: inline-block; width: 10px; height: 10px; border-radius: 50%;
      background: #22c55e; box-shadow: 0 0 8px #22c55e;
      animation: pulse 1.2s infinite;
    }
    @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.35; } }
    .sub { font-size: 0.86rem; color: #94a3b8; margin-top: 2px; }
    .controls { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn {
      background: #eab308; color: #0b1120; border: none; padding: 8px 14px;
      border-radius: 10px; font-weight: 700; cursor: pointer; font-size: 0.88rem;
    }
    .btn:hover { background: #facc15; }
    .btn-dark {
      background: #1e293b; color: #e2e8f0; border: 1px solid #334155;
    }
    .btn-dark:hover { background: #334155; }
    .btn-on { background: #16a34a; color: #fff; border: 1px solid #22c55e; }
    .grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(310px, 1fr));
      gap: 16px; margin-bottom: 20px;
    }
    .card {
      background: #131c31; border: 1px solid #1e293b; border-radius: 16px;
      padding: 18px; display: flex; flex-direction: column; gap: 12px;
    }
    .card-top { display: flex; justify-content: space-between; align-items: flex-start; }
    .coin-name { font-size: 1.1rem; font-weight: 700; color: #f8fafc; }
    .coin-sym { font-size: 0.82rem; color: #64748b; }
    .badge { padding: 4px 10px; border-radius: 999px; font-size: 0.82rem; font-weight: 700; }
    .up { background: rgba(34,197,94,0.15); color: #4ade80; }
    .down { background: rgba(239,68,68,0.15); color: #f87171; }
    .price-thb {
      font-size: 1.75rem; font-weight: 800; color: #ffffff;
      transition: color 0.25s;
    }
    .flash-up { color: #4ade80 !important; }
    .flash-down { color: #f87171 !important; }
    .price-usd { font-size: 0.86rem; color: #94a3b8; }
    .meter-box { background: #0f172a; padding: 11px; border-radius: 12px; }
    .meter-label { display: flex; justify-content: space-between; font-size: 0.84rem; margin-bottom: 6px; }
    .meter-track { height: 8px; background: #1e293b; border-radius: 999px; overflow: hidden; }
    .meter-fill { height: 100%; border-radius: 999px; transition: width 0.4s; }
    .meter-desc { font-size: 0.83rem; margin-top: 6px; color: #cbd5e1; }
    .advice {
      padding: 12px 14px; border-radius: 12px; font-size: 0.9rem;
      border-left: 4px solid #facc15; background: rgba(250,204,21,0.08);
    }
    .advice.BUY_WATCH { border-left-color: #22c55e; background: rgba(34,197,94,0.12); }
    .advice.SELL_CAUTION { border-left-color: #ef4444; background: rgba(239,68,68,0.12); }
    .advice-title { font-weight: 700; margin-bottom: 4px; font-size: 0.98rem; }
    .targets { display: flex; gap: 8px; margin-top: 8px; font-size: 0.84rem; flex-wrap: wrap; }
    .target-pill { background: #0f172a; padding: 5px 10px; border-radius: 8px; color: #e2e8f0; }
    .section {
      background: #131c31; border: 1px solid #1e293b; border-radius: 16px;
      padding: 18px; margin-bottom: 16px;
    }
    .section h2 { font-size: 1.08rem; margin-bottom: 10px; color: #f8fafc; }
    .signal-list { list-style: none; display: flex; flex-direction: column; gap: 8px; }
    .signal-item {
      background: #0f172a; padding: 10px 12px; border-radius: 10px;
      font-size: 0.9rem; display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap;
    }
    .news-list { list-style: none; display: flex; flex-direction: column; gap: 9px; }
    .news-list a { color: #38bdf8; text-decoration: none; font-size: 0.93rem; }
    .news-list a:hover { text-decoration: underline; }
    .news-src {
      display: inline-block; background: #1e293b; color: #94a3b8;
      padding: 2px 8px; border-radius: 6px; font-size: 0.76rem; margin-right: 8px;
    }
    .chat-box {
      background: #0f172a; border-radius: 12px; padding: 12px;
      max-height: 240px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px;
      margin-bottom: 10px;
    }
    .msg { padding: 9px 12px; border-radius: 10px; font-size: 0.9rem; white-space: pre-line; max-width: 90%; }
    .msg-bot { background: #1e293b; color: #e2e8f0; align-self: flex-start; }
    .msg-user { background: #eab308; color: #0b1120; font-weight: 600; align-self: flex-end; }
    .quick-btns { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
    .q-btn {
      background: #1e293b; color: #cbd5e1; border: 1px solid #334155;
      padding: 5px 10px; border-radius: 999px; font-size: 0.8rem; cursor: pointer;
    }
    .q-btn:hover { background: #334155; color: #fff; }
    .chat-form { display: flex; gap: 8px; }
    .chat-input {
      flex: 1; background: #0f172a; border: 1px solid #334155; color: #f8fafc;
      padding: 10px 12px; border-radius: 10px; font-size: 0.92rem; outline: none;
    }
    .chat-input:focus { border-color: #eab308; }
    .disclaimer { text-align: center; font-size: 0.8rem; color: #64748b; margin-top: 12px; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1><span class="live-dot"></span> Crypto Signal Pro (Binance TH)</h1>
        <div class="sub" id="status">กำลังเชื่อมต่อราคาสด...</div>
      </div>
      <div class="controls">
        <button class="btn btn-on" id="soundBtn" onclick="toggleSound()">🔊 เสียงแจ้งเตือน: เปิด</button>
        <button class="btn btn-dark" onclick="playSignalSound('BUY_WATCH')">🔔 ทดสอบเสียง</button>
        <button class="btn" onclick="loadFullData()">🔄 รีเฟรช</button>
      </div>
    </header>

    <div class="grid" id="coins"></div>

    <div class="section">
      <h2>💬 ถามผู้ช่วยคริปโต (ตอบจากราคาและกราฟสด)</h2>
      <div class="quick-btns">
        <button class="q-btn" onclick="askQuick('ตอนนี้ควรซื้อบิทคอยน์ไหม')">ตอนนี้ควรซื้อ BTC ไหม?</button>
        <button class="q-btn" onclick="askQuick('เหรียญไหนน่าสนใจสุด')">เหรียญไหนน่าสนใจสุด?</button>
        <button class="q-btn" onclick="askQuick('สรุปข่าววันนี้')">สรุปข่าววันนี้</button>
        <button class="q-btn" onclick="askQuick('ซื้อ 1522053 ตอนนี้กำไรหรือยัง')">เช็กกำไรทุน 1,522,053</button>
        <button class="q-btn" onclick="askQuick('RSI คืออะไร')">RSI คืออะไร?</button>
      </div>
      <div class="chat-box" id="chatBox">
        <div class="msg msg-bot">สวัสดีครับ! กดปุ่มคำถามด้านบน หรือพิมพ์ถามผมได้เลย เช่น "ตอนนี้ควรซื้อไหม", "ETH เป็นไง", หรือ "ซื้อ 1522053 ตอนนี้กำไรหรือยัง"</div>
      </div>
      <form class="chat-form" onsubmit="sendChat(event)">
        <input class="chat-input" id="chatInput" type="text" placeholder="พิมพ์คำถามตรงนี้แล้วกด Enter..." autocomplete="off" />
        <button class="btn" type="submit">ส่งคำถาม</button>
      </form>
    </div>

    <div class="section">
      <h2>📡 ประวัติซิกแนลล่าสุด (Signal Log)</h2>
      <ul class="signal-list" id="signals">
        <li class="signal-item" style="color:#94a3b8">รอรับสัญญาณแรก... (เมื่อมีเหรียญเข้าโซนน่าซื้อหรือระวังย่อ จะเด้งพร้อมเสียงที่นี่)</li>
      </ul>
    </div>

    <div class="section">
      <h2>📰 ข่าวคริปโตล่าสุด (แปลไทยอัตโนมัติ)</h2>
      <ul class="news-list" id="news"></ul>
    </div>

    <div class="disclaimer">
      ⚠️ ข้อมูลและซิกแนลนี้ใช้เพื่อช่วยติดตามตลาดเท่านั้น ไม่ใช่คำแนะนำการลงทุน — ควรใช้เงินเย็นและตัดสินใจด้วยตัวเองเสมอ
    </div>
  </div>

  <script>
    const fmtThb = (n) => '฿' + Number(n).toLocaleString('th-TH', { maximumFractionDigits: n >= 1000 ? 0 : 2 });
    const fmtUsd = (n) => '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 2 : 4 });

    let soundEnabled = true;
    const lastPrices = {};
    const lastActions = {};
    const signalHistory = [];

    function toggleSound() {
      soundEnabled = !soundEnabled;
      const btn = document.getElementById('soundBtn');
      btn.textContent = soundEnabled ? '🔊 เสียงแจ้งเตือน: เปิด' : '🔇 เสียงแจ้งเตือน: ปิด';
      btn.className = soundEnabled ? 'btn btn-on' : 'btn btn-dark';
      if (soundEnabled) playSignalSound('BUY_WATCH');
    }

    function playSignalSound(type) {
      if (!soundEnabled) return;
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const notes = type === 'BUY_WATCH' ? [523.25, 659.25, 783.99] : [659.25, 493.88];
        notes.forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = freq;
          gain.gain.setValueAtTime(0.18, ctx.currentTime + idx * 0.14);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.14 + 0.3);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(ctx.currentTime + idx * 0.14);
          osc.stop(ctx.currentTime + idx * 0.14 + 0.32);
        });
      } catch {}
    }

    function addSignal(coin, priceThb) {
      const time = new Date().toLocaleTimeString('th-TH');
      signalHistory.unshift({
        time,
        text: coin.name + ' — ' + coin.decision.label + ' (ราคา ' + fmtThb(priceThb) + ')',
        reason: coin.decision.reason,
      });
      if (signalHistory.length > 8) signalHistory.pop();
      const el = document.getElementById('signals');
      el.innerHTML = signalHistory.map((s) =>
        '<li class="signal-item"><div><b>' + s.text + '</b><div style="font-size:0.82rem;color:#94a3b8">' + s.reason + '</div></div><span style="color:#64748b">' + s.time + '</span></li>'
      ).join('');
    }

    async function loadFullData() {
      try {
        const res = await fetch('/api/status');
        const data = await res.json();
        document.getElementById('status').textContent =
          'เรียลไทม์ทุก 1 วินาที (Binance TH) • วิเคราะห์ล่าสุด: ' + data.updatedAt;

        const coinsEl = document.getElementById('coins');
        coinsEl.innerHTML = data.coins.map((c) => {
          if (c.error) return '<div class="card"><b>' + c.name + '</b><div>โหลดไม่สำเร็จ: ' + c.error + '</div></div>';
          lastPrices[c.id] = c.priceThb;

          if (c.decision.action !== 'WAIT' && lastActions[c.id] !== c.decision.action) {
            addSignal(c, c.priceThb);
            playSignalSound(c.decision.action);
          }
          lastActions[c.id] = c.decision.action;

          const isUp = c.change24hPct >= 0;
          const rsiVal = c.rsi !== null ? Math.round(c.rsi) : 50;
          const targetsHtml = c.decision.tpThb
            ? '<div class="targets">' +
              '<div class="target-pill">🎯 เป้ากำไร (+1.5%): <b id="tp-' + c.id + '">' + fmtThb(c.decision.tpThb) + '</b></div>' +
              '<div class="target-pill">🛑 จุดหนี (-1%): <b id="sl-' + c.id + '">' + fmtThb(c.decision.slThb) + '</b></div>' +
              '</div>'
            : '';

          const reasonsHtml = (c.decision.reasons || [])
            .map((r) => '<div style="font-size:0.83rem;color:#cbd5e1;margin-top:3px">• ' + r + '</div>')
            .join('');

          return \`
            <div class="card">
              <div class="card-top">
                <div>
                  <div class="coin-name">\${c.name}</div>
                  <div class="coin-sym">\${c.symbol} • ภาพใหญ่: \${c.macroTrend}</div>
                </div>
                <span class="badge \${isUp ? 'up' : 'down'}">\${isUp ? '+' : ''}\${c.change24hPct.toFixed(2)}% (24ชม.)</span>
              </div>
              <div>
                <div class="price-thb" id="price-\${c.id}">\${fmtThb(c.priceThb)}</div>
                <div class="price-usd">\${fmtUsd(c.priceUsd)} • แนวรับ 7 วัน: \${fmtThb(c.support7dThb)} | แนวต้าน: \${fmtThb(c.resistance7dThb)}</div>
              </div>
              <div class="meter-box">
                <div class="meter-label">
                  <span>คะแนนความน่าซื้อ (รวมกราฟ 3 ระยะ + ข่าว)</span>
                  <strong style="color:\${c.decision.score >= 56 ? '#4ade80' : c.decision.score <= 43 ? '#f87171' : '#facc15'}">\${c.decision.score} / 100</strong>
                </div>
                <div class="meter-track">
                  <div class="meter-fill" style="width:\${c.decision.score}%; background:\${c.decision.score >= 56 ? '#22c55e' : c.decision.score <= 43 ? '#ef4444' : '#facc15'}"></div>
                </div>
                <div class="meter-desc">RSI 1ชม.: \${rsiVal} | RSI 15น.: \${c.rsi15m ? Math.round(c.rsi15m) : '-'} — \${c.rsiLabel}</div>
              </div>
              <div class="advice \${c.decision.action}">
                <div class="advice-title">\${c.decision.label}</div>
                \${reasonsHtml}
                \${targetsHtml}
              </div>
            </div>
          \`;
        }).join('');

        const newsEl = document.getElementById('news');
        newsEl.innerHTML = data.news.map((n) =>
          '<li><span class="news-src">' + n.source + '</span><a href="' + n.link + '" target="_blank" rel="noopener">' + (n.titleTh || n.title) + '</a></li>'
        ).join('');
      } catch (err) {
        document.getElementById('status').textContent = 'กำลังเชื่อมต่อใหม่... (' + err.message + ')';
      }
    }

    async function tickPrices() {
      try {
        const res = await fetch('/api/prices');
        const data = await res.json();
        for (const [id, price] of Object.entries(data.prices)) {
          const el = document.getElementById('price-' + id);
          if (!el) continue;
          const prev = lastPrices[id];
          if (prev !== undefined && price !== prev) {
            el.textContent = fmtThb(price);
            el.classList.remove('flash-up', 'flash-down');
            void el.offsetWidth;
            el.classList.add(price > prev ? 'flash-up' : 'flash-down');
            setTimeout(() => el.classList.remove('flash-up', 'flash-down'), 500);
          }
          lastPrices[id] = price;
        }
      } catch {}
    }

    loadFullData();
    setInterval(tickPrices, 1000);
    setInterval(loadFullData, 30000);

    function appendMsg(text, isUser) {
      const box = document.getElementById('chatBox');
      const div = document.createElement('div');
      div.className = 'msg ' + (isUser ? 'msg-user' : 'msg-bot');
      div.textContent = text;
      box.appendChild(div);
      box.scrollTop = box.scrollHeight;
    }

    async function askQuick(text) {
      document.getElementById('chatInput').value = text;
      await sendChat();
    }

    async function sendChat(e) {
      if (e) e.preventDefault();
      const input = document.getElementById('chatInput');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      appendMsg(text, true);
      try {
        const res = await fetch('/api/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: text }),
        });
        const data = await res.json();
        appendMsg(data.answer || 'ขออภัย ตอบไม่สำเร็จครับ', false);
      } catch (err) {
        appendMsg('เกิดข้อผิดพลาดในการเชื่อมต่อ: ' + err.message, false);
      }
    }
  </script>
</body>
</html>`;

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#1e293b"/>
    </linearGradient>
    <linearGradient id="gold" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#fde047"/>
      <stop offset="100%" stop-color="#eab308"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <circle cx="256" cy="256" r="168" fill="none" stroke="url(#gold)" stroke-width="18" opacity="0.9"/>
  <circle cx="256" cy="256" r="136" fill="url(#gold)"/>
  <text x="256" y="308" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="168" font-weight="900" fill="#0b1120">₿</text>
  <circle cx="388" cy="124" r="34" fill="#22c55e" stroke="#0f172a" stroke-width="12"/>
</svg>`;

const MANIFEST_JSON = JSON.stringify({
  name: 'Crypto Signal Pro',
  short_name: 'Crypto Signal',
  start_url: '/',
  display: 'standalone',
  background_color: '#0b1120',
  theme_color: '#0b1120',
  icons: [
    { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
  ],
});

const server = http.createServer(async (req, res) => {
  if (req.url === '/icon.svg') {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
    res.end(ICON_SVG);
    return;
  }

  if (req.url === '/manifest.json') {
    res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' });
    res.end(MANIFEST_JSON);
    return;
  }

  if (req.url === '/api/prices') {
    try {
      const data = await getFastPrices();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (req.url === '/api/ask' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', async () => {
      try {
        const { question } = JSON.parse(body || '{}');
        const data = await getCachedDashboardData();
        const answer = answerQuestion(question, data);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ answer }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (req.url === '/api/status') {
    try {
      const data = await getDashboardData();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(HTML_PAGE);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ Crypto Signal Pro พร้อมทำงานแล้วที่ http://localhost:${PORT}`);
});
