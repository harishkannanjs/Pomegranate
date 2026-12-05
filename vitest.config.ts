/// <reference types="vitest/config" />
import { getViteConfig } from 'astro/config';

export default getViteConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,js}'],
    globalSetup: ['./tests/setup.ts'],
    testTimeout: 20000,
  },
});
