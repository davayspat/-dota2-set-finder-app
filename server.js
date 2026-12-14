import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data', 'sets.json');
const PORT = Number(process.env.PORT || 3000);
const USER_AGENT = 'Dota2SetFinder/1.2 (+unofficial community inventory viewer)';
const INVENTORY_URL = 'https://steamcommunity.com/inventory';
const MAX_BODY = 16 * 1024;
const inventoryCache = new Map();
const ipHits = new Map();

const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon'
};
const normalize = value => String(value || '').normalize('NFKC').toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const qualityPrefixes = /^(?:genuine|inscribed|autographed|exalted|corrupted|heroic|unusual|auspicious|frozen|cursed|elder|legacy|standard|uncommon|rare|mythical|legendary|immortal|arcana)\s+/i;
const matchKeys = value => { const key = normalize(value); if (!key) return []; const stripped = normalize(key.replace(qualityPrefixes, '')); return stripped && stripped !== key ? [key, stripped] : [key]; };

function parseSteamInput(input) {
  const value = String(input || '').trim();
  if (/^\d{17}$/.test(value)) return { steamId: value };
  let url;
  try { url = new URL(value.includes('://') ? value : `https://${value}`); }
  catch { throw new Error('Вставьте корректную ссылку на Steam-профиль.'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Поддерживаются только HTTP(S)-ссылки Steam.');
  if (!/(^|\.)steamcommunity\.com$/i.test(url.hostname)) throw new Error('Поддерживаются только ссылки steamcommunity.com.');
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] === 'profiles' && /^\d{17}$/.test(parts[1] || '')) return { steamId: parts[1] };
  if (parts[0] === 'id' && parts[1] && parts.length === 2) return { vanity: decodeURIComponent(parts[1]) };
  throw new Error('Нужна ссылка вида steamcommunity.com/id/имя или /profiles/SteamID64.');
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 18000) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': USER_AGENT, ...(options.headers || {}) } });
}

async function resolveSteamId(parsed) {
  if (parsed.steamId) return parsed.steamId;
  if (process.env.STEAM_API_KEY) {
    const u = new URL('https://api.steampowered.com/ISteamUser/ResolveVanityURL/v1/');
    u.searchParams.set('key', process.env.STEAM_API_KEY);
    u.searchParams.set('vanityurl', parsed.vanity);
    const response = await fetchWithTimeout(u);
    if (response.ok) {
      const json = await response.json();
      if (json.response?.success === 1 && /^\d{17}$/.test(json.response.steamid || '')) return json.response.steamid;
    }
  }
  const response = await fetchWithTimeout(`https://steamcommunity.com/id/${encodeURIComponent(parsed.vanity)}/?xml=1`);
  if (!response.ok) throw new Error('Не удалось найти Steam-профиль. Попробуйте ссылку /profiles/SteamID64 или настройте STEAM_API_KEY.');
  const xml = await response.text();
  const id = xml.match(/<steamID64>(\d{17})<\/steamID64>/)?.[1];
  if (!id) throw new Error('Steam не разрешил короткую ссылку. Попробуйте /profiles/SteamID64 или добавьте STEAM_API_KEY в настройки сервера.');
  return id;
}

async function fetchSteamJson(url, attempt = 0) {
  let response;
  try { response = await fetchWithTimeout(url); }
  catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') throw new Error('Steam не ответил вовремя. Попробуйте ещё раз.');
    throw new Error('Не удалось подключиться к Steam. Попробуйте позже.');
  }
  if (response.status === 429 && attempt < 2) { await sleep(900 * (attempt + 1)); return fetchSteamJson(url, attempt + 1); }
  if (response.status === 403) throw new Error('Инвентарь закрыт или Steam запретил просмотр. Сделайте инвентарь Dota 2 публичным.');
  if (response.status === 429) throw new Error('Steam временно ограничил запросы. Подождите минуту и попробуйте снова.');
  if (!response.ok) throw new Error(`Steam вернул ошибку HTTP ${response.status}.`);
  try { return await response.json(); } catch { throw new Error('Steam вернул ответ в неожиданном формате.'); }
}

async function getInventory(steamId) {
  const cached = inventoryCache.get(steamId);
  if (cached && by > Date.now()) return cached.items;
  const items = [];
  let cursor = null;
  for (let page = 0; page < 100; page++) {
    const url = new URL(`${INVENTORY_URL}/${steamId}/570/2`);
    url.searchParams.set('l', 'english');
    url.searchParams.set('count', '2000');
    if (cursor) url.searchParams.set('start_assetid', cursor);
    const data = await fetchSteamJson(url);
    if (Number(data.success) !== 1) {
      if (data.Error) throw new Error(`Steam: ${data.Error}`);
      throw new Error('Steam не вернул инвентарь Dota 2. Проверьте настройки приватности профиля и инвентаря.');
    }
    const descriptions = new Map((data.descriptions || []).map(d => [`${d.classid}_${d.instanceid || '0'}`, d]));
    for (const asset of data.assets || []) {
  const d = descriptions.get(`${asset.classid}_${asset.instanceid || '0'}`) || {};
  const tags = (d.tags || []).map(t => ({
    category: t.category || '',
    name: t.localized_tag_name || '',
    internal: t.internal_name || ''
  }));

  items.push({
    name: d.name || '',
    marketHashName: d.market_hash_name || '',
    classid: String(asset.classid || ''),
    instanceid: String(asset.instanceid || ''),
    amount: Math.max(1, Number(asset.amount || 1)),
    icon: d.icon_url
      ? `https://community.cloudflare.steamstatic.com/economy/image/${d.icon_url}`
      : '',
    hero: tags.find(t => t.category.toLowerCase() === 'hero')?.name || '',
    rarity: tags.find(t => t.category.toLowerCase() === 'rarity')?.name || '',
    marketable: Number(d.marketable) === 1,
    tradable: Number(d.tradable) === 1,
    gems: (d.descriptions || [])
      .map(x => String(x.value || '').replace(/<[^>]*>/g, ' ').trim())
      .filter(x => /gem\s*:/i.test(x)),
    tags
  });
}
      const tags = (d.tags || []).map(t => ({ category: t.category || '', name: t.localized_tag_name || '', internal: t.internal_name || '' }));
      items.push({
  name: d.name || '',
  marketHashName: d.market_hash_name || '',
  classid: String(asset.classid || ''),
  instanceid: String(asset.instanceid || ''),
  amount: Math.max(1, Number(asset.amount || 1)),
  icon: d.icon_url
    ? `https://community.cloudflare.steamstatic.com/economy/image/${d.icon_url}`
    : '',
  hero: tags.find(t => t.category.toLowerCase() === 'hero')?.name || '',
  rarity: tags.find(t => t.category.toLowerCase() === 'rarity')?.name || '',
  marketable: Number(d.marketable) === 1,
  tradable: Number(d.tradable) === 1,
  gems: (d.descriptions || [])
    .map(x => String(x.value || '').replace(/<[^>]*>/g, ' ').trim())
    .filter(x => /gem\s*:/i.test(x)),
  tags
});
        classid: String(asset.classid || ''), instanceid: String(asset.instanceid || ''),
        amount: Math.max(1, Number(asset.amount || 1)),
        icon: d.icon_url ? `https://community.cloudflare.steamstatic.com/economy/image/${d.icon_url}` : '',
        tags
      });
    }
    if (!data.more_items || !data.last_assetid) { cursor = null; break; }
    cursor = String(data.last_assetid);
    if (items.length > 200000) throw new Error('Инвентарь слишком большой для безопасной обработки.');
    if (page === 99) throw new Error('Steam вернул слишком много страниц инвентаря. Попробуйте позже.');
  }
  inventoryCache.set(steamId, { items, expiresAt: Date.now() + 60_000 });
  return items;
}

async function readCatalog() {
  try {
    const raw = JSON.parse(await fs.readFile(DATA, 'utf8'));
    return Array.isArray(raw) ? { source: 'legacy-json', updatedAt: null, sets: raw } : { source: raw.source || 'unknown', updatedAt: raw.updatedAt || null, sets: Array.isArray(raw.sets) ? raw.sets : [] };
  } catch { return { source: 'empty', updatedAt: null, sets: [] }; }
}

function analyzeInventory(inventory, catalog) {
  const owned = new Map();
  const ownedImages = new Map();

  for (const item of inventory) {
    const keys = new Set([...matchKeys(item.name), ...matchKeys(item.marketHashName)]);

    for (const key of keys) {
      owned.set(key, (owned.get(key) || 0) + item.amount);
      if (item.icon) ownedImages.set(key, item.icon);
    }
  }
  return catalog.map(set => {
    const required = (set.items || []).map(item => {
      const aliases = typeof item === 'string' ? [item] : [item.marketHashName, item.name, item.internalName, ...(item.aliases || [])].filter(Boolean);
      const count = aliases.reduce((max, alias) => Math.max(max, ...matchKeys(alias).map(key => owned.get(key) || 0)), 0);
      return { name: typeof item === 'string' ? item : (item.name || item.marketHashName || item.internalName || 'Предмет'), count };
    });
    const foundItems = required.filter(item => item.count > 0);
    const found = foundItems.length;
    return {
      id: set.id || `${set.hero || 'hero'}-${set.setName || 'set'}`,
      setName: set.setName || 'Без названия', hero: set.hero || 'Неизвестный герой',
      image: set.image || (set.items || []).find(item => typeof item === 'object' && item.image)?.image || '',
itemImages: (set.items || []).flatMap(item => {
  const aliases = typeof item === 'string'
    ? [item]
    : [item.marketHashName, item.name, item.internalName, ...(item.aliases || [])].filter(Boolean);

  const image = aliases
    .flatMap(alias => matchKeys(alias))
    .map(key => ownedImages.get(key))
    .find(Boolean);

  return image ? [image] : [];
}),
found, total: required.length, complete: required.length > 0 && found === required.length,
      missing: required.filter(item => !item.count).map(item => item.name),
      ownedItems: foundItems.map(item => item.name)
    };
  }).filter(set => set.found > 0)
    .sort((a, b) => Number(b.complete) - Number(a.complete) || (b.found / Math.max(1, b.total)) - (a.found / Math.max(1, a.total)) || b.found - a.found || a.setName.localeCompare(b.setName));
}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(payload);
}

async function readBody(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY) throw new Error('Слишком большой запрос.');
  }
  try { return JSON.parse(body || '{}'); } catch { throw new Error('Некорректный JSON-запрос.'); }
}

function rateLimit(req) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const record = ipHits.get(ip) || { start: now, count: 0 };
  if (now - record.start > 10 * 60_000) { record.start = now; record.count = 0; }
  record.count++;
  ipHits.set(ip, record);
  if (ipHits.size > 5000) for (const [key, value] of ipHits) if (now - value.start > 20 * 60_000) ipHits.delete(key);
  return record.count <= 25;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/api/health') {
      const catalog = await readCatalog();
      return json(res, 200, { ok: true, catalogSets: catalog.sets.length, catalogUpdatedAt: catalog.updatedAt, catalogSource: catalog.source });
    }
    if (req.method === 'GET' && url.pathname === '/api/catalog') {
      const catalog = await readCatalog();
      return json(res, 200, { count: catalog.sets.length, updatedAt: catalog.updatedAt, source: catalog.source });
    }
    if (req.method === 'POST' && url.pathname === '/api/analyze') {
      if (!rateLimit(req)) return json(res, 429, { error: 'Слишком много запросов с этого адреса. Попробуйте через 10 минут.' });
      const body = await readBody(req);
      const parsed = parseSteamInput(body.profile);
      const steamId = await resolveSteamId(parsed);
      const [inventory, catalogData] = await Promise.all([getInventory(steamId), readCatalog()]);
      const sets = analyzeInventory(inventory, catalogData.sets);
      return json(res, 200, { steamId, inventoryCount: inventory.reduce((n, item) => n + item.amount, 0), matchedSets: sets.length, catalogCount: catalogData.sets.length, catalogUpdatedAt: catalogData.updatedAt, catalogSource: catalogData.source, sets });
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const requested = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
      const file = path.resolve(PUBLIC, `.${requested}`);
      if (!file.startsWith(`${PUBLIC}${path.sep}`) && file !== path.join(PUBLIC, 'index.html')) return json(res, 403, { error: 'Forbidden' });
      let contents;
      try { contents = await fs.readFile(file); } catch { return json(res, 404, { error: 'Not found' }); }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': path.extname(file) === '.html' ? 'no-cache' : 'public, max-age=3600' });
      return res.end(req.method === 'HEAD' ? undefined : contents);
    }
    return json(res, 404, { error: 'Not found' });
  } catch (error) {
    const message = error?.message || 'Внутренняя ошибка сервера.';
    const status = /Слишком большой запрос/.test(message) ? 413 : /Steam|инвентар|профил|ссылк|коррект|короткую/i.test(message) ? 400 : 500;
    return json(res, status, { error: message });
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`Dota 2 Set Finder запущен на порту ${PORT}`));
