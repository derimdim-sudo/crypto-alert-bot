const NEWS_FEEDS = [
  { name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
];

function decodeXmlEntities(text) {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, '')
    .trim();
}

function parseRssItems(xml, sourceName) {
  const items = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i);
    const dateMatch = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i);

    const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
    const link = linkMatch ? decodeXmlEntities(linkMatch[1]) : '';
    const pubDate = dateMatch ? decodeXmlEntities(dateMatch[1]) : '';

    if (title && link) {
      items.push({ source: sourceName, title, link, pubDate });
    }
  }
  return items;
}

const translationCache = new Map();

async function translateToThai(text) {
  if (!text) return text;
  if (translationCache.has(text)) return translationCache.get(text);
  try {
    const url =
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=th&dt=t&q=' +
      encodeURIComponent(text);
    const res = await fetch(url);
    if (!res.ok) return text;
    const data = await res.json();
    const translated = Array.isArray(data?.[0])
      ? data[0].map((part) => part[0]).join('')
      : text;
    if (translated) {
      translationCache.set(text, translated);
      return translated;
    }
  } catch {
    // fallback to original title
  }
  return text;
}

export async function fetchLatestNews(limitPerFeed = 3) {
  const allNews = [];
  for (const feed of NEWS_FEEDS) {
    try {
      const res = await fetch(feed.url, {
        headers: { 'User-Agent': 'CryptoAlertBot/1.0' },
      });
      if (!res.ok) continue;
      const xml = await res.text();
      const items = parseRssItems(xml, feed.name).slice(0, limitPerFeed);
      allNews.push(...items);
    } catch {
      // Ignore individual feed failures so other feeds still work
    }
  }

  await Promise.all(
    allNews.map(async (item) => {
      item.titleTh = await translateToThai(item.title);
      item.sentiment = scoreHeadlineSentiment(item.title);
    })
  );

  return allNews;
}

const BULLISH_WORDS = [
  'buy', 'buys', 'rally', 'surge', 'soar', 'bull', 'bullish', 'etf', 'inflow',
  'adopt', 'approval', 'approve', 'rebound', 'bounce', 'recover', 'recovery',
  'high', 'record', 'gain', 'growth', 'upgrade', 'launch', 'partnership',
];

const BEARISH_WORDS = [
  'crash', 'plunge', 'drop', 'fall', 'bear', 'bearish', 'hack', 'hacked',
  'exploit', 'ban', 'lawsuit', 'sue', 'sec', 'warning', 'fear', 'sell-off',
  'selloff', 'outflow', 'bankrupt', 'fraud', 'scam', 'liquidation', 'low', 'slump',
];

export function scoreHeadlineSentiment(title) {
  const lower = String(title || '').toLowerCase();
  let score = 0;
  for (const w of BULLISH_WORDS) {
    if (lower.includes(w)) score += 1;
  }
  for (const w of BEARISH_WORDS) {
    if (lower.includes(w)) score -= 1;
  }
  if (score > 0) return { label: 'เชิงบวก', value: 1 };
  if (score < 0) return { label: 'เชิงลบ', value: -1 };
  return { label: 'กลาง ๆ', value: 0 };
}

export function summarizeNewsSentiment(newsItems) {
  if (!newsItems || newsItems.length === 0) {
    return { score: 0, label: 'ไม่มีข่าวใหม่', summary: 'ยังไม่พบข่าวที่มีผลกระทบชัดเจน' };
  }
  const total = newsItems.reduce((acc, n) => acc + (n.sentiment?.value || 0), 0);
  if (total >= 2) {
    return { score: 1, label: '🟢 ข่าวตลาดเป็นเชิงบวก', summary: 'ข่าวต่างประเทศส่วนใหญ่มีแรงหนุนเชิงบวกต่อตลาด' };
  }
  if (total <= -2) {
    return { score: -1, label: '🔴 ข่าวตลาดเป็นเชิงลบ', summary: 'มีข่าวเชิงลบ/ความกังวลในตลาด ควรระมัดระวัง' };
  }
  return { score: 0, label: '🟡 ข่าวตลาดกลาง ๆ', summary: 'ข่าวสารผสมผสาน ยังไม่มีปัจจัยบวกหรือลบแรงชัดเจน' };
}
