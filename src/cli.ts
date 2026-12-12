import { build } from 'esbuild';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

/**
 * artifact-build — spec 아티팩트를 단일 정적 html로 빌드한다.
 *
 * 렌더러 + 카탈로그 + tailwind CSS를 단일 파일로 번들링하므로
 * file://로 열어 바로 확인할 수 있다. 네트워크·서버·DB 불필요.
 *
 * 사용법:
 *   artifact-build --spec <spec.json> [--out <html파일>]
 *   artifact-build --dir ~/artifacts/{slug}   # spec.json 읽기
 *
 * 출력 기본값: ~/artifacts/_preview/{이름}.html
 */

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const args: Record<string, string | true> = {};
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i].startsWith('--')) {
    args[process.argv[i].slice(2)] =
      process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true;
  }
}

function expandHome(p: string): string {
  return p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p;
}

let specFile: string | undefined = args.spec ? expandHome(String(args.spec)) : undefined;
let name = args.spec ? path.basename(String(args.spec), '.json') : null;
if (args.dir) {
  const dir = expandHome(String(args.dir));
  specFile = path.join(dir, 'spec.json');
  name = path.basename(path.resolve(dir));
}
if (!specFile || !fs.existsSync(specFile)) {
  console.error(
    '사용법: artifact-build --spec <spec.json> [--out <html>] | --dir <디렉터리>'
  );
  process.exit(1);
}

const specRaw = fs.readFileSync(specFile, 'utf8');
JSON.parse(specRaw); // 유효성 검증 (스키마 검증은 스킬 1단계 책임)

const outDir = path.join(os.homedir(), 'artifacts', '_preview');
const outFile =
  args.out && args.out !== true ? expandHome(String(args.out)) : path.join(outDir, `${name}.html`);
fs.mkdirSync(path.dirname(outFile), { recursive: true });

// 소비 프로젝트에서 artifact-renderer/React 해석 — CLI 실행 위치(cwd) 기준
const resolveDir = process.cwd();

// 1) 렌더러 번들 (esbuild)
const entry = `
import { createRoot } from 'react-dom/client';
import { ArtifactSpecRenderer } from 'artifact-renderer';
const data = document.getElementById('spec-data');
const spec = JSON.parse(data ? data.textContent : '{}');
createRoot(document.getElementById('root')).render(<ArtifactSpecRenderer spec={spec} />);
`;

async function main() {
  const result = await build({
    stdin: { contents: entry, resolveDir, loader: 'tsx' },
    bundle: true,
    minify: true,
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    write: false,
    logLevel: 'silent',
  });
  const bundleJs = result.outputFiles[0].text;

  // 2) tailwind CSS — 패키지 빌드 시 사전 생성된 styles.css를 인라인.
  //    소비 프로젝트에 tailwind가 없어도 동작한다 (무의존 기준선).
  const cssFile = path.join(pkgRoot, 'dist', 'styles.css');
  if (!fs.existsSync(cssFile)) {
    console.error(
      `오류: ${cssFile} 이(가) 없습니다. 패키지 빌드 산출물이 손상되었는지 확인하세요.`
    );
    process.exit(1);
  }
  const tailwindCss = fs.readFileSync(cssFile, 'utf8');

  // 3) 단일 HTML 조립 (spec JSON 인라인)
  const html = `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>아티팩트 — ${name}</title>
<style>${tailwindCss}</style>
</head>
<body class="bg-white dark:bg-[#0d1017]">
<div id="root"></div>
<script id="spec-data" type="application/json">${specRaw.replace(/</g, '\\u003c')}</script>
<script>${bundleJs}</script>
</body>
</html>`;

  fs.writeFileSync(outFile, html);
  console.log(JSON.stringify({ preview: outFile, sizeKB: Math.round(html.length / 1024) }));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});