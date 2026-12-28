

import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { JSONUIProvider, Renderer, defineRegistry, useStateStore, type Spec } from '@json-render/react';
import { artifactCatalog } from './artifactCatalog';

/**
 * 아티팩트 spec 렌더러 — json-render 기반.
 *
 * 성능: mermaid/chart.js는 해당 컴포넌트가 실제로 마운트될 때만
 * 동적 import로 로드된다(스펙에 없는 컴포넌트는 로딩 비용 0).
 */

type Props = {
  spec: Record<string, unknown>;
};

// 디자인 토큰 (design-guidelines.md 기준, 다크 모드 대응)
const C = {
  text: 'text-[#1a1a1a] dark:text-[#e5e7eb]',
  muted: 'text-[#6b7280] dark:text-[#9ca3af]',
  border: 'border-[#e5e7eb] dark:border-[#2d3139]',
  surface: 'bg-[#f8f9fa] dark:bg-[#1a1d24]',
  accent: 'text-[#2563eb] dark:text-[#3b82f6]',
};

/**
 * 머메이드 다이어그램 — mermaid는 번들에 인라인하지 않는다.
 * 이 컴포넌트가 실제로 마운트될 때만 CDN script를 주입해 로드한다
 * (스펙에 Mermaid가 없는 아티팩트는 로딩 비용 0, 미리보기 파일도 경량 유지).
 */
const MERMAID_CDN = 'https://cdn.jsdelivr.net/npm/mermaid@11.12.0/dist/mermaid.min.js';

type MermaidGlobal = {
  initialize(config: object): void;
  render(id: string, text: string): Promise<{ svg: string }>;
};

function loadMermaid(): Promise<MermaidGlobal> {
  const w = window as Window & { mermaid?: MermaidGlobal };
  if (w.mermaid) return Promise.resolve(w.mermaid);
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${MERMAID_CDN}"]`);
    const script = existing ?? document.createElement('script');
    const done = () => (w.mermaid ? resolve(w.mermaid) : reject(new Error('failed to load mermaid')));
    if (existing) {
      script.addEventListener('load', done);
      script.addEventListener('error', () => reject(new Error('failed to load mermaid from CDN')));
      return;
    }
    script.src = MERMAID_CDN;
    script.addEventListener('load', done);
    script.addEventListener('error', () => reject(new Error('failed to load mermaid from CDN')));
    document.head.appendChild(script);
  });
}

function MermaidDiagram({ chart, caption }: { chart: string; caption?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const mermaid = await loadMermaid();
        if (cancelled || !ref.current) return;
        const dark =
          document.documentElement.classList.contains('dark') ||
          window.matchMedia('(prefers-color-scheme: dark)').matches;
        mermaid.initialize({
          startOnLoad: false,
          theme: dark ? 'dark' : 'default',
          securityLevel: 'strict',
        });
        const id = `mermaid-${Math.random().toString(36).slice(2)}`;
        const { svg } = await mermaid.render(id, chart);
        if (!cancelled && ref.current) ref.current.innerHTML = svg;
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chart]);

  return (
    <figure className="w-full">
      <div
        ref={ref}
        className={`w-full overflow-x-auto rounded-xl border ${C.border} p-3 ${C.surface}`}
        aria-label={caption ?? 'Diagram'}
      />
      {error && (
        <pre className={`mt-2 whitespace-pre-wrap rounded-lg bg-[#fef2f2] p-3 text-xs text-[#dc2626] dark:bg-[#3b1e1e]`}>
          {error}
        </pre>
      )}
      {caption && !error && <figcaption className={`mt-1.5 text-xs ${C.muted}`}>{caption}</figcaption>}
    </figure>
  );
}

const LINE_PALETTE = ['#2563eb', '#dc2626', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#65a30d'];

/**
 * chart.js 그래프 — 라이브러리는 이 컴포넌트가 실제로 마운트될 때만
 * 동적 import로 로드한다(스펙에 Chart가 없는 아티팩트는 로딩 비용 0).
 */
function ChartView({
  type,
  labels,
  series,
  horizontal,
  colorByValue,
  cutout,
  ySuffix,
  height,
  caption,
}: {
  type: 'line' | 'bar' | 'doughnut';
  labels: string[];
  series: { label: string; data: number[]; color?: string }[];
  horizontal?: boolean;
  colorByValue?: boolean;
  cutout?: string;
  ySuffix?: string;
  height?: number;
  caption?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let chart: { destroy(): void } | null = null;
    let cancelled = false;
    (async () => {
      try {
        const ChartJS = (await import('chart.js/auto')).default;
        if (cancelled || !canvasRef.current) return;
        const dark =
          document.documentElement.classList.contains('dark') ||
          window.matchMedia('(prefers-color-scheme: dark)').matches;
        const tickColor = dark ? '#9ca3af' : '#6b7280';
        const gridColor = dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';
        const datasets = series.map((s, i) => {
          const color = s.color ?? LINE_PALETTE[i % LINE_PALETTE.length];
          if (type === 'bar' && colorByValue && series.length === 1) {
            return {
              label: s.label,
              data: s.data,
              backgroundColor: s.data.map((v) => (v >= 0 ? '#16a34a' : '#dc2626')),
              borderRadius: 3,
              barPercentage: 0.75,
            };
          }
          return {
            label: s.label,
            data: s.data,
            borderColor: color,
            backgroundColor: type === 'bar' ? color : color,
            tension: 0.3,
            pointRadius: labels.length > 60 ? 0 : 2,
            borderWidth: 2,
            fill: false,
            barPercentage: 0.75,
          };
        });
        chart = new ChartJS(canvasRef.current, {
          type,
          data: { labels, datasets },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            indexAxis: type === 'bar' && horizontal ? 'y' : 'x',
            cutout: type === 'doughnut' ? (cutout ?? '62%') : undefined,
            plugins: {
              legend: {
                display: series.length > 1,
                labels: { color: tickColor, boxWidth: 10, font: { size: 10 } },
              },
            },
            scales: {
              x: {
                ticks: { color: tickColor, maxTicksLimit: 8, font: { size: 10 } },
                grid: { color: gridColor },
              },
              y: {
                ticks: {
                  color: tickColor,
                  font: { size: 10 },
                  callback(value) {
                    // 가로 막대(indexAxis: 'y')에서는 y가 카테고리 축이므로
                    // 라벨(종목명)을 그대로 쓰고, 수치 축에만 접미사를 붙인다.
                    if (this.type === 'category') return this.getLabelForValue(value as number);
                    return `${value}${ySuffix ?? ''}`;
                  },
                },
                grid: { color: gridColor },
              },
            },
          },
        } as ConstructorParameters<typeof ChartJS>[1]);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      chart?.destroy();
    };
  }, [type, horizontal, colorByValue, cutout, ySuffix, JSON.stringify(labels), JSON.stringify(series)]);

  return (
    <figure className="w-full">
      <div className="relative w-full" style={{ height: height ?? 280 }}>
        <canvas ref={canvasRef} aria-label={caption ?? 'Chart'} />
      </div>
      {error && (
        <pre className={`mt-2 whitespace-pre-wrap rounded-lg bg-[#fef2f2] p-3 text-xs text-[#dc2626] dark:bg-[#3b1e1e]`}>
          {error}
        </pre>
      )}
      {caption && !error && <figcaption className={`mt-1.5 text-xs ${C.muted}`}>{caption}</figcaption>}
    </figure>
  );
}

/**
 * HtmlEmbed — 완성된 html 문서를 sandboxed iframe(srcdoc)으로 렌더링한다.
 * 기존 html 아티팩트의 보안 모델을 그대로 상속: allow-same-origin을
 * sandbox에 포함시키지 않아 스크립트는 origin 접근·localStorage·top navigation이 차단된다.
 * 높이는 height prop 기본값을 쓰고, iframe 내 문서가 postMessage로
 * { type: 'artifact-embed-height', height: number }를 보내면 자동 조정한다.
 */
function HtmlEmbedView({
  html,
  height,
  title,
  caption,
}: {
  html: string;
  height?: number;
  title?: string;
  caption?: string;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [autoHeight, setAutoHeight] = useState<number | null>(null);
  // file:// 프로토콜에서는 sandbox가 붙은 srcdoc iframe이 프레임 생성조차
  // 되지 않는다(크로미엄 계열의 opaque origin 제한). 로컬 정적 프리뷰에서도
  // 내용이 보이도록 file: 환경에서는 스크립트 실행 없이 인라인 렌더링으로
  // 폴백한다. innerHTML 삽입 방식이라 <script>는 실행되지 않으므로 안전하다.
  const isFileProtocol =
    typeof window !== 'undefined' && window.location.protocol === 'file:';

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: string; height?: number } | null;
      if (!data || data.type !== 'artifact-embed-height') return;
      // srcdoc iframe은 origin이 'null'이므로 e.origin 검증은 불가 —
      // 메시지의 height만 숫자로 제한해 사용한다(스펙 작성자는 신뢰 소스).
      if (typeof data.height === 'number' && data.height > 0) {
        setAutoHeight(Math.min(4000, Math.max(100, Math.round(data.height))));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // height prop을 명시하면 prop 고정, 생략하면 postMessage 자동 조정(기본 400).
  const srcdoc = height
    ? html
    : `${html}\n<script>
(function(){
  function report(){
    try {
      parent.postMessage({ type: 'artifact-embed-height', height: document.documentElement.scrollHeight }, '*');
    } catch (e) {}
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', report);
  } else { report(); }
  window.addEventListener('load', report);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(report).observe(document.documentElement);
  }
})();
</script>`;

  if (isFileProtocol) {
    // file:// 프리뷰 폴백: 구조적 태그(<html>/<body> 등)는 무시되고 내용만
    // 유지되며, script는 실행되지 않는다. 전체 동작은 http(s) 서빙 필요.
    return (
      <figure className="w-full">
        <div
          className={`w-full rounded-xl border ${C.border} bg-white dark:bg-[#1a1d24] p-3`}
          dangerouslySetInnerHTML={{ __html: html }}
        />
        <figcaption className={`mt-1.5 text-xs ${C.muted}`}>
          {caption ?? 'Embedded HTML'} — file:// preview: scripts do not run; rendered in a sandbox iframe when served over http(s)
        </figcaption>
      </figure>
    );
  }

  return (
    <figure className="w-full">
      <iframe
        ref={iframeRef}
        title={title ?? caption ?? 'Embedded HTML'}
        srcDoc={srcdoc}
        sandbox="allow-scripts"
        style={{ height: height ?? autoHeight ?? 400 }}
        className={`w-full rounded-xl border ${C.border} bg-white dark:bg-[#1a1d24]`}
      />
      {caption && <figcaption className={`mt-1.5 text-xs ${C.muted}`}>{caption}</figcaption>}
    </figure>
  );
}

/**
 * 컴포넌트별 에러 바운더리 — 한 컴포넌트가 렌더 중 오류를 던져도
 * 전체 페이지가 흰 화면이 되지 않고, 해당 컴포넌트 자리만 오류 표시로 대체된다.
 */
class ComponentBoundary extends Component<
  { name: string; children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error:null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="w-full rounded-lg border border-[#fecaca] bg-[#fef2f2] p-3 text-sm text-[#dc2626] dark:border-[#3b1e1e] dark:bg-[#2d1717] dark:text-[#f87171]">
          <div className="font-semibold">Component "{this.props.name}" failed to render</div>
          <div className="mt-1 font-mono text-xs opacity-80">{this.state.error.message}</div>
        </div>
      );
    }
    return this.props.children;
  }
}

// 각 컴포넌트를 에러 바운더리로 감싼다. 컴포넌트는 요소로 렌더되므로
// 훅은 각 컴포넌트 자신의 파이버에 속하고, 오류 시 바운더리 자리만 대체된다.
function guard(name: string, Comp: (ctx: any) => ReactNode) {
  const Guarded = (ctx: any) => (
    <ComponentBoundary name={name}>
      <Comp {...ctx} />
    </ComponentBoundary>
  );
  return Guarded;
}

const rawComponents: Record<string, (ctx: any) => ReactNode> = {
    Stack: ({ props, children }) => {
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
      return (
        <div
          className={`flex ${dir} ${align} ${justify} ${props.wrap ? 'flex-wrap' : ''}`}
          style={{ gap: props.gap, padding: props.padding }}
        >
          {children}
        </div>
      );
    },

    // A2UI basic_catalog 이식: radius 8px + 그림자 0 2px 4px (Card.js)
    Card: ({ props, children }) => (
      <div className={`w-full rounded-md border ${C.border} bg-white p-4 shadow-[0_2px_4px_rgba(0,0,0,0.1)] dark:bg-[#1a1d24] dark:shadow-[0_2px_4px_rgba(0,0,0,0.35)]`}>
        {props.title && (
          <h3 className={`text-base font-semibold ${C.text}`}>{props.title}</h3>
        )}
        {props.subtitle && <p className={`mt-0.5 text-sm ${C.muted}`}>{props.subtitle}</p>}
        {(props.title || props.subtitle) && <div className="mb-3" />}
        {children}
      </div>
    ),

    Text: ({ props }) => {
      const content = props.content ?? '';
      switch (props.variant) {
        case 'h1':
          return <h1 className={`text-2xl font-bold tracking-tight ${C.text}`}>{content}</h1>;
        case 'h2':
          return <h2 className={`text-xl font-semibold tracking-tight ${C.text}`}>{content}</h2>;
        case 'h3':
          return <h3 className={`text-base font-semibold ${C.text}`}>{content}</h3>;
        case 'caption':
          return <p className={`text-sm ${C.muted}`}>{content}</p>;
        case 'muted':
          return <p className={`text-sm ${C.muted}`}>{content}</p>;
        case 'code':
          return (
            <pre className={`overflow-x-auto rounded-lg bg-[#f3f4f6] p-3 font-mono text-[13px] leading-relaxed dark:bg-[#2d3139] ${C.text}`}>
              <code>{content}</code>
            </pre>
          );
        default:
          return <p className={`text-[15px] leading-relaxed ${C.text}`}>{content}</p>;
      }
    },

    // A2UI 이식: radius 4px(spacing-s), hover는 color-mix 파생색
    // (라이트=블랙 믹스로 어둡게, 다크=화이트 믹스로 밝게 — Button.js)
    Button: ({ props, emit }) => {
      const variants: Record<string, string> = {
        primary:
          'bg-[#2563eb] text-white hover:bg-[color-mix(in_oklab,#2563eb_85%,black)] dark:bg-[#3b82f6] dark:hover:bg-[color-mix(in_oklab,#3b82f6_85%,white)]',
        secondary: `border ${C.border} bg-white ${C.text} hover:bg-[color-mix(in_oklab,#e5e7eb_50%,white)] dark:bg-[#1a1d24] dark:hover:bg-[color-mix(in_oklab,#2d3139_60%,white)]`,
        ghost: `${C.muted} hover:bg-[color-mix(in_oklab,#e5e7eb_50%,white)] dark:hover:bg-[#2d3139]`,
        danger:
          'bg-[#dc2626] text-white hover:bg-[color-mix(in_oklab,#dc2626_85%,black)] dark:hover:bg-[color-mix(in_oklab,#dc2626_85%,white)]',
      };
      const size = props.size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm';
      return (
        <button
          type="button"
          disabled={props.disabled}
          onClick={() => emit('press')}
          className={`rounded font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb]/40 disabled:cursor-not-allowed disabled:opacity-50 ${size} ${variants[props.variant] ?? variants.primary}`}
        >
          {props.label}
        </button>
      );
    },

    TextInput: ({ props, bindings }) => {
      const { set } = useStateStore();
      const path = bindings?.value;
      return (
        <label className="flex w-full flex-col gap-1.5">
          {props.label && <span className={`text-sm font-medium ${C.text}`}>{props.label}</span>}
          <input
            type={props.type}
            value={props.value == null ? '' : String(props.value)}
            placeholder={props.placeholder}
            onChange={(e) => path && set(path, e.target.value)}
            className={`w-full rounded-lg border ${C.border} bg-white px-3 py-2 text-sm outline-none focus:border-[#2563eb] dark:bg-[#1a1d24] ${C.text}`}
          />
        </label>
      );
    },

    Textarea: ({ props, bindings }) => {
      const { set } = useStateStore();
      const path = bindings?.value;
      return (
        <label className="flex w-full flex-col gap-1.5">
          {props.label && <span className={`text-sm font-medium ${C.text}`}>{props.label}</span>}
          <textarea
            rows={props.rows}
            value={props.value == null ? '' : String(props.value)}
            placeholder={props.placeholder}
            onChange={(e) => path && set(path, e.target.value)}
            className={`w-full resize-y rounded-lg border ${C.border} bg-white px-3 py-2 text-sm outline-none focus:border-[#2563eb] dark:bg-[#1a1d24] ${C.text}`}
          />
        </label>
      );
    },

    Select: ({ props, bindings }) => {
      const { set } = useStateStore();
      const path = bindings?.value;
      const options = (props.options ?? []).map((o: unknown) =>
        typeof o === 'string' ? { label: o, value: o } : (o as { label: string; value: string })
      );
      return (
        <label className="flex w-full flex-col gap-1.5">
          {props.label && <span className={`text-sm font-medium ${C.text}`}>{props.label}</span>}
          <select
            value={props.value == null ? '' : String(props.value)}
            onChange={(e) => path && set(path, e.target.value)}
            className={`w-full rounded-lg border ${C.border} bg-white px-3 py-2 text-sm outline-none focus:border-[#2563eb] dark:bg-[#1a1d24] ${C.text}`}
          >
            {options.map((o: { label: string; value: string }) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      );
    },

    Checkbox: ({ props, bindings }) => {
      const { set } = useStateStore();
      const path = bindings?.checked;
      return (
        <label className="flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            checked={Boolean(props.checked)}
            onChange={(e) => path && set(path, e.target.checked)}
            className="h-4 w-4 accent-[#2563eb]"
          />
          <span className={`text-sm ${C.text}`}>{props.label}</span>
        </label>
      );
    },

    Badge: ({ props }) => {
      const tones: Record<string, string> = {
        default: 'bg-[#f3f4f6] text-[#374151] dark:bg-[#2d3139] dark:text-[#d1d5db]',
        info: 'bg-[#eff6ff] text-[#2563eb] dark:bg-[#1e3a5f] dark:text-[#60a5fa]',
        success: 'bg-[#f0fdf4] text-[#16a34a] dark:bg-[#14352a] dark:text-[#4ade80]',
        warning: 'bg-[#fffbeb] text-[#d97706] dark:bg-[#3b2f1e] dark:text-[#fbbf24]',
        danger: 'bg-[#fef2f2] text-[#dc2626] dark:bg-[#3b1e1e] dark:text-[#f87171]',
      };
      return (
        <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${tones[props.tone] ?? tones.default}`}>
          {props.label}
        </span>
      );
    },

    // A2UI 이식: Card와 동일한 radius 8px 언어, 서피스 위 평면 처리
    Stat: ({ props }) => (
      <div className={`rounded-md border ${C.border} p-4 ${C.surface}`}>
        <div className={`text-xs font-medium uppercase tracking-wide ${C.muted}`}>{props.label}</div>
        <div className={`mt-1 text-2xl font-bold tracking-tight ${C.text}`}>{props.value}</div>
        {props.hint && <div className={`mt-0.5 text-xs ${C.muted}`}>{props.hint}</div>}
      </div>
    ),

    Alert: ({ props, children }) => {
      const tones: Record<string, string> = {
        info: 'border-[#bfdbfe] bg-[#eff6ff] dark:border-[#1e3a5f] dark:bg-[#17253d]',
        success: 'border-[#bbf7d0] bg-[#f0fdf4] dark:border-[#14352a] dark:bg-[#122b21]',
        warning: 'border-[#fde68a] bg-[#fffbeb] dark:border-[#3b2f1e] dark:bg-[#2d2517]',
        danger: 'border-[#fecaca] bg-[#fef2f2] dark:border-[#3b1e1e] dark:bg-[#2d1717]',
      };
      return (
        <div className={`w-full rounded-xl border p-4 ${tones[props.tone] ?? tones.info}`}>
          {props.title && <div className={`text-sm font-semibold ${C.text}`}>{props.title}</div>}
          <div className={`text-sm ${C.text} ${props.title ? 'mt-1' : ''}`}>{props.message}</div>
          {children}
        </div>
      );
    },

    ProgressBar: ({ props }) => {
      const pct = Math.min(100, Math.max(0, (props.value / props.max) * 100));
      return (
        <div className="w-full">
          {props.label && (
            <div className={`mb-1 flex justify-between text-xs ${C.muted}`}>
              <span>{props.label}</span>
              <span>{Math.round(pct)}%</span>
            </div>
          )}
          <div className={`h-2 w-full overflow-hidden rounded-full ${C.surface}`}>
            <div className="h-full rounded-full bg-[#2563eb] dark:bg-[#3b82f6]" style={{ width: `${pct}%` }} />
          </div>
        </div>
      );
    },

    Divider: () => <hr className={`w-full border-t ${C.border}`} />,

    Image: ({ props }) => (
      <figure className="w-full">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={props.src} alt={props.alt} className="w-full rounded-xl" />
        {props.caption && <figcaption className={`mt-1.5 text-xs ${C.muted}`}>{props.caption}</figcaption>}
      </figure>
    ),

    LinkButton: ({ props, on }) => {
      const click = on('click');
      const variants: Record<string, string> = {
        primary: 'bg-[#2563eb] text-white hover:bg-[#1d4ed8]',
        secondary: `border ${C.border} bg-white ${C.text} hover:bg-[#f3f4f6] dark:bg-[#1a1d24]`,
        ghost: `${C.muted} hover:bg-[#f3f4f6] dark:hover:bg-[#2d3139]`,
      };
      return (
        <a
          href={props.href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            if (click.shouldPreventDefault) e.preventDefault();
            click.emit();
          }}
          className={`inline-block rounded px-4 py-2 text-sm font-medium transition-colors ${variants[props.variant] ?? variants.secondary}`}
        >
          {props.label}
        </a>
      );
    },

    DataTable: ({ props }) => (
      <div className={`w-full overflow-x-auto rounded-xl border ${C.border}`}>
        <table className="w-full text-sm">
          <thead>
            <tr className={C.surface}>
              {props.columns.map((col: string, i: number) => (
                <th key={i} className={`px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide ${C.muted}`}>
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props.rows.map((row: string[], ri: number) => (
              <tr key={ri} className={`border-t ${C.border}`}>
                {row.map((cell: string, ci: number) => (
                  <td key={ci} className={`px-3 py-2 ${C.text}`}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ),


    // 보고서 컴포넌트 — staticRenderer.ts 동명 렌더와 동일 마크업(패리티 고정)
    Code: ({ props }) => {
      const code = props.code == null ? '' : String(props.code);
      const title = typeof props.title === 'string' ? props.title : '';
      const language = typeof props.language === 'string' ? props.language : '';
      const lines = code.replace(/\n$/, '').split('\n');
      const diffClass = (line: string): string => {
        if (!props.diff) return '';
        if (line.startsWith('+') && !line.startsWith('+++'))
          return 'bg-[#f0fdf4] text-[#166534] dark:bg-[#14352a] dark:text-[#86efac]';
        if (line.startsWith('-') && !line.startsWith('---'))
          return 'bg-[#fef2f2] text-[#991b1b] dark:bg-[#3b1e1e] dark:text-[#fca5a5]';
        if (line.startsWith('@@'))
          return 'bg-[#eff6ff] text-[#2563eb] dark:bg-[#1e3a5f] dark:text-[#60a5fa]';
        return '';
      };
      return (
        <figure className={`w-full overflow-hidden rounded-xl border ${C.border}`}>
          {(title || language) && (
            <figcaption className={`flex items-center justify-between border-b px-3 py-2 text-xs ${C.border} ${C.surface} ${C.muted}`}>
              <span className="font-medium">{title}</span>
              <span>{language}</span>
            </figcaption>
          )}
          <pre className={`overflow-x-auto bg-[#f3f4f6] py-3 font-mono text-[13px] leading-relaxed dark:bg-[#2d3139] ${C.text}`}>
            <code>
              {lines.map((line: string, i: number) => (
                <span key={i} className={`block w-max min-w-full px-3 ${diffClass(line)}`}>
                  {props.lineNumbers && (
                    <span className={`mr-3 inline-block w-8 select-none text-right ${C.muted}`}>{i + 1}</span>
                  )}
                  <span>{line || '\u00a0'}</span>
                </span>
              ))}
            </code>
          </pre>
        </figure>
      );
    },

    Checklist: ({ props }) => {
      const glyphs: Record<string, { glyph: string; cls: string }> = {
        done: { glyph: '✓', cls: 'text-[#16a34a] dark:text-[#4ade80]' },
        doing: { glyph: '▸', cls: C.accent },
        todo: { glyph: '○', cls: C.muted },
        blocked: { glyph: '✕', cls: 'text-[#dc2626] dark:text-[#f87171]' },
        dropped: { glyph: '–', cls: C.muted },
      };
      const items = Array.isArray(props.items) ? props.items : [];
      return (
        <div className="w-full">
          {props.title && <h3 className={`mb-2 text-base font-semibold ${C.text}`}>{props.title}</h3>}
          <ul className="flex flex-col gap-1.5">
            {items.map((item: any, i: number) => {
              const state = typeof item.state === 'string' ? item.state : 'todo';
              const g = glyphs[state] ?? glyphs.todo;
              const textCls =
                state === 'dropped' ? `line-through ${C.muted}` : state === 'done' ? C.muted : C.text;
              return (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <span aria-hidden="true" className={`w-4 shrink-0 text-center ${g.cls}`}>{g.glyph}</span>
                  <span className="sr-only">{`${state}: `}</span>
                  <div className="flex-1">
                    <span className={textCls}>{item.text}</span>
                    {item.note && <div className={`text-xs ${C.muted}`}>{item.note}</div>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      );
    },

    Decision: ({ props }) => {
      const options = Array.isArray(props.options) ? props.options : [];
      const renderList = (entries: unknown, mark: string, markCls: string) => {
        const list = Array.isArray(entries) ? entries : [];
        if (!list.length) return null;
        return (
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {list.map((entry: unknown, i: number) => (
              <li key={i} className="flex gap-1.5">
                <span className={markCls}>{mark}</span>
                <span className={C.text}>{String(entry)}</span>
              </li>
            ))}
          </ul>
        );
      };
      return (
        <div className={`w-full rounded-xl border p-4 ${C.border} ${C.surface}`}>
          <h3 className={`text-base font-semibold ${C.text}`}>{props.question}</h3>
          <div className="mt-3 flex flex-wrap gap-3">
            {options.map((option: any, i: number) => (
              <div
                key={i}
                className={`min-w-[180px] flex-1 rounded-lg border p-3 ${
                  option.chosen
                    ? 'border-[#2563eb] bg-[#eff6ff] dark:border-[#3b82f6] dark:bg-[#17253d]'
                    : `${C.border} bg-white dark:bg-[#1a1d24]`
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-sm font-semibold ${C.text}`}>{option.label}</span>
                  {option.chosen && (
                    <span className="rounded-full bg-[#2563eb] px-2 py-0.5 text-xs font-medium text-white dark:bg-[#3b82f6]">Chosen</span>
                  )}
                </div>
                {renderList(option.pros, '+', 'text-[#16a34a] dark:text-[#4ade80]')}
                {renderList(option.cons, '−', 'text-[#dc2626] dark:text-[#f87171]')}
              </div>
            ))}
          </div>
          {props.decision && (
            <p className={`mt-3 text-sm ${C.text}`}>
              <span className="font-semibold">{'Decision: '}</span>
              {props.decision}
            </p>
          )}
          {props.rationale && <p className={`mt-1 text-sm ${C.muted}`}>{props.rationale}</p>}
        </div>
      );
    },

    Mermaid: ({ props }) => <MermaidDiagram chart={props.chart} caption={props.caption} />,

    Chart: ({ props }) => (
      <ChartView
        type={props.type}
        labels={props.labels}
        series={props.series}
        horizontal={props.horizontal}
        colorByValue={props.colorByValue}
        cutout={props.cutout}
        ySuffix={props.ySuffix}
        height={props.height}
        caption={props.caption}
      />
    ),

    HtmlEmbed: ({ props }) => (
      <HtmlEmbedView
        html={props.html}
        height={props.height}
        title={props.title}
        caption={props.caption}
      />
    ),
};

const components = Object.fromEntries(
  Object.entries(rawComponents).map(([name, Comp]) => [name, guard(name, Comp)])
);

const { registry } = defineRegistry(artifactCatalog, {
  components: components as Parameters<typeof defineRegistry>[1]['components'],
});

export default function ArtifactSpecRenderer({ spec }: Props) {
  const typedSpec = spec as unknown as Spec;
  return (
    <JSONUIProvider registry={registry} initialState={(typedSpec.state ?? {}) as Record<string, unknown>}>
      <div className="mx-auto w-full max-w-[720px] p-4">
        <Renderer spec={typedSpec} registry={registry} />
      </div>
    </JSONUIProvider>
  );
}