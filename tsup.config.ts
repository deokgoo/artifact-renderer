import { defineConfig } from 'tsup';

export default [
  defineConfig({
    entry: ['src/index.ts'],
    format: ['esm', 'cjs'],
    dts: true,
    sourcemap: true,
    clean: true,
    external: ['react', '@json-render/core', '@json-render/react', 'zod', 'mermaid', 'chart.js'],
    banner: { js: "'use client';" },
  }),
  defineConfig({
    entry: ['src/cli.ts'],
    format: ['esm'],
    dts: false,
    sourcemap: false,
    clean: false,
    external: ['esbuild'],
    banner: { js: '#!/usr/bin/env node' },
  }),
];