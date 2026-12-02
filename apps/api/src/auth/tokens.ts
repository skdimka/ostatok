import { createHash, randomBytes } from 'node:crypto';

/** Refresh-токен — случайная строка; в БД хранится только её SHA-256. */
export const newRefreshToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export const ACCESS_COOKIE = 'ostatok_at';
export const REFRESH_COOKIE = 'ostatok_rt';
/** Повтор старого refresh-токена в этот интервал — гонка двух вкладок, а не кража. */
export const REUSE_GRACE_MS = 30_000;
