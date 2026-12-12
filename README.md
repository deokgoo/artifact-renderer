# duck-artifact-renderer

json-render 기반 아티팩트 spec 렌더러. JSON spec을 받아 17개 컴포넌트로 네이티브 렌더링한다.

duckblog.dev 아티팩트 시스템에서 추출한 공용 라이브러리.

## 설치

```bash
npm install duck-artifact-renderer @json-render/core @json-render/react react zod
# Mermaid/Chart 컴포넌트를 쓰는 spec만:
npm install mermaid chart.js
```

## 사용

```tsx
'use client';
import { ArtifactSpecRenderer } from 'duck-artifact-renderer';

const spec = {
  root: 'page',
  elements: {
    page: { type: 'Stack', props: { gap: 16 }, children: ['hero'] },
    hero: { type: 'Text', props: { content: '제목', variant: 'h1' } },
  },
};

export function MyArtifact() {
  return <ArtifactSpecRenderer spec={spec} />;
}
```

## 컴포넌트 카탈로그 (17개)

| 컴포넌트 | 용도 |
|---|---|
| Stack | 세로/가로 레이아웃 컨테이너 |
| Card | 제목/부제 카드 |
| Text | 텍스트 (h1/h2/h3/body/caption/muted/code) |
| Button | 클릭 버튼 (press 이벤트) |
| TextInput / Textarea / Select / Checkbox | 입력 (state 바인딩) |
| Badge | 상태 라벨 |
| Stat | 지표 강조 (label + value) |
| Alert | 강조 메시지 (info/success/warning/danger) |
| ProgressBar | 진행률 |
| Divider | 가로 구분선 |
| Image | 이미지 + 캡션 |
| LinkButton | 외부 링크 버튼 |
| DataTable | 표 (columns + string[][]) |
| Mermaid | 다이어그램 (지연 로드) |
| Chart | line/bar 그래프 (지연 로드) |

props 스키마는 zod로 정의되어 있다 — `artifactCatalog`를 내보내므로 spec 생성 시 검증에 쓸 수 있다.

## Tailwind 주의

렌더러는 tailwind 유틸리티 클래스(다크모드 `dark:` 포함)로 스타일링된다. 소비 프로젝트의 tailwind 설정에 패키지를 content로 추가해야 한다:

```js
// tailwind.config.js
content: [
  './node_modules/duck-artifact-renderer/dist/**/*.{js,mjs}',
  // ...기존 content
]
```

`dark:` 변형은 소비 프로젝트의 `darkMode: 'class'`(또는 media) 설정을 따른다.

##peer dependencies

- `react` >= 18
- `@json-render/core`, `@json-render/react` >= 0.23
- `zod` >= 3
- `mermaid`, `chart.js` (선택 — 해당 컴포넌트 사용 시에만)

## 라이선스

MIT