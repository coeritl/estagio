import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const destination = join(root, 'homolog');
const pages = (await readdir(root)).filter(name => name.endsWith('.html'));
const routes = new Set(pages.map(name => name.slice(0, -5)));
await mkdir(destination, { recursive: true });

const publicHome = `
<section class="service-workspace">
  <div class="container service-layout">
    <header class="service-heading">
      <h1>Estágios</h1>
      <p>IFMS Campus Três Lagoas</p>
    </header>
    <section class="service-main" aria-labelledby="student-services">
      <h2 id="student-services">Em que etapa você está?</h2>
      <div class="service-journey">
        <section><span class="journey-icon" data-icon="file" aria-hidden="true"></span><div><h3>Antes de começar</h3><p>Confira as regras do curso e formalize o estágio.</p><a href="/homolog/como-comecar.html">Ver orientações</a><a class="journey-primary" href="/homolog/formulario-tce.html">Solicitar TCE</a></div></section>
        <section><span class="journey-icon" data-icon="search" aria-hidden="true"></span><div><h3>Com uma solicitação em andamento</h3><p>Consulte a situação do termo e veja se há correções a fazer.</p><a class="journey-primary" href="/homolog/consultar-protocolo.html">Consultar protocolo</a></div></section>
        <section><span class="journey-icon" data-icon="send" aria-hidden="true"></span><div><h3>Durante ou ao final do estágio</h3><p>Confira os modelos e entregue os relatórios.</p><a href="/homolog/relatorios.html">Baixar modelos</a><a class="journey-primary" href="/homolog/enviar-relatorios.html">Enviar relatórios</a></div></section>
      </div>
    </section>
    <aside class="service-resources" aria-labelledby="service-resources">
      <h2 id="service-resources">Orientações e documentos</h2>
      <a href="#cursos">Regras e carga horária por curso</a>
      <a href="/homolog/convalidacao.html">Convalidar experiência profissional</a>
      <a href="/homolog/empresas.html">Empresas conveniadas</a>
      <a href="/homolog/para-empresas.html">Firmar parceria e oferecer vagas</a>
      <a href="/homolog/extensao.html">Projetos de extensão</a>
      <a href="/homolog/coordenacao.html">Acesso das coordenações</a>
    </aside>
  </div>
</section>`;

function redesignAdmin(html) {
  return html
    .replace('<section class="login-screen" id="login-screen">', `
    <section class="login-screen" id="login-screen">
      <div class="homolog-login-guide">
        <p>IFMS · Campus Três Lagoas</p>
        <h2>Gestão de estágios</h2>
        <p>Acompanhe solicitações de TCE, entregas de relatórios e notificações da COERI.</p>
        <a href="/homolog/">Voltar ao portal de estágios</a>
      </div>`)
    .replace(/<div class="dashboard-heading">.*?<\/div><\/div>/s, heading => {
      // Move the complete heading, including its existing action, into the content column.
      return `<!--HOMOLOG-HEADING${heading}HOMOLOG-HEADING-->`;
    })
    .replace(/<!--HOMOLOG-HEADING(.*?)HOMOLOG-HEADING-->(.*?<div class="admin-workspace-content" id="admin-workspace-content">)/s, '$2$1')
    .replace(/(<button[^>]*data-admin-view="overview")/, '<span class="homolog-nav-label">Operação</span>$1')
    .replace(/(<button[^>]*data-admin-view="records")/, '<span class="homolog-nav-label">Administração</span>$1')
    .replace(/<div class="overview-grid"[^>]*>(.*?)<\/div>/s, (grid, content) => {
      const cards = [...content.matchAll(/<button\b.*?<\/button>/gs)].map(match => match[0]);
      const select = ids => ids.map(id => cards.find(card => card.includes(`id="${id}"`)));
      const queues = select(['overview-inbox', 'overview-due', 'overview-notification-failures']);
      const metrics = select(['overview-active', 'overview-finalized', 'overview-incomplete']);
      if (cards.length !== 6 || [...queues, ...metrics].some(card => !card)) return grid;
      return `<div class="homolog-overview-work">
        <section class="homolog-queue" aria-labelledby="homolog-queue-title">
          <h3 id="homolog-queue-title">Demandas do dia</h3>
          ${queues.join('\n')}
        </section>
        <section class="homolog-metrics" aria-labelledby="homolog-metrics-title">
          <h3 id="homolog-metrics-title">Acompanhamento</h3>
          ${metrics.join('\n')}
        </section>
      </div>`;
    });
}

for (const page of pages) {
  let html = await readFile(join(root, page), 'utf8');
  const theme = ['admin.html', 'coordenacao.html'].includes(page) ? 'homolog-staff' : 'homolog-public';
  html = html
    .replace(/\b(href|src)="\/?assets\//g, '$1="/assets/')
    .replace(/\bhref="\/?([a-z][a-z0-9-]*)(\.html)?([?#][^"]*)?"/g, (original, route, ext, suffix) =>
      routes.has(route) ? `href="/homolog/${route === 'index' ? '' : route + '.html'}${suffix || ''}"` : original)
    .replaceAll('href="./"', 'href="/homolog/"')
    .replace(/<body([^>]*)>/i, (_, attributes) =>
      attributes.includes('class="')
        ? '<body' + attributes.replace('class="', `class="homolog-ui ${theme} `) + '>'
        : `<body class="homolog-ui ${theme}"${attributes}>`)
    .replace('</head>', `${html.includes('name="robots"') ? '' : '<meta name="robots" content="noindex,nofollow">'}<link rel="stylesheet" href="/homolog/visual.css?v=4"></head>`);
  if (page === 'index.html') {
    html = html
      .replace(/<section class="hero">.*?<\/section>/s, publicHome)
      .replace(/<section class="section">(?=<div class="container"><div class="section-head"><span class="eyebrow">Encontre seu caminho).*?<\/section>/s, '');
  }
  if (page === 'admin.html') html = redesignAdmin(html);
  if (html.includes('aria-label="Principal"')) {
    html = html.replace(/(<nav\b[^>]*aria-label="Principal"[^>]*>.*?)(<\/nav>)/s,
      '$1<a class="homolog-access" href="/homolog/admin.html">Painel da COERI</a>$2');
  }
  await writeFile(join(destination, page), '<!-- Gerado por scripts/build-homolog.mjs -->\n' + html.replace(/[ \t]+(?=\r?$)/gm, ''));
}
