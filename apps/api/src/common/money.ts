/** BigInt копеек из БД → number для JSON. Суммы бюджета далеко в пределах 2^53. */
export function toNumber(kopecks: bigint): number {
  const n = Number(kopecks);
  if (!Number.isSafeInteger(n)) throw new Error(`Сумма вне безопасного диапазона: ${kopecks}`);
  return n;
}
