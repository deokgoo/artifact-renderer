# 아티팩트 spec 포맷 명세

json-render 스펙 아티팩트의 저장 형식, 카탈로그 스키마, 알려진 함을 기록한다.
소스: 외부 저장소 `artifact-renderer`(github.com/deokgoo/artifact-renderer)의
`src/artifactCatalog.ts`(카탈로그), `src/ArtifactSpecRenderer.tsx`(렌더러).
duck-blog는 이 패키지를 의존성으로 사용한다.

## 1. spec 최상위 구조

```json
{
  "root": "page",
  "state": { "카운트": 0 },
  "elements": {
    "page": {
      "type": "Stack",
      "props": { "gap": 16 },
      "children": ["hero", "section1"]
    },
    "hero": { "type": "Text", "props": { "content": "제목", "variant": "h1" } }
  }
}
```

- `root`: 시작 요소의 id
- `elements`: `id → 노드` 사전. `children`은 id 참조 배열만 담는다(그래프). 같은 노드 재사용 가능.
- `state`: initialState. 선택 사항.
- 노드는 `type`(카탈로그 컴포넌트명) + `props` + 선택적 `children`(slot 있는 컴포넌트만).

## 2. 상태 바인딩

- props에서 양방향 바인딩: `{ "$bindState": "/경로" }` (예: `value: { "$bindState": "/카운트" }`)
- built-in `setState` 액션 params는 `statePath` / `value` 를 사용한다.
- 바인딩 대상 컴포넌트: TextInput(`value`), Textarea(`value`), Select(`value`), Checkbox(`checked`).

## 3. 카탈로그 — 22개 컴포넌트 props 스키마

> 아래 표는 요약이다. 설치된 버전과 일치하는 권위 있는 계약은
> `artifact-build contract [ComponentName]`(카탈로그에서 파생한 JSON Schema)이다 —
> props가 불명확하면 추측하지 말고 실행해서 확인할 것.

| 컴포넌트 | props | 비고 |
|---|---|---|
| Stack | direction(vertical/horizontal, 기본 vertical), gap(0–64, 기본 12), align, justify, wrap, padding | slot 있음. 모든 레이아웃의 기본 |
| Card | title?, subtitle? | slot 있음 |
| Text | content(필수), variant(h1/h2/h3/body/caption/muted/code, 기본 body) | code는 pre 블록(줄바꿈 보존) |
| Button | label(필수), variant(primary/secondary/ghost/danger), size(sm/md), disabled | press에 액션 바인딩 |
| TextInput | label?, placeholder?, value($bindState), type(text/number/email/url/date) | |
| Textarea | label?, placeholder?, value($bindState), rows(2–20, 기본 4) | |
| Select | label?, value($bindState), options(문자열[] 또는 {label,value}[]) | |
| Checkbox | label(필수), checked($bindState) | |
| Badge | label(필수), tone(default/info/success/warning/danger) | |
| Stat | label(필수), value(문자열), hint? | |
| Alert | tone(info/success/warning/danger), title?, message(필수) | slot 있음 |
| ProgressBar | value(≥0), max(기본 100), label? | |
| Divider | (없음) | |
| Image | src(필수), alt, caption? | |
| LinkButton | href(필수), label(필수), variant(primary/secondary/ghost) | |
| DataTable | columns(string[]), rows(**string[][]**) | ⚠️ 함 1 |
| Code | code(필수), title?, language?, diff?, lineNumbers? | diff는 +/-/@@ 줄 색상. 구문 강조 없음 |
| Checklist | title?, items({text, state(done/doing/todo/blocked/dropped), note?}[], 1–20) | 보고서 상태 목록 |
| Decision | question(필수), options({label, pros?, cons?, chosen?}[], 2–4), decision?, rationale? | chosen은 최대 1개 |
| Mermaid | chart(머메이드 소스), caption? | ⚠️ 함 2. CDN에서 로드 — 이 컴포넌트를 쓰는 아티팩트만 네트워크 필요 |
| Chart | type(line/bar/doughnut), labels(string[]), series({label,data,color?}[]), horizontal?, colorByValue?, cutout?, ySuffix?, height?, caption? | 정적 모드에서는 빌드 시점 SVG로 렌더링(네트워크 불필요), --bundle 모드에서는 chart.js 지연 로드. colorByValue: 단일 막대 시리즈에 값 부호별 초록/빨강. doughnut: 단일 시리즈, labels=섹션, cutout=중앙 구멍(기본 "62%") |
| HtmlEmbed | html(필수, 완성 html 문서), height?(100–2000), title?, caption? | sandboxed iframe(srcdoc, allow-scripts만). 부모 tailwind 토큰 미상속 — html 내부에서 스타일 자체 정의. height 생략 시 postMessage 자동 조정. ⚠️ 함 6 |

### Mermaid vs Chart 선택 규칙 (혼동 금지)

- **숫자 데이터 시각화 → Chart**: 시계열 추이, 값 비교, 막대/라인 차트. x축에 날짜나 수치 라벨이 있으면 무조건 Chart.
- **구조/흐름/관계 → Mermaid**: 플로우차트, 시퀀스, 클래스도, 마인드맵, 간트.
- **Mermaid `xychart-beta`는 쓰지 않는다** — 축 라벨·날짜 처리가 미약해서 실제 데이터에는 부적합. 데이터 차트는 항상 Chart.
- 판단 기준이 모호하면: "xlsx에 넣을 데이터면 Chart, 화이트보드 그림이면 Mermaid".

### 카탈로그 vs HtmlEmbed 선택 규칙 (HtmlEmbed는 마지막 선택)

- **기본은 카탈로그 컴포넌트다.** HtmlEmbed는 카탈로그가 표현 못 하는 기능적 필요
  (canvas/애니메이션, 복잡한 인터랙션, 자유 레이아웃)일 때만 쓴다.
- **장식적 목적은 사용 사유가 아니다** — 그라디언트·커스텀 색상·"히어로 같은 인상"은
  Card/Stat/Badge/Text로 표현된다. HtmlEmbed는 iframe 격리·수동 height 관리·이스케이프
  비용을 데려오고, 내부 레이아웃 버그는 빌드가 잡지 못한다.
- 쓸 때 height는 **생략**한다(postMessage 자동 조정). 고정 height는 모바일에서 콘텐츠를 잘라낸다.
- 임베드 html은 **fluid 레이아웃 필수** — 다열은 좁은 뷰포트에서 적층/wrap(`flex-wrap`/media
  query), 고정 픽셀 폭 금지.

## 4. 알려진 함 (실제로 밟은 것들)

1. **DataTable rows는 2중 배열** — `rows: [["a","b"],["c","d"]]`. 평탄 배열(`["a","b"]`)이면 크래시한다.
2. **Mermaid 줄바꿈은 `<br/>`** — chart 라벨 안에서 `\n`은 동작하지 않는다. `A["첫줄<br/>둘째줄"]`.
3. **Text code variant는 pre 블록** — 인라인 code가 아니므로 `\n`이 그대로 보존된다. JSON 예시 등을 넣기 좋다.
4. **기본 visibility는 private** — 공개하려면 발행 시 `--visibility public`을 명시해야 한다.
5. **Firestore의 spec은 문자열** — 객체가 아니라 `JSON.stringify`한 문자열로 저장된다. 스키마 검증은 클라이언트(zod)가 한다.
6. **HtmlEmbed는 sandboxed iframe** — `allow-same-origin`이 없으므로 iframe 내 스크립트는 부모 origin·localStorage·top navigation에 접근 불가. 부모 tailwind 토큰도 상속되지 않아 html 내부에서 스타일을 자체 정의해야 한다. 높이는 `height` prop으로 고정하거나, 생략하면 iframe이 `postMessage`로 자동 조정한다.

## 5. 작성 워크플로

1. 로컬에 `~/artifacts/{name}/spec.json` 작성
2. 미리보기(정적 html 빌드): `artifact-build --dir ~/artifacts/{name}` → `~/artifacts/_preview/{name}.html` 생성.
   `artifact-build`는 `artifact-renderer` 패키지의 CLI다. 소비 프로젝트에 tailwind가 없어도 동작한다.
   정적 렌더링이 기본이다(출력에 React 번들 없음). `$bindState` 폼 바인딩이나 실시간 인터랙션이 필요하면
   `--bundle`을 사용한다 — 정적으로 렌더링할 수 없으면 빌드가 실패하고 `--bundle`을 안내한다(조용한 폴백 없음).
3. 발행은 별도 스킬(`artifact-publish`)의 책임이다 — 이 명세는 작성(authoring)까지만 다룬다.

검증 원칙: `artifact-build` 빌드 성공으로 완결한다 — 빌드 시 spec이 카탈로그 zod 스키마로
검증된다. 브라우저 검증(콘솔·스크린샷)은 선택 사항: 렌더링 이상을 디버깅하거나 사용자가 요청할 때만.
단 **HtmlEmbed 포함 시 발행 전 390px 레이아웃 프로브가 필수** — 가로 오버플로/iframe 높이/텍스트
블록 폭을 측정해 pass/fail을 판정한다(수치 기준, SKILL.md 1.3 참조). 레이아웃/반응형 버그는 빌드가 잡지 못한다.
프로브를 수행할 수 없는 환경이면 조용히 스킵하지 않고 미수행을 명시적으로 보고한다.