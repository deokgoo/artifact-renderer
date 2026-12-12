import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  external: ['react', '@json-render/core', '@json-render/react', 'zod', 'mermaid', 'chart.js'],
  banner: { js: "'use client';" },
});