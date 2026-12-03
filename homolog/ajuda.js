const topics = [
  {
    title: 'Quando posso começar o estágio?',
    terms: ['comecar sem', 'iniciar sem', 'antes de assinar', 'sem assinar', 'sem tce', 'ja posso comecar', 'quando posso comecar', 'assinaturas do tce'],
    answer: 'Você só pode começar depois que todas as partes assinarem o Termo de Compromisso de Estágio (TCE). Faça a solicitação com pelo menos 5 dias úteis de antecedência.',
    source: 'como-comecar.html#passos',
    action: ['Solicitar TCE', 'formulario-tce.html']
  },
  {
    title: 'Como solicito o TCE?',
    terms: ['solicitar tce', 'fazer tce', 'pedir tce', 'emitir tce', 'termo de compromisso', 'antecedencia', 'cinco dias', '5 dias', 'documentos para tce'],
    answer: 'Preencha a solicitação de Termo de Compromisso no portal com pelo menos 5 dias úteis de antecedência. Confira as orientações antes de preencher e acompanhe o pedido pelo protocolo.',
    source: 'como-comecar.html#solicitar',
    action: ['Abrir formulário de TCE', 'formulario-tce.html']
  },
  {
    title: 'Como acompanho minha solicitação?',
    terms: ['protocolo', 'andamento do tce', 'status do tce', 'situacao do tce', 'correcao do tce', 'pediram correcao'],
    answer: 'Abra a consulta de protocolo e informe o código recebido na solicitação. A página mostra a situação atual e, quando houver, a orientação sobre o que precisa ser corrigido.',
    source: 'consultar-protocolo.html',
    action: ['Consultar protocolo', 'consultar-protocolo.html']
  },
  {
    title: 'Quando entrego o relatório parcial?',
    terms: ['relatorio parcial', 'metade', '50 da carga', 'cinquenta por cento', 'primeiro relatorio', 'relatorio intermediario'],
    answer: 'Entregue o relatório parcial ao completar 50% da carga horária. Preencha o modelo oficial, providencie as assinaturas indicadas e envie o arquivo em PDF.',
    source: 'relatorios.html#metade',
    action: ['Enviar relatório', 'enviar-relatorios.html']
  },
  {
    title: 'O que entrego ao final do estágio?',
    terms: ['relatorio final', 'final do estagio', 'finalizar o estagio', 'terminar o estagio', 'concluir o estagio', 'documentos finais', 'avaliacao do supervisor', 'acabou meu estagio', 'terminei o estagio'],
    answer: 'Ao final, envie o Relatório Final de Estágio e a Avaliação do Estagiário pelo Supervisor. Use os modelos oficiais, providencie as assinaturas indicadas e envie em PDF pelo portal.',
    source: 'relatorios.html#final',
    action: ['Enviar documentos', 'enviar-relatorios.html']
  },
  {
    title: 'Como envio um relatório?',
    terms: ['enviar relatorio', 'entregar relatorio', 'mandar relatorio', 'upload', 'pdf', 'modelo de relatorio', 'baixar relatorio', 'assinar relatorio', 'assinaturas do relatorio'],
    answer: 'Baixe o modelo em Word, preencha os campos e providencie as assinaturas indicadas. Salve em PDF e use o formulário de envio. Cada arquivo pode ter até 10 MB, com até 15 MB por envio.',
    source: 'relatorios.html#assinaturas',
    action: ['Abrir envio de relatórios', 'enviar-relatorios.html']
  },
  {
    title: 'O CAPTCHA ou o envio apresentou erro?',
    terms: ['captcha', 'turnstile', 'erro ao enviar', 'nao consigo enviar', 'travou', 'navegador', 'verificacao verde'],
    answer: 'Aguarde a confirmação verde do CAPTCHA antes de enviar. Se ele não carregar, tente abrir o portal diretamente em outro navegador atualizado ou em outra rede.',
    source: 'enviar-relatorios.html',
    action: ['Falar com a COERI', 'mailto:coeri.tl@ifms.edu.br']
  },
  {
    title: 'Posso validar minha experiência profissional?',
    terms: ['convalidacao', 'convalidar', 'aproveitamento', 'ja trabalho', 'validar experiencia', 'validar meu trabalho', 'clt'],
    answer: 'Se você já trabalha na área do curso, consulte os requisitos de convalidação. Prepare o requerimento e os anexos da sua categoria e peça a validação prévia da descrição das atividades à coordenação.',
    source: 'convalidacao.html#passos',
    action: ['Ver documentos por categoria', 'convalidacao.html#documentos']
  },
  {
    title: 'Meu curso exige estágio?',
    terms: ['obrigatorio', 'horas de estagio', 'carga horaria', 'minimo de horas', 'quantas horas', 'meu curso', 'estagio opcional'],
    answer: 'A obrigatoriedade e a carga horária dependem do curso. Confira a tabela da COERI, incluindo as regras por ano de ingresso quando indicadas.',
    source: 'index.html#cursos',
    action: ['Ver regras por curso', 'index.html#cursos']
  },
  {
    title: 'Como consulto empresas conveniadas?',
    terms: ['empresa conveniada', 'convenios', 'convenio', 'empresa sem convenio', 'onde estagiar', 'firmar parceria'],
    answer: 'Consulte a lista de empresas conveniadas. Se a empresa ainda não tiver convênio, encaminhe a ela as orientações para formalizar a parceria com o IFMS.',
    source: 'empresas.html',
    action: ['Ver como firmar parceria', 'para-empresas.html']
  }
];

const normalize = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const contains = (text, phrase) => ` ${text} `.includes(` ${phrase} `);

export function findTopics(question) {
  const text = normalize(question);
  if (!text) return [];
  const matches = topics.map(topic => {
    const scores = topic.terms.filter(term => contains(text, term))
      .map(term => term.split(' ').length ** 2);
    return { topic, score: Math.max(0, ...scores) };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
  if (matches.length === 0) return [];
  return matches.filter(item => item.score === matches[0].score).slice(0, 2).map(item => item.topic);
}

function initHelp(main) {
  const section = document.createElement('section');
  section.id = 'ajuda-estagio';
  section.className = 'section coeri-help-section';
  section.setAttribute('aria-labelledby', 'coeri-help-title');
  section.innerHTML = `
    <div class="container"><div class="coeri-help">
      <h2 id="coeri-help-title">Qual é a sua dúvida sobre estágio?</h2>
      <p>Pesquise nas orientações da COERI. Evite informar CPF, e-mail ou outros dados pessoais.</p>
      <form role="search" aria-labelledby="coeri-help-title">
        <label for="coeri-help-query">Digite sua pergunta</label>
        <div class="coeri-help-input">
          <input id="coeri-help-query" type="search" maxlength="240" required autocomplete="off" placeholder="Ex.: Quando devo entregar o relatório parcial?">
          <button type="submit" class="btn btn-green">Buscar orientação</button>
        </div>
      </form>
      <div class="coeri-help-examples" aria-label="Perguntas frequentes">
        <button type="button">Posso começar sem assinar o TCE?</button>
        <button type="button">O que entrego ao final do estágio?</button>
        <button type="button">Como consulto meu protocolo?</button>
      </div>
      <div class="coeri-help-result" hidden><div class="coeri-help-answers"></div></div>
      <p class="coeri-help-announcement" role="status"></p>
    </div></div>`;
  const form = section.querySelector('form');
  const input = section.querySelector('input');
  const result = section.querySelector('.coeri-help-result');
  const answers = section.querySelector('.coeri-help-answers');
  const announcement = section.querySelector('[role=status]');
  const makeLink = (label, href) => {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = label;
    return link;
  };
  const showResult = () => {
    const matches = findTopics(input.value);
    answers.replaceChildren();
    if (!matches.length) {
      const message = document.createElement('p');
      message.textContent = 'Não encontrei uma orientação para essa pergunta. Tente usar termos como TCE, protocolo ou relatório. Para situações específicas, fale com a COERI.';
      answers.append(message, makeLink('coeri.tl@ifms.edu.br', 'mailto:coeri.tl@ifms.edu.br'));
    }
    for (const topic of matches) {
      const article = document.createElement('article');
      const title = document.createElement('h3');
      title.textContent = topic.title;
      const copy = document.createElement('p');
      copy.textContent = topic.answer;
      const links = document.createElement('div');
      links.className = 'coeri-help-links';
      links.append(makeLink('Conferir orientação oficial', topic.source));
      if (topic.action[1] !== topic.source) links.append(makeLink(...topic.action));
      article.append(title, copy, links);
      answers.append(article);
    }
    result.hidden = false;
    announcement.textContent = matches.length ? 'Orientação disponível abaixo da busca.' : 'Nenhuma orientação correspondente encontrada.';
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    showResult();
  });
  for (const button of section.querySelectorAll('.coeri-help-examples button')) {
    button.addEventListener('click', () => {
      input.value = button.textContent;
      showResult();
    });
  }
  const hero = main.querySelector('.hero');
  if (hero) hero.after(section);
  else main.prepend(section);
}

if (typeof document !== 'undefined') {
  const main = document.querySelector('main');
  if (main) initHelp(main);
}
