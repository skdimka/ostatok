/** Читается при обращении, а не при импорте: env к этому моменту уже загружен. */
export function config() {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error('JWT_SECRET не задан или короче 32 символов');
  }
  // Секрет из .env.example — только для разработки: с ним любой подделает вход
  if (process.env.NODE_ENV === 'production' && /dev-only|change-me/i.test(jwtSecret)) {
    throw new Error('JWT_SECRET из примера нельзя использовать в продакшене');
  }
  return {
    jwtSecret,
    accessTtlSec: 15 * 60,
    refreshTtlDays: 30,
    cookieSecure: process.env.NODE_ENV === 'production',
  };
}
