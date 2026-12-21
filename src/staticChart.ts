/**
 * staticChart — Chart 컴포넌트의 빌드 시점 SVG 렌더러.
 *
 * React 렌더러(ArtifactSpecRenderer.tsx ChartView)의 chart.js 동작을
 * 정적 SVG로 이식한다. 범주/수치 축, nice tick, 팔레트 사이클링,
 * colorByValue(양수 초록/음수 빨강), doughnut cutout, 가로 막대를 지원한다.
 *
 * chart.js와의 의도적 차이:
 *   - line의 tension 0.3(곡선 보간)은 직선 polyline으로 대체한다.
 *   - 애니메이션/호버는 없다(정적 스냅샷).
 *   - 라벨은 추정 너비 기준으로 viewBox 안에 클램프/말줄임하고,
 *     겹치는 카테고리 라벨은 autoSkip처럼 생략한다.
 */

export interface ChartSeries {
  label: string;
  data: number[];
  color?: string;
}

export interface ChartProps {
  type: 'line' | 'bar' | 'doughnut';
  labels: string[];
  series: ChartSeries[];
  horizontal?: boolean;
  colorByValue?: boolean;
  cutout?: string;
  ySuffix?: string;
  height?: number;
  caption?: string;
}

export interface ChartRenderResult {
  svg: string;
  warnings: string[];
}

export const LINE_PALETTE = [
  '#2563eb',
  '#dc2626',
  '#16a34a',
  '#d97706',
  '#7c3aed',
  '#0891b2',
  '#db2777',
  '#65a30d',
];

const MUTED = 'text-[#6b7280] dark:text-[#9ca3af]';

export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 눈금 수치 포맷: 부동소수점 노이즈 제거 후 최단 표기 */
export function formatNum(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  const r = Number(v.toFixed(6));
  return String(r);
}

/** chart.js 스타일 nice tick 생성 (기본 ~5개) */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (min === 0 && max === 0) return [0];
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const range = max - min;
  const step0 = range / count;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const norm = step0 / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) {
    ticks.push(Number((Math.round(v / step) * step).toPrecision(12)));
  }
  return ticks;
}

// ── 레이아웃 상수 (viewBox 좌표계) ────────────────────────────────────────
const VB_W = 600;
const M_TOP = 10;
const M_RIGHT = 10;
const M_BOTTOM = 24;
const M_LEFT = 46;
const M_LEFT_HBAR = 84; // 가로 막대: 카테고리 라벨이 왼쪽에 붙는다
// 라벨이 길면 왼쪽 여백을 이 상한까지 넓히고, 그래도 넘치면 말줄임한다
const M_LEFT_MAX = 180; // 수치 눈금 라벨용
const M_LEFT_HBAR_MAX = 220; // 가로 막대 카테고리 라벨용
const LABEL_GAP = 6; // 축과 라벨 사이 간격
const LABEL_PAD = 2; // viewBox 가장자리와 라벨 사이 최소 여백

/**
 * font-size 10 기준 텍스트 너비 추정.
 * 실제 폰트 메트릭을 알 수 없는 빌드 시점 렌더라, 일반적인 sans-serif보다
 * 조금 넓게 잡아 라벨이 viewBox 밖으로 잘리지 않게 한다.
 */
export function estimateTextWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x1100 && code <= 0x11ff) || // 한글 자모
      (code >= 0x2e80 && code <= 0xa4cf) || // CJK
      (code >= 0xac00 && code <= 0xd7a3) || // 한글 음절
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) || // 전각
      code >= 0x1f300 || // 이모지 등
      ch === '…'
    ) {
      w += 10.5;
    } else if (ch === ' ' || "iljtf.,:;|'!()[]{}".includes(ch)) {
      w += 3.6;
    } else if ('mwMW'.includes(ch)) {
      w += 9;
    } else if (ch >= 'A' && ch <= 'Z') {
      w += 7.2;
    } else if (ch >= '0' && ch <= '9') {
      w += 6.2;
    } else if (ch === '%') {
      w += 9;
    } else if (ch === '-') {
      w += 4;
    } else {
      w += 6;
    }
  }
  return w;
}

/** maxW 안에 들어가도록 텍스트를 말줄임한다 (이미 들어가면 그대로). */
function fitText(s: string, maxW: number): string {
  if (estimateTextWidth(s) <= maxW) return s;
  const ellipsisW = estimateTextWidth('…');
  let out = '';
  let w = 0;
  for (const ch of s) {
    const cw = estimateTextWidth(ch);
    if (w + cw + ellipsisW > maxW) break;
    out += ch;
    w += cw;
  }
  return out + '…';
}

interface CenteredLabel {
  text: string;
  /** 원하는 중심 x (막대 슬롯 중심, 선 데이터 점, 수치 눈금 위치 등) */
  center: number;
}

/**
 * 가운데 정렬 라벨 배치: viewBox 안에 완전히 들어가도록 중심을 클램프하고,
 * 서로 겹치는 라벨은 chart.js autoSkip처럼 생략한다.
 * 마지막 라벨은 겹치면 앞 라벨을 밀어내고라도 표시한다.
 */
function layoutCenteredLabels(items: CenteredLabel[]): { text: string; x: number }[] {
  const placed: { text: string; x: number; left: number; right: number }[] = [];
  items.forEach((item, idx) => {
    const text = fitText(item.text, VB_W - LABEL_PAD * 2);
    const half = estimateTextWidth(text) / 2;
    const x = Math.min(Math.max(item.center, LABEL_PAD + half), VB_W - LABEL_PAD - half);
    const left = x - half;
    const right = x + half;
    const prev = placed[placed.length - 1];
    if (prev && left < prev.right + 4) {
      const isLast = idx === items.length - 1;
      const beforePrev = placed[placed.length - 2];
      if (isLast && (!beforePrev || left >= beforePrev.right + 4)) {
        placed[placed.length - 1] = { text, x, left, right };
      }
      return; // 겹치는 라벨 생략
    }
    placed.push({ text, x, left, right });
  });
  return placed.map(({ text, x }) => ({ text, x }));
}

/** 왼쪽 라벨(수치 눈금/카테고리)이 들어갈 왼쪽 여백: 기본값~상한 사이에서 결정 */
function leftMarginFor(labelTexts: string[], base: number, max: number): number {
  const widest = labelTexts.reduce((m, t) => Math.max(m, estimateTextWidth(t)), 0);
  return Math.min(Math.max(base, Math.ceil(widest + LABEL_GAP + LABEL_PAD)), max);
}

interface Domain {
  min: number;
  max: number;
}

/** 수치 도메인: 모든 시리즈 데이터 + 0 포함 (bar/colorByValue 기준선) */
function valueDomain(series: ChartSeries[]): Domain {
  let min = 0;
  let max = 0;
  for (const s of series) {
    for (const v of s.data) {
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  return { min, max };
}

/** x축 카테고리 라벨: chart.js maxTicksLimit 8과 동일하게 간격 생략 */
function tickIndices(n: number, limit = 8): number[] {
  if (n <= limit) return Array.from({ length: n }, (_, i) => i);
  const stride = Math.ceil(n / limit);
  const out: number[] = [];
  for (let i = 0; i < n; i += stride) out.push(i);
  // 마지막 라벨이 잘리는 경우를 방지: 마지막 인덱스를 항상 포함
  if (out[out.length - 1] !== n - 1 && n - out[out.length - 1] >= stride / 2) out.push(n - 1);
  return out;
}

// ── 축/그리드 헬퍼 ────────────────────────────────────────────────────────

const TICK_FONT = 'font-size="10"';
const TICK_FILL = '#6b7280';
const GRID_STROKE = 'rgba(0,0,0,0.06)';

/** 가로 그리드 + y축(수치) 눈금 라벨. valueToY: 수치 → viewBox y */
function renderValueAxis(
  ticks: number[],
  valueToY: (v: number) => number,
  suffix: string,
  plotLeft: number,
  plotW: number
): string {
  const parts: string[] = [];
  for (const t of ticks) {
    const y = valueToY(t);
    const label = fitText(formatNum(t) + suffix, plotLeft - LABEL_GAP - LABEL_PAD);
    parts.push(
      `<line x1="${plotLeft}" x2="${plotLeft + plotW}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${GRID_STROKE}" stroke-width="1"/>` +
        `<text x="${plotLeft - LABEL_GAP}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="${TICK_FILL}" ${TICK_FONT}>${escapeXml(label)}</text>`
    );
  }
  return parts.join('');
}

/**
 * x축 카테고리 라벨 (세로 막대/선).
 * centerOf: 인덱스 → 라벨 중심 x. 막대는 슬롯 중심, 선은 데이터 점 위치를 넘긴다.
 */
function renderCategoryLabelsX(labels: string[], centerOf: (i: number) => number, plotBottom: number): string {
  const n = labels.length;
  if (n === 0) return '';
  const items = tickIndices(n).map((i) => ({ text: labels[i], center: centerOf(i) }));
  return layoutCenteredLabels(items)
    .map(
      ({ text, x }) =>
        `<text x="${x.toFixed(1)}" y="${(plotBottom + 16).toFixed(1)}" text-anchor="middle" fill="${TICK_FILL}" ${TICK_FONT}>${escapeXml(text)}</text>`
    )
    .join('');
}

// ── 차트 타입별 플롯 빌더 ────────────────────────────────────────────────

/** 선형 차트: 시리즈별 polyline + 점 (labels>60이면 점 생략 — chart.js pointRadius 0) */
function renderLinePlot(
  props: ChartProps,
  colors: string[],
  plotLeft: number,
  plotTop: number,
  plotW: number,
  plotH: number,
  domain: Domain,
  valueToY: (v: number) => number
): string {
  const n = props.labels.length;
  const showPoints = n <= 60;
  const parts: string[] = [];
  props.series.forEach((s, si) => {
    const pts = s.data.map((v, i) => {
      const x = n === 1 ? plotLeft + plotW / 2 : plotLeft + (i / (n - 1)) * plotW;
      return { x, y: valueToY(v) };
    });
    if (pts.length > 1) {
      const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      parts.push(
        `<polyline points="${poly}" fill="none" stroke="${colors[si]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`
      );
    }
    if (showPoints) {
      for (const p of pts) {
        parts.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2" fill="${colors[si]}"/>`);
      }
    }
  });
  return parts.join('');
}

/** 세로 막대 차트: 라벨당 시리즈 그룹, barPercentage 0.75, radius 3 */
function renderBarPlotV(
  props: ChartProps,
  colors: string[],
  colorByValue: boolean,
  plotLeft: number,
  plotTop: number,
  plotW: number,
  plotH: number,
  domain: Domain,
  valueToY: (v: number) => number
): string {
  const n = props.labels.length;
  if (n === 0) return '';
  const slot = plotW / n;
  const groupW = slot * 0.75;
  const barW = groupW / props.series.length;
  const zeroY = valueToY(0);
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    for (let si = 0; si < props.series.length; si++) {
      const v = props.series[si].data[i];
      if (!Number.isFinite(v)) continue;
      const x = plotLeft + slot * i + (slot - groupW) / 2 + barW * si;
      const y = valueToY(v);
      const top = Math.min(y, zeroY);
      const h = Math.max(Math.abs(y - zeroY), 0.5);
      const fill = colorByValue ? (v >= 0 ? '#16a34a' : '#dc2626') : colors[si];
      parts.push(
        `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${Math.max(barW - 1, 0.5).toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${fill}"/>`
      );
    }
  }
  void plotTop;
  void domain;
  return parts.join('');
}

/** 가로 막대 차트: 카테고리 축이 y, 수치 축이 x (indexAxis: 'y') */
function renderBarPlotH(
  props: ChartProps,
  colors: string[],
  colorByValue: boolean,
  plotLeft: number,
  plotTop: number,
  plotW: number,
  plotH: number,
  valueToX: (v: number) => number,
  suffix: string
): string {
  const n = props.labels.length;
  if (n === 0) return '';
  const slot = plotH / n;
  const groupH = slot * 0.75;
  const barH = groupH / props.series.length;
  const zeroX = valueToX(0);
  // 슬롯이 폰트 높이보다 좁으면 라벨이 겹치므로 간격을 두고 생략한다 (chart.js autoSkip)
  const labelStride = Math.max(1, Math.ceil(13 / slot));
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    // 카테고리 라벨(종목명)은 왼쪽 y축에, 수치 눈금에만 접미사를 붙인다
    if (i % labelStride === 0) {
      const label = fitText(props.labels[i], plotLeft - LABEL_GAP - LABEL_PAD);
      parts.push(
        `<text x="${plotLeft - LABEL_GAP}" y="${(plotTop + slot * i + slot / 2 + 3.5).toFixed(1)}" text-anchor="end" fill="${TICK_FILL}" ${TICK_FONT}>${escapeXml(label)}</text>`
      );
    }
    for (let si = 0; si < props.series.length; si++) {
      const v = props.series[si].data[i];
      if (!Number.isFinite(v)) continue;
      const y = plotTop + slot * i + (slot - groupH) / 2 + barH * si;
      const x = valueToX(v);
      const left = Math.min(x, zeroX);
      const w = Math.max(Math.abs(x - zeroX), 0.5);
      const fill = colorByValue ? (v >= 0 ? '#16a34a' : '#dc2626') : colors[si];
      parts.push(
        `<rect x="${left.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(barH - 1, 0.5).toFixed(1)}" rx="3" fill="${fill}"/>`
      );
    }
  }
  void plotW;
  void suffix;
  return parts.join('');
}

/** 도넛 세그먼트 path: 외호 + 내호(역방향). 전체 원(단일 세그먼트)은 두 반원으로 분리 */
function doughnutSegmentPath(cx: number, cy: number, rOuter: number, rInner: number, a0: number, a1: number): string {
  const rad = (a: number) => ((a - 90) * Math.PI) / 180; // 12시 방향 시작
  const pt = (r: number, a: number) => `${(cx + r * Math.cos(rad(a))).toFixed(2)} ${(cy + r * Math.sin(rad(a))).toFixed(2)}`;
  const sweep = a1 - a0;
  if (sweep >= 359.999) {
    // 전체 원: 두 반원 아크로 그린다 (단일 아크는 시작=끝이라 그려지지 않는다)
    const mid = a0 + 180;
    return (
      `M ${pt(rOuter, a0)} A ${rOuter} ${rOuter} 0 1 1 ${pt(rOuter, mid)} A ${rOuter} ${rOuter} 0 1 1 ${pt(rOuter, a0)} ` +
      `M ${pt(rInner, a0)} A ${rInner} ${rInner} 0 1 0 ${pt(rInner, mid)} A ${rInner} ${rInner} 0 1 0 ${pt(rInner, a0)} Z`
    );
  }
  const large = sweep > 180 ? 1 : 0;
  return (
    `M ${pt(rOuter, a0)} A ${rOuter} ${rOuter} 0 ${large} 1 ${pt(rOuter, a1)} ` +
    `L ${pt(rInner, a1)} A ${rInner} ${rInner} 0 ${large} 0 ${pt(rInner, a0)} Z`
  );
}

/** 도넛 차트: series[0] 데이터 기준, 세그먼트별 팔레트 사이클링, cutout 기본 62% */
function renderDoughnutPlot(props: ChartProps, warnings: string[], height: number): string {
  const data = props.series.length > 0 ? props.series[0].data : [];
  const values = data.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  if (data.some((v) => Number.isFinite(v) && v < 0)) {
    warnings.push('Chart: doughnut has negative values; treated as 0.');
  }
  const total = values.reduce((a, b) => a + b, 0);
  const cx = VB_W / 2;
  const cy = height / 2;
  const rOuter = Math.min(VB_W, height) / 2 - 8;
  if (total <= 0) return '';
  let cutoutPct = 62;
  if (props.cutout !== undefined) {
    const m = /^(\d+(?:\.\d+)?)%$/.exec(props.cutout.trim());
    if (m) {
      const p = Number(m[1]);
      if (p >= 0 && p <= 90) cutoutPct = p;
    }
  }
  const rInner = rOuter * (1 - cutoutPct / 100);
  const baseColor = props.series[0]?.color;
  const parts: string[] = [];
  let angle = 0;
  values.forEach((v, i) => {
    if (v <= 0) return;
    const sweep = (v / total) * 360;
    const fill = baseColor ?? LINE_PALETTE[i % LINE_PALETTE.length];
    parts.push(
      `<path d="${doughnutSegmentPath(cx, cy, rOuter, rInner, angle, angle + sweep)}" fill="${fill}" fill-rule="evenodd"/>`
    );
    angle += sweep;
  });
  return parts.join('');
}

// ── 진입점 ───────────────────────────────────────────────────────────────

/**
 * Chart props → 정적 SVG 문자열 + 경고 목록.
 *
 * 경고가 아닌 실패(빌드 중단)는 CLI의 정적 렌더 완전성 검사에서 수행한다 —
 * 이 함수는 카탈로그 검증을 통과한 props만 받는다.
 */
export function renderChartSvg(props: ChartProps): ChartRenderResult {
  const warnings: string[] = [];
  const height = props.height ?? 280;

  // colorByValue는 bar 단일 시리즈 전용 — 그 외에는 팔레트로 대체 (chart.js 분기 동일)
  let colorByValue = false;
  if (props.colorByValue) {
    if (props.type === 'bar' && props.series.length === 1) {
      colorByValue = true;
    } else {
      warnings.push('Chart: colorByValue only applies to single-series bar charts — fell back to palette colors.');
    }
  }
  // horizontal은 bar 전용 — chart.js indexAxis 분기와 동일하게 무시
  if (props.horizontal && props.type !== 'bar') {
    warnings.push('Chart: horizontal only applies to bar charts — ignored.');
  }

  const colors = props.series.map((s, i) => s.color ?? LINE_PALETTE[i % LINE_PALETTE.length]);
  const suffix = props.ySuffix ?? '';
  const ariaLabel = escapeXml(props.caption ?? 'Chart');
  let plot = '';

  if (props.type === 'doughnut') {
    plot = renderDoughnutPlot(props, warnings, height);
  } else if (props.type === 'line') {
    const domain = valueDomain(props.series);
    const ticks = niceTicks(domain.min, domain.max);
    const plotLeft = leftMarginFor(
      ticks.map((t) => formatNum(t) + suffix),
      M_LEFT,
      M_LEFT_MAX
    );
    const plotTop = M_TOP;
    const plotW = VB_W - plotLeft - M_RIGHT;
    const plotH = height - M_TOP - M_BOTTOM;
    const lo = Math.min(ticks[0], domain.min);
    const hi = Math.max(ticks[ticks.length - 1], domain.max);
    const valueToY = (v: number) => plotTop + ((hi - v) / (hi - lo || 1)) * plotH;
    plot += renderValueAxis(ticks, valueToY, suffix, plotLeft, plotW);
    plot += renderLinePlot(props, colors, plotLeft, plotTop, plotW, plotH, domain, valueToY);
    const n = props.labels.length;
    plot += renderCategoryLabelsX(
      props.labels,
      (i) => (n === 1 ? plotLeft + plotW / 2 : plotLeft + (i / (n - 1)) * plotW),
      plotTop + plotH
    );
  } else if (props.horizontal) {
    const domain = valueDomain(props.series);
    const ticks = niceTicks(domain.min, domain.max);
    const plotLeft = leftMarginFor(props.labels, M_LEFT_HBAR, M_LEFT_HBAR_MAX);
    const plotTop = M_TOP;
    const plotW = VB_W - plotLeft - M_RIGHT;
    const plotH = height - M_TOP - M_BOTTOM;
    const lo = Math.min(ticks[0], domain.min);
    const hi = Math.max(ticks[ticks.length - 1], domain.max);
    const valueToX = (v: number) => plotLeft + ((v - lo) / (hi - lo || 1)) * plotW;
    // 가로 막대: 수치 축은 아래(x), 눈금에 접미사. 카테고리 라벨은 bar 플롯이 왼쪽에 그린다
    for (const t of ticks) {
      const x = valueToX(t);
      plot += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${plotTop}" y2="${plotTop + plotH}" stroke="${GRID_STROKE}" stroke-width="1"/>`;
    }
    const tickLabels = layoutCenteredLabels(
      ticks.map((t) => ({ text: formatNum(t) + suffix, center: valueToX(t) }))
    );
    for (const { text, x } of tickLabels) {
      plot += `<text x="${x.toFixed(1)}" y="${(plotTop + plotH + 16).toFixed(1)}" text-anchor="middle" fill="${TICK_FILL}" ${TICK_FONT}>${escapeXml(text)}</text>`;
    }
    plot += renderBarPlotH(props, colors, colorByValue, plotLeft, plotTop, plotW, plotH, valueToX, suffix);
  } else {
    const domain = valueDomain(props.series);
    const ticks = niceTicks(domain.min, domain.max);
    const plotLeft = leftMarginFor(
      ticks.map((t) => formatNum(t) + suffix),
      M_LEFT,
      M_LEFT_MAX
    );
    const plotTop = M_TOP;
    const plotW = VB_W - plotLeft - M_RIGHT;
    const plotH = height - M_TOP - M_BOTTOM;
    const lo = Math.min(ticks[0], domain.min);
    const hi = Math.max(ticks[ticks.length - 1], domain.max);
    const valueToY = (v: number) => plotTop + ((hi - v) / (hi - lo || 1)) * plotH;
    plot += renderValueAxis(ticks, valueToY, suffix, plotLeft, plotW);
    plot += renderBarPlotV(props, colors, colorByValue, plotLeft, plotTop, plotW, plotH, domain, valueToY);
    const n = props.labels.length;
    const slot = n === 0 ? 0 : plotW / n;
    plot += renderCategoryLabelsX(props.labels, (i) => plotLeft + slot * (i + 0.5), plotTop + plotH);
  }

  const svg =
    `<svg viewBox="0 0 ${VB_W} ${height}" width="100%" role="img" aria-label="${ariaLabel}" ` +
    `style="display:block;font-family:inherit">${plot}</svg>`;

  // 범례: 시리즈가 2개 이상일 때만 (chart.js legend.display 동일)
  let legend = '';
  if (props.series.length > 1) {
    const items = props.series
      .map(
        (s, i) =>
          `<span class="inline-flex items-center gap-1.5"><span class="inline-block h-2.5 w-2.5 rounded-sm" style="background:${colors[i]}"></span>${escapeXml(s.label)}</span>`
      )
      .join('');
    legend = `<div class="mb-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[10px] ${MUTED}">${items}</div>`;
  }

  const captionHtml = props.caption
    ? `<figcaption class="mt-1.5 text-xs ${MUTED}">${escapeXml(props.caption)}</figcaption>`
    : '';

  return {
    svg: `<figure class="w-full">${legend}<div class="relative w-full">${svg}</div>${captionHtml}</figure>`,
    warnings,
  };
}