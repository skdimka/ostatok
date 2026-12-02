import { existsSync } from 'node:fs';

// Импортируется первым в main.ts: локально переменные берутся из .env, в контейнере — из окружения.
if (existsSync('.env')) process.loadEnvFile('.env');
