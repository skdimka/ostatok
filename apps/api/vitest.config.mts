import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC вместо esbuild: Nest нужны emitDecoratorMetadata для DI.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    globalSetup: './test/global-setup.ts',
    setupFiles: ['./test/setup-env.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
