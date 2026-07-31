# __APP_NAME__

Telegram Mini App для [@__BOT_USERNAME__](https://t.me/__BOT_USERNAME__).

- Direct Mini App: https://t.me/__BOT_USERNAME__/__SHORT_NAME__
- Main Mini App: https://t.me/__BOT_USERNAME__?startapp

## Локальный запуск

```bash
npm install
cp .env.example .env
npm run dev
```

Перед публикацией:

```bash
npm run verify
```

## Публикация

1. Отправьте репозиторий в GitHub.
2. В Settings → Pages выберите GitHub Actions.
3. Дождитесь успешного deployment и проверьте HTTPS URL.
4. Укажите URL в `/newapp`, `/setmenubutton` и Main Mini App через BotFather.

Bot Token нельзя хранить во frontend. Для доверенной авторизации отправляйте `Telegram.WebApp.initData` на backend и проверяйте подпись по [официальному алгоритму Telegram](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).

