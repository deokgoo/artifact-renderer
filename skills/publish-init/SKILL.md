---
name: publish-init
description: Interactive setup wizard for artifact publishing. Configures ~/.config/artifact/config.json (backend CLI, urlBase, publish policy), verifies the publish CLI works, and wires the artifact-publish adapter skill. Use when the user wants to publish artifacts online, set up a publishing backend, or when artifact-publish reports no CLI configured.
---

# Publish Init (발행 설정 위저드)

아티팩트 발행을 위한 **최초 1회 설정** 위저드. 사용자에게 질문하면서
`~/.config/artifact/config.json`을 채우고, 발행 CLI가 동작하는지 검증한다.

목표 산출물:

```json
// ~/.config/artifact/config.json
{
  "publish": "optional",
  "cli": "~/.config/artifact/publish.mjs",
  "urlBase": "https://your-domain/artifact"
}
```

## 사전 확인

1. `artifact-renderer` 설치 여부: `artifact-build --version` (없으면 `npm install -g artifact-renderer` 안내)
2. `artifact-publish` 스킬 설치 여부: 현재 에이전트의 스킬 디렉터리에서 확인
   (예: OpenCode `~/.config/opencode/skill/artifact-publish/SKILL.md`, Claude Code `~/.claude/skills/artifact-publish/SKILL.md`)
   (없으면 `cp -R "$(npm root -g)/artifact-renderer/skills/artifact-publish" <스킬 디렉터리>/` 안내 후 재시작 필요 알림)
3. 기존 `~/.config/artifact/config.json`이 있으면 currentValue를 보여주고 덮어쓰기 전 확인

## 위저드 단계

### 1. 백엔드 선택

사용자에게 물어본다:

| 옵션 | 필요 것 |
|---|---|
| Firestore (예시 기본값) | Firebase 프로젝트 + 서비스 계정 키 → 환경변수 `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (+ 선택 `FIREBASE_DATABASE_ID`) |
| 다른 Firestore 프로젝트 | 동일 (프로젝트만 다름) |
| git 레지스트리 / 정적 호스팅 / 기타 | 발행 저장소 접근 수단 (git remote, 배포 토큰 등) |

인증정보는 **반드시 전역 환경변수**(셸 프로필 등에 설정)로 주입하게 한다. spec·html·챗 로그에
자격증명을 남기지 않는다.

### 2. 발행 CLI 확보

사용자 선택지에 따라:

- **직접 작성**: 저장소의 `docs/publishing-adapter.md` CLI 계약 명세를 보여주고,
  에이전트가 명세대로 작성 (의존성은 사용자 백엔드에 맞게 선택. 예: Firestore면 `firebase-admin`)
- **기존 스크립트 사용**: 이미 있는 발행 스크립트가 있으면 경로만 확인

CLI 가이드: CLI는 `create/list/get/update/delete` 5개 명령과 stdout JSON 출력을 구현해야 한다.
위치는 보통 `~/.config/artifact/publish.mjs` (비공개 개인 인프라로 취급 — 공개 저장소에 두지 않음).

### 3. config 작성

```json
{
  "publish": "<optional|required|never — 사용자에게 질문, 기본 optional>",
  "cli": "<CLI 절대경로 또는 ~ 경로>",
  "urlBase": "<발행본 서빙 기본 URL — 사용자에게 질문. 예: https://my-site.dev/artifact>"
}
```

`publish`를 `required`로 설정하면 이후 모든 아티팩트가 자동 발행된다 — 의도를 확인하고 설정.

### 4. 검증

```bash
node "<cli>" list
```

- 성공: 목록(또는 빈 배열)이 나오면 완료. `create`로 테스트 발행 후 `delete`로 정리해도 좋다 (사용자 확인 후).
- 실패: 오류를 사용자에게 보여주고 원인 수정 후 재시도. **검증 통과 전에는 "설정 완료"를 선언하지 않는다.**

### 5. 보고

완료 시 한 줄 요약: 백엔드, CLI 경로, urlBase, publish 정책.
이제 `artifact` 스킬로 아티팩트를 만들면 정책에 따라 자동/요청 발행된다고 안내.

## 주의

- 이 스킬은 1회성 설정이다. 이후 일일 발행은 `artifact-publish` 스킬이 담당한다.
- config가 이미 완전하게 설정되어 있으면 위저드를 생략하고 검증(4단계)만 수행한다.