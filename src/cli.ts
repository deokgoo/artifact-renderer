import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';

/**
 * artifact-build — spec 아티팩트를 단일 정적 html로 빌드한다.
 *
 * 렌더러는 패키지 빌드 시 사전 번들된 dist/renderer-bundle.js를 인라인하므로
 * 실행 시점에 cwd에서 react/@json-render를 해석할 필요가 없다.
 * 즉, 패키지 전역 설치만 있으면 어느 디렉터리에서든 동작한다 (무의존 기준선).
 *
 * 사용법:
 *   artifact-build --spec <spec.json> [--out <html파일>]
 *   artifact-build --dir ~/artifacts/{slug}   # spec.json 읽기
 *
 * 출력 기본값: ~/artifacts/_preview/{이름}.html
 */

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

// 1) 렌더러 번들 — 패키지 빌드 시 사전 생성된 dist/renderer-bundle.js를 인라인.
//    cwd에서 react/@json-render를 해석하지 않는다 (무의존 기준선).
const bundleFile = path.join(pkgRoot, 'dist', 'renderer-bundle.js');
if (!fs.existsSync(bundleFile)) {
  console.error(
    `오류: ${bundleFile} 이(가) 없습니다. 패키지 빌드 산출물이 손상되었는지 확인하세요.`
  );
  process.exit(1);
}
const bundleJs = fs.readFileSync(bundleFile, 'utf8')
  // 인라인 script 태그를 중간에 종료시킬 수 있는 리터럴 시퀀스 이스케이프
  .replace(/<\/(script)/gi, '<\\/$1');

async function main() {
  // 2) tailwind CSS — 패키지 빌드 시 사전 생성된 styles.css를 인라인.
  //    소비 프로젝트에 tailwind가 없어도 동작한다 (무의존 기준선).
  const cssFile = path.join(pkgRoot, 'dist', 'styles.css');
  if (!fs.existsSync(cssFile)) {
    console.error(
      `오류: ${cssFile} 이(가) 없습니다. 패키지 빌드 산출물이 손상되었는지 확인하세요.`
    );
    process.exit(1);
  }
  const tailwindCss = fs.readFileSync(cssFile, 'utf8').replace(/<\/(style)/gi, '<\\/$1');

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