
const form = document.getElementById('search-form');
const profileInput = document.getElementById('profile');
const submitButton = document.getElementById('submit');
const statusBox = document.getElementById('status');
const resultsBox = document.getElementById('results');

function showStatus(message, type = 'info') {
  statusBox.className = `status ${type}`;
  statusBox.textContent = message;
}

function hideStatus() {
  statusBox.classList.add('hidden');
}

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

function renderSets(data) {
  const sets = data.sets || [];

  document.getElementById('inventory-count').textContent =
    Number(data.inventoryCount || 0).toLocaleString('ru-RU');

  document.getElementById('sets-count').textContent = sets.length;
  document.getElementById('complete-count').textContent =
    sets.filter(set => set.complete).length;

  document.getElementById('result-count').textContent =
    `${sets.length} сетов`;

  const rows = document.getElementById('set-rows');

  if (!sets.length) {
    rows.innerHTML = `
      <tr>
        <td colspan="4">
          ${data.catalogCount === 0
            ? 'Каталог сетов пока не загружен. Инвентарь прочитан, но сравнивать его пока не с чем.'
            : 'Совпадений не найдено. Возможно, в инвентаре нет предметов из каталога.'}
        </td>
      </tr>`;
  } else {
    rows.innerHTML = sets.map(set => {
      const images = (set.itemImages || (set.image ? [set.image] : []))
  .slice(0, 8)
  .map((url, index) => `<img class="set-image" src="${escapeHTML(url)}" alt="Предмет ${index + 1}" loading="lazy" https://github.com/davayspat/-dota2-set-finder-app/blob/main/public%2Fapp.js>`)
  .join('');
const image = images || '<span>Нет изображений</span>';

      const owned = (set.ownedItems || [])
        .map(item => escapeHTML(item))
        .join(', ');

      return `
        <tr>
          <td>
            <strong>${escapeHTML(set.setName)}</strong>
            <div class="set-progress">
              ${set.complete ? 'Полный комплект' : 'Неполный комплект'}
            </div>
          </td>
          <td>${escapeHTML(set.hero)}</td>
          <td>${set.found}/${set.total}<br><small>${owned}</small></td>
          <td><div class="set-images">${image}</div></td>
        </tr>`;
    }).join('');
  }

  resultsBox.classList.remove('hidden');
  resultsBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

form.addEventListener('submit', async event => {
  event.preventDefault();

  const profile = profileInput.value.trim();

  if (!profile) {
    showStatus('Вставь ссылку на Steam-профиль.', 'error');
    return;
  }

  submitButton.disabled = true;
  submitButton.querySelector('span').textContent = 'Сканируем...';
  resultsBox.classList.add('hidden');
  hideStatus();
  showStatus('Подключаемся к Steam и читаем инвентарь. Это может занять некоторое время.');

  try {
    const response = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Не удалось проанализировать профиль.');
    }

    renderSets(data);

    if (data.catalogCount === 0) {
      showStatus(
        `Инвентарь прочитан: ${Number(data.inventoryCount || 0).toLocaleString('ru-RU')} предметов. Но каталог сетов пока пуст — нужно добавить данные о комплектах.`,
        'warning'
      );
    } else {
      showStatus(
        `Готово! Проверено предметов: ${Number(data.inventoryCount || 0).toLocaleString('ru-RU')}. Найдено комплектов: ${data.matchedSets}.`,
        'success'
      );
    }
  } catch (error) {
    showStatus(error.message || 'Произошла ошибка. Попробуй ещё раз.', 'error');
  } finally {
    submitButton.disabled = false;
    submitButton.querySelector('span').textContent = 'Найти сеты';
  }
});

fetch('/api/health')
  .then(response => response.json())
  .then(data => {
    if (data.ok && data.catalogSets === 0) {
      console.info('Dota 2 Set Finder: каталог комплектов ещё не загружен.');
    }
  })
  .catch(() => {
    console.info('Сервер пока недоступен или сайт открыт без подключения к серверу.');
  });
