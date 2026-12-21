/**
 * cliEntry — entry point of the renderer bundle inlined by artifact-build.
 *
 * tsup pre-bundles this file into dist/renderer-bundle.js (IIFE, minified).
 * All runtime dependencies are included at package build time so there is no
 * need to resolve react/@json-render from the consuming project (cwd).
 */
import { createRoot } from 'react-dom/client';
import { ArtifactSpecRenderer } from './index';

// spec 임베드는 id="artifact-renderer-spec" (data-version/data-sha256 속성 형식).
// 구버전 html의 id="spec-data"도 읽는다 (하위 호환 — 구버전 출력 html이 깨지지 않게).
const data =
  document.getElementById('artifact-renderer-spec') ?? document.getElementById('spec-data');
const spec = JSON.parse(data ? data.textContent : '{}');
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(<ArtifactSpecRenderer spec={spec} />);
}