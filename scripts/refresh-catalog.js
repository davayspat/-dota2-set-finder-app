
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(ROOT, 'data', 'sets.json');

const SOURCES = [
  process.env.ITEMS_GAME_URL,
  'https://raw.githubusercontent.com/SteamDatabase/GameTracking-Dota2/master/game/dota/scripts/items/items_game.txt',
  'https://raw.githubusercontent.com/dotabuff/d2vpkr/master/dota/scripts/items/items_game.txt'
].filter(Boolean);

const LOCALIZATION_URLS = [
  'https://raw.githubusercontent.com/dotabuff/d2vpkr/master/dota/resource/localization/items_english.txt',
  'https://raw.githubusercontent.com/SteamDatabase/GameTracking-Dota2/master/game/dota/resource/localization/items_english.txt'
];

const UA = 'Dota2SetFinder catalog updater';

function tokenize(input) {
  const tokens = [];
  let i = 0;

  while (i < input.length) {
    const c = input[i];

    if (/\s/.test(c)) { i++; continue; }

    if (c === '/' && input[i + 1] === '/') {
      while (i < input.length && input[i] !== '\n') i++;
      continue;
    }

    if (c === '"') {
      i++;
      let value = '';

      while (i < input.length) {
        if (input[i] === '\\' && i + 1 < input.length) {
          value += input[i + 1];
          i += 2;
          continue;
        }
        if (input[i] === '"') { i++; break; }
        value += input[i++];
      }

      tokens.push(value);
      continue;
    }

    if (c === '{' || c === '}') {
      tokens.push(c);
      i++;
      continue;
    }

    let value = '';
    while (i < input.length && !/[\s{}"]/.test(input[i])) {
      if (input[i] === '/' && input[i + 1] === '/') break;
      value += input[i++];
    }

    if (value) tokens.push(value);
    else i++;
  }

  return tokens;
}

function parseVdf(text) {
  const tokens = tokenize(text);
  let pos = 0;

  function readObject() {
    const object = {};

    while (pos < tokens.length) {
      if (tokens[pos] === '}') {
        pos++;
        break;
      }

      const key = tokens[pos++];

      if (tokens[pos] === '{') {
        pos++;
        const value = readObject();

        if (object[key] === undefined) object[key] = value;
        else if (Array.isArray(object[key])) object[key].push(value);
        else object[key] = [object[key], value];
      } else {
        const value = tokens[pos++] ?? '';

        if (object[key] === undefined) object[key] = value;
        else if (Array.isArray(object[key])) object[key].push(value);
        else object[key] = [object[key], value];
      }
    }

    return object;
  }

  return readObject();
}

const list = value =>
  value == null ? [] : Array.isArray(value) ? value : [value];

const asObject = value =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

const toStringValue = value =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

async function getText(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(60000)
  });

  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.text();
}

let raw = '';
let sourceUsed = '';
let lastError = null;

for (const source of SOURCES) {
  try {
    console.log(`Пробуем источник: ${source}`);
    const candidate = await getText(source);

    if (candidate.length < 1000000) {
      throw new Error('Файл подозрительно маленький');
    }

    raw = candidate;
    sourceUsed = source;
    break;
  } catch (error) {
    lastError = error;
    console.warn(`Источник недоступен: ${error.message}`);
  }
}

if (!raw) {
  throw new Error(`Не удалось скачать items_game.txt. ${lastError?.message || ''}`);
}

console.log('Разбираем игровой файл...');
const parsed = parseVdf(raw);
const game = asObject(parsed.items_game || parsed);
const definitions = asObject(game.items);

if (Object.keys(definitions).length < 100) {
  throw new Error('Не найдены определения предметов.');
}

let tokens = {};

for (const url of LOCALIZATION_URLS) {
  try {
    const localization = parseVdf(await getText(url));
    tokens = asObject(asObject(localization.lang).Tokens || localization.Tokens);
    if (Object.keys(tokens).length) break;
  } catch (error) {
    console.warn(`Локализация недоступна: ${error.message}`);
  }
}

const localize = value => {
  const key = String(value || '').replace(/^#/, '');
  return toStringValue(tokens[key]) || String(value || '').replace(/^#/, '');
};

const itemIdByInternalName = new Map();

for (const [id, definition] of Object.entries(definitions)) {
  const def = asObject(definition);
  if (def.name) itemIdByInternalName.set(String(def.name), String(id));
}

let heroNames = new Map();

try {
  const response = await fetch(
    'https://www.dota2.com/datafeed/herolist?language=english',
    { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) }
  );

  if (response.ok) {
    const data = await response.json();

    for (const hero of data.result?.data?.heroes || []) {
      const slug = String(hero.name || '').replace(/^npc_dota_hero_/, '');
      heroNames.set(
        slug,
        hero.name_loc || hero.name_english_loc || slug.replace(/_/g, ' ')
      );
    }
  }
} catch {
  console.warn('Список героев не загрузился.');
}

function resolveItemId(reference) {
  const value = toStringValue(reference);

  if (definitions[value]) return value;
  return itemIdByInternalName.get(value) || '';
}

function getMembers(setDefinition) {
  const def = asObject(setDefinition);
  const members = new Set();

  const source = asObject(
    def.items || def.item_definitions || def.itemdefs
  );

  for (const [key, value] of Object.entries(source)) {
    const candidates = [key, value];

    if (value && typeof value === 'object') {
      candidates.unshift(value.itemdef, value.item_id, value.id, value.name);
    }

    for (const candidate of candidates) {
      const id = resolveItemId(candidate);
      if (id) {
        members.add(id);
        break;
      }
    }
  }

  return [...members];
}

function heroFrom(definition, fallback = {}) {
  const candidates = [
    asObject(definition).used_by_heroes,
    asObject(fallback).used_by_heroes
  ];

  for (const candidate of candidates) {
    const object = asObject(candidate);
    const names = Object.keys(object).length
      ? Object.keys(object)
      : list(candidate).map(toStringValue);

    const token = names.find(name => name.startsWith('npc_dota_hero_')) || names[0];

    if (token) {
      const slug = token.replace(/^npc_dota_hero_/, '');
      return heroNames.get(slug) || slug.replace(/_/g, ' ');
    }
  }

  return 'Неизвестный герой';
}

const sets = new Map();
const setDefinitions = asObject(game.item_sets || game.itemsets);

for (const [key, value] of Object.entries(setDefinitions)) {
  const def = asObject(value);
  const members = getMembers(def);

  if (!members.length) continue;

  sets.set(String(key), {
    key: String(key),
    name: localize(def.name || def.item_set_name || def.set_name || key),
    hero: heroFrom(def),
    members
  });
}

for (const [id, value] of Object.entries(definitions)) {
  const def = asObject(value);
  const setKey = toStringValue(def.item_set || def.set_name || def.itemset);

  if (!setKey) continue;

  if (!sets.has(setKey)) {
    sets.set(setKey, {
      key: setKey,
      name: localize(setKey),
      hero: heroFrom(def),
      members: []
    });
  }

  const group = sets.get(setKey);

  if (!group.members.includes(String(id))) {
    group.members.push(String(id));
  }

  if (group.hero === 'Неизвестный герой') {
    group.hero = heroFrom(def);
  }
}

const outputSets = [];

for (const [key, set] of sets) {
  const members = [...new Set(set.members)]
    .map(id => ({ id, def: asObject(definitions[id]) }))
    .filter(entry => Object.keys(entry.def).length);

  if (!members.length) continue;

  const hero = set.hero !== 'Неизвестный герой'
    ? set.hero
    : heroFrom(members[0].def);

  const items = members.map(({ id, def }) => {
    const internalName = toStringValue(def.name);
    const token = toStringValue(def.item_name || def.name);

    const displayName =
      localize(token) || localize(internalName) || internalName || `Item ${id}`;

    const aliases = [...new Set([
      displayName,
      localize(internalName),
      token.replace(/^#/, ''),
      internalName
    ].filter(Boolean))];

    const imageName = toStringValue(def.image_inventory).replace(/^\//, '');

    const image = imageName
      ? `https://cdn.cloudflare.steamstatic.com/apps/570/icons/${imageName}.png`
      : '';

    return {
      id,
      name: displayName,
      marketHashName: displayName,
      internalName,
      aliases,
      image
    };
  });

  const setName = localize(set.name || key).replace(/[_]/g, ' ').trim();

  outputSets.push({
    id: String(key),
    setName: setName || String(key),
    hero,
    image: items.find(item => item.image)?.image || '',
    items
  });
}

if (!outputSets.length) {
  throw new Error(
    'Не удалось извлечь сеты с явным составом. Старый каталог оставлен без изменений.'
  );
}

outputSets.sort((a, b) =>
  a.hero.localeCompare(b.hero) || a.setName.localeCompare(b.setName)
);

const result = {
  source: sourceUsed,
  updatedAt: new Date().toISOString(),
  sets: outputSets
};

await fs.mkdir(path.dirname(OUTPUT), { recursive: true });

const temp = `${OUTPUT}.tmp`;
await fs.writeFile(temp, JSON.stringify(result));
await fs.rename(temp, OUTPUT);

console.log(
  `Готово: ${outputSets.length} наборов, ` +
  `${outputSets.reduce((n, set) => n + set.items.length, 0)} предметов.`
);
console.log(`Сохранено: ${path.relative(ROOT, OUTPUT)}`);
