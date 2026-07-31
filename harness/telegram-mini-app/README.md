# Telegram Mini App Harness

Самодостаточный шаблон Telegram Mini App: локальная разработка, проверка production-сборки и публикация на GitHub Pages без глобально установленных пакетов.

## Создание проекта

Нужны Node.js 20+ и npm. Из корня репозитория выполните:

```bash
node harness/telegram-mini-app/create.mjs ./my-mini-app \
  --name "My Mini App" \
  --bot @MyExampleBot \
  --short-name arena
```

Генератор:

- рекурсивно копирует `template/`;
- заменяет `__APP_NAME__`, `__BOT_USERNAME__`, `__SHORT_NAME__` и эквиваленты вида `{{APP_NAME}}`;
- принимает username бота с `@` или без него, но не записывает Bot Token;
- отказывается работать с файлом, ссылкой или непустой папкой назначения;
- собирает проект во временной папке и переносит его в назначение только после успешной проверки токенов;
- использует только встроенные модули Node.js.

Справка:

```bash
node harness/telegram-mini-app/create.mjs --help
```

После генерации:

```bash
cd my-mini-app
npm install
cp .env.example .env
npm run dev
npm run verify
```

## BotFather

Перед настройкой подготовьте публичный HTTPS URL приложения, название, короткое описание, квадратный аватар и обложку 640×360.

- [ ] Создайте бота командой `/newbot` или выберите существующего.
- [ ] Не копируйте выданный Bot Token в HTML, JavaScript, `.env` с префиксом `VITE_` или GitHub Pages.
- [ ] Выполните `/newapp`, выберите бота и заполните название, описание, медиа, HTTPS URL и short name.
- [ ] Выполните `/setmenubutton`, укажите тот же HTTPS URL и подпись кнопки, например `Играть`.
- [ ] В `/mybots` → Bot Settings → Configure Mini App включите Main Mini App и укажите тот же URL.
- [ ] Проверьте прямую ссылку `https://t.me/BOT_USERNAME/SHORT_NAME`.
- [ ] Проверьте основную ссылку `https://t.me/BOT_USERNAME?startapp`.
- [ ] Откройте приложение минимум в Telegram Android, iOS и Desktop/Web.

BotFather хранит настройки отдельно от репозитория. После смены GitHub Pages URL обновите `/newapp`, menu button и Main Mini App.

## GitHub Pages

В созданном проекте:

```bash
git init
git add .
git commit -m "Initial Telegram Mini App"
git branch -M main
git remote add origin git@github.com:USER/REPOSITORY.git
git push -u origin main
```

Затем:

- [ ] Откройте GitHub → Settings → Pages.
- [ ] Выберите Source: **GitHub Actions**.
- [ ] Убедитесь, что workflow сборки завершился успешно.
- [ ] Откройте `https://USER.github.io/REPOSITORY/` в обычном приватном окне.
- [ ] Проверьте, что HTML, JavaScript, CSS, manifest, изображения и Telegram SDK отвечают `200`.
- [ ] Вставьте этот URL в BotFather и заново проверьте обе Telegram-ссылки.

Для project Pages все пути к frontend-ресурсам должны учитывать `/REPOSITORY/`. Шаблон использует относительные пути и production-проверки; не заменяйте их путями от корня вида `/assets/...` без соответствующей настройки base path.

## HTTPS и мобильный WebView

Telegram открывает Mini App только с публичного HTTPS origin.

- [ ] В production-коде нет `localhost`, `127.0.0.1` и HTTP-ресурсов.
- [ ] Все API, картинки, шрифты и аудио загружаются по HTTPS; mixed content отсутствует.
- [ ] Первая отрисовка и вызов `Telegram.WebApp.ready()` не зависят от медленного стороннего ресурса.
- [ ] Ошибка или отсутствие Telegram SDK не оставляет вечный белый экран в обычном браузере.
- [ ] Интерфейс учитывает viewport и safe-area Telegram.
- [ ] Проверены узкие Android WebView и портретная ориентация.
- [ ] В DevTools нет ошибок JavaScript, CSP, CORS и `404` на ассеты.

GitHub Pages подходит для статического frontend. Секреты, доверенная идентификация, платежи и авторитетное сохранение прогресса требуют отдельного HTTPS backend.

## Проверка `initData` на backend

`Telegram.WebApp.initDataUnsafe` удобно для отображения имени и аватара, но ему нельзя доверять при авторизации. Frontend должен отправить на backend исходную строку `Telegram.WebApp.initData` без самостоятельного изменения.

Backend обязан:

1. Извлечь `hash`, а остальные пары отсортировать по ключу и соединить через `\n` в `data_check_string`.
2. Получить secret key через HMAC-SHA256 с ключом `WebAppData` и значением Bot Token.
3. Посчитать HMAC-SHA256 от `data_check_string` с полученным secret key.
4. Сравнить подписи constant-time способом.
5. Проверить `auth_date`; типичный TTL сессии — 5–15 минут в зависимости от сценария риска.
6. Только после этого доверять `user.id`, `query_id` и другим полям и создавать собственную серверную сессию.

Bot Token должен храниться только в secret/environment backend или GitHub Actions secret, который не попадает в Pages artifact. Переменные `VITE_*` публичны по определению.

Официальное описание алгоритма: [Validating data received via the Mini App](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).

Минимальный безопасный обмен:

```text
Telegram WebView
  → frontend читает WebApp.initData
  → POST /api/session { initData }
  → backend проверяет подпись и auth_date
  → backend возвращает короткоживущую сессию
```

Статическая демоверсия без backend может использовать Telegram theme, viewport и haptics, но не должна выдавать награды, хранить платёжный баланс или принимать административные решения на основании `initDataUnsafe`.

## Финальный чеклист

- [ ] `npm run verify` проходит с чистой production-сборкой.
- [ ] GitHub Pages deployment зелёный, live URL отвечает `200`.
- [ ] BotFather содержит актуальный HTTPS URL и short name.
- [ ] Main Mini App и menu button открывают нужную версию.
- [ ] Bot Token отсутствует в Git, `dist/`, source maps и браузерных запросах.
- [ ] Backend валидирует `initData` и срок `auth_date`.
- [ ] Протестированы новый пользователь, возврат в приложение, Back Button и повторное открытие.

