# Publishing Adapter Guide (발행 어댑터 계약 명세)

`artifact` 스킬은 로컬 빌드까지만 담당하고, 발행은 **사용자가 만든 CLI**가 수행한다.
이 문서는 그 CLI가 따라야 할 계약 명세다. Firestore 외의 백엔드(git 레지스트리,
정적 호스팅 등)도 이 계약만 구현하면 `artifact-publish` 스킬과 호환된다.

## 설정 파일

`~/.config/artifact/config.json` — 발행 관련 설정의 단일 진실:

```json
{
  "publish": "optional",
  "cli": "~/.config/artifact/publish.mjs",
  "urlBase": "https://your-domain/artifact"
}
```

| 키 | 값 | 설명 |
|---|---|---|
| `publish` | `optional` \| `required` \| `never` | 발행 정책. 기본 `optional` (파일 없으면 동일) |
| `cli` | 경로 | 발행 CLI. `ARTIFACT_PUBLISH_CLI` 환경변수가 우선 |
| `urlBase` | URL | 발행본 서빙 기본 URL. CLI가 url을 반환하지 않을 때 `{urlBase}/{slug}`로 조립 |

값 검증 규칙 (config 작성 시):

- `publish`: `optional|required|never` 중 하나만 허용.
- `cli`: 절대경로 또는 `~/`로 시작하는 경로. 파일 존재 확인.
- `urlBase`: `https://`로 시작해야 하며 끝 슬래시는 제거하고 저장.
- config는 기본 visibility를 관리하지 않는다 — visibility는 발행 시 `--visibility` 인자로 결정.

## CLI 계약

### 명령

```bash
<cli> create --kind spec --spec <spec.json> --title "제목" [--summary "한줄요약"] [--slug <slug>] [--description "설명"] [--visibility public|private] [--ttl-hours <N|null>]
<cli> create --file <html> --title "제목" [--summary "한줄요약"] [--slug <slug>] [--description "설명"] [--visibility public|private] [--ttl-hours <N|null>]
<cli> list
<cli> get --slug <slug>
<cli> update --slug <slug> [--file <html>|--spec <json>] [--title "제목"] [--summary "한줄요약"] [--description "설명"] [--visibility public|private] [--ttl-hours <N|null>]
<cli> delete --slug <slug>
```

- `--kind spec` (기본): spec JSON을 받아 렌더링된 html을 함께 저장. `--kind html`이면 원본 html만 저장.
- `--slug` 생략 시 `--title` 또는 파일명에서 슬러그 생성 (중복 시 확인).
- `--visibility` 기본값은 백엔드 재량이지만 `private`를 권장.
- `--ttl-hours` (선택): 만료 시간. 양의 수 = 지금부터 N시간 후 만료, `"null"` = 무한 전환.
  미지정 시 만료 없음(기존값 유지). 만료는 **lazy 삭제** semantics — 만료 후 첫 접근 시
  삭제되고 404를 반환한다. 백엔드가 TTL을 지원하지 않으면 이 인자를 무시하지 말고
  오류를 내야 한다 (조용한 누락 방지).

### 출력 규격

- 모든 명령은 **stdout에 JSON**을 출력한다 (로그·오류는 stderr).
- `create` → `{ "id": "<slug>", "url": "https://..." }`
- `list` → `[{ "id", "title", "kind", "summary", "visibility", "expiresAt", ... }]` (`expiresAt`은 TTL 설정 시 epoch ms, 없으면 null)
- `get` → 문서 전체 (spec/html 포함)
- 실패 시 exit code ≠ 0 + stderr에 원인.

### 인증

- 자격증명은 **전역 환경변수**로만 주입한다 (예: Firestore면 `FIREBASE_PROJECT_ID`,
  `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`). 인자·spec·html에 자격증명을 넣지 않는다.
- CLI는 `.env`를 로드해도 되지만, 이미 설정된 전역 환경변수가 우선해야 한다.

## Firestore 예시

가장 흔한 구현. 의존성은 `firebase-admin` (v13 계열 권장 — v14는 API가 개편됨).

`publish.mjs`를 `~/.config/artifact/`에 두는 경우, 그 디렉터리에 자체 package.json/node_modules를
마련해야 import가 동작한다:

```bash
cd ~/.config/artifact
npm init -y                        # package.json이 없다면
npm install firebase-admin@^13     # v13 권장 — v14는 API가 개편됨
```

```js
// publish.mjs 골격 (node, ESM)
import admin from 'firebase-admin';
import { getFirestore } from 'firebase-admin/firestore';

admin.initializeApp({
  credential: admin.credential.cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
  }),
});
const db = getFirestore();
const col = () => db.collection('artifacts');

// create: 문서 ID = slug, 필드 { title, kind, summary, description, visibility, spec?, html, updatedAt }
// list: col().orderBy('updatedAt','desc').get()
// get/update/delete: col().doc(slug)
// url: `https://{서빙 도메인}/artifact/{slug}` — Next.js 뷰어 등 본인 서빙 구성에 맞게 조립
```

서빙 쪽(선택): 아티팩트를 웹에 올리려면 `GET /artifact/{slug}` 라우트가 Firestore 문서를
읽어 렌더링하는 구성이 일반적이다 (저장소 사용자의 duck-blog가 참고 구현).

## 스킬 연결

1. `skills/publish-init` — 이 위저드가 config를 작성하고 CLI를 검증한다 (최초 1회).
2. `skills/artifact-publish` — config의 `cli`/`urlBase`를 읽어 발행을 수행한다 (평상시).
3. `skills/artifact` — `publish` 정책을 읽어 빌드 후 발행 여부를 결정한다.

세 스킬 모두 `artifact-renderer` npm 패키지에 함께 배포된다:

```bash
cp -R "$(npm root -g)/artifact-renderer/skills/"* <your agent's skills dir>/   # e.g. ~/.config/opencode/skill/, ~/.claude/skills/
```