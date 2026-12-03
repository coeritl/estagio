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
    .replace(/<body([^>]*)>/i, (_, attributes) =>
      attributes.includes('class="')
        ? '<body' + attributes.replace('class="', 'class="homolog-ui ') + '>'
        : '<body class="homolog-ui"' + attributes + '>')
    .replace('</head>', `${html.includes('name="robots"') ? '' : '<meta name="robots" content="noindex,nofollow">'}<link rel="stylesheet" href="/homolog/visual.css?v=1"></head>`);
  if (page === 'index.html') {
    html = html
      .replace('<h1>Saiba tudo sobre o estágio no IFMS TL!</h1>', '<h1>Gestão de estágios</h1>')
      .replace('Informações, documentos e orientações para estudantes, servidores e empresas em um só lugar. Encontre o caminho certo e siga cada etapa com segurança.', 'Consulte as etapas do estágio, solicite seu termo e acompanhe suas entregas.')
      .replace('<h2>O que você precisa resolver?</h2><p>Acesse diretamente os serviços mais procurados.</p>', '<h2>Serviços digitais</h2>')
      .replace('Quero começar meu estágio →', 'Como começar')
      .replace('Quero finalizar o meu estágio →', 'Relatórios de estágio');
  }
  if (html.includes('aria-label="Principal"')) {
    html = html.replace(/(<nav\b[^>]*aria-label="Principal"[^>]*>.*?)(<\/nav>)/s,
      '$1<a class="homolog-access" href="/homolog/admin.html">Painel da COERI</a>$2');
  }
  await writeFile(join(destination, page), '<!-- Gerado por scripts/build-homolog.mjs -->\n' + html);
}
