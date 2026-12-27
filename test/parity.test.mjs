#!/usr/bin/env node
/**
 * 패리티 테스트 — React SSR(renderToString)과 StaticRenderer 출력 동일성.
 *
 * 정적 렌더러는 React 렌더러(ArtifactSpecRenderer.tsx)의 마크업 시맨틱을
 * 문자열 템플릿으로 이식한 것이다. 이 테스트는 두 렌더러가 동일 spec에 대해
 * 동일한 html을 produced함을 정규화 비교로 고정한다 — 이중 렌더러 드리프트 방지.
 *
 * 정규화 기준 (React SSR 아티팩트 제거 + 형태적 차이 통일):
 *   1) React 19의 <img> 자동 preload link 제거
 *   2) 텍스트 노드 구분용 <!-- --> 제거
 *   3) 정적 전용 페이지 수준 auto-height 리스너 제거 (React는 useEffect로 클라이언트 등록)
 *   4) boolean 속성 표기 통일 (disabled ↔ disabled="")
 *   5) self-closing 공백 통일 ( /> ↔ />)
 *   6) React 19 SSR의 srcDoc 캐스 케이스 → srcdoc
 *   7) class 내부 공백 정리 (조건부 보간 `${x ? 'a' : ''}`의 끝 공백)
 *   8) 태그 내부 속성 정렬 (HTML에서 속성 순서는 무의미)
 *
 * Chart/Mermaid는 canvas/useEffect 기반이라 SSR 비교 범위에서 제외한다
 * (정적 SVG/폴백 커버리지는 static.test.mjs의 Chart 엣지 케이스 테스트).
 *
 * 실행: npm test (pretest로 build 선행 — dist/index.js 필요)
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const REPO = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

const DIST_INDEX = path.join(REPO, 'dist', 'index.js');
if (!fs.existsSync(DIST_INDEX)) {
  throw new Error('dist/index.js가 없습니다. `npm run build`를 먼저 실행하세요.');
}

const React = require('react');
const { renderToString } = require('react-dom/server');

// ── 패리티 정규화 ─────────────────────────────────────────────────────────

function normalizeForParity(html, { stripStaticScripts = true } = {}) {
  let h = html;
  // 1) React 19의 <img> 자동 preload link 제거
  h = h.replace(/<link rel="preload"[^>]*>/g, '');
  // 2) 텍스트 노드 구분용 <!-- --> 제거
  h = h.replace(/<!-- -->/g, '');
  // 3) 정적 전용 페이지 수준 auto-height 리스너 스크립트 제거
  //    (React는 클라이언트 useEffect로 등록 — SSR 출력에는 없다)
  if (stripStaticScripts) {
    h = h.replace(/<script>\s*\(function\(\)\{\s*window\.addEventListener\('message'[\s\S]*?<\/script>/g, '');
  }
  // 4) boolean 속성 표기 통일: disabled ↔ disabled=""
  h = h.replace(/\s(disabled|checked|selected)(?=[\s/>])/g, ' $1=""');
  // 5) self-closing 공백 통일
  h = h.replace(/\s+\/>/g, '/>');
  // 6) React 19 SSR의 srcDoc 캐스 케이스 → srcdoc
  h = h.replace(/srcDoc=/g, 'srcdoc=');
  // 7) class 내부 공백 정리
  h = h.replace(/class="([^"]*)"/g, (_, c) => `class="${c.split(/\s+/).filter(Boolean).join(' ')}"`);
  // 8) 태그 내부 속성 정렬 (HTML에서 속성 순서는 무의미)
  h = h.replace(/<([a-z][a-z0-9]*)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*(\/?)>/gi, (m, tag, attrs, selfClose) => {
    const pairs = [];
    const re = /([^\s=]+)(?:="([^"]*)")?/g;
    let mm;
    while ((mm = re.exec(attrs))) {
      pairs.push(mm[2] === undefined ? mm[1] : `${mm[1]}="${mm[2]}"`);
    }
    pairs.sort();
    return `<${tag}${pairs.length ? ' ' + pairs.join(' ') : ''}${selfClose ? '/' : ''}>`;
  });
  return h;
}

// ── 정적 렌더러 컴파일 (라이브러리 엔트리가 StaticRenderer를 내보내지 않음) ──
// tsc로 CJS 빌드 산출물을 임시 디렉터리에 생성하고 require로 로드한다.
// 임시 디렉터리는 리포 내부여야 한다 (@json-render/core 모듈 해석을 위해).

let buildDir;

function compileStaticRenderer() {
  buildDir = fs.mkdtempSync(path.join(REPO, 'test', '.parity-build-'));
  // 리포 package.json은 "type": "module" — CJS 산출물용 격리 package.json
  fs.writeFileSync(path.join(buildDir, 'package.json'), JSON.stringify({ type: 'commonjs' }));
  execFileSync(
    process.execPath,
    [
      path.join(REPO, 'node_modules', 'typescript', 'bin', 'tsc'),
      path.join(REPO, 'src', 'staticRenderer.ts'),
      path.join(REPO, 'src', 'staticChart.ts'),
      '--jsx', 'react-jsx',
      '--module', 'commonjs',
      '--moduleResolution', 'node10',
      '--target', 'es2022',
      '--outDir', buildDir,
      '--skipLibCheck',
      '--esModuleInterop',
    ],
    { cwd: REPO, stdio: 'pipe' }
  );
}

// ── 패리티 픽스처: SSR 가능 컴포넌트 전수 (27 요소) ───────────────────────

const spec = {
  root: 'root',
  elements: {
    root: {
      type: 'Stack',
      props: { direction: 'vertical', gap: 16 },
      children: [
        'card', 'textH1', 'textH2', 'textH3', 'textCaption', 'textMuted', 'textCode', 'textDefault',
        'stackH', 'button', 'buttonDisabled', 'linkButton', 'table',
        'input', 'inputTyped', 'textarea', 'select', 'checkOn', 'checkOff',
        'badge', 'stat', 'alert', 'progress', 'divider', 'image', 'embed', 'embedH',
        'codeDiff', 'codePlain', 'checklist', 'decision',
      ],
    },
    card: { type: 'Card', props: { title: '제목', subtitle: '부제' }, children: ['textDefault'] },
    textH1: { type: 'Text', props: { content: 'H1', variant: 'h1' } },
    textH2: { type: 'Text', props: { content: 'H2', variant: 'h2' } },
    textH3: { type: 'Text', props: { content: 'H3', variant: 'h3' } },
    textCaption: { type: 'Text', props: { content: '캡션', variant: 'caption' } },
    textMuted: { type: 'Text', props: { content: '뮤트', variant: 'muted' } },
    textCode: { type: 'Text', props: { content: 'const x = 1;', variant: 'code' } },
    textDefault: { type: 'Text', props: { content: '본문 <b>&태그</b>', variant: 'body' } },
    stackH: { type: 'Stack', props: { direction: 'horizontal', gap: 8, wrap: true }, children: ['badge'] },
    button: { type: 'Button', props: { label: '눌러', variant: 'primary' } },
    buttonDisabled: { type: 'Button', props: { label: '비활성', variant: 'secondary', disabled: true, size: 'sm' } },
    linkButton: { type: 'LinkButton', props: { label: '이동', href: 'https://example.com', variant: 'ghost' } },
    table: { type: 'DataTable', props: { columns: ['a', 'b'], rows: [['1', '2'], ['3', '4']] } },
    input: { type: 'TextInput', props: { label: '이름', placeholder: '입력', value: '초기' } },
    inputTyped: { type: 'TextInput', props: { label: '이메일', type: 'email' } },
    textarea: { type: 'Textarea', props: { label: '메모', rows: 4, value: '내용', placeholder: 'ph' } },
    select: {
      type: 'Select',
      props: { label: '고르기', value: 'b', options: [{ label: '에이', value: 'a' }, { label: '비', value: 'b' }] },
    },
    checkOn: { type: 'Checkbox', props: { label: '켜짐', checked: true } },
    checkOff: { type: 'Checkbox', props: { label: '꺼짐' } },
    badge: { type: 'Badge', props: { label: '배지', tone: 'success' } },
    stat: { type: 'Stat', props: { label: '매출', value: '120만', hint: '전월 대비' } },
    alert: { type: 'Alert', props: { tone: 'warning', title: '주의', message: '메시지' } },
    progress: { type: 'ProgressBar', props: { label: '진행', value: 3, max: 7 } },
    divider: { type: 'Divider', props: {} },
    image: { type: 'Image', props: { src: 'https://example.com/i.png', alt: '그림', caption: '캡션' } },
    embed: { type: 'HtmlEmbed', props: { html: '<p>내장</p>', title: '임베드' } },
    embedH: { type: 'HtmlEmbed', props: { html: '<p>고정</p>', height: 250 } },
    codeDiff: {
      type: 'Code',
      props: { title: 'a.ts', language: 'diff', diff: true, lineNumbers: true, code: '@@ -1 +1 @@\n-old\n+new\n\n ctx' },
    },
    codePlain: { type: 'Code', props: { code: 'const x = 1;' } },
    checklist: {
      type: 'Checklist',
      props: {
        title: '상태',
        items: [
          { text: '완료', state: 'done' },
          { text: '진행', state: 'doing', note: '메모' },
          { text: '대기', state: 'todo' },
          { text: '막힘', state: 'blocked' },
          { text: '접음', state: 'dropped' },
        ],
      },
    },
    decision: {
      type: 'Decision',
      props: {
        question: '어느 쪽?',
        options: [
          { label: 'A안', pros: ['빠름'], cons: ['위험'], chosen: true },
          { label: 'B안' },
        ],
        decision: 'A안 채택',
        rationale: '근거',
      },
    },
  },
};

before(() => {
  compileStaticRenderer();
});

after(() => {
  if (buildDir) fs.rmSync(buildDir, { recursive: true, force: true });
});

test('React SSR과 StaticRenderer 출력 패리티 (정규화 기준)', async () => {
  const { ArtifactSpecRenderer } = await import('../dist/index.js');
  const { StaticRenderer } = require(path.join(buildDir, 'staticRenderer.js'));

  const result = new StaticRenderer(structuredClone(spec)).render();
  assert.equal(result.rejection, undefined, `정적 렌더 거부: ${JSON.stringify(result.rejection)}`);

  const reactHtml = normalizeForParity(
    renderToString(React.createElement(ArtifactSpecRenderer, { spec })),
    { stripStaticScripts: false }
  );
  const staticHtml = normalizeForParity(result.html, { stripStaticScripts: true });

  assert.equal(staticHtml, reactHtml, 'React SSR과 정적 렌더 출력이 다르다');
});

test('정적 렌더 경고 세트: 표시 전용 폼 ×6 (픽스처 고정)', () => {
  const { StaticRenderer } = require(path.join(buildDir, 'staticRenderer.js'));
  const result = new StaticRenderer(structuredClone(spec)).render();
  // Button press 경고는 on.press 바인딩이 있을 때만 난다 — 픽스처 Button은
  // on이 없으므로 경고 없음(LinkButton click 경고도 on.click이 있을 때만).
  // 폼 입력 6종(TextInput×2, Textarea, Select, Checkbox×2)은 표시 전용 경고.
  const expected = [
    '"input" (TextInput) is a display-only form input — its value does not change in static mode. If you need interaction, use the --bundle flag.',
    '"inputTyped" (TextInput) is a display-only form input — its value does not change in static mode. If you need interaction, use the --bundle flag.',
    '"textarea" (Textarea) is a display-only form input — its value does not change in static mode. If you need interaction, use the --bundle flag.',
    '"select" (Select) is a display-only form input — its value does not change in static mode. If you need interaction, use the --bundle flag.',
    '"checkOn" (Checkbox) is a display-only form input — its value does not change in static mode. If you need interaction, use the --bundle flag.',
    '"checkOff" (Checkbox) is a display-only form input — its value does not change in static mode. If you need interaction, use the --bundle flag.',
  ];
  assert.deepEqual(result.warnings, expected);
});