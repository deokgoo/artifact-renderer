import { defineCatalog } from '@json-render/core';
import { schema } from '@json-render/react';
import { z } from 'zod';

/**
 * 아티팩트 spec 카탈로그 — json-render 커스텀 카탈로그.
 *
 * 18개 컴포넌트 세트. tailwind 유틸리티 클래스 기반이므로 소비 프로젝트의
 * tailwind content 설정에 이 패키지를 포함시켜야 한다.
 * 컴포넌트 구현: src/ArtifactSpecRenderer.tsx
 */
export const artifactCatalog = defineCatalog(schema, {
  components: {
    Stack: {
      description:
        '요소를 세로 또는 가로로 배치하는 컨테이너. 대부분의 레이아웃은 Stack으로 구성한다.',
      props: z.object({
        direction: z.enum(['vertical', 'horizontal']).default('vertical'),
        gap: z.number().int().min(0).max(64).default(12).describe('자식 사이 간격(px)'),
        align: z.enum(['start', 'center', 'end', 'stretch']).optional(),
        justify: z.enum(['start', 'center', 'end', 'between']).optional(),
        wrap: z.boolean().default(false),
        padding: z.number().int().min(0).max(64).optional().describe('내부 여백(px)'),
      }),
      slots: ['default'],
    },
    Card: {
      description: '제목/부제와 내용을 담는 카드 컨테이너.',
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
      }),
      slots: ['default'],
    },
    Text: {
      description: '텍스트 한 덩어리. variant로 위계를 지정한다.',
      props: z.object({
        content: z.string().describe('표시할 텍스트'),
        variant: z
          .enum(['h1', 'h2', 'h3', 'body', 'caption', 'muted', 'code'])
          .default('body'),
      }),
    },
    Button: {
      description:
        '클릭 버튼. press 이벤트에 액션을 바인딩한다(예: setState).',
      props: z.object({
        label: z.string(),
        variant: z.enum(['primary', 'secondary', 'ghost', 'danger']).default('primary'),
        size: z.enum(['sm', 'md']).default('md'),
        disabled: z.boolean().default(false),
      }),
    },
    TextInput: {
      description:
        '한 줄 텍스트 입력. value에 { "$bindState": "/경로" }로 양방향 바인딩한다.',
      props: z.object({
        label: z.string().optional(),
        placeholder: z.string().optional(),
        value: z.unknown().describe('$bindState 표현식 사용'),
        type: z.enum(['text', 'number', 'email', 'url', 'date']).default('text'),
      }),
    },
    Textarea: {
      description: '여러 줄 텍스트 입력. value에 $bindState 바인딩.',
      props: z.object({
        label: z.string().optional(),
        placeholder: z.string().optional(),
        value: z.unknown().describe('$bindState 표현식 사용'),
        rows: z.number().int().min(2).max(20).default(4),
      }),
    },
    Select: {
      description: '드롭다운 선택. value에 $bindState 바인딩.',
      props: z.object({
        label: z.string().optional(),
        value: z.unknown().describe('$bindState 표현식 사용'),
        options: z
          .array(
            z.union([
              z.string(),
              z.object({ label: z.string(), value: z.string() }),
            ])
          )
          .describe('문자열 배열 또는 {label,value} 배열'),
      }),
    },
    Checkbox: {
      description: '체크박스. checked에 $bindState 바인딩.',
      props: z.object({
        label: z.string(),
        checked: z.unknown().describe('$bindState 표현식 사용'),
      }),
    },
    Badge: {
      description: '작은 상태 라벨.',
      props: z.object({
        label: z.string(),
        tone: z.enum(['default', 'info', 'success', 'warning', 'danger']).default('default'),
      }),
    },
    Stat: {
      description: '큰 숫자 지표 하나(라벨 + 값).',
      props: z.object({
        label: z.string(),
        value: z.string(),
        hint: z.string().optional(),
      }),
    },
    Alert: {
      description: '강조 메시지 박스.',
      props: z.object({
        tone: z.enum(['info', 'success', 'warning', 'danger']).default('info'),
        title: z.string().optional(),
        message: z.string(),
      }),
      slots: ['default'],
    },
    ProgressBar: {
      description: '진행률 막대.',
      props: z.object({
        value: z.number().min(0).describe('현재 값'),
        max: z.number().min(1).default(100),
        label: z.string().optional(),
      }),
    },
    Divider: {
      description: '가로 구분선.',
      props: z.object({}),
    },
    Image: {
      description: '이미지 + 캡션.',
      props: z.object({
        src: z.string(),
        alt: z.string().default(''),
        caption: z.string().optional(),
      }),
    },
    LinkButton: {
      description: '외부 링크로 이동하는 버튼.',
      props: z.object({
        href: z.string(),
        label: z.string(),
        variant: z.enum(['primary', 'secondary', 'ghost']).default('secondary'),
      }),
    },
    DataTable: {
      description: '간단한 표. 열 이름과 문자열 행 배열.',
      props: z.object({
        columns: z.array(z.string()),
        rows: z.array(z.array(z.string())),
      }),
    },
    Mermaid: {
      description:
        '머메이드 다이어그램을 클라이언트에서 렌더링한다. chart에 flowchart/sequence 등 머메이드 소스를 넣는다. 라이브러리는 이 컴포넌트가 사용될 때만 CDN에서 로드된다(해당 아티팩트만 네트워크 필요).',
      props: z.object({
        chart: z.string().describe('머메이드 다이어그램 소스 (예: "flowchart LR\\n  A --> B")'),
        caption: z.string().optional(),
      }),
    },
    Chart: {
      description:
        'chart.js 기반 선형/막대 그래프. 시계열 추세, 종목별 손익 비교 등에 사용한다. 라이브러리는 이 컴포넌트가 사용될 때만 지연 로드된다.',
      props: z.object({
        type: z.enum(['line', 'bar', 'doughnut']).default('line'),
        labels: z.array(z.string()).describe('x축 라벨'),
        series: z.array(
          z.object({
            label: z.string().describe('시리즈 이름(범례)'),
            data: z.array(z.number()).describe('labels와 같은 길이의 수치 배열'),
            color: z.string().optional().describe('CSS 색상 (예: "#2563eb"). 없으면 기본 팔레트'),
          })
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
      }),
    },
    HtmlEmbed: {
      description:
        '완제품 html 문서를 spec 안에 삽입한다. 컴포넌트로 표현 불가능한 커스텀 마크업·인터랙션 구간에만 사용한다. sandboxed iframe(srcdoc)으로 렌더링되며 부모 문서의 tailwind 토큰은 상속되지 않는다 — html 내부에서 스타일을 자체 정의해야 한다.',
      props: z.object({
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
      }),
    },
  },
  actions: {},
});

export type ArtifactSpec = Record<string, unknown>;