import './env';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { setupApp } from './app.setup';
import { config } from './config';

async function bootstrap() {
  config(); // упасть сразу, если не хватает секретов
  const app = await NestFactory.create(AppModule);
  setupApp(app);
  // За Caddy: реальный IP клиента для throttler.
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  await app.listen(Number(process.env.PORT ?? 4000), '0.0.0.0');
}

void bootstrap();
