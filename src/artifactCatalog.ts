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
      { message: '$bindState path must be a non-empty path starting with "/" (e.g. "/name")' }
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
      'href only allows http:/https:/mailto:/tel:, relative paths (page.html, foo/bar, /path), anchors (#), and queries (?) (other schemes such as javascript:/data:, protocol-relative //, paths containing backslashes, and control characters are rejected)',
  }
);

/**
 * 아티팩트 spec 카탈로그 — json-render 커스텀 카탈로그.
 *
 * 22개 컴포넌트 세트. tailwind 유틸리티 클래스 기반이므로 소비 프로젝트의
 * tailwind content 설정에 이 패키지를 포함시켜야 한다.
 * 컴포넌트 구현: src/ArtifactSpecRenderer.tsx
 *
 * props 스키마는 모두 .strict() — 오타 키(varient 등)를 조용히 무시하지 않고
 * 검증 단계에서 실패시킨다. slots가 없는 컴포넌트는 리프(자식 불가)이다.
 */
const components = {
  Stack: {
    description:
      'Container that lays out elements vertically or horizontally. Most layouts are built from Stack.',
    props: z
      .object({
        direction: z.enum(['vertical', 'horizontal']).default('vertical'),
        gap: z.number().int().min(0).max(64).default(12).describe('gap between children (px)'),
        align: z.enum(['start', 'center', 'end', 'stretch']).optional(),
        justify: z.enum(['start', 'center', 'end', 'between']).optional(),
        wrap: z.boolean().default(false),
        padding: z.number().int().min(0).max(64).optional().describe('inner padding (px)'),
      })
      .strict(),
    slots: ['default'],
  },
  Card: {
    description: 'Card container holding a title/subtitle and content.',
    props: z
      .object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
      })
      .strict(),
    slots: ['default'],
  },
  Text: {
    description: 'A block of text. Use variant to set the hierarchy.',
    props: z
      .object({
        content: z.string().describe('text to display'),
        variant: z
          .enum(['h1', 'h2', 'h3', 'body', 'caption', 'muted', 'code'])
          .default('body'),
      })
      .strict(),
  },
  Button: {
    description: 'Click button. Bind an action to the press event (e.g. setState).',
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
    description: 'Single-line text input. Two-way bind value with { "$bindState": "/path" }.',
    props: z
      .object({
        label: z.string().optional(),
        placeholder: z.string().optional(),
        value: z.union([z.string(), z.number(), bindExpr]).describe('string/number literal or $bindState expression'),
        type: z.enum(['text', 'number', 'email', 'url', 'date']).default('text'),
      })
      .strict(),
  },
  Textarea: {
    description: 'Multi-line text input. Bind value with $bindState.',
    props: z
      .object({
        label: z.string().optional(),
        placeholder: z.string().optional(),
        value: z.union([z.string(), z.number(), bindExpr]).describe('string/number literal or $bindState expression'),
        rows: z.number().int().min(2).max(20).default(4),
      })
      .strict(),
  },
  Select: {
    description: 'Dropdown select. Bind value with $bindState.',
    props: z
      .object({
        label: z.string().optional(),
        value: z.union([z.string(), bindExpr]).describe('string literal or $bindState expression'),
        options: z
          .array(
            z.union([
              z.string(),
              z.object({ label: z.string(), value: z.string() }).strict(),
            ])
          )
          .describe('array of strings or array of {label,value}'),
      })
      .strict(),
  },
  Checkbox: {
    description: 'Checkbox. Bind checked with $bindState.',
    props: z
      .object({
        label: z.string(),
        checked: z.union([z.boolean(), bindExpr]).describe('boolean literal or $bindState expression'),
      })
      .strict(),
  },
  Badge: {
    description: 'Small status label.',
    props: z
      .object({
        label: z.string(),
        tone: z.enum(['default', 'info', 'success', 'warning', 'danger']).default('default'),
      })
      .strict(),
  },
  Stat: {
    description: 'One large numeric metric (label + value).',
    props: z
      .object({
        label: z.string(),
        value: z.string(),
        hint: z.string().optional(),
      })
      .strict(),
  },
  Alert: {
    description: 'Highlighted message box.',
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
    description: 'Progress bar.',
    props: z
      .object({
        value: z.number().min(0).describe('current value'),
        max: z.number().min(1).default(100),
        label: z.string().optional(),
      })
      .strict()
      .superRefine((val, ctx) => {
        if (val.value > val.max) {
          ctx.addIssue({
            code: 'custom',
            path: ['value'],
            message: `value (${val.value}) must not exceed max (${val.max})`,
          });
        }
      }),
  },
  Divider: {
    description: 'Horizontal divider.',
    props: z.object({}).strict(),
  },
  Image: {
    description: 'Image + caption.',
    props: z
      .object({
        src: z.string(),
        alt: z.string().default(''),
        caption: z.string().optional(),
      })
      .strict(),
  },
  LinkButton: {
    description: 'Button that navigates to an external link.',
    props: z
      .object({
        href: safeHref.describe('http/https/relative path/anchor. Dangerous schemes such as javascript: are rejected'),
        label: z.string(),
        variant: z.enum(['primary', 'secondary', 'ghost']).default('secondary'),
      })
      .strict(),
  },
  DataTable: {
    description: 'Simple table. Column names and an array of string rows.',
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
              message: `rows[${i}] cell count (${row.length}) does not match columns (${val.columns.length})`,
            });
          }
        });
      }),
  },
  Code: {
    description:
      'Code block with optional title/language header. Set diff: true to colour +/- lines (unified diff). No syntax highlighting — line-level diff colouring only, so static output stays small.',
    props: z
      .object({
        code: z.string().describe('code or unified diff text (line breaks preserved)'),
        language: z.string().optional().describe('language label shown in the header (display only)'),
        title: z.string().optional().describe('header title, e.g. a file path'),
        diff: z.boolean().default(false).describe('colour added/removed/hunk lines'),
        lineNumbers: z.boolean().default(false),
      })
      .strict(),
  },
  Checklist: {
    description:
      'Status checklist for reports: one line per item with a state glyph (done/doing/todo/blocked/dropped).',
    props: z
      .object({
        title: z.string().optional(),
        items: z
          .array(
            z
              .object({
                text: z.string(),
                state: z.enum(['done', 'doing', 'todo', 'blocked', 'dropped']).default('todo'),
                note: z.string().optional(),
              })
              .strict()
          )
          .min(1)
          .max(20),
      })
      .strict(),
  },
  Decision: {
    description:
      'Decision record: a question, 2-4 options with pros/cons, and the chosen option. Mark at most one option chosen: true.',
    props: z
      .object({
        question: z.string(),
        options: z
          .array(
            z
              .object({
                label: z.string(),
                pros: z.array(z.string()).max(6).optional(),
                cons: z.array(z.string()).max(6).optional(),
                chosen: z.boolean().default(false),
              })
              .strict()
          )
          .min(2)
          .max(4),
        decision: z.string().optional().describe('the decision in one line'),
        rationale: z.string().optional(),
      })
      .strict()
      .superRefine((val, ctx) => {
        const chosen = val.options.filter((o) => o.chosen).length;
        if (chosen > 1) {
          ctx.addIssue({
            code: 'custom',
            path: ['options'],
            message: `at most one option can be chosen (got ${chosen})`,
          });
        }
      }),
  },
  Mermaid: {
    description:
      'Renders a Mermaid diagram on the client. Put Mermaid source (flowchart/sequence/etc.) in chart. The library loads from a CDN only when this component is used (only that artifact needs network access).',
    props: z
      .object({
        chart: z.string().describe('Mermaid diagram source (e.g. "flowchart LR\\n  A --> B")'),
        caption: z.string().optional(),
      })
      .strict(),
  },
  Chart: {
    description:
      'chart.js-based line/bar chart. Use for time-series trends, per-item profit/loss comparisons, and similar. The library is lazy-loaded only when this component is used.',
    props: z
      .object({
        type: z.enum(['line', 'bar', 'doughnut']).default('line'),
        labels: z.array(z.string()).describe('x-axis labels'),
        series: z.array(
          z.object({
            label: z.string().describe('series name (legend)'),
            data: z.array(z.number()).describe('array of numbers with the same length as labels'),
            color: z.string().optional().describe('CSS color (e.g. "#2563eb"). Defaults to the palette'),
          }).strict()
        ),
        horizontal: z.boolean().default(false).describe('bar only: horizontal bars'),
        colorByValue: z
          .boolean()
          .default(false)
          .describe('single-series bar only: positive green, negative red'),
        cutout: z.string().optional().describe('doughnut only: center hole size (e.g. "62%"). Defaults when omitted'),
        ySuffix: z.string().optional().describe('y-axis tick suffix (e.g. "%")'),
        height: z.number().int().min(120).max(800).default(280).describe('chart height (px)'),
        caption: z.string().optional(),
      })
      .strict()
      .superRefine((val, ctx) => {
        val.series.forEach((s, i) => {
          if (s.data.length !== val.labels.length) {
            ctx.addIssue({
              code: 'custom',
              path: ['series', i, 'data'],
              message: `series[${i}] ("${s.label}") data length (${s.data.length}) does not match labels (${val.labels.length})`,
            });
          }
        });
      }),
  },
  HtmlEmbed: {
    description:
      'Embeds a finished html document inside the spec. Use only for custom markup/interaction sections that components cannot express. Rendered in a sandboxed iframe (srcdoc); the parent document tailwind tokens are not inherited — define styles inside the html itself.',
    props: z
      .object({
        html: z.string().describe('finished html document string (including <!doctype html> is recommended)'),
        height: z
          .number()
          .int()
          .min(100)
          .max(2000)
          .optional()
          .describe(
            'iframe height (px). When omitted, the inner document height is auto-adjusted via postMessage (default 400)'
          ),
        title: z.string().optional().describe('frame title for accessibility'),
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