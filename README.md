# Spin Fighter — Telegram Mini App

Готовая Telegram Mini App-версия игры **Spin Fighter: Reel Fury**. Приложение остаётся обычным статическим сайтом и одновременно использует Telegram WebApp SDK, когда открыто внутри Telegram.

**Играть:** https://jimbokl.github.io/spin-fighter-reel-fury/

![Spin Fighter: Reel Fury](public/og.png)

## Локальный запуск

```bash
npm install
npm run dev
```

Vite покажет локальный адрес, обычно `http://localhost:5173`. В обычном браузере Telegram-функции безопасно отключаются, а игровой процесс продолжает работать.

## Публикация

```bash
npm run build
```

Опубликуйте содержимое папки `dist/` на любом хостинге с **HTTPS**: Cloudflare Pages, Netlify, Vercel, GitHub Pages или своём сервере.

В репозитории уже настроен `.github/workflows/deploy-pages.yml`: каждый push в `main` собирает игру и публикует её через GitHub Pages.

## Подключение к Telegram

1. Создайте бота через [@BotFather](https://t.me/BotFather), если его ещё нет.
2. Опубликуйте приложение и получите публичный HTTPS-адрес.
3. В BotFather используйте `/newapp`, чтобы создать Main Mini App, либо `/setmenubutton`, чтобы добавить запуск в меню бота.
4. Передайте BotFather опубликованный HTTPS-адрес приложения.
5. Откройте Mini App из профиля или меню бота и проверьте его на iOS, Android и Telegram Desktop.

## Что уже подключено

- официальный Telegram WebApp SDK;
- `ready()` и автоматическое расширение окна;
- полноэкранный режим после нажатия «Начать бой»;
- фиксация портретной ориентации и красивый экран-подсказка в landscape;
- Telegram Back Button с возвратом на стартовый экран;
- safe area и динамический viewport;
- цвета системной шапки и нижней панели;
- подтверждение закрытия во время боя;
- haptic feedback для выбора, ударов, блока и результата;
- имя игрока из Telegram-профиля;
- фирменные Open Graph-превью, иконка и web app manifest;
- обычный браузерный режим для разработки.

Сейчас приложение полностью клиентское и не отправляет данные на сервер. `initDataUnsafe` используется только для отображения имени. Если появятся аккаунты, рейтинги, платежи или серверное сохранение прогресса, `initData` нужно валидировать на доверенном бэкенде.
