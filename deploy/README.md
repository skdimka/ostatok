# Продакшен

Postgres, API, веб (Caddy) и ежедневный бэкап в Docker Compose. Наружу — только
`127.0.0.1:8080`; HTTPS и доступ с телефона даёт Tailscale (или Caddy на VPS).

## Запуск

```sh
cp deploy/.env.example deploy/.env   # DB_PASSWORD и JWT_SECRET: openssl rand -base64 32
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
curl localhost:8080/api/health
```

Обновление: `git pull` и та же команда `up -d --build` — миграции применяются при старте API.

## Mac mini как сервер

1. Не спать (экран можно блокировать ⌃⌘Q — сервер работает):
   ```sh
   sudo pmset -a sleep 0 disksleep 0 autorestart 1 womp 1
   ```
   Дисплей может гаснуть. С FileVault после перезагрузки нужен вход в систему.
2. Docker Desktop → Settings → General → «Start Docker Desktop when you sign in».
3. Tailscale только на Mac mini (на телефоне не нужен — свой VPN остаётся включённым).
   Публичный HTTPS-адрес через Funnel:
   ```sh
   tailscale login
   tailscale funnel --bg 8080
   tailscale funnel status   # https://<имя>.<tailnet>.ts.net
   ```
   В админке Tailscale: MagicDNS, HTTPS Certificates и Funnel.
4. iPhone: открыть адрес в Safari → «Поделиться» → «На экран „Домой“».

## Бэкапы

`deploy/backups/ostatok-<дата>.sql.gz`, раз в сутки, 14 последних. Восстановление:

```sh
gunzip -c deploy/backups/<файл>.sql.gz | docker compose -f deploy/docker-compose.yml --env-file deploy/.env exec -T db psql -U ostatok ostatok
```

## Перенос таблицы «Бюджет» в аккаунт

```sh
docker compose -f deploy/docker-compose.yml --env-file deploy/.env cp budget.xlsx api:/tmp/budget.xlsx
docker compose -f deploy/docker-compose.yml --env-file deploy/.env exec api \
  node dist/scripts/import-sheet.js --email <почта> /tmp/budget.xlsx --yes
```
