import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';
import { validateSpec, formatSpecIssues } from '@json-render/core';
import { artifactCatalog } from './artifactCatalog';

/**
 * artifact-build — spec 아티팩트를 단일 정적 html로 빌드한다.
 *
 * 렌더러는 패키지 빌드 시 사전 번들된 dist/renderer-bundle.js를 인라인하므로
 * 실행 시점에 cwd에서 react/@json-render를 해석할 필요가 없다.
 * 즉, 패키지 전역 설치만 있으면 어느 디렉터리에서든 동작한다 (무의존 기준선).
 *
 * 사용법:
 *   artifact-build --spec <spec.json> [--out <html파일>] [--validate] [--verbose]
 *   artifact-build --dir ~/artifacts/{slug}   # spec.json 읽기
 *
 * 옵션:
 *   --validate  빌드 없이 spec 검증만 수행한다 (CI/lint용). 종료 코드로 결과 반환.
 *   --verbose   단계별 소요 시간을 출력한다.
 *
 * 검증 범위 (빌드 성공 = 구조적 오류 없음):
 *   - JSON 문법
 *   - 구조 검증: root 참조, children 참조, 고아 요소 등 (validateSpec)
 *   - 스키마 검증: 컴포넌트별 props 타입 (zod 카탈로그)
 *   병목: mermaid 문법, HtmlEmbed 내용 등 시맨틱 오류는 검출하지 못한다.
 *   이 영역은 브라우저 확인이 필요하다.
 *
 * 출력 기본값: ~/artifacts/_preview/{이름}.html
 */

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const args: Record<string, string | true> = {};
for (let i = 2; i < process.argv.length; i++) {
  const m = process.argv[i].match(/^--?(.+)$/);
  if (m) {
    args[m[1]] =
      process.argv[i + 1] && !process.argv[i + 1].startsWith('-') ? process.argv[++i] : true;
  }
}

const verbose = Boolean(args.verbose);

// ── 버전: --version / -V면 package.json 버전을 출력하고 종료 ──────────────
if (args.version || args.V) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'));
    console.log(pkg.version);
  } catch {
    console.log('unknown');
  }
  process.exit(0);
}

// ── 도움말: --help / -h면 사용법 출력 후 종료 ────────────────────────────
if (args.help || args.h) {
  console.log(`artifact-build — spec 아티팩트를 정적 html로 빌드한다.

사용법:
  artifact-build --spec <spec.json> [--out <html파일>] [--validate] [--verbose]
  artifact-build --dir ~/artifacts/{slug}   # spec.json 읽기

옵션:
  --spec <파일>    검증/빌드할 spec.json 경로
  --dir <디렉터리> spec.json이 들어 있는 디렉터리
  --out <파일>     출력 html 경로 (기본: ~/artifacts/_preview/{이름}.html)
  --validate       빌드 없이 spec 검증만 수행한다 (CI/lint용). 종료 코드로 결과 반환.
  --verbose        단계별 소요 시간을 출력한다.
  --help, -h       이 도움말을 출력한다.
  --version, -V    package.json 버전을 출력한다.

검증 범위 (빌드 성공 = 구조적 오류 없음):
  JSON 문법, 구조 검증(root/children 참조), 스키마 검증(컴포넌트별 props 타입).
  mermaid 문법, HtmlEmbed 내용 등 시맨틱 오류는 검출하지 못한다.`);
  process.exit(0);
}

const timings: Array<{ step: string; ms: number }> = [];

function step<T>(label: string, fn: () => T): T {
  const t0 = performance.now();
  const result = fn();
  timings.push({ step: label, ms: +(performance.now() - t0).toFixed(1) });
  return result;
}

function expandHome(p: string): string {
  return p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p;
}

function fail(message: string, hint?: string): never {
  console.error(`오류: ${message}`);
  if (hint) console.error(`힌트: ${hint}`);
  process.exit(1);
}

let specFile: string | undefined = args.spec ? expandHome(String(args.spec)) : undefined;
let name = args.spec ? path.basename(String(args.spec), '.json') : null;
if (args.dir) {
  const dir = expandHome(String(args.dir));
  specFile = path.join(dir, 'spec.json');
  name = path.basename(path.resolve(dir));
}
if (!specFile || !fs.existsSync(specFile)) {
  fail(
    'spec 파일을 찾을 수 없습니다.',
    '사용법: artifact-build --spec <spec.json> [--out <html>] [--validate] [--verbose] | --dir <디렉터리>'
  );
}

// ── 1단계: 읽기 + JSON 파싱 ─────────────────────────────────────────────
const specRaw = step('read+parse', () => {
  try {
    return fs.readFileSync(specFile as string, 'utf8');
  } catch (e) {
    fail(
      `${specFile} 읽기 실패: ${e instanceof Error ? e.message : String(e)}`,
      '파일 권한과 경로를 확인하세요.'
    );
  }
});

let spec: unknown;
try {
  spec = JSON.parse(specRaw);
} catch (e) {
  const msg = e instanceof Error ? e.message : String(e);
  fail(
    `${specFile} JSON 파싱 실패: ${msg}`,
    '쉼표 누락, 따옴표 불일치, 후행 쉼표를 확인하세요. JSON 문법 검사 도구로 먼저 검증하면 도움이 된다.'
  );
}

// 정규화: 리프 요소의 생략된 children을 빈 배열로 채운다.
// 스키마가 children을 필수로 요구하므로 검증 전 정규화가 필요하다.
const normalized = step('normalize', () => {
  const s = spec as { root?: string; elements?: Record<string, Record<string, unknown>> };
  if (!s || typeof s !== 'object' || !s.elements || typeof s.elements !== 'object') {
    fail('spec 형식이 올바르지 않습니다.', '최상위에 root(string)와 elements(객체)가 있어야 한다.');
  }
  for (const [key, el] of Object.entries(s.elements)) {
    if (el && typeof el === 'object' && el.children === undefined) {
      el.children = [];
    }
  }
  return s;
});
const specNormalizedRaw = JSON.stringify(normalized);

// ── 2단계: 구조 검증 (root/children 참조 등) ────────────────────────────
const structural = step('validate:structural', () =>
  validateSpec(normalized as unknown as Parameters<typeof validateSpec>[0], { checkOrphans: true })
);
if (!structural.valid) {
  fail(`spec 구조 검증 실패:\n${formatSpecIssues(structural.issues)}`);
}

// ── 3단계: 스키마 검증 (컴포넌트별 props 타입) ──────────────────────────
// catalog.validate()는 spec 구조만 검사한다(propsOf가 다중 컴포넌트이면
// unknown으로 대체되므로). 컴포넌트별 props는 카탈로그 zod 스키마로
// 직접 파싱한다.
const schemaResult = step('validate:schema', () => {
  const errors: string[] = [];
  for (const [key, el] of Object.entries(normalized.elements ?? {})) {
    const comp = (artifactCatalog.data.components as Record<string, { props: unknown } | undefined>)[String(el.type)];
    if (!comp) continue; // 미지 type은 구조 검증(ref enum)에서 이미 걸러짐
    const result = (comp.props as { safeParse(v: unknown): { success: boolean; error?: { issues: Array<{ path: (string | number)[]; message: string }> } } }).safeParse(el.props);
    if (!result.success) {
      for (const issue of result.error?.issues ?? []) {
        const at = issue.path.length ? `elements.${key}.props.${issue.path.join('.')}` : `elements.${key}.props`;
        errors.push(`  - ${at}: ${issue.message}`);
      }
    }
  }
  return { success: errors.length === 0, errors };
});
if (!schemaResult.success) {
  fail(
    `spec 스키마 검증 실패:\n${schemaResult.errors.join('\n')}`,
    '컴포넌트 type과 props가 카탈로그 스키마와 일치하는지 확인하세요.'
  );
}

if (args.validate) {
  console.log(
    JSON.stringify({
      validated: specFile,
      elements: Object.keys(normalized.elements ?? {}).length,
      result: 'ok',
    })
  );
  if (verbose) console.error(JSON.stringify({ timings }, null, 2));
  process.exit(0);
}

// ── 4단계: 출력 경로 결정 ───────────────────────────────────────────────
const outDir = path.join(os.homedir(), 'artifacts', '_preview');
const outFile =
  args.out && args.out !== true ? expandHome(String(args.out)) : path.join(outDir, `${name}.html`);
step('mkdir', () => fs.mkdirSync(path.dirname(outFile), { recursive: true }));

// ── 5단계: 조립 (렌더러 번들 + tailwind CSS + spec 인라인) ──────────────
const html = step('assemble', () => {
  // 렌더러 번들 — 패키지 빌드 시 사전 생성된 dist/renderer-bundle.js를 인라인.
  // cwd에서 react/@json-render를 해석하지 않는다 (무의존 기준선).
  const bundleFile = path.join(pkgRoot, 'dist', 'renderer-bundle.js');
  if (!fs.existsSync(bundleFile)) {
    fail(
      `${bundleFile} 이(가) 없습니다.`,
      '패키지 빌드 산출물이 손상되었는지 확인하세요. npm run build로 재생성할 수 있다.'
    );
  }
  const bundleJs = fs
    .readFileSync(bundleFile, 'utf8')
    // 인라인 script 태그를 중간에 종료시킬 수 있는 리터럴 시퀀스 이스케이프
    .replace(/<\/(script)/gi, '<\\/$1');

  // tailwind CSS — 패키지 빌드 시 사전 생성된 styles.css를 인라인.
  const cssFile = path.join(pkgRoot, 'dist', 'styles.css');
  if (!fs.existsSync(cssFile)) {
    fail(
      `${cssFile} 이(가) 없습니다.`,
      '패키지 빌드 산출물이 손상되었는지 확인하세요. npm run build로 재생성할 수 있다.'
    );
  }
  const tailwindCss = fs.readFileSync(cssFile, 'utf8').replace(/<\/(style)/gi, '<\\/$1');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>아티팩트 — ${name}</title>
<style>${tailwindCss}</style>
</head>
<body class="bg-white dark:bg-[#0d1017]">
<div id="root"></div>
<script id="spec-data" type="application/json">${specNormalizedRaw.replace(/</g, '\\u003c')}</script>
<script>${bundleJs}</script>
</body>
</html>`;
});

// ── 6단계: 쓰기 ─────────────────────────────────────────────────────────
step('write', () => fs.writeFileSync(outFile, html));

console.log(
  JSON.stringify({
    preview: outFile,
    sizeKB: Math.round(html.length / 1024),
    validated: true,
  })
);
if (verbose) {
  const total = +timings.reduce((sum, t) => sum + t.ms, 0).toFixed(1);
  console.error(JSON.stringify({ timings, totalMs: total }, null, 2));
}