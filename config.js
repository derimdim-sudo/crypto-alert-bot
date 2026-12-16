import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(__dirname, '.env');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(envPath);

export const config = {
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
  symbols: (process.env.SYMBOLS || 'BTCUSDT,ETHUSDT,SOLUSDT')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean),
  checkIntervalMinutes: Number(process.env.CHECK_INTERVAL_MINUTES || 5),
  priceMoveThresholdPct: Number(process.env.PRICE_MOVE_THRESHOLD_PCT || 2.5),
  rsiOversold: Number(process.env.RSI_OVERSOLD || 30),
  rsiOverbought: Number(process.env.RSI_OVERBOUGHT || 70),
  summaryHours: (process.env.SUMMARY_HOURS || '8,20')
    .split(',')
    .map((h) => Number(h.trim()))
    .filter((h) => !Number.isNaN(h) && h >= 0 && h <= 23),
  cooldownMinutes: Number(process.env.COOLDOWN_MINUTES || 60),
  stateFile: path.join(__dirname, 'state.json'),
};
