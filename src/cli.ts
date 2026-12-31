import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { validateSpec, formatSpecIssues } from '@json-render/core';
import { artifactCatalog, bindableFields } from './artifactCatalog';
import { StaticRenderer, type StaticSpec } from './staticRenderer';
import { componentContracts } from './contract';

/**
 * artifact-build — build a spec artifact into a single static html file.
 *
 * Rendering modes (default: static):
 *   - Static mode (default): renders the spec to html with string templates,
 *     no React bundle. The output has no React runtime and is tens of KB.
 *     Chart is build-time SVG; Mermaid is a CDN bootstrap with an offline
 *     fallback (the raw source in a <pre>).
 *     Elements that cannot be rendered statically (e.g. $bindState-bound form
 *     inputs) fail the build with --bundle guidance (no silent fallback).
 *   - Interactive mode (--bundle): inlines the pre-bundled
 *     dist/renderer-bundle.js. Use it for artifacts that need live
 *     state/events (form input, Button emit, watch). Output is ~1MB.
 *
 * The renderer bundle is pre-generated when the package is built, so at run
 * time there is no need to resolve react/@json-render from the cwd. A global
 * package install is enough to run from any directory (zero-dependency baseline).
 *
 * Usage:
 *   artifact-build contract [ComponentName]   # print the component contract (JSON)
 *   artifact-build --spec <spec.json> [--out <html-file>] [--validate] [--bundle] [--credit] [--verbose]
 *   artifact-build --dir ~/artifacts/{slug}   # reads spec.json
 *   artifact-build --extract-spec <html-file> [--out <spec.json>]   # extract spec from html
 *
 * Options:
 *   --validate  Validate the spec only, without building (for CI/lint). Result via exit code.
 *   --credit    Add a small "Built with artifact-renderer" footer (opt-in).
 *   --bundle    Interactive mode — inline the React bundle (default: static mode).
 *   --extract-spec <html-file>
 *               Extract the spec embedded in built html. The extracted spec must
 *               pass full re-validation; without --out it is printed to stdout.
 *   --verbose   Print per-step timings.
 *
 * Spec top level: root, elements, and optional state, lang, title.
 *   lang (string) sets <html lang="..."> (default "en"); title (string) sets
 *   the document <title> (default "Artifact — {name}").
 *
 * Validation scope (build success = no structural errors):
 *   - JSON syntax
 *   - Structure: root/children references, unknown component types,
 *     cycles/orphan elements (reachability via DFS from root),
 *     leaf components must not have children
 *   - Schema: per-component props types (zod catalog, .strict() rejects typo keys)
 *   Blind spot: semantic errors such as Mermaid syntax or HtmlEmbed content
 *   are not detected. That area needs a browser check.
 *
 * Default output: ~/artifacts/_preview/{name}.html
 *   The name is the spec file basename. If the basename is 'spec' (a common
 *   name across projects), the parent directory name is used instead to avoid
 *   default output name collisions.
 */

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 렌더러 버전 — spec 임베딩의 data-version 속성에 사용한다. package.json과
// 단일 출처를 유지한다 (하드코딩 금지 — 버전 드리프트 방지).
function readRendererVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

function fail(message: string, hint?: string): never {
  console.error(`Error: ${message}`);
  if (hint) console.error(`Hint: ${hint}`);
  process.exit(1);
}


// ── contract 서브커맨드: 카탈로그에서 파생한 컴포넌트 계약 출력 ──────────
// 에이전트가 스킬 문서 복사본 대신 설치된 버전의 계약을 직접 읽는다.
//   artifact-build contract            → 전체 카탈로그
//   artifact-build contract <Name>     → 단일 컴포넌트
if (process.argv[2] === 'contract') {
  const rest = process.argv.slice(3);
  if (rest.length > 1 || (rest[0] !== undefined && rest[0].startsWith('-'))) {
    fail(
      'contract takes at most one component name.',
      'Usage: artifact-build contract [ComponentName]'
    );
  }
  const contracts = componentContracts();
  if (rest[0] === undefined) {
    console.log(
      JSON.stringify(
        {
          version: readRendererVersion(),
          componentCount: contracts.length,
          components: contracts,
        },
        null,
        2
      )
    );
  } else {
    const found = contracts.find((c) => c.name === rest[0]);
    if (!found) {
      fail(
        `unknown component "${rest[0]}".`,
        `Available: ${contracts.map((c) => c.name).join(', ')}`
      );
    }
    console.log(JSON.stringify(found, null, 2));
  }
  process.exit(0);
}

// ── 인자 파서 ────────────────────────────────────────────────────────────
// 규칙:
//   - 알 수 없는 플래그는 즉시 실패 (조용히 무시하지 않는다)
//   - --key=value 형태 지원
//   - 값이 필요한 플래그(--spec/--dir/--out)에 값이 없으면 실패
//   - 값 플래그 중복 지정 실패 (불리언 플래그는 중복 허용 — 멱등)
//   - 짧은 플래그는 결합 가능 (-hV 등, 문자별 해석)
const VALUE_FLAGS = new Set(['spec', 'dir', 'out', 'extract-spec']);
const BOOLEAN_FLAGS = new Set(['validate', 'verbose', 'help', 'version', 'bundle', 'credit']);
const SHORT_FLAGS: Record<string, string> = { h: 'help', V: 'version' };

const args: Record<string, string | true> = {};
const seenValueFlags = new Set<string>();
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const raw = argv[i];
  if (!raw.startsWith('-') || raw === '-') {
    fail(
      `positional arguments are not supported: ${raw}`,
      'Use flags only. Example: artifact-build --spec <spec.json>'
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
      fail(`unknown flag: ${raw}`, `--${bare} is a real flag. Check the dashes.`);
    }
    // 결합 짧은 플래그 (-hV 등): 문자별로 해석
    for (const ch of bare) {
      const long = SHORT_FLAGS[ch];
      if (!long) fail(`unknown flag: -${ch}`, 'Run --help for usage.');
      args[long] = true;
    }
    continue;
  }

  const long = raw.startsWith('--') ? token.slice(2) : SHORT_FLAGS[raw.slice(1)];
  if (!long || (!BOOLEAN_FLAGS.has(long) && !VALUE_FLAGS.has(long))) {
    const bare = raw.startsWith('--') ? raw.slice(2) : raw.slice(1);
    const known = BOOLEAN_FLAGS.has(bare) || VALUE_FLAGS.has(bare);
    fail(
      `unknown flag: ${raw}`,
      known ? `--${bare} is a real flag. Check the dashes.` : 'Run --help for usage.'
    );
  }

  if (VALUE_FLAGS.has(long)) {
    // 같은 값 플래그를 두 번 지정하면 실패 (마지막 것이 이기는 모호성 제거).
    // 불리언 플래그는 중복을 허용한다 — 멱등이며 의도가 명확하다.
    if (seenValueFlags.has(long)) {
      fail(`--${long} was specified twice.`, 'Specify each flag only once.');
    }
    seenValueFlags.add(long);
    if (inline !== undefined) {
      if (inline === '') fail(`--${long} requires a value.`, `Example: --${long} <value>`);
      args[long] = inline;
    } else {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        fail(`--${long} requires a value.`, `Example: artifact-build --${long} <value>`);
      }
      args[long] = next;
      i++;
    }
  } else {
    if (inline !== undefined) fail(`--${long} is a boolean flag and takes no value.`);
    args[long] = true;
  }
}

if (args.spec && args.dir) {
  fail(
    '--spec and --dir cannot be used together.',
    'Specify either a spec file path (--spec) or a directory containing spec.json (--dir).'
  );
}

if (args['extract-spec'] && (args.spec || args.dir)) {
  fail(
    '--extract-spec cannot be used together with --spec/--dir.',
    'To extract a spec from html, specify only --extract-spec <html-file>.'
  );
}

if (args.credit && (args.validate || args['extract-spec'])) {
  fail(
    '--credit cannot be used together with --validate/--extract-spec.',
    '--credit only affects built html output.'
  );
}

if (args['extract-spec'] && args.validate) {
  fail(
    '--validate cannot be used together with --extract-spec.',
    '--extract-spec fully re-validates after extraction. --validate is for build validation only.'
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
  console.log(`artifact-build — build a spec artifact into static html.

Usage:
  artifact-build contract [ComponentName]   # print the component contract (JSON,
                                            # derived from the catalog — the single
                                            # source of truth for props/slots)
  artifact-build --spec <spec.json> [--out <html-file>] [--validate] [--bundle] [--credit] [--verbose]
  artifact-build --dir ~/artifacts/{slug}   # reads spec.json
  artifact-build --extract-spec <html-file> [--out <spec.json>]   # extract spec from html

Options:
  --spec <file>      path to the spec.json to validate/build
  --dir <directory>  directory containing spec.json
  --out <file>       output html path (default: ~/artifacts/_preview/{name}.html)
  --validate         validate the spec only, without building (for CI/lint).
                     The result is reported via the exit code.
  --bundle           interactive mode — inline the React bundle.
                     The default is static mode (no React bundle, tens of KB).
                     Use it only for artifacts that need live interaction such
                     as form input ($bindState) or Button events.
                     If static mode meets an element it cannot render, the
                     build fails and points to --bundle (no silent fallback).
  --credit           add a small "Built with artifact-renderer" footer link
                     to the built html (opt-in, off by default).
  --extract-spec <html-file>
                     extract the spec embedded in built html. The extracted
                     spec must pass full re-validation; without --out it is
                     printed to stdout.
                     Cannot be combined with --spec/--dir/--validate.
  --verbose          print per-step timings.
  --help, -h         print this help.
  --version, -V      print the package.json version.

Spec top level: root, elements, and optional state, lang, title.
  lang (string) sets <html lang="..."> (default "en"); title (string) sets
  the document <title> (default "Artifact — {name}").

Validation scope (build success = no structural errors):
  JSON syntax, structure validation (root/children references, unknown
  component types, cycles/orphan elements, leaf components must not have
  children), schema validation (per-component props types, typo keys rejected).
  Semantic errors such as Mermaid syntax or HtmlEmbed content are not detected.`);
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
const extractMode = Boolean(args['extract-spec']);
let specFile: string | undefined = extractMode
  ? expandHome(String(args['extract-spec']))
  : args.spec
    ? expandHome(String(args.spec))
    : undefined;
let name: string | null = null;
if (!extractMode) {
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
}
if (!specFile || !fs.existsSync(specFile)) {
  fail(
    extractMode ? 'html file not found.' : 'spec file not found.',
    extractMode
      ? 'Usage: artifact-build --extract-spec <html-file> [--out <spec.json>]'
      : 'Usage: artifact-build --spec <spec.json> [--out <html>] [--validate] [--bundle] [--verbose] | --dir <directory>'
  );
}

// ── 출력 안전장치: --out이 입력 spec을 덮어쓰지 못하게 한다 ──────────────
function sameFile(a: string, b: string): boolean {
  // 하드링크: 다른 경로라도 같은 inode면 같은 파일이다
  try {
    const sa = fs.statSync(a);
    const sb = fs.statSync(b);
    if (sa.dev === sb.dev && sa.ino === sb.ino) return true;
  } catch {
    // 한쪽이 없으면 inode 비교 불가 — 아래 경로 비교로 진행
  }
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch {
    // realpath 실패 시 경로 문자열 비교로 대체
    return path.resolve(a) === path.resolve(b);
  }
}
if (typeof args.out === 'string' && sameFile(path.resolve(expandHome(args.out)), specFile)) {
  fail(
    '--out resolves to the same path as the input spec file.',
    'The output must not overwrite the input spec.json. Choose a different output path.'
  );
}

// ── 추출 모드: html에서 spec 읽기 ────────────────────────────────────────
// 추출 모드에서 specFile은 html 파일이다. html을 읽고 artifact-renderer-spec
// 스크립트 태그를 찾아 무결성(sha256)과 버전을 확인한다. 추출된 spec은 아래
// 전체 검증 파이프라인(파싱/정규화/그래프/구조/스키마)을 그대로 통과한다 —
// 검증 실패 시 오류 메시지는 빌드와 동일하다.
let extractedSpecRaw: string | undefined;
if (extractMode) {
  let htmlRaw: string;
  try {
    htmlRaw = fs.readFileSync(specFile as string, 'utf8');
  } catch (e) {
    fail(
      `failed to read ${specFile}: ${e instanceof Error ? e.message : String(e)}`,
      'Check the file permissions and path.'
    );
  }
  const tagMatch = htmlRaw.match(
    /<script\b[^>]*\bid="artifact-renderer-spec"[^>]*>([\s\S]*?)<\/script>/
  );
  if (!tagMatch) {
    fail(
      'could not find the artifact-renderer-spec script in the html.',
      'Only html built by artifact-build can be extracted. Check the file format.'
    );
  }
  const tag = tagMatch[0];
  const versionAttr = tag.match(/data-version="([^"]*)"/);
  const shaAttr = tag.match(/data-sha256="([^"]*)"/);
  if (!shaAttr) {
    fail(
      'the spec script has no data-sha256 attribute.',
      'Integrity cannot be verified. This html was not built by artifact-build.'
    );
  }
  // \u003c 이스케이프 원복 후 sha256 검증. 원복은 JSON parse/stringify 왕복으로 한다:
  // JSON.parse가 \u003c → < 와 리터럴 \\u003c → \u003c 를 정확히 원복하고,
  // specNormalizedRaw는 JSON.stringify 산출물이라 stringify(parse(E))는 원본과
  // 바이트 동일하다. 단순 정규식 원복은 리터럴 \\u003c 시퀀스와 모호하다.
  let unescaped: string;
  try {
    unescaped = JSON.stringify(JSON.parse(tagMatch[1]));
  } catch {
    fail(
      'spec integrity check failed (sha256 mismatch).',
      'The spec embedded in the html may have been tampered with or corrupted. Rebuild the html.'
    );
  }
  const actualSha = crypto.createHash('sha256').update(unescaped, 'utf8').digest('hex');
  if (actualSha !== shaAttr[1]) {
    fail(
      'spec integrity check failed (sha256 mismatch).',
      'The spec embedded in the html may have been tampered with or corrupted. Rebuild the html.'
    );
  }
  // 버전 불일치 → 경고 후 계속 (추출 spec은 전체 재검증을 통과해야 한다).
  const currentVersion = readRendererVersion();
  const embeddedVersion = versionAttr ? versionAttr[1] : 'unknown';
  if (embeddedVersion !== currentVersion) {
    console.error(
      `Warning: spec version (${embeddedVersion}) differs from renderer version (${currentVersion}). Continuing with re-validation.`
    );
  }
  extractedSpecRaw = unescaped;
}

// ── 1단계: 읽기 + JSON 파싱 ─────────────────────────────────────────────
const specRaw = step('read+parse', () => {
  try {
    return extractMode ? (extractedSpecRaw as string) : fs.readFileSync(specFile as string, 'utf8');
  } catch (e) {
    fail(
      `failed to read ${specFile}: ${e instanceof Error ? e.message : String(e)}`,
      'Check the file permissions and path.'
    );
  }
});

let spec: unknown;
try {
  spec = JSON.parse(specRaw);
} catch (e) {
  if (e instanceof RangeError) {
    fail(
      `${specFile} JSON is nested too deeply to parse.`,
      'Flatten the nested structure.'
    );
  }
  const msg = e instanceof Error ? e.message : String(e);
  fail(
    `${specFile} JSON parse failed: ${msg}`,
    'Check for missing commas, mismatched quotes, and trailing commas. Validating with a JSON syntax checker first may help.'
  );
}

// 정규화: 리프 요소의 생략된 children을 빈 배열로 채운다.
// 스키마가 children을 필수로 요구하므로 검증 전 정규화가 필요하다.
const normalized = step('normalize', () => {
  const s = spec as {
    root?: string;
    elements?: Record<string, Record<string, unknown>>;
    state?: unknown;
    lang?: unknown;
    title?: unknown;
  };
  if (!s || typeof s !== 'object' || !s.elements || typeof s.elements !== 'object') {
    fail('invalid spec shape.', 'The top level must have root (string) and elements (object).');
  }
  for (const [key, el] of Object.entries(s.elements)) {
    if (el && typeof el === 'object' && el.children === undefined) {
      el.children = [];
    }
  }
  return s;
});
const specNormalizedRaw = JSON.stringify(normalized);

// ── 2단계: 그래프/스펙 구조 검증 (반복문 기반 — 깊은 중첩도 안전) ────────
// validateSpec(core)는 재귀 구현이라 깊은 spec에서 RangeError가 날 수 있다.
// 따라서 깊이 제한 검사를 포함한 그래프 검사를 먼저 수행한다.
const MAX_DEPTH = 500;
// json-render UIElement 실스키마 필드 (core store-utils의 UIElement 인터페이스 기준)
const SPEC_TOP_KEYS = new Set(['root', 'elements', 'state', 'lang', 'title']);
// BCP 47-ish language tag: alphanumeric subtags joined by hyphens only.
// The restricted charset also makes attribute injection via lang impossible.
const LANG_TAG_RE = /^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/;
const ELEMENT_KEYS = new Set(['type', 'props', 'children', 'slots', 'visible', 'on', 'repeat', 'watch']);
// ActionBinding 필드 (core store-utils의 ActionBinding 인터페이스 기준)
const ACTION_KEYS = new Set(['action', 'params', 'confirm', 'onSuccess', 'onError', 'preventDefault']);
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
// 오류 메시지에 실린 값을 짧게 표시 (children/slots 비문자열 항목 등)
const showValue = (v: unknown): string => {
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
};
const graphCheck = step('validate:graph', () => {
  const errors: string[] = [];

  // spec 최상위 알 수 없는 필드
  for (const k of Object.keys(normalized)) {
    if (!SPEC_TOP_KEYS.has(k)) {
      errors.push(`  - unknown field "${k}" at spec top level (allowed: ${[...SPEC_TOP_KEYS].join(', ')})`);
    }
  }

  // elements는 요소 id 키의 평범한 객체여야 한다 (배열/문자열/scalar 거부)
  if (normalized.elements !== undefined && !isPlainObject(normalized.elements)) {
    errors.push('  - elements must be a plain object keyed by element id (arrays/strings/scalars are rejected)');
    return { success: false, errors };
  }

  const elements = (normalized.elements ?? {}) as Record<string, Record<string, unknown>>;
  const components = artifactCatalog.data.components as Record<
    string,
    { props: unknown; slots?: readonly string[] } | undefined
  >;

  // 각 element는 객체여야 한다 — el.type 접근 전에 검사 (null/배열/scalar 거부)
  const invalidElements = new Set<string>();
  for (const [key, el] of Object.entries(elements)) {
    if (!isPlainObject(el)) {
      errors.push(`  - elements.${key}: element must be an object (null/arrays/scalars are rejected)`);
      invalidElements.add(key);
      continue;
    }
    for (const k of Object.keys(el)) {
      if (!ELEMENT_KEYS.has(k)) {
        errors.push(
          `  - elements.${key}: unknown field "${k}" (allowed: ${[...ELEMENT_KEYS].join(', ')})`
        );
      }
    }
  }

  // state는 객체여야 한다
  if (normalized.state !== undefined && !isPlainObject(normalized.state)) {
    errors.push('  - state must be an object (strings/arrays/scalars are rejected)');
  }

  // lang/title: optional top-level document metadata (html lang / <title>)
  if (
    normalized.lang !== undefined &&
    (typeof normalized.lang !== 'string' || !LANG_TAG_RE.test(normalized.lang))
  ) {
    errors.push(
      `  - lang must be a BCP 47 language tag string (e.g. "en", "ko", "en-US") (got: ${showValue(normalized.lang)})`
    );
  }
  if (normalized.title !== undefined && typeof normalized.title !== 'string') {
    errors.push(`  - title must be a string (got: ${showValue(normalized.title)})`);
  }

  // on/watch/slots/children 값 형태 검증 (core UIElement 실스키마 기준)
  const isActionBinding = (v: unknown): boolean => {
    if (!isPlainObject(v)) return false;
    if (!Object.keys(v).every((k) => ACTION_KEYS.has(k))) return false;
    if (typeof v.action !== 'string') return false;
    if (v.params !== undefined && !isPlainObject(v.params)) return false;
    if (v.preventDefault !== undefined && typeof v.preventDefault !== 'boolean') return false;
    return true;
  };
  const isActionBindingValue = (v: unknown): boolean =>
    Array.isArray(v) ? v.every(isActionBinding) : isActionBinding(v);
  for (const [key, el] of Object.entries(elements)) {
    if (invalidElements.has(key)) continue;
    for (const field of ['on', 'watch'] as const) {
      const v = el[field];
      if (v === undefined) continue;
      if (!isPlainObject(v)) {
        errors.push(
          `  - elements.${key}.${field}: must be an object (event/state path -> ActionBinding or array of ActionBindings)`
        );
        continue;
      }
      for (const [ev, binding] of Object.entries(v)) {
        if (!isActionBindingValue(binding)) {
          errors.push(
            `  - elements.${key}.${field}.${ev}: must be an ActionBinding object ({ action: string, params?, ... }) or an array of ActionBindings`
          );
        }
      }
    }
    if (el.slots !== undefined) {
      // slots는 어떤 렌더러도 소비하지 않는다: React 컴포넌트는 slots prop을 읽지 않고,
      // 업스트림(@json-render/react)도 slots.default 사용을 금지하고 children을 지시한다
      // ("Never use slots.default"). 조용히 누락되는 대신 검증 단계에서 거부한다.
      errors.push(
        `  - elements.${key}.slots: slots are not rendered — use children for default slot content`
      );
    }
    if (el.children !== undefined) {
      if (!Array.isArray(el.children)) {
        errors.push(`  - elements.${key}.children: must be an array of element ids`);
      } else {
        for (const entry of el.children) {
          if (typeof entry !== 'string') {
            errors.push(
              `  - elements.${key}.children: element ids must be strings (got: ${showValue(entry)})`
            );
          }
        }
      }
    }
  }

  // 미지 컴포넌트 type
  for (const [key, el] of Object.entries(elements)) {
    if (invalidElements.has(key)) continue;
    const type = String(el.type);
    if (!components[type]) {
      errors.push(
        `  - elements.${key}: unknown component type "${type}" (available: ${artifactCatalog.componentNames.join(', ')})`
      );
    }
  }

  // root 기준 반복문 DFS: 순환 참조 + 고아 요소 + 리프 children 규칙 + 깊이 제한.
  // DFS 엣지는 children과 slots 값을 모두 따른다 (slots 전용 링크가 고아로 오검출되지 않게).
  const root = String(normalized.root);
  const visited = new Set<string>();
  const onPath = new Set<string>();
  const edgeOf = (key: string): string[] => {
    const el = elements[key];
    const refs: string[] = [];
    // 비문자열 항목은 위 필드 검증에서 이미 오류로 보고된다 — String() 강제
    // 변환으로 유령 엣지를 만들어 우회하지 않는다.
    if (Array.isArray(el.children)) {
      for (const c of el.children) if (typeof c === 'string') refs.push(c);
    }
    if (isPlainObject(el.slots)) {
      for (const arr of Object.values(el.slots)) {
        if (Array.isArray(arr)) {
          for (const c of arr) if (typeof c === 'string') refs.push(c);
        }
      }
    }
    return refs;
  };
  const frames: Array<{ key: string; i: number; trail: string[] }> = [{ key: root, i: 0, trail: [] }];
  onPath.add(root);
  let depthExceeded = false;
  while (frames.length > 0) {
    const f = frames[frames.length - 1];
    const el = elements[f.key];
    if (!el) break; // root 참조 실패는 validateSpec이 보고
    const refs = edgeOf(f.key);
    if (f.i >= refs.length) {
      // 리프 컴포넌트 children 규칙: 요소당 한 번 (프레임 팝 시점, 자식 루프 밖).
      // 리프의 slots는 위 slots 거부 검사가 이미 보고하므로 여기서는 children만 본다.
      const comp = components[String(el.type)];
      const hasSlotsDef =
        comp !== undefined && Array.isArray(comp.slots) && comp.slots.length > 0;
      if (Array.isArray(el.children) && el.children.length > 0 && !hasSlotsDef) {
        errors.push(
          `  - elements.${f.key} (${String(el.type)}) is a leaf component that cannot take children, but has children`
        );
      }
      frames.pop();
      onPath.delete(f.key);
      visited.add(f.key);
      continue;
    }
    const childKey = refs[f.i];
    f.i++;
    if (!elements[childKey]) {
      // 비정합 요소(null/scalar)는 "요소는 객체여야 한다"로 이미 보고됨 — 중복 보고 금지.
      if (!invalidElements.has(childKey)) {
        errors.push(`  - elements.${f.key} children/slots reference failed: "${childKey}"`);
      }
      continue;
    }
    if (onPath.has(childKey)) {
      errors.push(`  - circular reference detected: ${[...f.trail, f.key, childKey].join(' -> ')}`);
      continue;
    }
    if (visited.has(childKey)) continue;
    if (frames.length >= MAX_DEPTH) {
      errors.push(
        `  - spec depth exceeds ${MAX_DEPTH} (children nested too deeply, or a circular reference)`
      );
      depthExceeded = true;
      break;
    }
    onPath.add(childKey);
    frames.push({ key: childKey, i: 0, trail: [...f.trail, f.key] });
  }
  if (!depthExceeded && elements[root]) {
    for (const key of Object.keys(elements)) {
      // 비정합 요소는 "요소는 객체여야 한다"로 이미 보고됨 — 고아로 중복 보고하지 않는다.
      if (!visited.has(key) && !invalidElements.has(key)) {
        errors.push(`  - elements.${key}: orphan element unreachable from root (${root})`);
      }
    }
  }

  return { success: errors.length === 0, errors };
});
if (!graphCheck.success) {
  fail(
    `spec graph/structure validation failed:\n${graphCheck.errors.join('\n')}`,
    'Check that component types exist in the catalog, the element graph is reachable from root without cycles, and field names are not misspelled.'
  );
}

// ── 3단계: 구조 검증 (root/children 참조 등, core validateSpec) ──────────
const structural = step('validate:structural', () => {
  try {
    return validateSpec(normalized as unknown as Parameters<typeof validateSpec>[0], { checkOrphans: true });
  } catch (e) {
    if (e instanceof RangeError) {
      fail(
        'spec structure is nested too deeply to validate.',
        `Reduce children nesting to ${MAX_DEPTH} or less.`
      );
    }
    throw e;
  }
});
if (!structural.valid) {
  fail(`spec structure validation failed:\n${formatSpecIssues(structural.issues)}`);
}

// ── 4단계: 스키마 검증 (컴포넌트별 props 타입) ──────────────────────────
// catalog.validate()는 spec 구조만 검사한다(propsOf가 다중 컴포넌트이면
// unknown으로 대체되므로). 컴포넌트별 props는 카탈로그 zod 스키마로
// 직접 파싱한다. 미지 type은 3단계에서 이미 걸러졌다.
const schemaResult = step('validate:schema', () => {
  const errors: string[] = [];
  // zod union 실패는 "Invalid input"만 표시하므로 받은 값과 함께 보여준다.
  const LITERAL_LABEL: Record<string, string> = {
    string: 'string',
    number: 'number',
    boolean: 'boolean',
  };
  const describeIssue = (
    type: string,
    props: unknown,
    issue: { path: (string | number)[]; message: string; code?: string }
  ): string => {
    if (issue.message !== 'Invalid input') return issue.message;
    let v: unknown = props;
    for (const k of issue.path) {
      v = v !== null && typeof v === 'object' ? (v as Record<string, unknown>)[k as string] : undefined;
    }
    const shown = JSON.stringify(v) ?? String(v);
    const clipped = shown.length > 80 ? `${shown.slice(0, 80)}…` : shown;
    // $bindState 힌트: 카탈로그에 정의된 바인딩 가능 필드(invalid_union 실패)에만
    // 붙이고, 문구는 해당 필드의 허용 리터럴 타입과 일치시킨다.
    // 그 외 union 실패(예: Select options 항목의 string|{label,value})에는 붙이지 않는다.
    let hint = '';
    if (issue.code === 'invalid_union') {
      const field = issue.path[issue.path.length - 1];
      const allowed = typeof field === 'string' ? bindableFields[type]?.[field] : undefined;
      if (allowed) {
        hint = `. Only a ${allowed.map((t) => LITERAL_LABEL[t]).join('/')} literal or a { "$bindState": "/path" } expression is allowed`;
      }
    }
    return `Invalid input (got: ${clipped})${hint}`;
  };
  for (const [key, el] of Object.entries(normalized.elements ?? {})) {
    const comp = (artifactCatalog.data.components as Record<string, { props: unknown } | undefined>)[String(el.type)];
    if (!comp) continue; // 3단계 catalogCheck에서 이미 실패 처리됨
    const result = (comp.props as { safeParse(v: unknown): { success: boolean; error?: { issues: Array<{ path: (string | number)[]; message: string; code?: string }> } } }).safeParse(el.props);
    if (!result.success) {
      for (const issue of result.error?.issues ?? []) {
        const at = issue.path.length ? `elements.${key}.props.${issue.path.join('.')}` : `elements.${key}.props`;
        errors.push(`  - ${at}: ${describeIssue(String(el.type), el.props, issue)}`);
      }
    }
  }
  return { success: errors.length === 0, errors };
});
if (!schemaResult.success) {
  fail(
    `spec schema validation failed:\n${schemaResult.errors.join('\n')}`,
    'Check that component types and props match the catalog schema.'
  );
}


// ── 편집 가드레일: 텍스트 길이 권장 상한 (경고만 — 빌드는 계속) ─────────
// 에이전트가 제목/라벨을 길게 늘어놓는 것을 막는 소프트 제한이다.
// 기존 spec이 깨지지 않게 오류가 아닌 경고로 시작한다.
const LENGTH_GUIDELINES: Record<string, Array<[string, number]>> = {
  Card: [['title', 80], ['subtitle', 160]],
  Button: [['label', 40]],
  LinkButton: [['label', 40]],
  Badge: [['label', 40]],
  Stat: [['label', 40], ['value', 24], ['hint', 80]],
  Alert: [['title', 80], ['message', 400]],
  Image: [['caption', 160]],
  Mermaid: [['caption', 160]],
  Chart: [['caption', 160]],
  Code: [['title', 80]],
  Checklist: [['title', 80]],
  Decision: [['question', 160], ['decision', 160], ['rationale', 400]],
};
const editorialWarnings: string[] = [];
{
  const check = (at: string, value: unknown, max: number) => {
    if (typeof value === 'string' && value.length > max) {
      editorialWarnings.push(
        `${at} is ${value.length} chars (recommended ≤ ${max}) — consider shortening.`
      );
    }
  };
  check('title (spec)', normalized.title, 80);
  for (const [key, el] of Object.entries(normalized.elements ?? {})) {
    const type = String(el.type);
    const props = isPlainObject(el.props) ? el.props : {};
    for (const [field, max] of LENGTH_GUIDELINES[type] ?? []) {
      check(`"${key}" (${type}) props.${field}`, props[field], max);
    }
    if (type === 'Text') {
      const variant = typeof props.variant === 'string' ? props.variant : 'body';
      const max = variant.startsWith('h') ? 80 : variant === 'body' ? 600 : 200;
      check(`"${key}" (Text) props.content`, props.content, max);
    }
    if (type === 'Checklist' && Array.isArray(props.items)) {
      props.items.forEach((item, i) => {
        if (!isPlainObject(item)) return;
        check(`"${key}" (Checklist) props.items[${i}].text`, item.text, 140);
        check(`"${key}" (Checklist) props.items[${i}].note`, item.note, 140);
      });
    }
    if (type === 'Decision' && Array.isArray(props.options)) {
      props.options.forEach((option, i) => {
        if (!isPlainObject(option)) return;
        check(`"${key}" (Decision) props.options[${i}].label`, option.label, 60);
        for (const field of ['pros', 'cons'] as const) {
          if (!Array.isArray(option[field])) continue;
          (option[field] as unknown[]).forEach((entry, j) =>
            check(`"${key}" (Decision) props.options[${i}].${field}[${j}]`, entry, 140)
          );
        }
      });
    }
  }
}

// ── 추출 모드: 추출한 spec 출력 ──────────────────────────────────────────
// 전체 재검증을 통과했다. 정규화 spec(임베드 형식과 동일)을 --out 또는
// stdout으로 출력한다. 출력은 임베드된 spec과 바이트 동일하다 — 왕복 동일성
// (추출 → 재빌드 → 재추출이 같은 결과)을 보장한다.
if (extractMode) {
  const outJson = JSON.stringify(spec);
  if (typeof args.out === 'string') {
    const outSpecFile = expandHome(args.out);
    if (fs.existsSync(outSpecFile) && fs.statSync(outSpecFile).isDirectory()) {
      fail(
        `output path is a directory: ${outSpecFile}`,
        '--out must be a file path. Specify a spec.json file path, not a directory.'
      );
    }
    step('mkdir', () => {
      try {
        fs.mkdirSync(path.dirname(outSpecFile), { recursive: true });
      } catch (e) {
        fail(
          `cannot create output directory: ${e instanceof Error ? e.message : String(e)}`,
          `Check whether a parent of ${path.dirname(outSpecFile)} is a file, and whether you have write permission.`
        );
      }
    });
    try {
      fs.writeFileSync(outSpecFile, outJson);
    } catch (e) {
      fail(
        `failed to write output file: ${e instanceof Error ? e.message : String(e)}`,
        `Check the write permission and path for ${outSpecFile}.`
      );
    }
    console.error(
      `Extracted: ${outSpecFile} (elements: ${Object.keys(normalized.elements ?? {}).length}, sha256 verified)`
    );
  } else {
    console.log(outJson);
  }
  if (verbose) console.error(JSON.stringify({ timings }, null, 2));
  process.exit(0);
}

if (args.validate) {
  console.log(
    JSON.stringify({
      validated: specFile,
      elements: Object.keys(normalized.elements ?? {}).length,
      result: 'ok',
      warnings: editorialWarnings.length,
    })
  );
  for (const w of editorialWarnings) console.error(`  warning: ${w}`);
  if (verbose) console.error(JSON.stringify({ timings }, null, 2));
  process.exit(0);
}

// ── 5단계: 출력 경로 결정 ───────────────────────────────────────────────
const outDir = path.join(os.homedir(), 'artifacts', '_preview');
const outFile =
  typeof args.out === 'string' ? expandHome(args.out) : path.join(outDir, `${name}.html`);
// out이 기존 디렉터리면 쓰기 실패 전 명확히 거부
if (fs.existsSync(outFile) && fs.statSync(outFile).isDirectory()) {
  fail(
    `output path is a directory: ${outFile}`,
    '--out must be a file path. Specify an html file path, not a directory.'
  );
}
step('mkdir', () => {
  try {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
  } catch (e) {
    fail(
      `cannot create output directory: ${e instanceof Error ? e.message : String(e)}`,
      `Check whether a parent of ${path.dirname(outFile)} is a file, and whether you have write permission.`
    );
  }
});

// ── 6단계: 조립 (모드 분기 — 정적 템플릿 | React 번들 인라인) ────────────
const bundleMode = Boolean(args.bundle);

// spec 인라인 — 두 모드 동일하다 (정적 모드에서도 추출/재검증 왕복이 가능해야 한다).
// 형식: <script type="application/json" id="artifact-renderer-spec"
//        data-version="..." data-sha256="...">정규화 spec JSON</script>
// data-sha256은 정규화 spec(specNormalizedRaw)의 sha256 — 추출 시 무결성 검증에 쓴다.
// < 전체를 \u003c로 이스케이프한다. </ 만 이스케이프해서는 불충분하다: HTML 스크립트
// 데이터 이중 이스케이프 규칙에서 spec 문자열에 <!-- 뒤 <script가 있고 -->로 닫히지
// 않으면 임베드 블록의 실제 </script>가 스크립트 태그를 닫지 못한다(정적: spec
// consumers 깨짐, bundle: 번들 스크립트까지 삼켜 빈 페이지). \u003c는 JSON에서 <의
// 유효한 이스케이프이므로 파싱 시 원복된다(왕복 동일성 보장).
const specSha256 = crypto.createHash('sha256').update(specNormalizedRaw, 'utf8').digest('hex');
const specEscaped = specNormalizedRaw.replace(/</g, '\\u003c');
const specScript = `<script type="application/json" id="artifact-renderer-spec" data-version="${readRendererVersion()}" data-sha256="${specSha256}">${specEscaped}</script>`;

// 정적 렌더 — 기본 모드. 거부되면 빌드 실패 + --bundle 안내 (조용한 폴백 없음).
let bodyHtml = '';
let warnings: string[] = [...editorialWarnings];
if (!bundleMode) {
  const result = step(
    'static-render',
    () => new StaticRenderer(normalized as unknown as StaticSpec).render()
  );
  if (result.rejection) {
    fail(
      `static rendering rejected: ${result.rejection.reason}`,
      'This artifact cannot be rendered statically — use the --bundle flag for interactive mode.'
    );
  }
  warnings = [...editorialWarnings, ...result.warnings];
  bodyHtml = result.html;
}

const html = step('assemble', () => {
  // tailwind CSS — 패키지 빌드 시 사전 생성된 styles.css를 인라인.
  const cssFile = path.join(pkgRoot, 'dist', 'styles.css');
  if (!fs.existsSync(cssFile)) {
    fail(
      `${cssFile} is missing.`,
      'Check whether the package build output is corrupted. Regenerate it with npm run build.'
    );
  }
  const tailwindCss = fs.readFileSync(cssFile, 'utf8').replace(/<\/(style)/gi, '<\\/$1');

  // Document lang/title: optional spec top-level fields, English defaults.
  // lang is validated against LANG_TAG_RE (attribute-injection safe); the
  // title text is html-escaped (spec title, or the directory/file name).
  const escapeHtmlText = (s: string): string =>
    s.replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string
    );
  const docLang = typeof normalized.lang === 'string' ? normalized.lang : 'en';
  const docTitle =
    typeof normalized.title === 'string' ? normalized.title : `Artifact — ${String(name)}`;

  const head = `<!DOCTYPE html>
<html lang="${escapeHtmlText(docLang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtmlText(docTitle)}</title>
<style>${tailwindCss}</style>
</head>
<body class="bg-white dark:bg-[#0d1017]">`;

  const creditFooter = args.credit
    ? `<footer class="text-[#6b7280] dark:text-[#9ca3af]" style="padding:16px 24px;text-align:center;font-size:12px"><a href="https://github.com/deokgoo/artifact-renderer" style="color:inherit;text-decoration:none">Built with artifact-renderer</a></footer>`
    : '';

  if (bundleMode) {
    // 렌더러 번들 — 패키지 빌드 시 사전 생성된 dist/renderer-bundle.js를 인라인.
    // cwd에서 react/@json-render를 해석하지 않는다 (무의존 기준선).
    const bundleFile = path.join(pkgRoot, 'dist', 'renderer-bundle.js');
    if (!fs.existsSync(bundleFile)) {
      fail(
        `${bundleFile} is missing.`,
        'Check whether the package build output is corrupted. Regenerate it with npm run build.'
      );
    }
    const bundleJs = fs
      .readFileSync(bundleFile, 'utf8')
      // 인라인 script 태그를 중간에 종료시킬 수 있는 리터럴 시퀀스 이스케이프
      .replace(/<\/(script)/gi, '<\\/$1');
    return `${head}
<div id="root"></div>
${creditFooter}
${specScript}
<script>${bundleJs}</script>
</body>
</html>`;
  }

  return `${head}
${bodyHtml}
${creditFooter}
${specScript}
</body>
</html>`;
});

// ── 7단계: 쓰기 ─────────────────────────────────────────────────────────
step('write', () => {
  try {
    fs.writeFileSync(outFile, html);
  } catch (e) {
    fail(
      `failed to write output file: ${e instanceof Error ? e.message : String(e)}`,
      `Check the write permission and path for ${outFile}.`
    );
  }
});

// 판정 로그 (한 줄) — 빌드 로그(stderr)에 남긴다.
// 정적 렌더 거부(rejection)는 위 fail()에서 빌드 실패로 이미 보고된다.
console.error(`verdict: mode=${bundleMode ? 'bundle' : 'static'} warnings=${warnings.length}`);
for (const w of warnings) console.error(`  warning: ${w}`);

console.log(
  JSON.stringify({
    preview: outFile,
    sizeKB: Math.round(html.length / 1024),
    validated: true,
    mode: bundleMode ? 'bundle' : 'static',
    warnings: warnings.length,
  })
);
if (verbose) {
  const total = +timings.reduce((sum, t) => sum + t.ms, 0).toFixed(1);
  console.error(JSON.stringify({ timings, totalMs: total }, null, 2));
}