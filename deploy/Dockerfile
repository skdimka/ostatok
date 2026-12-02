# Сборка всего монорепо: API (NestJS) и веб (статические файлы для Caddy)
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/shared/package.json packages/shared/
RUN npm ci
COPY . .
# prisma generate читает конфиг с DATABASE_URL; подключение для генерации не нужно
RUN DATABASE_URL=postgresql://build@localhost/build npx turbo run build --filter=@ostatok/api --filter=@ostatok/web

# API: node + собранный код + node_modules (нужен prisma CLI для миграций)
FROM node:24-alpine AS api
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/api ./apps/api
WORKDIR /app/apps/api
# Не root: даже при уязвимости в приложении — права обычного пользователя
USER node
EXPOSE 4000
# Миграции при каждом старте — идемпотентны
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]

# Веб: Caddy раздаёт собранное приложение и проксирует /api
FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
