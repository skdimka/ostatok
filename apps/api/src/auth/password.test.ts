import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password';

describe('password', () => {
  it('хеш проверяется верным паролем и не проверяется неверным', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(await verifyPassword('correct horse battery', hash)).toBe(true);
    expect(await verifyPassword('wrong', hash)).toBe(false);
  });

  it('одинаковые пароли дают разные хеши (соль)', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });

  it('мусор вместо хеша — false, а не исключение', async () => {
    expect(await verifyPassword('x', 'not-a-hash')).toBe(false);
  });
});
