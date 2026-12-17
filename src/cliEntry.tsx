/**
 * cliEntry — artifact-build이 인라인하는 렌더러 번들 진입점.
 *
 * tsup이 이 파일을 dist/renderer-bundle.js(IIFE, minify)로 사전 번들링한다.
 * 소비 프로젝트(cwd)에서 react/@json-render를 해석할 필요가 없도록
 * 모든 런타임 의존성을 패키지 빌드 시점에 번들에 포함한다.
 */
import { createRoot } from 'react-dom/client';
import { ArtifactSpecRenderer } from './index';

// spec 임베드는 id="artifact-renderer-spec" (0.1.9+ 형식, data-version/data-sha256 속성).
// 구버전 html의 id="spec-data"도 읽는다 (하위 호환 — 구버전 출력 html이 깨지지 않게).
const data =
  document.getElementById('artifact-renderer-spec') ?? document.getElementById('spec-data');
const spec = JSON.parse(data ? data.textContent : '{}');
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(<ArtifactSpecRenderer spec={spec} />);
}