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
 *   - 구조 검증: root/children 참조, 미지 컴포넌트 type, 순환/고아 요소
 *     (root 기준 DFS 도달 가능성), 리프 컴포넌트 children 금지 규칙
 *   - 스키마 검증: 컴포넌트별 props 타입 (zod 카탈로그, .strict()로 오타 키 거부)
 *   병목: mermaid 문법, HtmlEmbed 내용 등 시맨틱 오류는 검출하지 못한다.
 *   이 영역은 브라우저 확인이 필요하다.
 *
 * 출력 기본값: ~/artifacts/_preview/{이름}.html
 *   이름은 spec 파일의 basename이다. 단, basename이 'spec'이면 (여러 프로젝트에서
 *   공통인 이름) 부모 디렉터리 이름으로 대체한다 — 기본 출력명 충돌 방지.
 */

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fail(message: string, hint?: string): never {
  console.error(`오류: ${message}`);
  if (hint) console.error(`힌트: ${hint}`);
  process.exit(1);
}

// ── 인자 파서 ────────────────────────────────────────────────────────────
// 규칙:
//   - 알 수 없는 플래그는 즉시 실패 (조용히 무시하지 않는다)
//   - --key=value 형태 지원
//   - 값이 필요한 플래그(--spec/--dir/--out)에 값이 없으면 실패
//   - 짧은 플래그는 결합 가능 (-hV 등, 문자별 해석)
const VALUE_FLAGS = new Set(['spec', 'dir', 'out']);
const BOOLEAN_FLAGS = new Set(['validate', 'verbose', 'help', 'version']);
const SHORT_FLAGS: Record<string, string> = { h: 'help', V: 'version' };

const args: Record<string, string | true> = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const raw = argv[i];
  if (!raw.startsWith('-') || raw === '-') {
    fail(
      `위치 인자는 지원하지 않는다: ${raw}`,
      '플래그만 사용한다. 예: artifact-build --spec <spec.json>'
    );
  }

  // --key=value 형태 분리
  let token = raw;
  let inline: string | undefined;
  if (raw.startsWith('--')) {
    const eq = raw.indexOf('=');
    if (eq !== -1) {
      token = raw.slice(0, eq);
      inline = raw.slice(eq + 1);
    }
  }

  // single-dash long form (-spec 등): 알려진 long 플래그 이름이면 --xxx 제안
  if (!raw.startsWith('--') && raw.length > 2) {
    const bare = raw.slice(1);
    if (BOOLEAN_FLAGS.has(bare) || VALUE_FLAGS.has(bare)) {
      fail(`알 수 없는 플래그: ${raw}`, `--${bare}는 존재하는 플래그다. 대시를 다시 확인하세요.`);
    }
    // 결합 짧은 플래그 (-hV 등): 문자별로 해석
    for (const ch of bare) {
      const long = SHORT_FLAGS[ch];
      if (!long) fail(`알 수 없는 플래그: -${ch}`, '--help로 사용법을 확인하세요.');
      args[long] = true;
    }
    continue;
  }

  const long = raw.startsWith('--') ? token.slice(2) : SHORT_FLAGS[raw.slice(1)];
  if (!long || (!BOOLEAN_FLAGS.has(long) && !VALUE_FLAGS.has(long))) {
    const bare = raw.startsWith('--') ? raw.slice(2) : raw.slice(1);
    const known = BOOLEAN_FLAGS.has(bare) || VALUE_FLAGS.has(bare);
    fail(
      `알 수 없는 플래그: ${raw}`,
      known ? `--${bare}는 존재하는 플래그다. 대시를 다시 확인하세요.` : '--help로 사용법을 확인하세요.'
    );
  }

  if (VALUE_FLAGS.has(long)) {
    if (inline !== undefined) {
      if (inline === '') fail(`--${long} 옵션에 값이 필요합니다.`, `예: --${long} <값>`);
      args[long] = inline;
    } else {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        fail(`--${long} 옵션에 값이 필요합니다.`, `예: artifact-build --${long} <값>`);
      }
      args[long] = next;
      i++;
    }
  } else {
    if (inline !== undefined) fail(`--${long}는 불리언 플래그라 값을 받을 수 없다.`);
    args[long] = true;
  }
}

if (args.spec && args.dir) {
  fail(
    '--spec와 --dir 옵션은 동시에 사용할 수 없다.',
    'spec 파일 경로(--spec) 또는 spec.json이 든 디렉터리(--dir) 중 하나만 지정한다.'
  );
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
  JSON 문법, 구조 검증(root/children 참조, 미지 컴포넌트 type, 순환/고아 요소,
  리프 컴포넌트 children 금지), 스키마 검증(컴포넌트별 props 타입, 오타 키 거부).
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

// ── 입력 경로 해석 ───────────────────────────────────────────────────────
let specFile: string | undefined = args.spec ? expandHome(String(args.spec)) : undefined;
let name: string | null = null;
if (args.dir) {
  const dir = expandHome(String(args.dir));
  specFile = path.join(dir, 'spec.json');
  name = path.basename(path.resolve(dir));
} else if (args.spec) {
  name = path.basename(String(args.spec), '.json');
  if (name === 'spec') {
    // spec.json은 여러 프로젝트에서 공통 이름이다. 기본 출력명이 충돌하므로
    // 부모 디렉터리 이름으로 대체한다.
    name = path.basename(path.resolve(path.dirname(String(args.spec)))) || 'artifact';
  }
}
if (!specFile || !fs.existsSync(specFile)) {
  fail(
    'spec 파일을 찾을 수 없습니다.',
    '사용법: artifact-build --spec <spec.json> [--out <html>] [--validate] [--verbose] | --dir <디렉터리>'
  );
}

// ── 출력 안전장치: --out이 입력 spec을 덮어쓰지 못하게 한다 ──────────────
function sameFile(a: string, b: string): boolean {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch {
    // 한쪽이 아직 없으면 realpath 실패 — 경로 문자열 비교로 대체
    return path.resolve(a) === path.resolve(b);
  }
}
if (typeof args.out === 'string' && sameFile(path.resolve(expandHome(args.out)), specFile)) {
  fail(
    '--out이 입력 spec 파일과 같은 경로입니다.',
    '출력이 입력 spec.json을 덮어쓸 수 없다. 다른 출력 경로를 지정하세요.'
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

// ── 3단계: 카탈로그 대조 + 도달 가능성(순환/고아) + 슬롯 규칙 ───────────
// validateSpec은 카탈로그를 모르므로 미지 type을 걸러내지 못하고,
// checkOrphans 옵션도 실제로는 동작하지 않는다 — 여기서 직접 검사한다.
const catalogCheck = step('validate:catalog', () => {
  const errors: string[] = [];
  const elements = normalized.elements ?? {};
  const components = artifactCatalog.data.components as Record<
    string,
    { props: unknown; slots?: readonly string[] } | undefined
  >;

  // 미지 컴포넌트 type
  for (const [key, el] of Object.entries(elements)) {
    const type = String(el.type);
    if (!components[type]) {
      errors.push(
        `  - elements.${key}: 알 수 없는 컴포넌트 type "${type}" (사용 가능: ${artifactCatalog.componentNames.join(', ')})`
      );
    }
  }

  // root 기준 DFS: 순환 참조 + 고아 요소 + 리프 컴포넌트 children 규칙
  const onStack = new Set<string>();
  const visited = new Set<string>();
  const dfs = (key: string, trail: string[]): void => {
    if (onStack.has(key)) {
      errors.push(`  - 순환 참조 감지: ${[...trail, key].join(' -> ')}`);
      return;
    }
    if (visited.has(key)) return;
    onStack.add(key);
    const el = elements[key];
    const comp = components[String(el.type)];
    const children = Array.isArray(el.children) ? el.children : [];
    if (children.length > 0 && (!comp || !comp.slots || comp.slots.length === 0)) {
      errors.push(
        `  - elements.${key}(${String(el.type)})는 children을 받을 수 없는 리프 컴포넌트인데 children이 있다`
      );
    }
    for (const child of children) {
      const childKey = String(child);
      if (!elements[childKey]) {
        errors.push(`  - elements.${key}.children 참조 실패: "${childKey}"`);
        continue;
      }
      dfs(childKey, [...trail, key]);
    }
    onStack.delete(key);
    visited.add(key);
  };
  const root = String(normalized.root);
  if (elements[root]) dfs(root, []);
  for (const key of Object.keys(elements)) {
    if (!visited.has(key)) {
      errors.push(`  - elements.${key}: root(${root})에서 도달할 수 없는 고아 요소`);
    }
  }

  return { success: errors.length === 0, errors };
});
if (!catalogCheck.success) {
  fail(
    `spec 카탈로그/그래프 검증 실패:\n${catalogCheck.errors.join('\n')}`,
    '컴포넌트 type이 카탈로그에 있는지, 요소 그래프가 순환 없이 root에서 도달 가능한지 확인하세요.'
  );
}

// ── 4단계: 스키마 검증 (컴포넌트별 props 타입) ──────────────────────────
// catalog.validate()는 spec 구조만 검사한다(propsOf가 다중 컴포넌트이면
// unknown으로 대체되므로). 컴포넌트별 props는 카탈로그 zod 스키마로
// 직접 파싱한다. 미지 type은 3단계에서 이미 걸러졌다.
const schemaResult = step('validate:schema', () => {
  const errors: string[] = [];
  for (const [key, el] of Object.entries(normalized.elements ?? {})) {
    const comp = (artifactCatalog.data.components as Record<string, { props: unknown } | undefined>)[String(el.type)];
    if (!comp) continue; // 3단계 catalogCheck에서 이미 실패 처리됨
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

// ── 5단계: 출력 경로 결정 ───────────────────────────────────────────────
const outDir = path.join(os.homedir(), 'artifacts', '_preview');
const outFile =
  typeof args.out === 'string' ? expandHome(args.out) : path.join(outDir, `${name}.html`);
step('mkdir', () => fs.mkdirSync(path.dirname(outFile), { recursive: true }));

// ── 6단계: 조립 (렌더러 번들 + tailwind CSS + spec 인라인) ──────────────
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

  // <title>에 들어가는 이름은 html 이스케이프 (디렉터리/파일명의 특수문자 대응)
  const safeName = String(name).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string
  );

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>아티팩트 — ${safeName}</title>
<style>${tailwindCss}</style>
</head>
<body class="bg-white dark:bg-[#0d1017]">
<div id="root"></div>
<script id="spec-data" type="application/json">${specNormalizedRaw.replace(/</g, '\\u003c')}</script>
<script>${bundleJs}</script>
</body>
</html>`;
});

// ── 7단계: 쓰기 ─────────────────────────────────────────────────────────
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