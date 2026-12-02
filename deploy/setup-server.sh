#!/usr/bin/env bash
set -euo pipefail

# Tender One — Скрипт развёртывания на Ubuntu/Debian (Node.js 22 + MariaDB/MySQL + phpMyAdmin + Nginx + systemd)
# Запуск от root: sudo bash deploy/setup-server.sh

APP_DIR="${APP_DIR:-$(pwd)}"
DB_NAME="${DB_NAME:-tender_one}"
DB_USER="${DB_USER:-tender_one_user}"
DB_PASS="${DB_PASS:-$(openssl rand -hex 16)}"
SESSION_KEY="${SESSION_KEY:-$(openssl rand -hex 32)}"
DOMAIN="${DOMAIN:-_}"

echo "=== [1/6] Обновление пакетов и установка системных зависимостей ==="
apt-get update -y
apt-get install -y curl gnupg ca-certificates mariadb-server nginx openssl

echo "=== [2/6] Установка Node.js 22 LTS ==="
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

echo "=== [3/6] Настройка MariaDB / MySQL и импорт схемы ==="
systemctl enable mariadb
systemctl start mariadb

mysql -u root <<SQL
CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '${DB_USER}'@'localhost' IDENTIFIED BY '${DB_PASS}';
GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO '${DB_USER}'@'localhost';
FLUSH PRIVILEGES;
SQL

mysql -u root "${DB_NAME}" < "${APP_DIR}/deploy/schema.sql"

echo "=== [4/6] Установка phpMyAdmin (опционально по запросу в интерактивном режиме) ==="
echo "Чтобы установить phpMyAdmin на Ubuntu/Debian, выполните:"
echo "  apt-get install -y phpmyadmin php-mbstring php-zip php-gd php-json php-curl"
echo "Или откройте существующий phpMyAdmin и импортируйте файл: ${APP_DIR}/deploy/schema.sql"

echo "=== [5/6] Создание .env и сборка Tender One ==="
cd "${APP_DIR}"
cat > .env <<ENV
NODE_ENV=production
PORT=3000
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_DATABASE=${DB_NAME}
MYSQL_USER=${DB_USER}
MYSQL_PASSWORD=${DB_PASS}
SESSION_SECRET=${SESSION_KEY}
ENV

chmod 600 .env
npm ci
npm run build

echo "=== [6/6] Создание systemd-сервиса tender-one и конфига Nginx ==="
cat > /etc/systemd/system/tender-one.service <<SERVICE
[Unit]
Description=Tender One Aggregator Server
After=network.target mariadb.service

[Service]
Type=simple
WorkingDirectory=${APP_DIR}
EnvironmentFile=${APP_DIR}/.env
ExecStart=/usr/bin/node ${APP_DIR}/server.ts
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
SERVICE

systemctl daemon-reload
systemctl enable tender-one
systemctl restart tender-one

cat > /etc/nginx/sites-available/tender-one <<NGINX
server {
    listen 80;
    server_name ${DOMAIN};

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
        proxy_read_timeout 300s;
    }
}
NGINX

ln -sf /etc/nginx/sites-available/tender-one /etc/nginx/sites-enabled/tender-one
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

echo ""
echo "=========================================================="
echo "Tender One успешно развёрнут!"
echo "Приложение доступно на порту 80 (через Nginx -> 127.0.0.1:3000)"
echo "База данных MySQL/MariaDB: ${DB_NAME}"
echo "Пользователь БД: ${DB_USER}"
echo "Пароль БД сохранён в: ${APP_DIR}/.env"
echo "Статус сервиса: systemctl status tender-one"
echo "=========================================================="
