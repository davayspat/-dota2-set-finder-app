# Dota 2 Set Finder

Неофициальный веб-сайт для поиска косметических сетов Dota 2 по публичному инвентарю Steam. Приложение получает предметы пользователя, сопоставляет их с составом наборов из игрового каталога и показывает полные/частичные совпадения.

## Что реализовано

- Принимает SteamID64, `steamcommunity.com/id/name` и `steamcommunity.com/profiles/SteamID64`.
- Получает инвентарь Dota 2 (AppID `570`, context `2`) через публичный Steam Community inventory endpoint, с постраничной загрузкой.
- Не запрашивает пароль Steam, Steam Guard или доступ к аккаунту.
- Сопоставляет отдельные предметы с каталогом наборов, учитывает обычные варианты качества в названиях (Genuine, Inscribed, Autographed и др.).
- Показывает героя, название сета, изображение, число найденных частей, полные и недостающие предметы.
- Кэширует инвентарь на минуту, ограничивает частоту запросов, ограничивает размер тела запроса и количество страниц.
- Обновляет каталог из актуального `items_game.txt` с помощью `npm run catalog:update`.
- Содержит Dockerfile, Railway config, Render blueprint и GitHub Actions для периодического обновления каталога.
- Работает на Node.js 20+ без npm-зависимостей.

## Локальный запуск

```bash
cp .env.example .env
npm run check
npm run catalog:update
npm start
```

Откройте `http://localhost:3000`.

`STEAM_API_KEY` необязателен для прямых ссылок `/profiles/SteamID64`, но рекомендуется для коротких ссылок `/id/name`. Создать ключ можно в Steam Web API Key page. Храните его только в переменных окружения сервера; никогда не вставляйте его в браузерный JavaScript или публичный репозиторий.

## Каталог косметики

Каталог формируется из `items_game.txt`. Импортёр пытается извлечь только те связи комплектов и предметов, которые явно присутствуют в игровых данных (`item_sets` и/или поле `item_set`). Если Valve меняет формат файла или upstream-репозиторий временно недоступен, импортёр завершится с ошибкой и не затрёт предыдущий рабочий каталог.

```bash
npm run catalog:update
```

После успешного импорта в `data/sets.json` сохраняются наборы, герои, изображения предметов и алиасы названий. GitHub Actions обновляет каталог еженедельно и коммитит изменения. Для этого включите Actions в репозитории и разрешите workflow запись в Contents (Settings → Actions → General → Workflow permissions → Read and write permissions).

**Ограничение точности:** Steam возвращает публичные описания предметов, а не гарантированную связь каждого предмета с полным набором. Часть предметов не входит в наборы, часть наборов может быть не размечена в дампе игры, а названия могут иметь стили/варианты. Поэтому нельзя честно обещать 100% полноту сопоставления. Сайт показывает только совпадения с тем составом, который удалось подтвердить игровыми данными.

## Настройки окружения

| Переменная | Обязательна | Назначение |
|---|---:|---|
| `PORT` | нет | Порт HTTP-сервера, по умолчанию 3000 |
| `STEAM_API_KEY` | нет | Steam ResolveVanityURL для коротких ссылок |
| `ITEMS_GAME_URL` | нет | Переопределить URL `items_game.txt` |

## API

- `GET /api/health` — статус сервера, размер и дата каталога.
- `GET /api/catalog` — метаданные каталога.
- `POST /api/analyze` — JSON `{ "profile": "https://steamcommunity.com/id/name" }`.

Ответ анализа содержит `steamId`, `inventoryCount`, `matchedSets`, `catalogCount`, `catalogUpdatedAt`, `catalogSource` и `sets[]`. Каждый сет содержит `setName`, `hero`, `image`, `found`, `total`, `complete`, `missing` и `ownedItems`.

## Публикация

### Railway

1. Создайте GitHub-репозиторий и загрузите туда проект.
2. В Railway создайте Project → Deploy from GitHub Repo и выберите репозиторий.
3. Railway использует `railway.json` и запускает `npm start`.
4. В Variables можно добавить `STEAM_API_KEY` (необязательно).
5. В Settings → Networking создайте публичный домен.
6. После первого деплоя откройте Deploy Logs и проверьте `/api/health`.

### Render

1. Создайте Web Service из GitHub-репозитория.
2. Render обнаружит `render.yaml` или задайте Build Command `npm install` и Start Command `npm start`.
3. Добавьте `STEAM_API_KEY` (необязательно) в Environment.
4. Убедитесь, что `data/sets.json` включён в репозиторий: файловая система бесплатного web service может быть эфемерной.

### Docker

```bash
docker build -t dota2-set-finder .
docker run --rm -p 3000:3000 --env-file .env dota2-set-finder
```

## Steam и приватность

Инвентарь должен быть публичным (Profile Details → Inventory privacy → Public). Если инвентарь приватный или Steam ограничивает запросы, сайт покажет соответствующую ошибку. Не пытайтесь обходить приватность пользователя. Steam Web API `ResolveVanityURL` требует ключа; публичный Steam Community endpoint для инвентаря не гарантирует SLA и может ограничивать частоту запросов.

Официальная документация Steam: https://partner.steamgames.com/doc/webapi/ISteamUser и https://partner.steamgames.com/doc/webapi_overview.

## Лицензии и бренд

Dota 2, игровые данные и изображения принадлежат Valve и соответствующим авторам. Это независимый фанатский проект, не связанный с Valve или Steam. Используйте данные в соответствии с условиями источников и правами владельцев.
