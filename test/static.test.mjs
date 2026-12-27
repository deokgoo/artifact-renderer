#!/usr/bin/env node
/**
 * 정적 렌더링 모드 테스트 스위트.
 *
 * 실행: npm test  (먼저 npm run build로 dist/cli.js 생성 필요)
 * 방식: 임시 디렉터리에 픽스처 spec을 생성하고 dist/cli.js를 서브프로세스로
 * 실행해 종료 코드, stdout JSON, stderr 판정 로그로 판정한다.
 *
 * 커버리지:
 *   - 모드 기본값(정적) / --bundle 인터랙티브 모드
 *   - 인터랙션 매트릭스(거부/경고/정적 유지) — 각 행을 테스트로 고정
 *   - Chart SVG 정적 렌더 엣지 케이스
 *   - 결정성(동일 spec + 동일 버전 → 바이트 동일 출력)
 *   - spec 임베딩 왕복(정적/bundle 양쪽), 무결성(sha256), 버전 경고
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
if (!fs.existsSync(CLI)) {
  throw new Error('dist/cli.js가 없습니다. `npm run build`를 먼저 실행하세요.');
}

let tmp;
let fakeHome;
let specCounter = 0;

function run(args, cwd) {
  // spawnSync: 성공/실패 모두 stderr를 캡처한다 (판정 로그는 stderr로 출력됨)
  const r = spawnSync('node', [CLI, ...args], {
    cwd: cwd ?? tmp,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    // 실제 ~/artifacts/_preview 오염 방지: 테스트 전용 HOME으로 격리
    env: { ...process.env, HOME: fakeHome },
  });
  return { code: r.status ?? 1, out: r.stdout ?? '', err: r.stderr ?? '' };
}

function writeSpec(spec) {
  const dir = path.join(tmp, `case-${++specCounter}`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'spec.json');
  fs.writeFileSync(file, JSON.stringify(spec));
  return file;
}

const el = (type, props, children) => ({ type, props, ...(children ? { children } : {}) });

/** spec을 빌드하고 결과를 반환한다. */
function build(spec, extraArgs = []) {
  return run(['--spec', writeSpec(spec), ...extraArgs]);
}

/** 성공한 빌드 결과에서 생성된 html 파일을 읽어 반환한다. */
function outHtml(r) {
  assert.equal(r.code, 0, `빌드 실패:\nstderr: ${r.err}`);
  const j = JSON.parse(r.out);
  return fs.readFileSync(j.preview, 'utf8');
}

/** 최종 stdout JSON을 파싱한다. */
function outJson(r) {
  assert.equal(r.code, 0, `빌드 실패:\nstderr: ${r.err}`);
  return JSON.parse(r.out);
}

const SPEC_SCRIPT_RE =
  /<script type="application\/json" id="artifact-renderer-spec" data-version="([^"]+)" data-sha256="([0-9a-f]+)">([\s\S]*?)<\/script>/;

/** 모든 요소에 children을 채운 정규화 기준 spec을 만든다 (정규화가 no-op이 되도록). */
function normalizedSpec(elements, root, state) {
  const els = {};
  for (const [key, e] of Object.entries(elements)) {
    els[key] = { ...e, children: e.children ?? [] };
  }
  return { root, elements: els, ...(state ? { state } : {}) };
}

before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'artifact-static-test-'));
  fakeHome = path.join(tmp, 'fake-home');
  fs.mkdirSync(fakeHome, { recursive: true });
});

after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ── 모드 기본값 / --bundle ────────────────────────────────────────────────

const basicSpec = normalizedSpec(
  {
    root: el('Stack', { direction: 'vertical', gap: 16 }, ['text', 'btn']),
    text: el('Text', { content: '본문', variant: 'body' }),
    // on.press 바인딩이 있는 Button — 정적에서 죽을 emit이므로 press 경고가 난다
    btn: {
      ...el('Button', { label: '누르기' }),
      on: { press: { action: 'setValue', params: { path: '/x', value: 1 } } },
    },
  },
  'root'
);

test('기본 모드는 정적 렌더링이다', () => {
  const r = build(basicSpec);
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  const j = outJson(r);
  assert.equal(j.mode, 'static');
  assert.equal(j.validated, true);
  assert.ok(r.err.includes('verdict: mode=static warnings='), `stderr: ${r.err}`);
});

test('--bundle 모드: React 번들 인라인', () => {
  const r = build(basicSpec, ['--bundle']);
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  const j = outJson(r);
  assert.equal(j.mode, 'bundle');
  const html = fs.readFileSync(j.preview, 'utf8');
  assert.ok(html.includes('<div id="root">'), 'bundle 모드 html에 root div가 없음');
  assert.ok(html.length > 100_000, `bundle 모드가 너무 작다: ${html.length}B`);
  assert.ok(r.err.includes('verdict: mode=bundle warnings='), `stderr: ${r.err}`);
});

test('정적 출력에 React 런타임이 없다', () => {
  const html = outHtml(build(basicSpec));
  assert.ok(!html.includes('react-dom'), 'react-dom 문자열이 있음');
  assert.ok(!html.includes('createRoot'), 'createRoot 문자열이 있음');
  // basicSpec은 mermaid/embed가 없으므로 spec JSON 스크립트 하나만 있어야 한다
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  assert.equal(scripts.length, 1, `script 태그가 1개가 아님: ${scripts.join(', ')}`);
  assert.ok(scripts[0].includes('application/json'), `spec 외 script 태그: ${scripts[0]}`);
  assert.ok(html.length < 100_000, `정적 출력이 너무 크다: ${html.length}B`);
});

test('판정 로그 형식: 한 줄 + 경고 행', () => {
  const r = build(basicSpec);
  assert.match(r.err, /^verdict: mode=static warnings=\d+$/m);
  // Button press 경고가 한 행으로 기록된다
  assert.ok(r.err.includes('  warning: "btn" (Button) press event'), `stderr: ${r.err}`);
});

test('최종 JSON에 mode/warnings 필드가 있다', () => {
  const j = outJson(build(basicSpec));
  assert.equal(typeof j.preview, 'string');
  assert.equal(typeof j.sizeKB, 'number');
  assert.equal(j.validated, true);
  assert.equal(j.mode, 'static');
  assert.equal(j.warnings, 1); // Button press 경고 1개
});

// ── 인터랙션 매트릭스 (각 행을 테스트로 고정) ─────────────────────────────

/** $bindState 바인딩 폼 입력 → 거부 + --bundle 안내. 조용한 폴백 없음. */
for (const [type, props] of [
  ['TextInput', { value: { $bindState: '/name' } }],
  ['Checkbox', { label: '동의', checked: { $bindState: '/agree' } }],
  ['Select', { value: { $bindState: '/choice' }, options: [{ label: '가', value: 'a' }] }],
  ['Textarea', { value: { $bindState: '/memo' } }],
]) {
  test(`거부: ${type}의 $bindState 바인딩`, () => {
    const spec = normalizedSpec(
      {
        r: el('Stack', {}, ['f']),
        f: el(type, props),
      },
      'r',
      { name: '', agree: false, choice: 'a', memo: '' }
    );
    const r = build(spec);
    assert.notEqual(r.code, 0, `exit 0이 나오면 안 됨\nstderr: ${r.err}`);
    assert.ok(r.err.includes('static rendering rejected'), `stderr에 거부 메시지가 없음:\n${r.err}`);
    assert.ok(r.err.includes('$bindState'), `stderr에 $bindState 언급이 없음:\n${r.err}`);
    assert.ok(
      r.err.includes('use the --bundle flag for interactive mode'),
      `--bundle 안내가 없음:\n${r.err}`
    );
  });
}

/** watch 상태 감시자 → 거부 + --bundle 안내. 조용히 죽지 않는다. */
test('거부: watch 상태 감시자 요소', () => {
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['t']),
      t: {
        type: 'Text',
        props: { content: '본문', variant: 'body' },
        watch: { '/x': { action: 'setState', params: {} } },
      },
    },
    'r',
    { x: 0 }
  );
  const r = build(spec);
  assert.notEqual(r.code, 0, `exit 0이 나오면 안 됨\nstderr: ${r.err}`);
  assert.ok(r.err.includes('static rendering rejected'), `stderr에 거부 메시지가 없음:\n${r.err}`);
  assert.ok(r.err.includes('watch'), `stderr에 watch 언급이 없음:\n${r.err}`);
  assert.ok(
    r.err.includes('use the --bundle flag for interactive mode'),
    `--bundle 안내가 없음:\n${r.err}`
  );
});

/** Button 오탐 방지: on.press 바인딩이 없으면 경고 없음. */
test('경고 없음: on.press 없는 Button은 경고하지 않는다', () => {
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['b']),
      b: el('Button', { label: '눌러' }),
    },
    'r'
  );
  const r = build(spec);
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  const j = outJson(r);
  assert.equal(j.warnings, 0, `warnings가 0이 아님:\n${r.err}`);
});

/** 표시 전용 폼 입력(리터럴 값) → 정적 스냅샷 + 경고. */
test('경고: 표시 전용 폼 입력은 정적 스냅샷', () => {
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['ti']),
      ti: el('TextInput', { label: '이름', value: '초기값' }),
    },
    'r'
  );
  const r = build(spec);
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  assert.ok(r.err.includes('display-only form input'), `stderr: ${r.err}`);
  const j = outJson(r);
  assert.equal(j.warnings, 1);
  const html = fs.readFileSync(j.preview, 'utf8');
  assert.ok(html.includes('초기값'), '리터럴 값이 html에 없음');
});

/** 죽은 Button emit → 경고 + 정적 렌더. */
test('경고: Button press 이벤트는 죽은 코드', () => {
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['b']),
      b: { type: 'Button', props: { label: '눌러' }, on: { press: { action: 'setValue', params: { path: '/x', value: 1 } } } },
    },
    'r',
    { x: 0 }
  );
  const r = build(spec);
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  assert.ok(r.err.includes('press event does not work in static mode'), `stderr: ${r.err}`);
});

/** LinkButton: click emit은 경고, href는 정적에서도 동작. */
test('LinkButton: href는 정적에서 동작, click emit은 경고', () => {
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['lb']),
      lb: {
        type: 'LinkButton',
        props: { label: '이동', href: 'https://example.com', variant: 'ghost' },
        on: { click: { action: 'setValue', params: { path: '/x', value: 1 } } },
      },
    },
    'r',
    { x: 0 }
  );
  const r = build(spec);
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  assert.ok(r.err.includes('click event does not work in static mode'), `stderr: ${r.err}`);
  const html = outHtml(r);
  assert.ok(html.includes('href="https://example.com"'), 'href가 정적 출력에 없음');
  assert.ok(html.includes('target="_blank"'), 'target="_blank"가 없음');
  assert.ok(html.includes('rel="noopener noreferrer"'), 'rel이 없음');
});

/** Mermaid: 정상 → CDN 부트스트랩 + <pre> 폴백(빈 div 금지). */
test('Mermaid: data-mermaid + pre 폴백 + CDN 부트스트랩', () => {
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['m']),
      m: el('Mermaid', { chart: 'flowchart LR\n  A --> B', caption: '흐름' }),
    },
    'r'
  );
  const html = outHtml(build(spec));
  assert.ok(html.includes('data-mermaid'), 'data-mermaid 속성이 없음');
  assert.ok(html.includes('<pre'), '폴백 pre가 없음');
  assert.ok(html.includes('flowchart LR'), '원문 차트 텍스트가 pre에 없음');
  assert.ok(
    html.includes('cdn.jsdelivr.net/npm/mermaid@11.12.0'),
    'CDN 부트스트랩 스크립트가 없음'
  );
});

/** Mermaid: 빈 chart 텍스트 → 빌드 실패 (정적 렌더 완전성, 기준 11). */
test('거부: Mermaid 빈 chart 텍스트', () => {
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['m']),
      m: el('Mermaid', { chart: '   ' }),
    },
    'r'
  );
  const r = build(spec);
  assert.notEqual(r.code, 0, `exit 0이 나오면 안 됨\nstderr: ${r.err}`);
  assert.ok(r.err.includes('static rendering rejected'), `stderr: ${r.err}`);
  assert.ok(r.err.includes('chart text is empty'), `stderr: ${r.err}`);
});

// ── Chart SVG 정적 렌더 엣지 케이스 ───────────────────────────────────────

const chartSpec = (chartProps) =>
  normalizedSpec(
    {
      r: el('Stack', {}, ['c']),
      c: el('Chart', chartProps),
    },
    'r'
  );

const countOf = (html, needle) => html.split(needle).length - 1;

test('Chart: line/bar/doughnut 모두 viewBox SVG로 렌더된다', () => {
  for (const type of ['line', 'bar', 'doughnut']) {
    const html = outHtml(
      build(chartSpec({ type, labels: ['가', '나'], series: [{ label: 's', data: [1, 2] }] }))
    );
    assert.ok(html.includes('<svg viewBox="0 0 600'), `${type}: viewBox가 없음`);
    assert.ok(!html.includes('react'), `${type}: React 문자열 누출`);
  }
});

test('Chart: colorByValue bar 단일 시리즈 — 양수/0 초록, 음수 빨강', () => {
  const html = outHtml(
    build(chartSpec({ type: 'bar', labels: ['가', '나', '다'], series: [{ label: 's', data: [10, -5, 0] }], colorByValue: true }))
  );
  // 0은 경계값: v >= 0 이므로 초록
  assert.equal(countOf(html, 'fill="#16a34a"'), 2, `초록 rect 2개가 아님`);
  assert.equal(countOf(html, 'fill="#dc2626"'), 1, `빨강 rect 1개가 아님`);
});

test('Chart: colorByValue 다중 시리즈 → 팔레트 대체 + 경고', () => {
  const r = build(
    chartSpec({
      type: 'bar',
      labels: ['가', '나'],
      series: [
        { label: 'a', data: [1, 2] },
        { label: 'b', data: [3, 4] },
      ],
      colorByValue: true,
    })
  );
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  assert.ok(r.err.includes('colorByValue only applies to single-series bar'), `stderr: ${r.err}`);
  const html = outHtml(r);
  // 팔레트 색상으로 대체: 시리즈별 첫 색 #2563eb / #dc2626
  assert.ok(html.includes('fill="#2563eb"'), '팔레트 1번 색이 없음');
  assert.ok(html.includes('fill="#dc2626"'), '팔레트 2번 색이 없음');
});

test('Chart: line 단일 점 — circle 1개, polyline 없음', () => {
  const html = outHtml(build(chartSpec({ labels: ['A'], series: [{ label: 's', data: [5] }] })));
  assert.equal(countOf(html, '<circle'), 1, `circle 1개가 아님`);
  assert.equal(countOf(html, '<polyline'), 0, `polyline이 있으면 안 됨`);
});

test('Chart: 빈 series/labels — 축만 있는 SVG, 도형 없음', () => {
  const html = outHtml(build(chartSpec({ labels: [], series: [] })));
  assert.ok(html.includes('<svg viewBox="0 0 600'), 'viewBox가 없음');
  assert.equal(countOf(html, '<rect'), 0, 'rect가 있으면 안 됨');
  assert.equal(countOf(html, '<circle'), 0, 'circle이 있으면 안 됨');
  assert.equal(countOf(html, '<polyline'), 0, 'polyline이 있으면 안 됨');
});

test('Chart: 라벨 100개 — 점 생략(>60), x축 라벨 최대 9개(middle)', () => {
  const n = 100;
  const html = outHtml(
    build(
      chartSpec({
        labels: Array.from({ length: n }, (_, i) => `L${i}`),
        series: [{ label: 's', data: Array.from({ length: n }, (_, i) => i) }],
      })
    )
  );
  assert.equal(countOf(html, '<circle'), 0, 'labels>60이면 점이 생략되어야 한다');
  assert.equal(countOf(html, '<polyline'), 1, 'polyline 1개가 아님');
  // x축 카테고리 라벨만 text-anchor="middle" (y축 눈금은 "end")
  assert.equal(countOf(html, 'text-anchor="middle"'), 9, `middle 앵커 라벨이 9개가 아님`);
});

test('Chart: 범례는 시리즈 2개 이상일 때만', () => {
  const two = outHtml(
    build(
      chartSpec({
        labels: ['가', '나'],
        series: [
          { label: '매출', data: [1, 2] },
          { label: '비용', data: [3, 4] },
        ],
      })
    )
  );
  assert.ok(two.includes('매출'), '범례 라벨이 없음');
  assert.ok(two.includes('비용'), '범례 라벨이 없음');
  assert.ok(two.includes('mb-1.5 flex flex-wrap'), '범례 div가 없음');
  const one = outHtml(build(chartSpec({ labels: ['가', '나'], series: [{ label: '매출', data: [1, 2] }] })));
  assert.ok(!one.includes('mb-1.5 flex flex-wrap'), '시리즈 1개인데 범례가 있음');
});

test('Chart: ySuffix가 y축 눈금에 붙는다', () => {
  const html = outHtml(
    build(chartSpec({ labels: ['가', '나'], series: [{ label: 's', data: [10, 20] }], ySuffix: '%' }))
  );
  assert.ok(html.includes('>10%</text>'), 'ySuffix가 눈금에 없음');
  assert.ok(html.includes('>20%</text>'), 'ySuffix가 눈금에 없음');
});

test('Chart: horizontal은 line에서 무시 + 경고', () => {
  const r = build(chartSpec({ type: 'line', labels: ['가', '나'], series: [{ label: 's', data: [1, 2] }], horizontal: true }));
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  assert.ok(r.err.includes('horizontal only applies to bar'), `stderr: ${r.err}`);
});

test('Chart: doughnut 음수 → 0 처리 + 경고', () => {
  const r = build(chartSpec({ type: 'doughnut', labels: ['가', '나', '다'], series: [{ label: 's', data: [10, -5, 5] }] }));
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  assert.ok(r.err.includes('doughnut has negative values; treated as 0'), `stderr: ${r.err}`);
  const html = outHtml(r);
  // 0이 된 세그먼트는 그려지지 않음 → path 2개
  assert.equal(countOf(html, '<path'), 2, `도넛 path가 2개가 아님`);
});

test('Chart: cutout 파싱 — 유효한 % 값 적용', () => {
  const html = outHtml(
    build(chartSpec({ type: 'doughnut', labels: ['가', '나'], series: [{ label: 's', data: [1, 1] }], cutout: '40%' }))
  );
  assert.ok(html.includes('<svg viewBox="0 0 600'), 'viewBox가 없음');
  assert.ok(html.includes('<path'), '도넛 path가 없음');
});

// ── Chart 라벨 지오메트리 회귀 ─────────────────────────────────────────────
// 라벨이 viewBox(너비 600) 밖으로 잘리거나 막대 슬롯 중심과 어긋나지 않아야 한다.

/** font-size 10 기준 보수적 텍스트 너비 추정 (구현의 추정과 같은 규칙) */
const estTextWidth = (s) => {
  let w = 0;
  for (const ch of s) {
    if (/[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60]/.test(ch) || ch === '…') w += 10.5;
    else if (ch === ' ') w += 3.6;
    else if ('iljtf.,:;|\'!()[]{}'.includes(ch)) w += 3.6;
    else if ('mwMW'.includes(ch)) w += 9;
    else if (ch >= 'A' && ch <= 'Z') w += 7.2;
    else if (ch >= '0' && ch <= '9') w += 6.2;
    else if (ch === '%') w += 9;
    else if (ch === '-') w += 4;
    else w += 6;
  }
  return w;
};

/** SVG 안 모든 <text>를 절대 좌표로 파싱한다 (g transform 반영). */
function svgTexts(html) {
  const svg = html.match(/<svg viewBox[\s\S]*?<\/svg>/)?.[0] ?? '';
  const out = [];
  let translateX = 0;
  const tokenRe =
    /<g transform="translate\((-?[\d.]+),0\)">|<\/g>|<text x="(-?[\d.]+)" y="(-?[\d.]+)" text-anchor="(\w+)"[^>]*>([^<]*)<\/text>/g;
  for (const m of svg.matchAll(tokenRe)) {
    if (m[1] !== undefined) translateX = Number(m[1]);
    else if (m[0] === '</g>') translateX = 0;
    else out.push({ x: Number(m[2]) + translateX, y: Number(m[3]), anchor: m[4], text: m[5] });
  }
  return out;
}

const svgRects = (html) =>
  [...(html.match(/<svg viewBox[\s\S]*?<\/svg>/)?.[0] ?? '').matchAll(
    /<rect x="(-?[\d.]+)" y="(-?[\d.]+)" width="([\d.]+)" height="([\d.]+)"/g
  )].map((m) => ({ x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }));

/** 모든 라벨의 추정 구간이 viewBox [0, 600] 안에 들어오는지 검사한다. */
function assertLabelsInsideViewBox(html, label) {
  for (const t of svgTexts(html)) {
    const w = estTextWidth(t.text);
    const left = t.anchor === 'end' ? t.x - w : t.anchor === 'middle' ? t.x - w / 2 : t.x;
    const right = left + w;
    assert.ok(left >= -0.5, `${label}: "${t.text}" 왼쪽이 viewBox 밖 (left=${left.toFixed(1)})`);
    assert.ok(right <= 600.5, `${label}: "${t.text}" 오른쪽이 viewBox 밖 (right=${right.toFixed(1)})`);
  }
}

test('Chart 라벨: 세로 막대 카테고리 라벨이 막대 슬롯 중심에 정렬된다', () => {
  for (const labels of [['Alpha'], ['Alpha', 'Beta'], ['Alpha', 'Beta', 'Gamma']]) {
    const html = outHtml(
      build(chartSpec({ type: 'bar', labels, series: [{ label: 's', data: labels.map((_, i) => 10 + i * 5) }] }))
    );
    const rects = svgRects(html);
    assert.equal(rects.length, labels.length);
    const texts = svgTexts(html);
    labels.forEach((label, i) => {
      const t = texts.find((x) => x.text === label);
      assert.ok(t, `라벨 "${label}"이 없음`);
      // rect 너비는 간격용으로 1px 줄어 있어 그룹 중심은 x + (w+1)/2
      const slotCenter = rects[i].x + (rects[i].w + 1) / 2;
      assert.ok(
        Math.abs(t.x - slotCenter) < 0.6,
        `라벨 "${label}" x=${t.x}가 슬롯 중심 ${slotCenter.toFixed(1)}과 어긋남`
      );
    });
    assertLabelsInsideViewBox(html, `bar n=${labels.length}`);
  }
});

test('Chart 라벨: 선 차트 첫/마지막 카테고리 라벨이 viewBox 안에 들어온다', () => {
  const html = outHtml(
    build(
      chartSpec({
        type: 'line',
        labels: ['First category', 'Middle', 'Last category'],
        series: [{ label: 's', data: [10, 20, 15] }],
      })
    )
  );
  assertLabelsInsideViewBox(html, 'line n=3');
});

test('Chart 라벨: 가로 막대 카테고리 라벨이 플롯 왼쪽에 보이고 수치 눈금이 잘리지 않는다', () => {
  const html = outHtml(
    build(
      chartSpec({
        type: 'bar',
        horizontal: true,
        labels: ['Alpha', 'Beta', 'Gamma'],
        series: [{ label: 's', data: [10, 20, 15] }],
      })
    )
  );
  const rects = svgRects(html);
  const plotLeft = Math.min(...rects.map((r) => r.x));
  const texts = svgTexts(html);
  for (const label of ['Alpha', 'Beta', 'Gamma']) {
    const t = texts.find((x) => x.text === label);
    assert.ok(t, `라벨 "${label}"이 없음`);
    assert.equal(t.anchor, 'end');
    assert.ok(Math.abs(t.x - (plotLeft - 6)) < 0.6, `라벨 "${label}" x=${t.x}, 기대값 ${plotLeft - 6}`);
  }
  assertLabelsInsideViewBox(html, 'hbar n=3');
});

test('Chart 라벨: 긴 카테고리 라벨(영문/한글)이 viewBox를 벗어나지 않는다', () => {
  const cases = [
    { type: 'bar', labels: ['First extremely long category name here', 'Second extremely long category name here'] },
    { type: 'line', labels: ['First extremely long category name here', 'Second extremely long category name here'] },
    { type: 'bar', horizontal: true, labels: ['A very long category label name', 'Another long category label'] },
    { type: 'bar', labels: ['아주긴카테고리라벨입니다정말로긴라벨이에요', '두번째아주긴카테고리라벨입니다정말로'] },
    { type: 'bar', horizontal: true, labels: ['아주긴카테고리라벨입니다정말로', '짧음'] },
    { type: 'bar', labels: ['x'.repeat(150)] },
    { type: 'bar', horizontal: true, labels: ['x'.repeat(150), 'y'] },
  ];
  for (const c of cases) {
    const html = outHtml(
      build(chartSpec({ ...c, series: [{ label: 's', data: c.labels.map((_, i) => 10 + i * 10) }] }))
    );
    assertLabelsInsideViewBox(html, `${c.type}${c.horizontal ? ' hbar' : ''} long`);
  }
});

test('Chart 라벨: 큰 수치 + 접미사 눈금 라벨이 viewBox를 벗어나지 않는다', () => {
  for (const horizontal of [false, true]) {
    const html = outHtml(
      build(
        chartSpec({
          type: 'bar',
          horizontal,
          labels: ['A', 'B'],
          series: [{ label: 's', data: [-1234567, 7654321] }],
          ySuffix: '만원',
        })
      )
    );
    assertLabelsInsideViewBox(html, `big values horizontal=${horizontal}`);
  }
});

test('Chart 라벨: 라벨이 많으면 겹치지 않게 생략되고 전부 viewBox 안에 있다', () => {
  const n = 30;
  const labels = Array.from({ length: n }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
  const data = Array.from({ length: n }, (_, i) => i + 1);
  for (const type of ['bar', 'line']) {
    const html = outHtml(build(chartSpec({ type, labels, series: [{ label: 's', data }] })));
    assertLabelsInsideViewBox(html, `${type} n=30`);
    const cat = svgTexts(html)
      .filter((t) => labels.includes(t.text))
      .sort((a, b) => a.x - b.x);
    assert.ok(cat.length >= 2 && cat.length <= 9, `${type}: 카테고리 라벨 ${cat.length}개`);
    for (let i = 1; i < cat.length; i++) {
      const prevRight = cat[i - 1].x + estTextWidth(cat[i - 1].text) / 2;
      const left = cat[i].x - estTextWidth(cat[i].text) / 2;
      assert.ok(left >= prevRight, `${type}: "${cat[i - 1].text}"와 "${cat[i].text}"가 겹침`);
    }
  }
  // 가로 막대: 세로 간격이 좁으면 카테고리 라벨을 생략해 겹침을 막는다
  const html = outHtml(
    build(
      chartSpec({
        type: 'bar',
        horizontal: true,
        labels: Array.from({ length: n }, (_, i) => `Item ${i + 1}`),
        series: [{ label: 's', data }],
      })
    )
  );
  assertLabelsInsideViewBox(html, 'hbar n=30');
  const cat = svgTexts(html)
    .filter((t) => t.text.startsWith('Item '))
    .sort((a, b) => a.y - b.y);
  assert.ok(cat.length < n, `hbar: 라벨 생략이 없음 (${cat.length}개)`);
  for (let i = 1; i < cat.length; i++) {
    assert.ok(cat[i].y - cat[i - 1].y >= 12, `hbar: 라벨 세로 간격 ${cat[i].y - cat[i - 1].y}로 겹침`);
  }
});

test('거부: Chart 잘못된 type은 스키마 검증에서 실패', () => {
  const r = build(chartSpec({ type: 'pie', labels: ['가'], series: [{ label: 's', data: [1] }] }));
  assert.notEqual(r.code, 0, `exit 0이 나오면 안 됨\nstderr: ${r.err}`);
  assert.ok(r.err.includes('spec schema validation failed'), `stderr: ${r.err}`);
});

test('거부: Chart data 길이 불일치는 스키마 검증에서 실패', () => {
  const r = build(chartSpec({ labels: ['가', '나'], series: [{ label: 's', data: [1] }] }));
  assert.notEqual(r.code, 0, `exit 0이 나오면 안 됨\nstderr: ${r.err}`);
  assert.ok(r.err.includes('spec schema validation failed'), `stderr: ${r.err}`);
  assert.ok(r.err.includes('data length'), `stderr: ${r.err}`);
});

// ── 결정성 ────────────────────────────────────────────────────────────────

const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

const complexSpec = normalizedSpec(
  {
    r: el('Stack', {}, ['t', 'c', 'm', 'e']),
    t: el('Text', { content: '본문', variant: 'body' }),
    c: el('Chart', { labels: ['가', '나'], series: [{ label: 's', data: [1, 2] }] }),
    m: el('Mermaid', { chart: 'flowchart LR\n  A --> B' }),
    e: el('HtmlEmbed', { html: '<!doctype html><p>embed</p>' }),
  },
  'r'
);

test('결정성: 동일 spec으로 두 번 빌드 → 바이트 동일 출력', () => {
  const specFile = writeSpec(complexSpec);
  const out1 = path.join(tmp, 'det-1.html');
  const out2 = path.join(tmp, 'det-2.html');
  const r1 = run(['--spec', specFile, '--out', out1]);
  const r2 = run(['--spec', specFile, '--out', out2]);
  assert.equal(r1.code, 0, `stderr: ${r1.err}`);
  assert.equal(r2.code, 0, `stderr: ${r2.err}`);
  assert.equal(sha256(fs.readFileSync(out1, 'utf8')), sha256(fs.readFileSync(out2, 'utf8')), '두 빌드가 다르다');
});

// ── spec 임베딩 왕복 ──────────────────────────────────────────────────────

/** html에서 임베드된 spec 스크립트를 찾아 (버전, sha, 원문JSON)을 반환한다. */
function embeddedSpec(html) {
  const m = html.match(SPEC_SCRIPT_RE);
  assert.ok(m, 'html에 artifact-renderer-spec 스크립트가 없음');
  // \u003c 이스케이프 원복: JSON parse/stringify 왕복 (CLI 추출과 동일 기준)
  return { version: m[1], sha: m[2], raw: m[3], json: JSON.stringify(JSON.parse(m[3])) };
}

test('왕복: 정적 빌드 → 추출 --out → 임베드 spec과 바이트 동일', () => {
  const specFile = writeSpec(basicSpec);
  const r = run(['--spec', specFile]);
  const j = outJson(r);
  const html = fs.readFileSync(j.preview, 'utf8');
  const emb = embeddedSpec(html);
  const outFile = path.join(tmp, `roundtrip-${specCounter}.json`);
  const er = run(['--extract-spec', j.preview, '--out', outFile]);
  assert.equal(er.code, 0, `stderr: ${er.err}`);
  const extracted = fs.readFileSync(outFile, 'utf8');
  // 추출 spec은 임베드된 spec과 바이트 동일해야 한다 (왕복 동일성)
  assert.equal(extracted, emb.json, '추출 spec이 임베드 spec과 다르다');
  // 픽스처(정규화 no-op)와도 동일해야 한다
  assert.deepEqual(JSON.parse(extracted), basicSpec);
  assert.ok(er.err.includes('sha256 verified'), `stderr: ${er.err}`);
});

test('왕복: 추출 stdout → JSON 파싱 결과 동일', () => {
  const r = build(basicSpec);
  const j = outJson(r);
  const er = run(['--extract-spec', j.preview]);
  assert.equal(er.code, 0, `stderr: ${er.err}`);
  assert.deepEqual(JSON.parse(er.out), basicSpec);
});

test('왕복: --bundle 모드에서도 spec 임베딩/추출 동일', () => {
  const r = build(basicSpec, ['--bundle']);
  const j = outJson(r);
  const html = fs.readFileSync(j.preview, 'utf8');
  const emb = embeddedSpec(html);
  assert.deepEqual(JSON.parse(emb.json), basicSpec);
  const er = run(['--extract-spec', j.preview]);
  assert.equal(er.code, 0, `stderr: ${er.err}`);
  assert.deepEqual(JSON.parse(er.out), basicSpec);
});

test('왕복: 추출 spec으로 재빌드 → 동일한 html', () => {
  const specFile = writeSpec(basicSpec);
  const r = run(['--spec', specFile]);
  const j = outJson(r);
  const html1 = fs.readFileSync(j.preview, 'utf8');
  // 추출 spec을 같은 경에 기록(이름 파생 동일 → title 동일) 후 재빌드
  const er = run(['--extract-spec', j.preview, '--out', specFile]);
  assert.equal(er.code, 0, `stderr: ${er.err}`);
  const r2 = run(['--spec', specFile]);
  const j2 = outJson(r2);
  const html2 = fs.readFileSync(j2.preview, 'utf8');
  assert.equal(html1, html2, '재빌드 html이 원본과 다르다');
});

test('왕복: </script> 시퀀스가 포함된 spec도 무결성 유지', () => {
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['t']),
      t: el('Text', { content: 'a</script>b', variant: 'body' }),
    },
    'r'
  );
  const r = build(spec);
  const j = outJson(r);
  const html = fs.readFileSync(j.preview, 'utf8');
  // 임베드 시 < 전체가 \u003c로 이스케이프되었어야 한다 (스크립트 태그 중간 종료 방지)
  assert.ok(html.includes('a\\u003c/script>b'), 'HTML 이스케이프가 적용되지 않음');
  const emb = embeddedSpec(html);
  assert.deepEqual(JSON.parse(emb.json), spec);
  const er = run(['--extract-spec', j.preview]);
  assert.equal(er.code, 0, `stderr: ${er.err}`);
  assert.deepEqual(JSON.parse(er.out), spec);
});

test('escape: <!-- + <script> 문자열 spec — 정적/bundle 양쪽 임베드 온전', () => {
  // HTML 스크립트 데이터 이중 이스케이프 규칙: <!-- 뒤 <script가 있으면
  // </script 이스케이프만으로는 임베드 블록이 깨진다 (bundle에서는 빈 페이지).
  // < 전체 \u003c 이스케이프가 이를 방지한다.
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['t']),
      t: el('Text', { content: '<!-- <script> example code', variant: 'body' }),
    },
    'r'
  );
  for (const extra of [[], ['--bundle']]) {
    const r = build(spec, extra);
    const j = outJson(r);
    const html = fs.readFileSync(j.preview, 'utf8');
    const emb = embeddedSpec(html);
    // spec script 원문에 리터럴 < 가 없으면 파서가 태그를 중간에 끊을 수 없다
    assert.ok(!emb.raw.includes('<'), 'spec script 원문에 리터럴 < 이 있음');
    // textContent 기준 소비: JSON 파싱 성공 + 내용 동일
    assert.deepEqual(JSON.parse(emb.json), spec);
    // 추출 왕복도 동일
    const er = run(['--extract-spec', j.preview]);
    assert.equal(er.code, 0, `stderr: ${er.err}`);
    assert.deepEqual(JSON.parse(er.out), spec);
    if (extra.includes('--bundle')) {
      // bundle 스크립트가 spec script에 삼켜지지 않고 별도 script로 존재
      const specEnd = html.indexOf('</script>', html.indexOf('artifact-renderer-spec'));
      assert.ok(specEnd > 0, 'spec script 종료를 찾을 수 없음');
      assert.ok(
        html.slice(specEnd).includes('createRoot'),
        'bundle script가 spec script 뒤에 없음 (삼켜짐)'
      );
    }
  }
});

// ── spec 무결성/버전 ──────────────────────────────────────────────────────

test('무결성: 변조된 html → sha256 불일치 거부', () => {
  const r = build(basicSpec);
  const j = outJson(r);
  let html = fs.readFileSync(j.preview, 'utf8');
  html = html.replace('"본문"', '"본문x"'); // spec 내용만 변조 (sha는 불일치)
  const tampered = path.join(tmp, `tampered-${specCounter}.html`);
  fs.writeFileSync(tampered, html);
  const er = run(['--extract-spec', tampered]);
  assert.notEqual(er.code, 0, `exit 0이 나오면 안 됨\nstderr: ${er.err}`);
  assert.ok(er.err.includes('sha256 mismatch'), `stderr: ${er.err}`);
});

test('버전 불일치: 경고 후 재검증 계속 (exit 0)', () => {
  const r = build(basicSpec);
  const j = outJson(r);
  let html = fs.readFileSync(j.preview, 'utf8');
  html = html.replace(/data-version="[^"]+"/, 'data-version="0.0.1-test"');
  const f = path.join(tmp, `ver-${specCounter}.html`);
  fs.writeFileSync(f, html);
  const er = run(['--extract-spec', f]);
  assert.equal(er.code, 0, `stderr: ${er.err}`);
  assert.ok(er.err.includes('version') && er.err.includes('differs'), `stderr: ${er.err}`);
  assert.deepEqual(JSON.parse(er.out), basicSpec);
});

test('거부: spec 스크립트 없는 html', () => {
  const f = path.join(tmp, `nospec-${specCounter}.html`);
  fs.writeFileSync(f, '<!doctype html><html><body>no spec</body></html>');
  const er = run(['--extract-spec', f]);
  assert.notEqual(er.code, 0, `exit 0이 나오면 안 됨\nstderr: ${er.err}`);
  assert.ok(er.err.includes('could not find the artifact-renderer-spec script'), `stderr: ${er.err}`);
});

// ── 추출 모드 배타 가드 ───────────────────────────────────────────────────

test('배타: --extract-spec + --spec 동시 사용 거부', () => {
  const er = run(['--extract-spec', 'x.html', '--spec', 'y.json']);
  assert.notEqual(er.code, 0, `exit 0이 나오면 안 됨`);
  assert.ok(er.err.includes('--extract-spec cannot be used together with --spec/--dir'), `stderr: ${er.err}`);
});

test('배타: --extract-spec + --dir 동시 사용 거부', () => {
  const er = run(['--extract-spec', 'x.html', '--dir', 'y']);
  assert.notEqual(er.code, 0, `exit 0이 나오면 안 됨`);
  assert.ok(er.err.includes('--extract-spec cannot be used together with --spec/--dir'), `stderr: ${er.err}`);
});

test('배타: --extract-spec + --validate 동시 사용 거부', () => {
  const er = run(['--extract-spec', 'x.html', '--validate']);
  assert.notEqual(er.code, 0, `exit 0이 나오면 안 됨`);
  assert.ok(er.err.includes('--validate cannot be used together with --extract-spec'), `stderr: ${er.err}`);
});

// ── HtmlEmbed 정적 렌더 ───────────────────────────────────────────────────

test('HtmlEmbed: iframe srcdoc + sandbox + auto-height 스크립트 주입', () => {
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['e']),
      e: el('HtmlEmbed', { html: '<!doctype html><p>embed</p>' }),
    },
    'r'
  );
  const html = outHtml(build(spec));
  assert.ok(html.includes('sandbox="allow-scripts"'), 'sandbox가 없음');
  assert.ok(html.includes('srcdoc='), 'srcdoc이 없음');
  assert.ok(html.includes('style="height:400px"'), '기본 높이 400px가 아님');
  // height 미지정 → srcdoc에 auto-height 보고 스크립트 주입 + 페이지 수준 리스너
  assert.ok(html.includes('artifact-embed-height'), 'auto-height 스크립트가 없음');
});

test('HtmlEmbed: height 지정 시 srcdoc에 스크립트 미주입, 지정 높이 적용', () => {
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['e']),
      e: el('HtmlEmbed', { html: '<!doctype html><p>embed</p>', height: 300 }),
    },
    'r'
  );
  const html = outHtml(build(spec));
  assert.ok(html.includes('style="height:300px"'), '지정 높이 미적용');
  // 페이지 수준 리스너는 여전히 주입된다
  assert.ok(html.includes('artifact-embed-height'), '페이지 리스너가 없음');
});

// ── 순수 정적 spec: 경고 0 ────────────────────────────────────────────────

test('순수 정적 spec: warnings=0', () => {
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['t', 's']),
      t: el('Text', { content: '본문', variant: 'body' }),
      s: el('Stat', { label: '매출', value: '100만원' }),
    },
    'r'
  );
  const r = build(spec);
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  const j = outJson(r);
  assert.equal(j.warnings, 0, `warnings가 0이 아님: ${r.err}`);
  assert.ok(r.err.includes('verdict: mode=static warnings=0'), `stderr: ${r.err}`);
});
// ── 보고서 컴포넌트 정적 렌더 ─────────────────────────────────────────────
test('Code diff: +/-/@@ 줄 색상, +++/---는 제외, 이스케이프', () => {
  const spec = normalizedSpec(
    {
      c: el('Code', {
        title: 'a.ts',
        language: 'diff',
        diff: true,
        lineNumbers: true,
        code: '@@ -1 +1 @@\n-<b>old</b>\n+new\n--- a/a.ts\n+++ b/a.ts',
      }),
    },
    'c'
  );
  const html = outHtml(build(spec));
  assert.ok(html.includes('bg-[#fef2f2]'), '삭제 줄 색상 없음');
  assert.ok(html.includes('bg-[#f0fdf4]'), '추가 줄 색상 없음');
  assert.ok(html.includes('bg-[#eff6ff]'), 'hunk 줄 색상 없음');
  assert.ok(html.includes('&lt;b&gt;old&lt;/b&gt;'), '코드 이스케이프 안 됨');
  assert.ok(!html.includes('<b>old</b>'), '원본 태그가 그대로 출력됨');
});

test('Checklist/Decision: 상태 글리프와 Chosen 표시', () => {
  const spec = normalizedSpec(
    {
      r: el('Stack', {}, ['k', 'd']),
      k: el('Checklist', {
        title: '상태',
        items: [
          { text: '완료 항목', state: 'done' },
          { text: '막힌 항목', state: 'blocked', note: '대기 중' },
          { text: '접은 항목', state: 'dropped' },
        ],
      }),
      d: el('Decision', {
        question: '어느 쪽?',
        options: [
          { label: 'A안', pros: ['빠름'], chosen: true },
          { label: 'B안', cons: ['느림'] },
        ],
        decision: 'A안 채택',
      }),
    },
    'r'
  );
  const r = build(spec);
  const html = outHtml(r);
  assert.equal(outJson(r).warnings, 0, `stderr: ${r.err}`);
  for (const needle of ['✓', '✕', 'line-through', 'Chosen', 'A안 채택', 'sr-only']) {
    assert.ok(html.includes(needle), `${needle} 없음`);
  }
});
