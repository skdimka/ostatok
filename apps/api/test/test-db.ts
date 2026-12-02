// Отдельная база рядом с основной: тесты не трогают данные разработки.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://ostatok:ostatok@localhost:5432/ostatok_test';
