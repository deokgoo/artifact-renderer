import { defineCatalog } from '@json-render/core';
// schema-only 서브패스: react 없이 element 스키마만 가져온다 (CLI 번들 경량화).
import { schema } from '@json-render/react/schema';
import { z } from 'zod';

/**
 * $bindState 바인딩 표현식.
 * 키가 $bindState 하나뿐인 객체만 허용한다 (추가 키 거부).
 * 경로는 "/"로 시작하는 비어 있지 않은 JSON Pointer여야 한다.
 */
const bindExpr = z
  .object({
    $bindState: z.string().refine(
      (p) => p.startsWith('/') && p.length > 1,
      { message: '$bindState 경로는 "/"로 시작하는 비어 있지 않은 경로여야 한다 (예: "/name")' }
    ),
  })
  .strict();

/**
 * $bindState 바인딩 가능 필드는 아래 카탈로그 props 스키마에서 파생한다 (단일 출처).
 * union에 bindExpr($bindState 객체)이 섞인 필드가 바인딩 가능 필드이고,
 * 나머지 union 멤버의 리터럴 타입(string/number/boolean)을 CLI 힌트 문구에 사용한다.
 * → 새 바인딩 가능 필드를 추가할 때 카탈로그 union 정의만 고치면 된다.
 *
 * zod 4 내부 구조(_zod.def)에 의존한다. zod 업그레이드 등으로 파생이 깨지면
 * 힌트가 조용히 사라지므로, 힌트 회귀 테스트가 실패하도록 두어 드리프트를 잡는다.
 */
type LiteralType = 'string' | 'number' | 'boolean';

/** zod object 스키마의 shape을 꺼낸다 (버전에 따라 getter일 수 있어 양쪽 처리). */
function shapeOf(schema: unknown): Record<string, unknown> | undefined {
  const def = (schema as { _zod?: { def?: { type?: string; shape?: unknown } } })?._zod?.def;
  if (def?.type !== 'object') return undefined;
  const shape = typeof def.shape === 'function' ? (def.shape as () => unknown)() : def.shape;
  return shape && typeof shape === 'object' ? (shape as Record<string, unknown>) : undefined;
}

/** bindExpr 판정: $bindState 키 하나뿐인 strict object. */
function isBindExpr(schema: unknown): boolean {
  const shape = shapeOf(schema);
  return !!shape && Object.keys(shape).length === 1 && '$bindState' in shape;
}

/** default/optional/nullable 래퍼를 벗기고 리터럴 타입을 판정한다. 판정 불가면 undefined. */
function literalTypeOf(schema: unknown): LiteralType | undefined {
  let def = (schema as { _zod?: { def?: { type?: string; innerType?: unknown } } })?._zod?.def;
  while (def && (def.type === 'default' || def.type === 'optional' || def.type === 'nullable')) {
    schema = def.innerType;
    def = (schema as { _zod?: { def?: { type?: string; innerType?: unknown } } })?._zod?.def;
  }
  const t = def?.type;
  return t === 'string' || t === 'number' || t === 'boolean' ? t : undefined;
}

function deriveBindableFields(
  components: Record<string, { props?: unknown }>
): Record<string, Record<string, LiteralType[]>> {
  const out: Record<string, Record<string, LiteralType[]>> = {};
  for (const [name, comp] of Object.entries(components)) {
    const shape = shapeOf(comp?.props);
    if (!shape) continue;
    for (const [field, fieldSchema] of Object.entries(shape)) {
      const def = (fieldSchema as { _zod?: { def?: { type?: string; options?: unknown } } })?._zod
        ?.def;
      if (def?.type !== 'union') continue;
      const options: unknown[] = Array.isArray(def.options) ? def.options : [];
      if (!options.some(isBindExpr)) continue;
      const types = options.map(literalTypeOf).filter((t): t is LiteralType => t !== undefined);
      if (types.length > 0) (out[name] ??= {})[field] = types;
    }
  }
  return out;
}

/**
 * href 허용목록 (화이트리스트).
 * 탭/개행/제어문자가 포함되면 스킴 판정 전에 거부한다 —
 * "java\tscript:" 같은 정규식 우회를 차단한다.
 * 허용: http:, https:, mailto:, tel:, 상대경로(page.html, foo/bar, /path, ./, ../),
 * 앵커(#), 쿼리(?)
 * 거부: javascript:, data:, vbscript:, file:, blob: 등 그 외 모든 스킴.
 * 거부: 프로토콜 상대 경로(//evil.example), 역슬래시 포함 경로(/\\evil.example, \\evil.example,
 * a\\b) — 브라우저가 역슬래시를 슬래시로 정규화하거나 루트 상대/프로토콜 상대 URL로
 * 해석할 수 있으므로 문자열 어디에든 역슬래시가 있으면 거부한다.
 */
const safeHref = z.string().refine(
  (h) => {
    if (/[\u0000-\u001f\u007f]/.test(h)) return false;
    const t = h.trim();
    if (t === '') return false;
    if (t.includes('\\')) return false;
    if (t.startsWith('//')) return false;
    const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(t);
    if (scheme) return /^(https?|mailto|tel):$/i.test(scheme[0]);
    return true;
  },
  {
    message:
      'href는 http:/https:/mailto:/tel:, 상대경로(page.html, foo/bar, /path), 앵커(#), 쿼리(?)만 허용한다 (javascript:/data: 등 그 외 스킴, 프로토콜 상대 //, 역슬래시 포함 경로 거부, 제어문자 포함 불가)',
  }
);

/**
 * 아티팩트 spec 카탈로그 — json-render 커스텀 카탈로그.
 *
 * 18개 컴포넌트 세트. tailwind 유틸리티 클래스 기반이므로 소비 프로젝트의
 * tailwind content 설정에 이 패키지를 포함시켜야 한다.
 * 컴포넌트 구현: src/ArtifactSpecRenderer.tsx
 *
 * props 스키마는 모두 .strict() — 오타 키(varient 등)를 조용히 무시하지 않고
 * 검증 단계에서 실패시킨다. slots가 없는 컴포넌트는 리프(자식 불가)이다.
 */
const components = {
  Stack: {
    description:
      '요소를 세로 또는 가로로 배치하는 컨테이너. 대부분의 레이아웃은 Stack으로 구성한다.',
    props: z
      .object({
        direction: z.enum(['vertical', 'horizontal']).default('vertical'),
        gap: z.number().int().min(0).max(64).default(12).describe('자식 사이 간격(px)'),
        align: z.enum(['start', 'center', 'end', 'stretch']).optional(),
        justify: z.enum(['start', 'center', 'end', 'between']).optional(),
        wrap: z.boolean().default(false),
        padding: z.number().int().min(0).max(64).optional().describe('내부 여백(px)'),
      })
      .strict(),
    slots: ['default'],
  },
  Card: {
    description: '제목/부제와 내용을 담는 카드 컨테이너.',
    props: z
      .object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
      })
      .strict(),
    slots: ['default'],
  },
  Text: {
    description: '텍스트 한 덩어리. variant로 위계를 지정한다.',
    props: z
      .object({
        content: z.string().describe('표시할 텍스트'),
        variant: z
          .enum(['h1', 'h2', 'h3', 'body', 'caption', 'muted', 'code'])
          .default('body'),
      })
      .strict(),
  },
  Button: {
    description: '클릭 버튼. press 이벤트에 액션을 바인딩한다(예: setState).',
    props: z
      .object({
        label: z.string(),
        variant: z.enum(['primary', 'secondary', 'ghost', 'danger']).default('primary'),
        size: z.enum(['sm', 'md']).default('md'),
        disabled: z.boolean().default(false),
      })
      .strict(),
  },
  TextInput: {
    description: '한 줄 텍스트 입력. value에 { "$bindState": "/경로" }로 양방향 바인딩한다.',
    props: z
      .object({
        label: z.string().optional(),
        placeholder: z.string().optional(),
        value: z.union([z.string(), z.number(), bindExpr]).describe('문자열/수치 리터럴 또는 $bindState 표현식'),
        type: z.enum(['text', 'number', 'email', 'url', 'date']).default('text'),
      })
      .strict(),
  },
  Textarea: {
    description: '여러 줄 텍스트 입력. value에 $bindState 바인딩.',
    props: z
      .object({
        label: z.string().optional(),
        placeholder: z.string().optional(),
        value: z.union([z.string(), z.number(), bindExpr]).describe('문자열/수치 리터럴 또는 $bindState 표현식'),
        rows: z.number().int().min(2).max(20).default(4),
      })
      .strict(),
  },
  Select: {
    description: '드롭다운 선택. value에 $bindState 바인딩.',
    props: z
      .object({
        label: z.string().optional(),
        value: z.union([z.string(), bindExpr]).describe('문자열 리터럴 또는 $bindState 표현식'),
        options: z
          .array(
            z.union([
              z.string(),
              z.object({ label: z.string(), value: z.string() }).strict(),
            ])
          )
          .describe('문자열 배열 또는 {label,value} 배열'),
      })
      .strict(),
  },
  Checkbox: {
    description: '체크박스. checked에 $bindState 바인딩.',
    props: z
      .object({
        label: z.string(),
        checked: z.union([z.boolean(), bindExpr]).describe('boolean 리터럴 또는 $bindState 표현식'),
      })
      .strict(),
  },
  Badge: {
    description: '작은 상태 라벨.',
    props: z
      .object({
        label: z.string(),
        tone: z.enum(['default', 'info', 'success', 'warning', 'danger']).default('default'),
      })
      .strict(),
  },
  Stat: {
    description: '큰 숫자 지표 하나(라벨 + 값).',
    props: z
      .object({
        label: z.string(),
        value: z.string(),
        hint: z.string().optional(),
      })
      .strict(),
  },
  Alert: {
    description: '강조 메시지 박스.',
    props: z
      .object({
        tone: z.enum(['info', 'success', 'warning', 'danger']).default('info'),
        title: z.string().optional(),
        message: z.string(),
      })
      .strict(),
    slots: ['default'],
  },
  ProgressBar: {
    description: '진행률 막대.',
    props: z
      .object({
        value: z.number().min(0).describe('현재 값'),
        max: z.number().min(1).default(100),
        label: z.string().optional(),
      })
      .strict()
      .superRefine((val, ctx) => {
        if (val.value > val.max) {
          ctx.addIssue({
            code: 'custom',
            path: ['value'],
            message: `value(${val.value})가 max(${val.max})보다 클 수 없다`,
          });
        }
      }),
  },
  Divider: {
    description: '가로 구분선.',
    props: z.object({}).strict(),
  },
  Image: {
    description: '이미지 + 캡션.',
    props: z
      .object({
        src: z.string(),
        alt: z.string().default(''),
        caption: z.string().optional(),
      })
      .strict(),
  },
  LinkButton: {
    description: '외부 링크로 이동하는 버튼.',
    props: z
      .object({
        href: safeHref.describe('http/https/상대경로/앵커. javascript: 등 위험 스킴 거부'),
        label: z.string(),
        variant: z.enum(['primary', 'secondary', 'ghost']).default('secondary'),
      })
      .strict(),
  },
  DataTable: {
    description: '간단한 표. 열 이름과 문자열 행 배열.',
    props: z
      .object({
        columns: z.array(z.string()),
        rows: z.array(z.array(z.string())),
      })
      .strict()
      .superRefine((val, ctx) => {
        val.rows.forEach((row, i) => {
          if (row.length !== val.columns.length) {
            ctx.addIssue({
              code: 'custom',
              path: ['rows', i],
              message: `rows[${i}]의 셀 수가 columns(${val.columns.length}개)와 다릅니다 (실제 ${row.length}개)`,
            });
          }
        });
      }),
  },
  Mermaid: {
    description:
      '머메이드 다이어그램을 클라이언트에서 렌더링한다. chart에 flowchart/sequence 등 머메이드 소스를 넣는다. 라이브러리는 이 컴포넌트가 사용될 때만 CDN에서 로드된다(해당 아티팩트만 네트워크 필요).',
    props: z
      .object({
        chart: z.string().describe('머메이드 다이어그램 소스 (예: "flowchart LR\\n  A --> B")'),
        caption: z.string().optional(),
      })
      .strict(),
  },
  Chart: {
    description:
      'chart.js 기반 선형/막대 그래프. 시계열 추세, 종목별 손익 비교 등에 사용한다. 라이브러리는 이 컴포넌트가 사용될 때만 지연 로드된다.',
    props: z
      .object({
        type: z.enum(['line', 'bar', 'doughnut']).default('line'),
        labels: z.array(z.string()).describe('x축 라벨'),
        series: z.array(
          z.object({
            label: z.string().describe('시리즈 이름(범례)'),
            data: z.array(z.number()).describe('labels와 같은 길이의 수치 배열'),
            color: z.string().optional().describe('CSS 색상 (예: "#2563eb"). 없으면 기본 팔레트'),
          }).strict()
        ),
        horizontal: z.boolean().default(false).describe('bar 전용: 가로 막대'),
        colorByValue: z
          .boolean()
          .default(false)
          .describe('bar 단일 시리즈 전용: 양수 초록, 음수 빨강'),
        cutout: z.string().optional().describe('doughnut 전용: 중앙 구멍 크기 (예: "62%"). 없으면 기본값'),
        ySuffix: z.string().optional().describe('y축 눈금 접미사 (예: "%")'),
        height: z.number().int().min(120).max(800).default(280).describe('차트 높이(px)'),
        caption: z.string().optional(),
      })
      .strict()
      .superRefine((val, ctx) => {
        val.series.forEach((s, i) => {
          if (s.data.length !== val.labels.length) {
            ctx.addIssue({
              code: 'custom',
              path: ['series', i, 'data'],
              message: `series[${i}]("${s.label}")의 data 길이가 labels(${val.labels.length}개)와 다릅니다 (실제 ${s.data.length}개)`,
            });
          }
        });
      }),
  },
  HtmlEmbed: {
    description:
      '완제품 html 문서를 spec 안에 삽입한다. 컴포넌트로 표현 불가능한 커스텀 마크업·인터랙션 구간에만 사용한다. sandboxed iframe(srcdoc)으로 렌더링되며 부모 문서의 tailwind 토큰은 상속되지 않는다 — html 내부에서 스타일을 자체 정의해야 한다.',
    props: z
      .object({
        html: z.string().describe('완성된 html 문서 문자열 (<!doctype html> 포함 권장)'),
        height: z
          .number()
          .int()
          .min(100)
          .max(2000)
          .optional()
          .describe(
            'iframe 높이(px). 생략하면 iframe 내 문서 높이를 postMessage로 자동 조정한다(기본 400)'
          ),
        title: z.string().optional().describe('접근성용 프레임 제목'),
        caption: z.string().optional(),
      })
      .strict(),
  },
};

/**
 * 카탈로그 props 스키마에서 파생한 바인딩 가능 필드 표 (CLI 검증 힌트용).
 * 카탈로그 union 정의가 단일 출처 — 새 바인딩 가능 필드 추가 시 표를 따로 고칠 일이 없다.
 */
export const bindableFields: Record<string, Record<string, LiteralType[]>> =
  deriveBindableFields(components);

export const artifactCatalog = defineCatalog(schema, { components, actions: {} });

export type ArtifactSpec = Record<string, unknown>;