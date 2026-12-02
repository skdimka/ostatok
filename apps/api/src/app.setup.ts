import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';

/** Общая настройка приложения — для main.ts и e2e-тестов. */
export function setupApp(app: INestApplication) {
  app.setGlobalPrefix('api');
  // За Caddy (и Tailscale) клиентский IP — в X-Forwarded-For. Доверяем ему только
  // от прокси из локальных сетей: иначе лимит попыток входа был бы общим на всех.
  (app as NestExpressApplication).set('trust proxy', 'loopback, linklocal, uniquelocal');
  // Документ импорта — тысячи операций, стандартных 100 КБ мало.
  (app as NestExpressApplication).useBodyParser('json', { limit: '5mb' });
  app.use(cookieParser());
  app.enableShutdownHooks();
}
