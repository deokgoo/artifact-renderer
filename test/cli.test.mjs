#!/usr/bin/env node
/**
 * artifact-build CLI 회귀 테스트 스위트.
 *
 * 실행: npm test  (먼저 npm run build로 dist/cli.js 생성 필요)
 * 방식: 임시 디렉터리에 픽스처 spec을 생성하고 dist/cli.js를 서브프로세스로
 * 실행해 종료 코드와 stderr로 판정한다. 모든 픽스처는 after 훅에서 제거된다.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
if (!fs.existsSync(CLI)) {
  throw new Error('dist/cli.js가 없습니다. `npm run build`를 먼저 실행하세요.');
}

let tmp;
let fakeHome;
let specCounter = 0;

function run(args, cwd) {
  try {
    const out = execFileSync('node', [CLI, ...args], {
      cwd: cwd ?? tmp,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      // 실제 ~/artifacts/_preview 오염 방지: 테스트 전용 HOME으로 격리
      env: { ...process.env, HOME: fakeHome },
    });
    return { code: 0, out, err: '' };
  } catch (e) {
    return { code: e.status ?? 1, out: e.stdout ?? '', err: e.stderr ?? '' };
  }
}

function writeSpec(spec) {
  const dir = path.join(tmp, `case-${++specCounter}`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'spec.json');
  fs.writeFileSync(file, JSON.stringify(spec));
  return file;
}

/** 검증 실패 케이스: exit != 0 이고 stderr에 needle이 있어야 한다. */
function expectFail(label, spec, needle) {
  test(label, () => {
    const r = run(['--spec', writeSpec(spec), '--validate']);
    assert.notEqual(r.code, 0, `${label}: exit 0이 나오면 안 됨\nstderr: ${r.err}`);
    assert.ok(r.err.includes(needle), `${label}: stderr에 "${needle}"가 없음\nstderr: ${r.err}`);
  });
}

/** 검증 통과 케이스: exit 0. */
function expectPass(label, spec) {
  test(label, () => {
    const r = run(['--spec', writeSpec(spec), '--validate']);
    assert.equal(r.code, 0, `${label}: exit != 0\nstderr: ${r.err}`);
  });
}

const el = (type, props, children) => ({ type, props, ...(children ? { children } : {}) });

before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'artifact-test-'));
  fakeHome = path.join(tmp, 'fake-home');
  fs.mkdirSync(fakeHome, { recursive: true });
});

after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ── 검증 실패: 그래프/구조 ───────────────────────────────────────────────
expectFail(
  '미지 컴포넌트 type 거부',
  { root: 'a', elements: { a: el('Widget', {}) } },
  'unknown component type'
);

expectFail(
  '순환 참조 거부 (a -> b -> a)',
  {
    root: 'a',
    elements: {
      a: el('Stack', {}, ['b']),
      b: el('Stack', {}, ['a']),
    },
  },
  'circular reference'
);

expectFail(
  '고아 요소 거부 (root에서 도달 불가)',
  {
    root: 'a',
    elements: {
      a: el('Text', { content: 'hi' }),
      orphan: el('Badge', { label: 'x' }),
    },
  },
  'orphan element'
);

expectFail(
  '리프 컴포넌트에 children 거부',
  {
    root: 'a',
    elements: {
      a: el('Text', { content: 'hi' }, ['b']),
      b: el('Text', { content: 'yo' }),
    },
  },
  'leaf component'
);

test('리프 children 오류는 요소당 한 번만 보고된다', () => {
  // Text에 자식이 3개 — 자식마다 중복 보고되면 안 됨
  const r = run([
    '--spec',
    writeSpec({
      root: 'a',
      elements: {
        a: el('Text', { content: 'hi' }, ['b', 'c', 'd']),
        b: el('Text', { content: '1' }),
        c: el('Text', { content: '2' }),
        d: el('Text', { content: '3' }),
      },
    }),
    '--validate',
  ]);
  assert.notEqual(r.code, 0);
  const hits = r.err.split('leaf component').length - 1;
  assert.equal(hits, 1, `리프 오류가 ${hits}회 보고됨:\n${r.err}`);
});

expectFail(
  'elements가 배열이면 거부 (root: "0" 우회 차단)',
  {
    root: '0',
    elements: [el('Text', { content: 'hi' })],
  },
  'elements must be a plain object'
);

expectFail(
  'elements에 null 요소 거부 — 스택 트레이스 없음',
  {
    root: 'a',
    elements: { a: null },
  },
  'element must be an object'
);

test('null element 거부 시 스택 트레이스 누출 없음', () => {
  const r = run([
    '--spec',
    writeSpec({ root: 'a', elements: { a: null } }),
    '--validate',
  ]);
  assert.notEqual(r.code, 0);
  assert.ok(!r.err.includes('node:internal'), `스택 트레이스 누출:\n${r.err}`);
});

expectFail(
  'slots 사용 거부 — children 안내',
  {
    root: 'r',
    elements: {
      r: { type: 'Stack', props: { direction: 'vertical' }, slots: { default: ['t'] } },
      t: el('Text', { content: 'hi' }),
    },
  },
  'slots are not rendered'
);

expectFail(
  'on 값이 ActionBinding이 아니면 거부',
  {
    root: 'a',
    elements: { a: { type: 'Text', props: { content: 'hi' }, on: { click: 'noop' } } },
  },
  'ActionBinding'
);

expectFail(
  'watch 값이 Record가 아니면 거부',
  {
    root: 'a',
    elements: { a: { type: 'Text', props: { content: 'hi' }, watch: ['/x'] } },
  },
  'watch'
);

// ── 검증 실패: 필드 허용목록 ─────────────────────────────────────────────
expectFail(
  'spec 최상위 알 수 없는 필드 거부',
  { root: 'a', elements: { a: el('Text', { content: 'hi' }) }, meta: { x: 1 } },
  'unknown field'
);

expectFail(
  'element 알 수 없는 필드 거부 (오타 styel)',
  { root: 'a', elements: { a: { type: 'Text', props: { content: 'hi' }, styel: {} } } },
  'styel'
);

expectFail(
  'state가 문자열이면 거부',
  { root: 'a', elements: { a: el('Text', { content: 'hi' }) }, state: 'oops' },
  'state must be an object'
);

expectFail(
  'state가 배열이면 거부',
  { root: 'a', elements: { a: el('Text', { content: 'hi' }) }, state: [] },
  'state must be an object'
);

// ── 검증 실패: props 스키마 ──────────────────────────────────────────────
expectFail(
  'props 오타 키 거부 (varient)',
  { root: 'a', elements: { a: el('Button', { label: 'ok', varient: 'primary' }) } },
  'varient'
);

expectFail(
  'ProgressBar value > max 거부',
  { root: 'a', elements: { a: el('ProgressBar', { value: 150, max: 100 }) } },
  'max'
);

expectFail(
  'DataTable 행 길이 불일치 거부',
  {
    root: 'a',
    elements: {
      a: el('DataTable', { columns: ['x', 'y'], rows: [['1', '2', '3']] }),
    },
  },
  'columns'
);

expectFail(
  'Chart series/labels 길이 불일치 거부',
  {
    root: 'a',
    elements: {
      a: el('Chart', { labels: ['a', 'b'], series: [{ label: 's', data: [1] }] }),
    },
  },
  'labels'
);

expectFail(
  'Chart series에 알 수 없는 키 거부 (strict)',
  {
    root: 'a',
    elements: {
      a: el('Chart', { labels: ['a'], series: [{ label: 's', data: [1], colr: 'red' }] }),
    },
  },
  'colr'
);

expectFail(
  'Select options 항목에 알 수 없는 키 거부 (strict)',
  {
    root: 'a',
    elements: {
      a: el('Select', { value: 'x', options: [{ label: 'a', value: 'a', extra: 1 }] }),
    },
  },
  'extra'
);

// ── 검증 실패: safeHref 허용목록 ─────────────────────────────────────────
const hrefFail = (href, needle = 'href') =>
  expectFail(
    `위험 href 거부: ${JSON.stringify(href)}`,
    { root: 'a', elements: { a: el('LinkButton', { href, label: 'x' }) } },
    needle
  );

hrefFail('javascript:alert(1)');
hrefFail('data:text/html,<script>alert(1)</script>');
hrefFail('vbscript:msgbox(1)');
hrefFail('file:///etc/passwd');
hrefFail('blob:https://example.com/x');
hrefFail('java\tscript:alert(1)', 'href'); // 탭으로 스킴 우회 시도
hrefFail('java\nscript:alert(1)', 'href'); // 개행으로 스킴 우회 시도
hrefFail(' javascript:alert(1)'); // 선행 공백 우회 시도
hrefFail('//evil.example/phish'); // 프로토콜 상대 경로
hrefFail('/\\evil.example'); // 역슬래시 시작 (브라우저가 //로 해석)
hrefFail('\\evil.example'); // 역슬래시만 시작

// ── 검증 실패: $bindState 표현식 규칙 ────────────────────────────────────
expectFail(
  '$bindState 아닌 임의 객체 거부',
  { root: 'a', elements: { a: el('TextInput', { value: { foo: 'bar' } }) } },
  '$bindState' // describeIssue가 union 실패 메시지에 $bindState 허용 형태를 안내함
);

expectFail(
  '$bindState에 추가 키가 있으면 거부',
  {
    root: 'a',
    elements: {
      a: el('TextInput', { value: { $bindState: '/name', extra: 1 } }),
    },
  },
  'extra'
);

expectFail(
  '$bindState 빈 경로 거부 ("/"만)',
  { root: 'a', elements: { a: el('TextInput', { value: { $bindState: '/' } }) } },
  '$bindState'
);

expectFail(
  '$bindState 선행 슬래시 없는 경로 거부',
  { root: 'a', elements: { a: el('TextInput', { value: { $bindState: 'name' } }) } },
  '$bindState'
);

// ── 검증 실패: 컴포넌트별 리터럴 타입 ────────────────────────────────────
expectFail(
  'Checkbox checked에 문자열 거부 (boolean만 허용)',
  { root: 'a', elements: { a: el('Checkbox', { label: 'x', checked: 'yes' }) } },
  'checked'
);

expectFail(
  'TextInput value에 boolean 거부 (string|number만 허용)',
  { root: 'a', elements: { a: el('TextInput', { value: true }) } },
  'value'
);

expectFail(
  'Select value에 number 거부 (string만 허용)',
  { root: 'a', elements: { a: el('Select', { value: 123, options: ['a'] }) } },
  'value'
);

// ── 검증 실패: slots 거부 (어떤 렌더러도 slots를 소비하지 않음) ─────────────
expectFail(
  '명명 슬롯도 거부 (Stack에 header)',
  {
    root: 'a',
    elements: {
      a: { type: 'Stack', props: { direction: 'vertical' }, slots: { header: ['t'] } },
      t: el('Text', { content: 'hi' }),
    },
  },
  'use children'
);

expectFail(
  '슬롯 없는 컴포넌트도 slots 거부 (Text)',
  {
    root: 'a',
    elements: {
      a: { type: 'Text', props: { content: 'hi' }, slots: { default: ['x'] } },
      x: el('Text', { content: 'yo' }),
    },
  },
  'slots are not rendered'
);

test('미지 type + slots는 type 오류와 slots 거부를 모두 보고한다', () => {
  const r = run([
    '--spec',
    writeSpec({
      root: 'a',
      elements: { a: { type: 'Widget', props: {}, slots: { header: [] } } },
    }),
    '--validate',
  ]);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('unknown component type'), r.err);
  assert.ok(r.err.includes('slots are not rendered'), r.err);
});

test('slots 거부는 --bundle 모드에서도 동일 (검증은 모드 선택 이전)', () => {
  const specFile = writeSpec({
    root: 'a',
    elements: {
      a: { type: 'Card', props: {}, slots: { default: ['t'] } },
      t: el('Text', { content: 'hi' }),
    },
  });
  const r = run(['--spec', specFile, '--bundle', '--out', path.join(tmp, `bundle-${++specCounter}.html`)]);
  assert.notEqual(r.code, 0, `exit 0이 나오면 안 됨\nstderr: ${r.err}`);
  assert.ok(r.err.includes('slots are not rendered'), r.err);
});

// ── 검증 실패: children 비문자열 항목 ─────────────────────────────────────
expectFail(
  'children에 비문자열 항목 거부 (숫자)',
  { root: 'a', elements: { a: el('Stack', { direction: 'vertical' }, [123]) } },
  'children: element ids must be strings'
);

test('children 숫자는 String() 변환으로 실제 요소를 우회하지 못한다', () => {
  // 과거: children: [1]이 String()으로 '1' 변환되어 요소 "1"과 매칭되어 통과했음
  const r = run([
    '--spec',
    writeSpec({
      root: 'a',
      elements: {
        a: el('Stack', { direction: 'vertical' }, [1]),
        '1': el('Text', { content: 'hi' }),
      },
    }),
    '--validate',
  ]);
  assert.notEqual(r.code, 0, '숫자 children이 통과됨');
  assert.ok(r.err.includes('element ids must be strings'), r.err);
});

// ── 검증 실패: safeHref 역슬래시 전면 거부 ────────────────────────────────
hrefFail('foo\\bar'); // 상대경로 중간 역슬래시
hrefFail('http://example.com/a\\b'); // 유효 스킴 뒤 역슬래시
hrefFail('/path/\\x'); // 절대경로 중간 역슬래시
hrefFail('a\\..\\b'); // 역슬래시 패스 트래버설

expectPass(
  '정상 href는 계속 통과 (상대경로+쿼리+앵커)',
  { root: 'a', elements: { a: el('LinkButton', { href: 'foo/bar.html?q=1#x', label: 'x' }) } }
);

// ── 검증 실패: $bindState 힌트 정확성 (item 6) ────────────────────────────
test('$bindState 힌트는 바인딩 가능 필드 union 실패에만 붙고 필드 타입과 일치한다', () => {
  // TextInput.value: string|number|bindExpr → "문자열/수치"
  const r1 = run([
    '--spec',
    writeSpec({ root: 'a', elements: { a: el('TextInput', { value: true }) } }),
    '--validate',
  ]);
  assert.notEqual(r1.code, 0);
  assert.ok(r1.err.includes('string/number literal'), r1.err);
  assert.ok(r1.err.includes('$bindState'), r1.err);

  // Checkbox.checked: boolean|bindExpr → "boolean"
  const r2 = run([
    '--spec',
    writeSpec({ root: 'a', elements: { a: el('Checkbox', { label: 'x', checked: 'yes' }) } }),
    '--validate',
  ]);
  assert.notEqual(r2.code, 0);
  assert.ok(r2.err.includes('boolean literal'), r2.err);

  // Select.value: string|bindExpr → "문자열"만 (number 힌트 금지)
  const r3 = run([
    '--spec',
    writeSpec({ root: 'a', elements: { a: el('Select', { value: 123, options: ['a'] }) } }),
    '--validate',
  ]);
  assert.notEqual(r3.code, 0);
  assert.ok(r3.err.includes('string literal'), r3.err);
  assert.ok(!r3.err.includes('string/number'), `Select에 number 힌트 누출:\n${r3.err}`);
});

test('바인딩 가능하지 않은 union 실패에는 $bindState 힌트 없음 (Select options 항목)', () => {
  const r = run([
    '--spec',
    writeSpec({
      root: 'a',
      elements: { a: el('Select', { value: 'x', options: [123] }) },
    }),
    '--validate',
  ]);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('Invalid input'), r.err);
  assert.ok(!r.err.includes('$bindState'), `부적절한 힌트:\n${r.err}`);
});

test('비정합 요소는 참조 실패/고아로 중복 보고되지 않는다', () => {
  const r = run([
    '--spec',
    writeSpec({
      root: 'a',
      elements: {
        a: el('Stack', { direction: 'vertical' }, ['b']),
        b: null, // 참조 대상이지만 비정합
        c: 42, // 비정합 + 미참조
      },
    }),
    '--validate',
  ]);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('element must be an object'), r.err);
  assert.ok(!r.err.includes('reference failed'), `중복 보고:\n${r.err}`);
  assert.ok(!r.err.includes('orphan element'), `중복 보고:\n${r.err}`);
});

// ── 검증 실패: 깊은 중첩 ────────────────────────────────────────────────
test('깊은 중첩(600단계)은 깊이 초과로 거부 — 스택 오버플로 없음', () => {
  const elements = {};
  for (let i = 0; i < 600; i++) {
    elements[`n${i}`] = el('Stack', { direction: 'vertical' }, i < 599 ? [`n${i + 1}`] : []);
  }
  const r = run(['--spec', writeSpec({ root: 'n0', elements }), '--validate']);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('depth'), `stderr에 "깊이"가 없음:\n${r.err}`);
  assert.ok(!r.err.includes('Maximum call stack'), '스택 오버플로가 새면 안 됨');
});

// ── 검증 통과 케이스 ─────────────────────────────────────────────────────
const validSpec = {
  root: 'root',
  elements: {
    root: el('Stack', { direction: 'vertical', gap: 16 }, ['card', 'chart', 'table']),
    card: el('Card', { title: '제목' }, ['text', 'btn']),
    text: el('Text', { content: '본문', variant: 'body' }),
    btn: el('Button', { label: '누르기' }),
    chart: el('Chart', {
      labels: ['1월', '2월'],
      series: [{ label: '매출', data: [10, 20] }],
    }),
    table: el('DataTable', { columns: ['a', 'b'], rows: [['1', '2']] }),
  },
};

expectPass('유효 spec 통과', validSpec);

expectPass(
  '$bindState 바인딩 통과 (TextInput/Checkbox/Select)',
  {
    root: 'r',
    elements: {
      r: el('Stack', {}, ['ti', 'cb', 'sl']),
      ti: el('TextInput', { value: { $bindState: '/name' } }),
      cb: el('Checkbox', { label: '동의', checked: { $bindState: '/agree' } }),
      sl: el('Select', { value: { $bindState: '/choice' }, options: [{ label: '가', value: 'a' }] }),
    },
    state: { name: '', agree: false, choice: 'a' },
  }
);

for (const href of [
  'https://example.com',
  'http://example.com',
  'mailto:a@b.com',
  'tel:+8221234567',
  '/relative/path',
  './rel',
  '../up',
  '#anchor',
  '?query=1',
  'page.html', // 일반 상대 파일명
  'foo/bar', // 서브디렉터리 상대 경로
]) {
  expectPass(
    `허용 href 통과: ${href}`,
    { root: 'a', elements: { a: el('LinkButton', { href, label: 'x' }) } }
  );
}

expectPass(
  'element 실스키마 필드(on/visible/repeat/watch) 허용',
  {
    root: 'r',
    elements: {
      r: {
        type: 'Stack',
        props: { direction: 'vertical' },
        children: ['t'],
        visible: true,
        on: { click: { action: 'noop' } },
      },
      t: {
        type: 'Text',
        props: { content: 'hi' },
        children: [],
        watch: { '/x': { action: 'noop' } },
      },
    },
  }
);

// ── CLI 파서 ─────────────────────────────────────────────────────────────
test('알 수 없는 플래그 --foo 거부', () => {
  const r = run(['--foo']);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('--foo'));
});

test('알 수 없는 짧은 플래그 -x 거부', () => {
  const r = run(['-x']);
  assert.notEqual(r.code, 0);
});

test('single-dash -spec은 --spec 힌트와 함께 거부', () => {
  const file = writeSpec(validSpec);
  const r = run(['-spec', file]);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('--spec'));
});

test('--spec=값 형태 동작', () => {
  const file = writeSpec(validSpec);
  const r = run([`--spec=${file}`, '--validate']);
  assert.equal(r.code, 0, r.err);
});

test('값 플래그에 값 누락 시 거부', () => {
  const r = run(['--out']);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('requires a value'));
});

test('--spec + --dir 동시 사용 거부', () => {
  const file = writeSpec(validSpec);
  const r = run(['--spec', file, '--dir', tmp]);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('cannot be used together'));
});

test('결합 짧은 플래그 -hV 파싱', () => {
  const r = run(['-hV']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^\d+\.\d+\.\d+/);
});

test('위치 인자 거부', () => {
  const r = run(['positional']);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('positional arguments are not supported'));
});

test('값 플래그 중복 지정 거부 (--spec a --spec b)', () => {
  const file = writeSpec(validSpec);
  const r = run(['--spec', file, '--spec', file, '--validate']);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('specified twice'), r.err);
});

test('불리언 플래그 중복은 허용 (--validate --validate)', () => {
  const file = writeSpec(validSpec);
  const r = run(['--spec', file, '--validate', '--validate']);
  assert.equal(r.code, 0, r.err);
});

// ── 출력 안전 ────────────────────────────────────────────────────────────
test('--out이 입력 spec과 동일 경로면 거부', () => {
  const file = writeSpec(validSpec);
  const r = run(['--spec', file, '--out', file, '--validate']);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('same path'), r.err);
});

test('하드링크로 같은 파일이면 거부 (dev+ino 검사)', () => {
  const file = writeSpec(validSpec);
  const link = path.join(tmp, `hardlink-${specCounter}.json`);
  fs.linkSync(file, link);
  const r = run(['--spec', file, '--out', link, '--validate']);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('same path'), r.err);
});

test('--out이 기존 디렉터리면 거부 — 스택 트레이스 없음', () => {
  const file = writeSpec(validSpec);
  const dir = path.join(tmp, 'out-is-dir');
  fs.mkdirSync(dir, { recursive: true });
  const r = run(['--spec', file, '--out', dir]);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('is a directory'), r.err);
  assert.ok(!r.err.includes('node:internal'), `스택 트레이스 누출:\n${r.err}`);
});

test('--out 상위 경로가 파일이면 거부 — 스택 트레이스 없음', () => {
  const file = writeSpec(validSpec);
  const blocker = path.join(tmp, 'blocker');
  fs.writeFileSync(blocker, 'not a dir');
  const r = run(['--spec', file, '--out', path.join(blocker, 'out.html')]);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('output directory'), r.err);
  assert.ok(!r.err.includes('node:internal'), `스택 트레이스 누출:\n${r.err}`);
});

test('spec.json 기본 출력명은 부모 디렉터리 이름', () => {
  const previewDir = path.join(fakeHome, 'artifacts', '_preview');
  const file = writeSpec(validSpec);
  const r = run(['--spec', file]);
  assert.equal(r.code, 0, r.err);
  assert.ok(fs.existsSync(previewDir), '기본 출력 디렉터리가 생성되지 않음');
  const created = fs.readdirSync(previewDir);
  assert.ok(created.some((f) => f.endsWith('.html')), `생성된 파일 없음: ${created}`);
});

test('title에 특수문자가 html 이스케이프된다', () => {
  const weirdDir = path.join(tmp, 'a<b>&"x"');
  fs.mkdirSync(weirdDir, { recursive: true });
  fs.writeFileSync(path.join(weirdDir, 'spec.json'), JSON.stringify(validSpec));
  const outFile = path.join(fakeHome, 'artifacts', '_preview', 'a<b>&"x".html');
  const r = run(['--spec', path.join(weirdDir, 'spec.json')]);
  assert.equal(r.code, 0, r.err);
  assert.ok(fs.existsSync(outFile), '출력 파일이 생성되지 않음');
  const html = fs.readFileSync(outFile, 'utf8');
  assert.ok(html.includes('&lt;b&gt;&amp;&quot;x&quot;'), 'title 이스케이프 실패');
  assert.ok(!html.includes('<title>Artifact — a<b>'), 'raw 특수문자 누출');
});

// ── spec lang/title (문서 메타데이터) ─────────────────────────────────────
test('lang/title 생략 시 기본값 lang="en" + "Artifact — {name}" 제목', () => {
  const outFile = path.join(tmp, `lang-default-${++specCounter}.html`);
  const r = run(['--spec', writeSpec(validSpec), '--out', outFile]);
  assert.equal(r.code, 0, r.err);
  const html = fs.readFileSync(outFile, 'utf8');
  assert.ok(html.includes('<html lang="en">'), '기본 lang="en"이 아님');
  assert.match(html, /<title>Artifact — case-\d+<\/title>/, '기본 영어 제목이 아님');
});

test('spec lang/title 존중 (정적 + bundle 양쪽)', () => {
  const spec = { ...validSpec, lang: 'ko', title: '내 문서' };
  for (const extra of [[], ['--bundle']]) {
    const outFile = path.join(tmp, `lang-title-${++specCounter}.html`);
    const r = run(['--spec', writeSpec(spec), '--out', outFile, ...extra]);
    assert.equal(r.code, 0, r.err);
    const html = fs.readFileSync(outFile, 'utf8');
    assert.ok(html.includes('<html lang="ko">'), `lang 미반영 (${extra}): ${html.slice(0, 200)}`);
    assert.ok(html.includes('<title>내 문서</title>'), `title 미반영 (${extra})`);
  }
});

test('spec title 특수문자 html 이스케이프', () => {
  const spec = { ...validSpec, title: '<b>&"x"</b>' };
  const outFile = path.join(tmp, `title-escape-${++specCounter}.html`);
  const r = run(['--spec', writeSpec(spec), '--out', outFile]);
  assert.equal(r.code, 0, r.err);
  const html = fs.readFileSync(outFile, 'utf8');
  assert.ok(
    html.includes('<title>&lt;b&gt;&amp;&quot;x&quot;&lt;/b&gt;</title>'),
    'spec title 이스케이프 실패'
  );
  assert.ok(!html.includes('<title><b>'), 'raw 특수문자 누출');
});

expectFail(
  'lang 비문자열 거부',
  { root: 'a', elements: { a: el('Text', { content: 'hi' }) }, lang: 42 },
  'lang must be a BCP 47 language tag string'
);

expectFail(
  'lang 속성 인젝션 거부',
  { root: 'a', elements: { a: el('Text', { content: 'hi' }) }, lang: 'en"><script>alert(1)</script>' },
  'lang must be a BCP 47 language tag string'
);

expectFail(
  'title 비문자열 거부',
  { root: 'a', elements: { a: el('Text', { content: 'hi' }) }, title: { x: 1 } },
  'title must be a string'
);

// ── 기본 동작 ────────────────────────────────────────────────────────────
test('--version 출력', () => {
  const r = run(['--version']);
  assert.equal(r.code, 0);
  assert.match(r.out.trim(), /^\d+\.\d+\.\d+/);
});

test('--help 출력', () => {
  const r = run(['--help']);
  assert.equal(r.code, 0);
  assert.ok(r.out.includes('artifact-build'));
  assert.ok(r.out.includes('Usage:'), '영어 help가 아님');
  assert.ok(!/[가-힣]/.test(r.out), `help에 한국어 잔존:\n${r.out}`);
});

test('빌드 출력 html에 spec 인라인 (artifact-renderer-spec 형식)', (t) => {
  const outFile = path.join(tmp, 'built.html');
  const r = run(['--spec', writeSpec(validSpec), '--out', outFile]);
  assert.equal(r.code, 0, r.err);
  const html = fs.readFileSync(outFile, 'utf8');
  assert.ok(html.includes('id="artifact-renderer-spec"'));
  assert.ok(html.includes('data-version='));
  assert.ok(html.includes('data-sha256='));
  assert.ok(html.includes('제목'));
  // 임베드된 JSON이 입력 spec(정규화)과 파싱 동일해야 한다
  const m = html.match(
    /<script\b[^>]*\bid="artifact-renderer-spec"[^>]*>([\s\S]*?)<\/script>/
  );
  assert.ok(m, 'spec 스크립트 태그를 찾을 수 없음');
  const embedded = JSON.parse(m[1].replace(/<\\\//g, '</'));
  // 정규화는 리프 요소의 생략된 children을 빈 배열로 채운다 — 기대값도 동일하게 정규화
  const expected = JSON.parse(JSON.stringify(validSpec));
  for (const e of Object.values(expected.elements)) {
    if (e.children === undefined) e.children = [];
  }
  assert.deepEqual(embedded, expected);
});

// ── 패키지 메타데이터 (0.1.6 정리 항목 회귀) ──────────────────────────────
// 파일 내용을 직접 읽어 검사하는 의도적 가드다. package.json/lockfile/CI 구성을
// 바꾸면 이 테스트들도 같이 고쳐야 한다 — "설정이 되돌아가면 테스트가 실패"하는
// 것이 목적이므로, 실패 시 위 파일의 현재 구성이 의도인지 먼저 확인할 것.
const readPkg = (name) =>
  JSON.parse(fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'));

test('peer 의존성은 optional로 선언된다 (CLI는 peer 없이 동작)', () => {
  const pkg = readPkg('package.json');
  const meta = pkg.peerDependenciesMeta ?? {};
  for (const dep of ['react', 'zod', '@json-render/core', '@json-render/react']) {
    assert.equal(meta[dep]?.optional, true, `${dep}이 optional로 선언되지 않음`);
  }
});

test('package-lock.json 루트 버전이 package.json과 일치한다', () => {
  const pkg = readPkg('package.json');
  const lock = readPkg('package-lock.json');
  assert.equal(lock.version, pkg.version, 'lockfile 루트 버전 불일치');
  assert.equal(lock.packages[''].version, pkg.version, 'lockfile packages[""] 버전 불일치');
});

test('CI에 명시적 build 단계가 없다 (pretest가 build 담당)', () => {
  const ci = fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.ok(!ci.includes('npm run build'), '명시적 build 단계가 다시 추가됨');
  assert.ok(ci.includes('npx tsc --noEmit'), 'tsc --noEmit 단계 없음');
  assert.ok(ci.includes('npm test'), 'npm test 단계 없음');
});
// ── contract 서브커맨드 ───────────────────────────────────────────────────
test('contract: 전체 카탈로그를 JSON으로 출력한다', () => {
  const r = run(['contract']);
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  const j = JSON.parse(r.out);
  assert.equal(j.componentCount, j.components.length);
  const names = j.components.map((c) => c.name);
  for (const name of ['Stack', 'Code', 'Checklist', 'Decision', 'HtmlEmbed']) {
    assert.ok(names.includes(name), `${name}이 계약에 없음`);
  }
  const code = j.components.find((c) => c.name === 'Code');
  assert.equal(code.props.type, 'object');
  assert.ok(code.props.properties.code, 'Code.props.code 스키마 없음');
  assert.equal(code.props.additionalProperties, false, 'strict 스키마가 계약에 반영 안 됨');
});

test('contract <Name>: 단일 컴포넌트만 출력한다', () => {
  const r = run(['contract', 'Checklist']);
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  const j = JSON.parse(r.out);
  assert.equal(j.name, 'Checklist');
  assert.equal(j.props.properties.items.maxItems, 20);
});

test('contract <미지 이름>: 실패하고 사용 가능 목록을 보여준다', () => {
  const r = run(['contract', 'Widget']);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('unknown component "Widget"'), `stderr: ${r.err}`);
  assert.ok(r.err.includes('Checklist'), `stderr: ${r.err}`);
});

// ── 보고서 컴포넌트 스키마 ────────────────────────────────────────────────
expectPass('Code/Checklist/Decision 정상 spec 통과', {
  root: 'r',
  elements: {
    r: el('Stack', {}, ['c', 'k', 'd']),
    c: el('Code', { code: '+a\n-b', diff: true }),
    k: el('Checklist', { items: [{ text: 'x', state: 'done' }] }),
    d: el('Decision', {
      question: 'q?',
      options: [{ label: 'A', chosen: true }, { label: 'B' }],
    }),
  },
});

expectFail(
  'Checklist items 상한(20) 초과 거부',
  {
    root: 'k',
    elements: {
      k: el('Checklist', {
        items: Array.from({ length: 21 }, (_, i) => ({ text: `item ${i}` })),
      }),
    },
  },
  'items'
);

expectFail(
  'Decision chosen 2개 거부',
  {
    root: 'd',
    elements: {
      d: el('Decision', {
        question: 'q?',
        options: [
          { label: 'A', chosen: true },
          { label: 'B', chosen: true },
        ],
      }),
    },
  },
  'at most one option can be chosen'
);

expectFail(
  'Code 오타 prop 거부 (strict)',
  { root: 'c', elements: { c: el('Code', { code: 'x', dif: true }) } },
  'dif'
);

// ── 편집 가드레일: 길이 경고는 실패가 아니다 ──────────────────────────────
test('긴 제목은 경고만 내고 검증은 통과한다', () => {
  const spec = {
    root: 'c',
    title: 'x'.repeat(100),
    elements: { c: el('Card', { title: 'y'.repeat(90) }, ['t']), t: el('Text', { content: 'hi' }) },
  };
  const r = run(['--spec', writeSpec(spec), '--validate']);
  assert.equal(r.code, 0, `stderr: ${r.err}`);
  const j = JSON.parse(r.out);
  assert.equal(j.warnings, 2, `stdout: ${r.out}\nstderr: ${r.err}`);
});

// ── --credit: opt-in 공유 크레딧 푸터 ────────────────────────────────────
test('--credit 켜면 Built with 푸터가 들어가고, 기본값은 꺼짐', () => {
  const spec = {
    root: 't',
    elements: { t: { type: 'Text', props: { content: 'hello' }, children: [] } },
  };
  const specFile = writeSpec(spec);
  const withCredit = path.join(tmp, `credit-${++specCounter}.html`);
  const r1 = run(['--spec', specFile, '--out', withCredit, '--credit']);
  assert.equal(r1.code, 0, `stderr: ${r1.err}`);
  const creditHtml = fs.readFileSync(withCredit, 'utf8');
  assert.ok(creditHtml.includes('Built with artifact-renderer'));
  // 다크 모드에서도 보이도록 muted 색상 클래스 (color:inherit는 기본 검정을 물려받음)
  assert.ok(creditHtml.includes('dark:text-[#9ca3af]'));

  const without = path.join(tmp, `nocredit-${++specCounter}.html`);
  const r2 = run(['--spec', specFile, '--out', without]);
  assert.equal(r2.code, 0, `stderr: ${r2.err}`);
  assert.ok(!fs.readFileSync(without, 'utf8').includes('Built with artifact-renderer'));
});

test('--credit은 --validate와 함께 쓸 수 없다', () => {
  const spec = {
    root: 't',
    elements: { t: { type: 'Text', props: { content: 'hello' }, children: [] } },
  };
  const r = run(['--spec', writeSpec(spec), '--validate', '--credit']);
  assert.notEqual(r.code, 0);
  assert.ok(r.err.includes('--credit cannot be used'), `stderr: ${r.err}`);
});
