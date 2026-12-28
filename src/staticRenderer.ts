/**
 * 정적 렌더러 — React 번들 없이 spec을 정적 HTML 문자열로 렌더링한다.
 *
 * 설계 원칙:
 *   - 출력에 React 런타임이 없다. 문자열 템플릿만 사용한다(사이트 템플릿 방식).
 *   - visible/repeat/prop 해석 시맨틱은 @json-render/core를 그대로 재사용한다
 *     (단일 출처 — 포팅하지 않는다). react 렌더러와의 시맨틱 드리프트를 막는다.
 *   - 인터랙션 매트릭스:
 *       - 폼 입력(TextInput/Textarea/Select/Checkbox) + $bindState → 거부(빌드 실패, --bundle 안내)
 *       - watch 상태 감시자 → 거부(빌드 실패, --bundle 안내)
 *       - 표시 전용 폼 입력(리터럴 값) → 정적 렌더 + 경고
 *       - Button press / LinkButton click 이벤트(on 바인딩이 있을 때) → 죽은 코드
 *         → 경고 + 정적 렌더(LinkButton의 href는 정적에서도 동작한다)
 *       - Chart → 빌드 타임 SVG(staticChart.ts)
 *       - Mermaid → CDN 부트스트랩 + 오프라인 폴백(<pre> 원문)
 *       - HtmlEmbed → iframe srcdoc + 바닐라 JS 자동 높이
 *   - 결정론: 같은 spec + 같은 렌더러 버전 → 바이트 동일 출력
 *     (페이지 제목은 spec 파일명에서 파생되므로 파일명까지 동일해야 한다).
 *     Math.random(), Date.now() 같은 비결정 요소를 쓰지 않는다.
 */

import {
  evaluateVisibility,
  splitRepeatVisibility,
  getByPath,
  resolveElementProps,
  resolveBindings,
  resolveRepeatStatePath,
  resolveRepeatItemStatePath,
  type VisibilityCondition,
} from '@json-render/core';
import { renderChartSvg, type ChartProps, type ChartSeries } from './staticChart';

// 디자인 토큰 — ArtifactSpecRenderer.tsx의 C와 동일(패리티 테스트로 유지).
const C = {
  text: 'text-[#1a1a1a] dark:text-[#e5e7eb]',
  muted: 'text-[#6b7280] dark:text-[#9ca3af]',
  border: 'border-[#e5e7eb] dark:border-[#2d3139]',
  surface: 'bg-[#f8f9fa] dark:bg-[#1a1d24]',
  accent: 'text-[#2563eb] dark:text-[#3b82f6]',
};

const MERMAID_CDN = 'https://cdn.jsdelivr.net/npm/mermaid@11.12.0/dist/mermaid.min.js';

/** spec 요소 — @json-render/core의 UIElement와 동일 형태(정적 렌더용 부분 타입). */
export type StaticElement = {
  type: string;
  props?: Record<string, unknown>;
  children?: string[];
  slots?: Record<string, string[]>;
  visible?: VisibilityCondition;
  on?: Record<string, unknown>;
  repeat?: { statePath: string | { $item: string }; key?: string };
  watch?: Record<string, unknown>;
};

export type StaticSpec = {
  root: string;
  elements: Record<string, StaticElement>;
  state?: Record<string, unknown>;
  // Document metadata — consumed by the CLI when assembling the html shell.
  lang?: string;
  title?: string;
};

/** 정적 렌더가 거부한 요소 — CLI가 빌드 실패로 변환한다. */
export type StaticRejection = {
  elementKey: string;
  type: string;
  reason: string;
};

export type StaticRenderResult = {
  html: string;
  warnings: string[];
  rejection?: StaticRejection;
};

// ── 이스케이프 헬퍼 ──────────────────────────────────────────────────────

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 속성 값 이스케이프 — 따옴표/태그/ampersand 모두 안전 처리(srcdoc 포함).
 *  단일 따옴표는 &#x27;로 이스케이프한다(React SSR 출력과 동일). */
function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/'/g, '&#x27;');
}

/** style 속성 생성 — undefined/null 값은 건너뛴다(React style 객체와 동일 효과). */
function styleAttr(pairs: Array<[string, string | number | null | undefined]>): string {
  const parts: string[] = [];
  for (const [key, value] of pairs) {
    if (value === undefined || value === null) continue;
    parts.push(`${key}:${typeof value === 'number' ? `${value}px` : value}`);
  }
  return parts.length ? ` style="${escapeAttr(parts.join(';'))}"` : '';
}

/** 클래스 문자열 조립 — 빈 조각은 건너뛴다. */
function cls(...parts: string[]): string {
  return parts.filter(Boolean).join(' ');
}

// ── 렌더 컨텍스트 ────────────────────────────────────────────────────────

type RepeatScope = { basePath: string };

/** prop/visible 해석 컨텍스트 — @json-render/core의 Context 형태와 동일. */
type WalkCtx = {
  stateModel: Record<string, unknown>;
  repeatItem?: unknown;
  repeatIndex?: number;
  repeatBasePath?: string;
};

const FORM_INPUT_TYPES = new Set(['TextInput', 'Textarea', 'Select', 'Checkbox']);

// ── 정적 렌더러 ──────────────────────────────────────────────────────────

export class StaticRenderer {
  private spec: StaticSpec;
  private warnings: string[] = [];
  private rejection: StaticRejection | undefined;
  private needsMermaidScript = false;
  private needsEmbedScript = false;

  constructor(spec: StaticSpec) {
    this.spec = spec;
  }

  render(): StaticRenderResult {
    const root = this.spec.elements[this.spec.root];
    let body = '';
    if (!root) {
      this.warnings.push(`root element "${this.spec.root}" not found — rendering empty content.`);
    } else {
      body = this.walk(this.spec.root, { stateModel: this.spec.state ?? {} }, null) ?? '';
    }
    const html =
      `<div class="mx-auto w-full max-w-[720px] p-4">${body}</div>` +
      (this.needsEmbedScript ? EMBED_AUTO_HEIGHT_SCRIPT : '') +
      (this.needsMermaidScript ? mermaidBootstrapScript() : '');
    return {
      html,
      warnings: this.warnings,
      ...(this.rejection ? { rejection: this.rejection } : {}),
    };
  }

  private warn(message: string): void {
    this.warnings.push(message);
  }

  /**
   * 요소 하나를 렌더링한다. null을 반환하면 자리 자체가 없다(visible 거짓,
   * repeat 항목 없음, 요소 누락 등). @json-render/react의 ReactiveElementRenderer
   * 시맨틱과 동일하게 동작한다.
   */
  private walk(elementKey: string, ctx: WalkCtx, repeatScope: RepeatScope | null): string | null {
    if (this.rejection) return null; // 거부 발견 이후에는 더 진행하지 않는다
    const element = this.spec.elements[elementKey];
    if (!element) {
      this.warn(`element "${elementKey}" not found — not rendering it.`);
      return null;
    }

    // visible: 최상위 repeat은 container 게이트 + 항목 필터로 분리,
    // 중첩 repeat은 container 게이트로만 사용(react index.js 1132와 동일).
    const repeatVisibility =
      element.repeat !== undefined && repeatScope === null
        ? splitRepeatVisibility(element.visible)
        : { container: element.visible, itemFilter: undefined };
    if (
      repeatVisibility.container !== undefined &&
      !evaluateVisibility(repeatVisibility.container, ctx)
    ) {
      return null;
    }

    // watch — 런타임 상태 감시자. 정적 모드에서는 실행되지 않으므로 거부한다
    // (조용한 폴백 없음 — --bundle 안내). 렌더되는 요소에만 검사한다.
    if (element.watch !== undefined) {
      this.rejection = {
        elementKey,
        type: element.type,
        reason:
          `"${elementKey}" (${element.type}) has a watch state watcher. ` +
          `watch does not run in static mode — use the --bundle flag for interactive mode.`,
      };
      return null;
    }

    const rawProps = element.props ?? {};
    const resolvedProps = resolveElementProps(rawProps, ctx) as Record<string, unknown>;
    const bindings = resolveBindings(rawProps, ctx);

    // 인터랙션 매트릭스 — 정적으로 살릴 수 없는 바인딩은 거부한다.
    if (FORM_INPUT_TYPES.has(element.type) && bindings) {
      const boundField = Object.keys(bindings)[0];
      this.rejection = {
        elementKey,
        type: element.type,
        reason:
          `"${elementKey}" (${element.type}) ${boundField} is bound to $bindState. ` +
          `State binding is not possible in static mode — use the --bundle flag for interactive mode.`,
      };
      return null;
    }
    // 표시 전용 폼 입력(리터럴 값) — 정적 스냅샷 + 경고.
    if (FORM_INPUT_TYPES.has(element.type)) {
      this.warn(
        `"${elementKey}" (${element.type}) is a display-only form input — its value does not change in static mode. ` +
          `If you need interaction, use the --bundle flag.`
      );
    }

    // 자식 렌더링: repeat이면 항목별 반복, 아니면 children 키 순회.
    let childrenHtml = '';
    if (element.repeat) {
      childrenHtml = this.renderRepeat(element, ctx, repeatVisibility.itemFilter, repeatScope);
    } else if (element.children && element.children.length) {
      const parts: string[] = [];
      for (const childKey of element.children) {
        const childCtx = ctx; // repeat 스코프는 walk에서 repeatScope로 전달된다
        const childHtml = this.walk(childKey, childCtx, repeatScope);
        if (childHtml !== null) parts.push(childHtml);
      }
      childrenHtml = parts.join('');
    }

    return this.renderComponent(element, elementKey, resolvedProps, bindings, childrenHtml, ctx, repeatScope);
  }

  /**
   * repeat 항목 렌더 — @json-render/react RepeatChildren 시맨틱:
   *   - statePath 해석 실패($item이 repeat 스코프 밖) → 경고 + 아무것도 렌더링 안 함
   *   - items = getByPath(state, statePath) ?? []
   *   - 항목별 필터: evaluateVisibility(itemFilter, {...ctx, repeatItem, repeatIndex})
   *   - 항목별 basePath = resolveRepeatItemStatePath(statePath, index)
   */
  private renderRepeat(
    element: StaticElement,
    ctx: WalkCtx,
    itemFilter: VisibilityCondition | undefined,
    repeatScope: RepeatScope | null
  ): string {
    const repeat = element.repeat!;
    const statePath = resolveRepeatStatePath(repeat.statePath, repeatScope?.basePath);
    if (statePath === undefined) {
      this.warn(`"${element.type}" repeat.statePath uses $item outside a repeat scope — not rendering it.`);
      return '';
    }
    const items = getByPath(ctx.stateModel, statePath) ?? [];
    if (!Array.isArray(items)) {
      this.warn(`"${element.type}" repeat statePath ("${statePath}") is not an array — not rendering it.`);
      return '';
    }
    const parts: string[] = [];
    items.forEach((itemValue, index) => {
      if (
        itemFilter !== undefined &&
        !evaluateVisibility(itemFilter, { ...ctx, repeatItem: itemValue, repeatIndex: index })
      ) {
        return;
      }
      const itemBasePath = resolveRepeatItemStatePath(statePath, index);
      const itemCtx: WalkCtx = {
        stateModel: ctx.stateModel,
        repeatItem: itemValue,
        repeatIndex: index,
        repeatBasePath: itemBasePath,
      };
      // repeat 내에서는 자식 children만 렌더링한다(슬롯은 react와 동일하게 미사용).
      const childKeys = element.children ?? [];
      for (const childKey of childKeys) {
        const childHtml = this.walk(childKey, itemCtx, { basePath: itemBasePath });
        if (childHtml !== null) parts.push(childHtml);
      }
    });
    return parts.join('');
  }

  /**
   * 컴포넌트 하나를 HTML 문자열로 변환한다.
   * bindings는 resolveBindings 결과(없으면 undefined) — 매트릭스 판단에 사용된다.
   */
  private renderComponent(
    element: StaticElement,
    elementKey: string,
    props: Record<string, unknown>,
    bindings: Record<string, string> | undefined,
    childrenHtml: string,
    ctx: WalkCtx,
    repeatScope: RepeatScope | null
  ): string {
    const type = element.type;
    switch (type) {
      case 'Stack':
        return this.renderStack(props, childrenHtml);
      case 'Card':
        return this.renderCard(props, childrenHtml);
      case 'Text':
        return this.renderText(props);
      case 'Button':
        return this.renderButton(elementKey, props, element.on);
      case 'TextInput':
        return this.renderTextInput(props);
      case 'Textarea':
        return this.renderTextarea(props);
      case 'Select':
        return this.renderSelect(props);
      case 'Checkbox':
        return this.renderCheckbox(props);
      case 'Badge':
        return this.renderBadge(props);
      case 'Stat':
        return this.renderStat(props);
      case 'Alert':
        return this.renderAlert(props, childrenHtml);
      case 'ProgressBar':
        return this.renderProgressBar(props);
      case 'Divider':
        return `<hr class="${cls('w-full border-t', C.border)}" />`;
      case 'Image':
        return this.renderImage(props);
      case 'LinkButton':
        return this.renderLinkButton(elementKey, props, element.on);
      case 'DataTable':
        return this.renderDataTable(props);
      case 'Code':
        return this.renderCode(props);
      case 'Checklist':
        return this.renderChecklist(props);
      case 'Decision':
        return this.renderDecision(props);
      case 'Chart':
        return this.renderChart(elementKey, props);
      case 'Mermaid':
        return this.renderMermaid(elementKey, props);
      case 'HtmlEmbed':
        return this.renderHtmlEmbed(props);
      default:
        // 카탈로그 검증에서 unknown type은 이미 걸러지지만, 방어적으로 처리
        this.warn(`unknown component type "${type}" — rendering an empty element.`);
        return '';
    }
  }

  // ── 레이아웃/표시 컴포넌트 ─────────────────────────────────────────────

  private renderStack(props: Record<string, unknown>, childrenHtml: string): string {
    // ArtifactSpecRenderer.tsx Stack과 동일: direction 'horizontal'이면 flex-row,
    // 그 외(미지정 포함) flex-col. gap/padding은 숫자 → 인라인 style(React와 동일).
    const dir = props.direction === 'horizontal' ? 'flex-row' : 'flex-col';
    const align =
      props.align === 'center'
        ? 'items-center'
        : props.align === 'end'
          ? 'items-end'
          : props.align === 'stretch'
            ? 'items-stretch'
            : 'items-start';
    const justify =
      props.justify === 'center'
        ? 'justify-center'
        : props.justify === 'end'
          ? 'justify-end'
          : props.justify === 'between'
            ? 'justify-between'
            : 'justify-start';
    const wrap = props.wrap ? 'flex-wrap' : '';
    const style = styleAttr([
      ['gap', typeof props.gap === 'number' ? props.gap : undefined],
      ['padding', typeof props.padding === 'number' ? props.padding : undefined],
    ]);
    return `<div class="${cls('flex', dir, align, justify, wrap)}"${style}>${childrenHtml}</div>`;
  }

  private renderCard(props: Record<string, unknown>, childrenHtml: string): string {
    // ArtifactSpecRenderer.tsx Card와 동일 클래스(A2UI radius 8px + 그림자).
    const title = typeof props.title === 'string' ? props.title : '';
    const subtitle = typeof props.subtitle === 'string' ? props.subtitle : '';
    const titleHtml = title ? `<h3 class="${cls('text-base font-semibold', C.text)}">${escapeHtml(title)}</h3>` : '';
    const subtitleHtml = subtitle ? `<p class="${cls('mt-0.5 text-sm', C.muted)}">${escapeHtml(subtitle)}</p>` : '';
    const spacer = title || subtitle ? '<div class="mb-3"></div>' : '';
    return (
      `<div class="${cls('w-full rounded-md border', C.border, 'bg-white p-4 shadow-[0_2px_4px_rgba(0,0,0,0.1)] dark:bg-[#1a1d24] dark:shadow-[0_2px_4px_rgba(0,0,0,0.35)]')}">` +
      titleHtml +
      subtitleHtml +
      spacer +
      childrenHtml +
      `</div>`
    );
  }

  private renderText(props: Record<string, unknown>): string {
    // ArtifactSpecRenderer.tsx Text와 동일: variant 스위치(size/weight/color prop은 없다).
    const content = props.content == null ? '' : String(props.content);
    switch (props.variant) {
      case 'h1':
        return `<h1 class="${cls('text-2xl font-bold tracking-tight', C.text)}">${escapeHtml(content)}</h1>`;
      case 'h2':
        return `<h2 class="${cls('text-xl font-semibold tracking-tight', C.text)}">${escapeHtml(content)}</h2>`;
      case 'h3':
        return `<h3 class="${cls('text-base font-semibold', C.text)}">${escapeHtml(content)}</h3>`;
      case 'caption':
      case 'muted':
        return `<p class="${cls('text-sm', C.muted)}">${escapeHtml(content)}</p>`;
      case 'code':
        return (
          `<pre class="${cls('overflow-x-auto rounded-lg bg-[#f3f4f6] p-3 font-mono text-[13px] leading-relaxed dark:bg-[#2d3139]', C.text)}">` +
          `<code>${escapeHtml(content)}</code>` +
          `</pre>`
        );
      default:
        return `<p class="${cls('text-[15px] leading-relaxed', C.text)}">${escapeHtml(content)}</p>`;
    }
  }

  private renderButton(
    elementKey: string,
    props: Record<string, unknown>,
    on: Record<string, unknown> | undefined
  ): string {
    // ArtifactSpecRenderer.tsx Button과 동일 클래스. on.press 바인딩이 있으면
    // 정적에서 죽을 emit이므로 경고. 바인딩이 없으면 죽을 것도 없다(오탐 방지).
    if (on && on.press !== undefined) {
      this.warn(
        `"${elementKey}" (Button) press event does not work in static mode — if you need interaction, use the --bundle flag.`
      );
    }
    const variants: Record<string, string> = {
      primary:
        'bg-[#2563eb] text-white hover:bg-[color-mix(in_oklab,#2563eb_85%,black)] dark:bg-[#3b82f6] dark:hover:bg-[color-mix(in_oklab,#3b82f6_85%,white)]',
      secondary: `border ${C.border} bg-white ${C.text} hover:bg-[color-mix(in_oklab,#e5e7eb_50%,white)] dark:bg-[#1a1d24] dark:hover:bg-[color-mix(in_oklab,#2d3139_60%,white)]`,
      ghost: `${C.muted} hover:bg-[color-mix(in_oklab,#e5e7eb_50%,white)] dark:hover:bg-[#2d3139]`,
      danger:
        'bg-[#dc2626] text-white hover:bg-[color-mix(in_oklab,#dc2626_85%,black)] dark:hover:bg-[color-mix(in_oklab,#dc2626_85%,white)]',
    };
    const size = props.size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm';
    const disabledAttr = props.disabled ? ' disabled' : '';
    const label = props.label == null ? '' : String(props.label);
    return (
      `<button type="button"${disabledAttr} class="${cls('rounded font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb]/40 disabled:cursor-not-allowed disabled:opacity-50', size, variants[props.variant as string] ?? variants.primary)}">${escapeHtml(label)}</button>`
    );
  }

  private renderTextInput(props: Record<string, unknown>): string {
    // ArtifactSpecRenderer.tsx TextInput과 동일(바인딩 없는 표시 전용 스냅샷).
    const label = typeof props.label === 'string' && props.label ? `<span class="${cls('text-sm font-medium', C.text)}">${escapeHtml(props.label)}</span>` : '';
    // React는 type={props.type} — undefined면 속성 자체가 없다(기본값 채우지 않음).
    const typeAttr = props.type == null ? '' : ` type="${escapeAttr(String(props.type))}"`;
    const value = props.value == null ? '' : String(props.value);
    const placeholder = props.placeholder == null ? '' : ` placeholder="${escapeAttr(String(props.placeholder))}"`;
    return (
      `<label class="flex w-full flex-col gap-1.5">${label}` +
      `<input${typeAttr} value="${escapeAttr(value)}"${placeholder} class="${cls('w-full rounded-lg border', C.border, 'bg-white px-3 py-2 text-sm outline-none focus:border-[#2563eb] dark:bg-[#1a1d24]', C.text)}" />` +
      `</label>`
    );
  }

  private renderTextarea(props: Record<string, unknown>): string {
    const label = typeof props.label === 'string' && props.label ? `<span class="${cls('text-sm font-medium', C.text)}">${escapeHtml(props.label)}</span>` : '';
    const rows = typeof props.rows === 'number' ? ` rows="${props.rows}"` : '';
    const value = props.value == null ? '' : String(props.value);
    const placeholder = props.placeholder == null ? '' : ` placeholder="${escapeAttr(String(props.placeholder))}"`;
    return (
      `<label class="flex w-full flex-col gap-1.5">${label}` +
      `<textarea${rows}${placeholder} class="${cls('w-full resize-y rounded-lg border', C.border, 'bg-white px-3 py-2 text-sm outline-none focus:border-[#2563eb] dark:bg-[#1a1d24]', C.text)}">${escapeHtml(value)}</textarea>` +
      `</label>`
    );
  }

  private renderSelect(props: Record<string, unknown>): string {
    const label = typeof props.label === 'string' && props.label ? `<span class="${cls('text-sm font-medium', C.text)}">${escapeHtml(props.label)}</span>` : '';
    const raw = Array.isArray(props.options) ? (props.options as unknown[]) : [];
    const options = raw.map((o) => (typeof o === 'string' ? { label: o, value: o } : (o as { label: string; value: string })));
    const selected = props.value == null ? '' : String(props.value);
    const optionHtml = options
      .map(
        (o) =>
          `<option value="${escapeAttr(String(o.value))}"${String(o.value) === selected ? ' selected' : ''}>${escapeHtml(String(o.label))}</option>`
      )
      .join('');
    return (
      `<label class="flex w-full flex-col gap-1.5">${label}` +
      `<select class="${cls('w-full rounded-lg border', C.border, 'bg-white px-3 py-2 text-sm outline-none focus:border-[#2563eb] dark:bg-[#1a1d24]', C.text)}">${optionHtml}</select>` +
      `</label>`
    );
  }

  private renderCheckbox(props: Record<string, unknown>): string {
    const checkedAttr = props.checked ? ' checked' : '';
    const label = props.label == null ? '' : String(props.label);
    return (
      `<label class="flex cursor-pointer items-center gap-2">` +
      `<input type="checkbox" class="h-4 w-4 accent-[#2563eb]"${checkedAttr} />` +
      `<span class="${cls('text-sm', C.text)}">${escapeHtml(label)}</span>` +
      `</label>`
    );
  }

  private renderBadge(props: Record<string, unknown>): string {
    // ArtifactSpecRenderer.tsx Badge와 동일 톤(라벨 필드는 props.label).
    const tones: Record<string, string> = {
      default: 'bg-[#f3f4f6] text-[#374151] dark:bg-[#2d3139] dark:text-[#d1d5db]',
      info: 'bg-[#eff6ff] text-[#2563eb] dark:bg-[#1e3a5f] dark:text-[#60a5fa]',
      success: 'bg-[#f0fdf4] text-[#16a34a] dark:bg-[#14352a] dark:text-[#4ade80]',
      warning: 'bg-[#fffbeb] text-[#d97706] dark:bg-[#3b2f1e] dark:text-[#fbbf24]',
      danger: 'bg-[#fef2f2] text-[#dc2626] dark:bg-[#3b1e1e] dark:text-[#f87171]',
    };
    const label = props.label == null ? '' : String(props.label);
    return `<span class="${cls('inline-block rounded-full px-2.5 py-0.5 text-xs font-medium', tones[props.tone as string] ?? tones.default)}">${escapeHtml(label)}</span>`;
  }

  private renderStat(props: Record<string, unknown>): string {
    // ArtifactSpecRenderer.tsx Stat과 동일: label/value/hint (delta 없음).
    const label = props.label == null ? '' : String(props.label);
    const value = props.value == null ? '' : String(props.value);
    const hint = typeof props.hint === 'string' && props.hint ? `<div class="${cls('mt-0.5 text-xs', C.muted)}">${escapeHtml(props.hint)}</div>` : '';
    return (
      `<div class="${cls('rounded-md border', C.border, 'p-4', C.surface)}">` +
      `<div class="${cls('text-xs font-medium uppercase tracking-wide', C.muted)}">${escapeHtml(label)}</div>` +
      `<div class="${cls('mt-1 text-2xl font-bold tracking-tight', C.text)}">${escapeHtml(value)}</div>` +
      hint +
      `</div>`
    );
  }

  private renderAlert(props: Record<string, unknown>, childrenHtml: string): string {
    // ArtifactSpecRenderer.tsx Alert과 동일: tone 키, 아이콘 없음.
    const tones: Record<string, string> = {
      info: 'border-[#bfdbfe] bg-[#eff6ff] dark:border-[#1e3a5f] dark:bg-[#17253d]',
      success: 'border-[#bbf7d0] bg-[#f0fdf4] dark:border-[#14352a] dark:bg-[#122b21]',
      warning: 'border-[#fde68a] bg-[#fffbeb] dark:border-[#3b2f1e] dark:bg-[#2d2517]',
      danger: 'border-[#fecaca] bg-[#fef2f2] dark:border-[#3b1e1e] dark:bg-[#2d1717]',
    };
    const title = typeof props.title === 'string' && props.title ? props.title : '';
    const titleHtml = title ? `<div class="${cls('text-sm font-semibold', C.text)}">${escapeHtml(title)}</div>` : '';
    const message = props.message == null ? '' : String(props.message);
    const messageHtml = `<div class="${cls('text-sm', C.text, title ? 'mt-1' : '')}">${escapeHtml(message)}</div>`;
    return (
      `<div class="${cls('w-full rounded-xl border p-4', tones[props.tone as string] ?? tones.info)}">` +
      titleHtml +
      messageHtml +
      childrenHtml +
      `</div>`
    );
  }

  private renderDataTable(props: Record<string, unknown>): string {
    // ArtifactSpecRenderer.tsx DataTable과 동일 구조.
    const columns = Array.isArray(props.columns) ? (props.columns as string[]) : [];
    const rows = Array.isArray(props.rows) ? (props.rows as Array<Array<unknown>>) : [];
    const head = columns
      .map((c) => `<th class="${cls('px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide', C.muted)}">${escapeHtml(String(c))}</th>`)
      .join('');
    const body = rows
      .map(
        (row) =>
          `<tr class="${cls('border-t', C.border)}">` +
          columns
            .map((_, i) => `<td class="${cls('px-3 py-2', C.text)}">${escapeHtml(cellToString(row[i]))}</td>`)
            .join('') +
          `</tr>`
      )
      .join('');
    return (
      `<div class="${cls('w-full overflow-x-auto rounded-xl border', C.border)}">` +
      `<table class="w-full text-sm">` +
      `<thead><tr class="${C.surface}">${head}</tr></thead>` +
      `<tbody>${body}</tbody>` +
      `</table></div>`
    );
  }

  private renderProgressBar(props: Record<string, unknown>): string {
    // ArtifactSpecRenderer.tsx ProgressBar과 동일: pct = min(100, max(0, value/max*100)).
    const value = typeof props.value === 'number' ? props.value : 0;
    const max = typeof props.max === 'number' && props.max > 0 ? props.max : 100;
    const pct = Math.min(100, Math.max(0, (value / max) * 100));
    const label = typeof props.label === 'string' && props.label ? `<span>${escapeHtml(props.label)}</span>` : '<span></span>';
    return (
      `<div class="w-full">` +
      `<div class="${cls('mb-1 flex justify-between text-xs', C.muted)}">${label}<span>${Math.round(pct)}%</span></div>` +
      `<div class="${cls('h-2 w-full overflow-hidden rounded-full', C.surface)}">` +
      `<div class="h-full rounded-full bg-[#2563eb] dark:bg-[#3b82f6]" style="width:${pct}%"></div>` +
      `</div></div>`
    );
  }

  private renderImage(props: Record<string, unknown>): string {
    // ArtifactSpecRenderer.tsx Image과 동일: figure + img + optional figcaption.
    const src = props.src == null ? '' : String(props.src);
    const alt = props.alt == null ? '' : String(props.alt);
    const caption = typeof props.caption === 'string' && props.caption ? `<figcaption class="${cls('mt-1.5 text-xs', C.muted)}">${escapeHtml(props.caption)}</figcaption>` : '';
    return (
      `<figure class="w-full"><img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" class="w-full rounded-xl" />${caption}</figure>`
    );
  }

  private renderLinkButton(
    elementKey: string,
    props: Record<string, unknown>,
    on: Record<string, unknown> | undefined
  ): string {
    // ArtifactSpecRenderer.tsx LinkButton과 동일. href는 safeHref 검증된 값이므로
    // 정적 모드에서도 동작한다. click 이벤트(on)는 정적에서 죽은 코드 → 경고.
    if (on && on.click !== undefined) {
      this.warn(
        `"${elementKey}" (LinkButton) click event does not work in static mode (href still works) — if you need interaction, use the --bundle flag.`
      );
    }
    const variants: Record<string, string> = {
      primary: 'bg-[#2563eb] text-white hover:bg-[#1d4ed8]',
      secondary: `border ${C.border} bg-white ${C.text} hover:bg-[#f3f4f6] dark:bg-[#1a1d24]`,
      ghost: `${C.muted} hover:bg-[#f3f4f6] dark:hover:bg-[#2d3139]`,
    };
    const href = props.href == null ? '#' : String(props.href);
    const label = props.label == null ? '' : String(props.label);
    return (
      `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer" class="${cls('inline-block rounded px-4 py-2 text-sm font-medium transition-colors', variants[props.variant as string] ?? variants.secondary)}">${escapeHtml(label)}</a>`
    );
  }


  // ── 보고서 컴포넌트(Code/Checklist/Decision) ─────────────────────────────
  // ArtifactSpecRenderer.tsx의 동명 컴포넌트와 동일 마크업(패리티 테스트 고정).

  private renderCode(props: Record<string, unknown>): string {
    const code = props.code == null ? '' : String(props.code);
    const title = typeof props.title === 'string' ? props.title : '';
    const language = typeof props.language === 'string' ? props.language : '';
    const diff = Boolean(props.diff);
    const lineNumbers = Boolean(props.lineNumbers);
    const header =
      title || language
        ? `<figcaption class="${cls('flex items-center justify-between border-b px-3 py-2 text-xs', C.border, C.surface, C.muted)}">` +
          `<span class="font-medium">${escapeHtml(title)}</span><span>${escapeHtml(language)}</span></figcaption>`
        : '';
    // 끝 개행 하나는 마지막 빈 줄로 세지 않는다.
    const lines = code.replace(/\n$/, '').split('\n');
    const lineHtml = lines
      .map((line, i) => {
        let diffClass = '';
        if (diff) {
          if (line.startsWith('+') && !line.startsWith('+++'))
            diffClass = 'bg-[#f0fdf4] text-[#166534] dark:bg-[#14352a] dark:text-[#86efac]';
          else if (line.startsWith('-') && !line.startsWith('---'))
            diffClass = 'bg-[#fef2f2] text-[#991b1b] dark:bg-[#3b1e1e] dark:text-[#fca5a5]';
          else if (line.startsWith('@@'))
            diffClass = 'bg-[#eff6ff] text-[#2563eb] dark:bg-[#1e3a5f] dark:text-[#60a5fa]';
        }
        const num = lineNumbers
          ? `<span class="${cls('mr-3 inline-block w-8 select-none text-right', C.muted)}">${i + 1}</span>`
          : '';
        return `<span class="${cls('block w-max min-w-full px-3', diffClass)}">${num}<span>${escapeHtml(line || '\u00a0')}</span></span>`;
      })
      .join('');
    return (
      `<figure class="${cls('w-full overflow-hidden rounded-xl border', C.border)}">` +
      header +
      `<pre class="${cls('overflow-x-auto bg-[#f3f4f6] py-3 font-mono text-[13px] leading-relaxed dark:bg-[#2d3139]', C.text)}"><code>${lineHtml}</code></pre>` +
      `</figure>`
    );
  }

  private renderChecklist(props: Record<string, unknown>): string {
    const title = typeof props.title === 'string' && props.title ? props.title : '';
    const items = Array.isArray(props.items)
      ? (props.items as Array<Record<string, unknown>>)
      : [];
    const glyphs: Record<string, { glyph: string; cls: string }> = {
      done: { glyph: '✓', cls: 'text-[#16a34a] dark:text-[#4ade80]' },
      doing: { glyph: '▸', cls: C.accent },
      todo: { glyph: '○', cls: C.muted },
      blocked: { glyph: '✕', cls: 'text-[#dc2626] dark:text-[#f87171]' },
      dropped: { glyph: '–', cls: C.muted },
    };
    const titleHtml = title
      ? `<h3 class="${cls('mb-2 text-base font-semibold', C.text)}">${escapeHtml(title)}</h3>`
      : '';
    const itemsHtml = items
      .map((item) => {
        const state = typeof item.state === 'string' ? item.state : 'todo';
        const g = glyphs[state] ?? glyphs.todo;
        const text = item.text == null ? '' : String(item.text);
        const note =
          typeof item.note === 'string' && item.note
            ? `<div class="${cls('text-xs', C.muted)}">${escapeHtml(item.note)}</div>`
            : '';
        const textCls =
          state === 'dropped'
            ? cls('line-through', C.muted)
            : state === 'done'
              ? C.muted
              : C.text;
        return (
          `<li class="flex items-start gap-2 text-sm">` +
          `<span aria-hidden="true" class="${cls('w-4 shrink-0 text-center', g.cls)}">${g.glyph}</span>` +
          `<span class="sr-only">${escapeHtml(state)}: </span>` +
          `<div class="flex-1"><span class="${textCls}">${escapeHtml(text)}</span>${note}</div>` +
          `</li>`
        );
      })
      .join('');
    return `<div class="w-full">${titleHtml}<ul class="flex flex-col gap-1.5">${itemsHtml}</ul></div>`;
  }

  private renderDecision(props: Record<string, unknown>): string {
    const question = props.question == null ? '' : String(props.question);
    const options = Array.isArray(props.options)
      ? (props.options as Array<Record<string, unknown>>)
      : [];
    const listHtml = (raw: unknown, mark: string, markCls: string): string => {
      const entries = Array.isArray(raw) ? raw : [];
      if (!entries.length) return '';
      const lis = entries
        .map(
          (entry) =>
            `<li class="flex gap-1.5"><span class="${markCls}">${mark}</span>` +
            `<span class="${C.text}">${escapeHtml(String(entry))}</span></li>`
        )
        .join('');
      return `<ul class="mt-2 flex flex-col gap-1 text-sm">${lis}</ul>`;
    };
    const optionsHtml = options
      .map((option) => {
        const chosen = Boolean(option.chosen);
        const label = option.label == null ? '' : String(option.label);
        const chosenBadge = chosen
          ? `<span class="rounded-full bg-[#2563eb] px-2 py-0.5 text-xs font-medium text-white dark:bg-[#3b82f6]">Chosen</span>`
          : '';
        return (
          `<div class="${cls(
            'min-w-[180px] flex-1 rounded-lg border p-3',
            chosen
              ? 'border-[#2563eb] bg-[#eff6ff] dark:border-[#3b82f6] dark:bg-[#17253d]'
              : cls(C.border, 'bg-white dark:bg-[#1a1d24]')
          )}">` +
          `<div class="flex items-center justify-between gap-2">` +
          `<span class="${cls('text-sm font-semibold', C.text)}">${escapeHtml(label)}</span>${chosenBadge}</div>` +
          listHtml(option.pros, '+', 'text-[#16a34a] dark:text-[#4ade80]') +
          listHtml(option.cons, '−', 'text-[#dc2626] dark:text-[#f87171]') +
          `</div>`
        );
      })
      .join('');
    const decision =
      typeof props.decision === 'string' && props.decision
        ? `<p class="${cls('mt-3 text-sm', C.text)}"><span class="font-semibold">Decision: </span>${escapeHtml(props.decision)}</p>`
        : '';
    const rationale =
      typeof props.rationale === 'string' && props.rationale
        ? `<p class="${cls('mt-1 text-sm', C.muted)}">${escapeHtml(props.rationale)}</p>`
        : '';
    return (
      `<div class="${cls('w-full rounded-xl border p-4', C.border, C.surface)}">` +
      `<h3 class="${cls('text-base font-semibold', C.text)}">${escapeHtml(question)}</h3>` +
      `<div class="mt-3 flex flex-wrap gap-3">${optionsHtml}</div>` +
      decision +
      rationale +
      `</div>`
    );
  }

  // ── 이펙트 바인딩 컴포넌트(Chart/Mermaid/HtmlEmbed) ─────────────────────

  private renderChart(elementKey: string, props: Record<string, unknown>): string {
    // 정적 렌더 완전성(기준 11): SVG 정적 렌더 범위 밖이면 빌드 실패.
    // type 미지정: 카탈로그 스키마 기본값 'line'을 존중한다 (z.enum default('line')).
    const type = (props.type as string | undefined) ?? 'line';
    if (type !== 'line' && type !== 'bar' && type !== 'doughnut') {
      this.rejection = {
        elementKey,
        type: 'Chart',
        reason:
          `"${elementKey}" (Chart) type "${type ?? '(unspecified)'}" is outside the static SVG rendering range ` +
          `(supported: line/bar/doughnut) — use the --bundle flag for interactive mode.`,
      };
      return '';
    }
    const labels = Array.isArray(props.labels) ? (props.labels as unknown[]).map(String) : [];
    const rawSeries = Array.isArray(props.series) ? (props.series as Array<Record<string, unknown>>) : [];
    const series: ChartSeries[] = rawSeries.map((s) => ({
      label: s.label == null ? '' : String(s.label),
      data: Array.isArray(s.data) ? (s.data as unknown[]).map((v) => (typeof v === 'number' ? v : Number(v))) : [],
      ...(typeof s.color === 'string' ? { color: s.color } : {}),
    }));
    const chartProps: ChartProps = {
      type,
      labels,
      series,
      ...(typeof props.horizontal === 'boolean' ? { horizontal: props.horizontal } : {}),
      ...(typeof props.colorByValue === 'boolean' ? { colorByValue: props.colorByValue } : {}),
      ...(typeof props.cutout === 'string' ? { cutout: props.cutout } : {}),
      ...(typeof props.ySuffix === 'string' ? { ySuffix: props.ySuffix } : {}),
      ...(typeof props.height === 'number' ? { height: props.height } : {}),
      ...(typeof props.caption === 'string' ? { caption: props.caption } : {}),
    };
    const result = renderChartSvg(chartProps);
    for (const w of result.warnings) this.warn(`"${elementKey}"(Chart): ${w}`);
    return result.svg;
  }

  private renderMermaid(elementKey: string, props: Record<string, unknown>): string {
    // 정적 렌더 완전성(기준 11): chart 텍스트가 비어있거나 공백뿐이면 빌드 실패.
    const chart = typeof props.chart === 'string' ? props.chart : '';
    if (!chart.trim()) {
      this.rejection = {
        elementKey,
        type: 'Mermaid',
        reason: `"${elementKey}" (Mermaid) chart text is empty — there is nothing to render statically.`,
      };
      return '';
    }
    this.needsMermaidScript = true;
    const caption = typeof props.caption === 'string' && props.caption ? `<figcaption class="${cls('mt-1.5 text-xs', C.muted)}">${escapeHtml(props.caption)}</figcaption>` : '';
    // CDN 실패 시 폴백: 원문 차트 텍스트를 <pre>로 표시(빈 div 금지).
    // <pre>는 기본 표시되고, CDN이 성공하면 svg로 교체된다.
    return (
      `<figure class="w-full" data-mermaid>` +
      `<div class="mermaid-container"><pre class="${cls('overflow-x-auto rounded-lg bg-[#f3f4f6] p-3 font-mono text-[13px] leading-relaxed dark:bg-[#2d3139]', C.text)}">${escapeHtml(chart)}</pre></div>` +
      caption +
      `</figure>`
    );
  }

  private renderHtmlEmbed(props: Record<string, unknown>): string {
    // ArtifactSpecRenderer.tsx HtmlEmbedView와 동일: sandboxed srcdoc iframe.
    // 정적 모드에서는 file:// 폴백 분기 없이 iframe srcdoc을 항상 출력한다.
    const html = typeof props.html === 'string' ? props.html : '';
    const height = typeof props.height === 'number' ? props.height : undefined;
    const styleHeight = height ?? 400;
    const title =
      typeof props.title === 'string' && props.title
        ? props.title
        : typeof props.caption === 'string' && props.caption
          ? props.caption
          : 'Embedded HTML';
    const caption = typeof props.caption === 'string' && props.caption ? `<figcaption class="${cls('mt-1.5 text-xs', C.muted)}">${escapeHtml(props.caption)}</figcaption>` : '';
    // height prop이 없으면 srcdoc에 auto-height 보고 스크립트를 주입한다
    // (HtmlEmbedView의 srcdoc 조립과 동일 — 페이지 수준 리스너는 EMBED_AUTO_HEIGHT_SCRIPT).
    const srcdoc = height
      ? html
      : `${html}\n<script>\n(function(){\n  function report(){\n    try {\n      parent.postMessage({ type: 'artifact-embed-height', height: document.documentElement.scrollHeight }, '*');\n    } catch (e) {}\n  }\n  if (document.readyState === 'loading') {\n    document.addEventListener('DOMContentLoaded', report);\n  } else { report(); }\n  window.addEventListener('load', report);\n  if (typeof ResizeObserver !== 'undefined') {\n    new ResizeObserver(report).observe(document.documentElement);\n  }\n})();\n</script>`;
    this.needsEmbedScript = true;
    return (
      `<figure class="w-full">` +
      `<iframe title="${escapeAttr(title)}" srcdoc="${escapeAttr(srcdoc)}" sandbox="allow-scripts" style="height:${styleHeight}px" class="${cls('w-full rounded-xl border', C.border, 'bg-white dark:bg-[#1a1d24]')}"></iframe>` +
      caption +
      `</figure>`
    );
  }
}

// ── 모듈 헬퍼 ─────────────────────────────────────────────────────────────

/** DataTable 셀 값 → 문자열(React 렌더러의 cellToString과 동일 시맨틱). */
function cellToString(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

/** HtmlEmbed 자동 높이 — iframe 내 문서가 postMessage로 보낸 높이를 반영한다. */
const EMBED_AUTO_HEIGHT_SCRIPT = `<script>
(function(){
  window.addEventListener('message', function(e){
    var d = e.data;
    if (!d || d.type !== 'artifact-embed-height') return;
    var h = Math.min(4000, Math.max(100, Number(d.height) || 0));
    if (!h) return;
    var frames = document.querySelectorAll('iframe[srcdoc]');
    for (var i = 0; i < frames.length; i++) {
      if (e.source && frames[i].contentWindow === e.source) {
        frames[i].style.height = h + 'px';
      }
    }
  });
})();
</script>`;

/** Mermaid CDN 부트스트랩 — 실패 시 <pre> 폴백(원문 차트 텍스트)이 보이게 둔다. */
function mermaidBootstrapScript(): string {
  return `<script>
(function(){
  var s = document.createElement('script');
  s.src = '${MERMAID_CDN}';
  s.onload = function(){
    try {
      var dark = document.documentElement.classList.contains('dark') ||
        window.matchMedia('(prefers-color-scheme: dark)').matches;
      window.mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'default', securityLevel: 'strict' });
      var figures = document.querySelectorAll('[data-mermaid]');
      var tasks = [];
      figures.forEach(function(fig){
        var pre = fig.querySelector('.mermaid-container pre');
        if (!pre) return;
        var id = 'mermaid-static-' + Math.random().toString(36).slice(2);
        tasks.push(window.mermaid.render(id, pre.textContent).then(function(r){
          var container = fig.querySelector('.mermaid-container');
          container.innerHTML = r.svg;
        }).catch(function(){ /* keep fallback <pre> */ }));
      });
      return Promise.all(tasks);
    } catch (e) { /* keep fallback <pre> */ }
  };
  document.head.appendChild(s);
})();
</script>`;
}