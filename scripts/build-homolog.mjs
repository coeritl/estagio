import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const destination = join(root, 'homolog');
const pages = (await readdir(root)).filter(name => name.endsWith('.html'));
const routes = new Set(pages.map(name => name.slice(0, -5)));
await mkdir(destination, { recursive: true });

for (const page of pages) {
  let html = await readFile(join(root, page), 'utf8');
  html = html
    .replace(/\b(href|src)="\/?assets\//g, '$1="/assets/')
    .replace(/\bhref="\/?([a-z][a-z0-9-]*)(\.html)?([?#][^"]*)?"/g, (original, route, ext, suffix) =>
      routes.has(route) ? `href="/homolog/${route === 'index' ? '' : route + '.html'}${suffix || ''}"` : original)
    .replaceAll('href="./"', 'href="/homolog/"')
    .replace('</head>', `${html.includes('name="robots"') ? '' : '<meta name="robots" content="noindex,nofollow">'}</head>`);
  if (page === 'index.html') {
    html = html
      .replace('</head>', '<link rel="stylesheet" href="/homolog/ajuda.css?v=1"></head>')
      .replace('<div class="actions hero-actions">', '<div class="actions hero-actions"><a class="btn btn-secondary" href="#ajuda-estagio">Tirar dúvidas sobre estágio</a>')
      .replace('</body>', '<script type="module" src="/homolog/ajuda.js?v=1"></script></body>');
  }
  if (page === 'index.html') {
    html = html.replace(/(<nav\b[^>]*aria-label="Principal"[^>]*>.*?)(<\/nav>)/s,
      '$1<a class="homolog-access" href="/homolog/admin.html">Painel da COERI</a>$2');
  }
  await writeFile(join(destination, page), '<!-- Gerado por scripts/build-homolog.mjs -->\n' + html.replace(/[ \t]+(?=\r?$)/gm, ''));
}
