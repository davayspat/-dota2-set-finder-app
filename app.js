const form = document.querySelector('#search-form');
const input = document.querySelector('#profile');
const button = document.querySelector('#submit');
const statusBox = document.querySelector('#status');
const results = document.querySelector('#results');
const rows = document.querySelector('#set-rows');

function showStatus(message, type = '') { statusBox.textContent = message; statusBox.className = `status ${type}`; }
function plural(n, one, few, many) { const x = Math.abs(n) % 100; const last = x % 10; if (x > 10 && x < 20) return many; if (last > 1 && last < 5) return few; if (last === 1) return one; return many; }
function safeImage(url) { try { const parsed = new URL(url); return ['https:', 'http:'].includes(parsed.protocol) ? parsed.href : ''; } catch { return ''; } }

fetch('/api/catalog').then(r => r.json()).then(data => {
  const note = document.querySelector('.catalog-note');
  if (!note) return;
  note.textContent = data.count
    ? `В каталоге ${data.count.toLocaleString('ru-RU')} комплектов. Дата обновления: ${data.updatedAt ? new Date(data.updatedAt).toLocaleDateString('ru-RU') : 'не указана'}. Состав зависит от доступных игровых данных.`
    : 'Каталог комплектов пока не загружен. После установки запустите npm run catalog:update на сервере.';
}).catch(() => {});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  results.classList.add('hidden');
  statusBox.classList.remove('hidden');
  statusBox.className = 'status';
  showStatus('Подключаемся к Steam и проверяем инвентарь…');
  button.disabled = true;
  button.querySelector('span').textContent = 'Сканируем…';
  try {
    const response = await fetch('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profile: input.value }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось выполнить поиск.');
    document.querySelector('#inventory-count').textContent = data.inventoryCount.toLocaleString('ru-RU');
    document.querySelector('#sets-count').textContent = data.matchedSets.toLocaleString('ru-RU');
    document.querySelector('#complete-count').textContent = data.sets.filter(s => s.complete).length.toLocaleString('ru-RU');
    const note = document.querySelector('.catalog-note');
    if (note) note.textContent = data.catalogCount ? `В каталоге ${data.catalogCount.toLocaleString('ru-RU')} комплектов. Показаны полные и частичные совпадения.` : 'Каталог комплектов пуст. На сервере выполните npm run catalog:update.';
    document.querySelector('#result-count').textContent = `${data.matchedSets} ${plural(data.matchedSets, 'сет', 'сета', 'сетов')}`;
    rows.replaceChildren();
    if (!data.sets.length) {
      const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 4; td.textContent = 'Совпадений пока нет. Возможно, каталог комплектов ещё не заполнен или предметы не входят в известные сеты.'; td.className = 'hero-name'; tr.append(td); rows.append(tr);
    }
    for (const set of data.sets) {
      const tr = document.createElement('tr');
      const name = document.createElement('td'); name.className = 'set-name'; name.textContent = set.setName;
      if (set.complete) { const tag = document.createElement('span'); tag.className = 'complete-tag'; tag.textContent = 'Полный'; name.append(tag); }
      const hero = document.createElement('td'); hero.className = 'hero-name'; hero.textContent = set.hero;
      const composition = document.createElement('td'); composition.className = 'progress'; const strong = document.createElement('strong'); strong.textContent = `${set.found}/${set.total}`; composition.append(strong, document.createTextNode(' предметов')); if (set.missing?.length) { const missing = document.createElement('small'); missing.className = 'missing-items'; missing.textContent = `Не хватает: ${set.missing.slice(0, 3).join(', ')}${set.missing.length > 3 ? ` и ещё ${set.missing.length - 3}` : ''}`; composition.append(missing); }
      const imageCell = document.createElement('td'); const imageUrl = safeImage(set.image);
      if (imageUrl) { const img = document.createElement('img'); img.className = 'set-image'; img.src = imageUrl; img.alt = set.setName; img.loading = 'lazy'; img.onerror = () => { const fallback = document.createElement('div'); fallback.className = 'empty-image'; fallback.textContent = 'Нет изображения'; img.replaceWith(fallback); }; imageCell.append(img); }
      else { const fallback = document.createElement('div'); fallback.className = 'empty-image'; fallback.textContent = 'Нет изображения'; imageCell.append(fallback); }
      tr.append(name, hero, composition, imageCell); rows.append(tr);
    }
    showStatus(`Готово. Проверено ${data.inventoryCount} предметов инвентаря.`);
    results.classList.remove('hidden');
  } catch (error) { showStatus(error.message, 'error'); }
  finally { button.disabled = false; button.querySelector('span').textContent = 'Найти сеты'; }
});
