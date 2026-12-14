import { defineConfig } from 'tsup';

export default [
  defineConfig({
    entry: ['src/index.ts'],
    format: ['esm', 'cjs'],
    dts: true,
    sourcemap: true,
    clean: true,
    external: ['react', '@json-render/core', '@json-render/react', 'zod', 'chart.js'],
    banner: { js: "'use client';" },
  }),
  defineConfig({
    entry: ['src/cli.ts'],
    format: ['esm'],
    dts: false,
    sourcemap: false,
    clean: false,
    external: [],
    // CLI는 런타임 의존성을 전부 번들한다 — 전역 설치만으로도 동작하며
    // peer dependency 버전 드리프트가 없다. "zero runtime dependencies" 주장의 근거.
    noExternal: ['@json-render/core', '@json-render/react', 'zod'],
    minify: true,
    banner: { js: '#!/usr/bin/env node' },
  }),
  defineConfig({
    // 렌더러 사전 번들 — cli.ts가 이를 읽어 단일 html로 인라인한다.
    // cwd 의존 제거: 소비 프로젝트에 react/@json-render 설치가 불필요.
    entry: { 'renderer-bundle': 'src/cliEntry.tsx' },
    format: ['iife'],
    outExtension: () => ({ js: '.js' }),
    dts: false,
    sourcemap: false,
    clean: false,
    minify: true,
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    external: [],
  }),
];