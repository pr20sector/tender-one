# Развёртывание и обновление Tender One на сервере (Ubuntu + Node.js 20+ + MySQL 5.7+ + PM2 + Nginx)

## 1. Импорт схемы в существующую базу `tender` (phpMyAdmin)
Файл `deploy/schema.sql` полностью совместим с **MySQL 5.7.44+** и не содержит `CREATE DATABASE` / `USE`:

1. Откройте **phpMyAdmin**, выберите слева уже созданную базу данных **`tender`**.
2. Перейдите на вкладку **Импорт**, выберите `deploy/schema.sql` и нажмите **Вперёд / Импорт**.
3. Будут созданы 9 таблиц: `clients`, `client_workspaces`, `client_workflow`, `client_comments`, `client_subscriptions`, `contact_requests`, `owner_settings`, `issue_reports`, `company_staff`.

## 2. Настройка `.env`
Скопируйте `.env.example` в `.env` в каталоге проекта (например, `/var/www/agroTec/.env`) и заполните:

```env
NODE_ENV=production
PORT=3000
APP_URL="https://selik.by"

MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_DATABASE=tender
MYSQL_USER=пользователь_бд
MYSQL_PASSWORD=пароль_бд

SESSION_SECRET=случайная_строка_64_символа

# Опционально: переопределение логина/пароля администратора (если не заданы — работают Admin / SectorSystem или пароль, изменённый в кабинете)
ADMIN_LOGIN=
ADMIN_PASSWORD=
```

## 3. Перенос данных из JSON-файлов в MySQL (один раз при переходе)
Перед перезапуском перенесите данные из `data/workspace.json` и `data/db/*.json`:

```bash
npm run migrate:mysql
```

## 4. Сборка и запуск через PM2 (совместимо с Node.js 20.x)
На Node.js 20 для запуска TypeScript-сервера используется `tsx` (уже включён в `npm ci`):

```bash
npm ci
npm run build
pm2 start deploy/ecosystem.config.cjs
pm2 save
```

При повторном обновлении проекта без изменения Nginx, MySQL и Certbot:
```bash
npm ci
npm run build
pm2 restart tender-one
```
