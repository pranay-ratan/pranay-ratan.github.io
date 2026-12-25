// Stamp index.html and remote.html with a content version, so a browser never mixes a new page with old
// cached scripts. Run `npm run stamp` before committing changes to src/ or styles.css (a test checks it).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
// Preloading the module graph flat saves the browser discovering it one import level at a time.
const PRELOAD_LIBRARIES = Object.freeze(['https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js']);
const DESKTOP_IDLE = Object.freeze(['src/lab.js', 'src/remote.js', 'src/xray.js']); // not needed to start driving
export const PAGES = Object.freeze(['index.html', 'remote.html']);

export function currentVersion() {
  const files = [...readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js')).sort().map((f) => `src/${f}`), 'styles.css'];
  const hash = createHash('sha256');
  files.forEach((file) => hash.update(file).update(read(file)));
  return { version: hash.digest('hex').slice(0, 10), modules: files.filter((f) => f.startsWith('src/')) };
}

/** Rewrite one page: versioned stylesheet and entry script, and an import map entry for every module. */
export function stampPage(html, { version, modules }) {
  const mapped = Object.fromEntries(modules.map((m) => [`./${m}`, `./${m}?v=${version}`]));
  const importMap = /<script type="importmap">([\s\S]*?)<\/script>/;
  const existing = importMap.test(html) ? JSON.parse(html.match(importMap)[1]).imports : {};
  const libraries = Object.fromEntries(Object.entries(existing).filter(([key]) => !key.startsWith('./src/')));
  const block = `<script type="importmap">\n${JSON.stringify({ imports: { ...libraries, ...mapped } }, null, 2)}\n  </script>`;
  const withMap = importMap.test(html) ? html.replace(importMap, block) : html.replace('</head>', `  ${block}\n</head>`);
  const preloads = PRELOAD_LIBRARIES.filter(() => html.includes('three/addons/'))
    .concat(modules.filter((m) => !DESKTOP_IDLE.includes(m) && html.includes('src/main.js') && html.includes('id="stage"')).map((m) => `${m}?v=${version}`));
  const links = preloads.map((href) => `  <link rel="modulepreload" href="${href}" />\n`).join('');
  return withMap
    .replace(/  <link rel="modulepreload"[^>]*>\n/g, '')
    .replace('</head>', `${links}</head>`)
    .replace(/href="styles\.css(\?v=\w+)?"/g, `href="styles.css?v=${version}"`)
    .replace(/src="src\/(\w[\w-]*)\.js(\?v=\w+)?"/g, `src="src/$1.js?v=${version}"`);
}

export const readPage = read;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const current = currentVersion();
  PAGES.forEach((page) => writeFileSync(new URL(page, root), stampPage(read(page), current)));
  process.stdout.write(`stamped ${current.version}\n`);
}
