import { gateStudentForm } from './ifms-google-auth.js?v=20261209-5';

const form = document.querySelector('#external-term-form');
const message = document.querySelector('#external-message');
const history = document.querySelector('#external-history');
const cancel = document.querySelector('#cancel-external-correction');
const button = form.querySelector('[type=submit]');
const config = window.SUPABASE_CONFIG;
let client;
const agency = form.elements.agency_kind;
const otherAgency = form.elements.agency_other;

function syncAgency() {
  const isOther = agency.value === 'other';
  document.querySelector('#external-other-agency').hidden = !isOther;
  otherAgency.disabled = !isOther;
  otherAgency.required = isOther;
}
agency.addEventListener('change', syncAgency);

async function getClient() {
  if (!client) {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    client = createClient(config.url, config.anonKey, { auth: { storageKey: 'coeri-student-auth' } });
  }
  return client;
}

async function invoke(body) {
  const { data, error } = await client.functions.invoke('submit-external-internship', { body });
  if (!error) return data;
  const details = await error.context?.json?.().catch(() => null);
  throw new Error(details?.error || 'Não foi possível acessar os pedidos. Tente novamente.');
}

function resetCorrection() {
  form.reset();
  form.elements.correction_id.value = '';
  syncAgency();
  cancel.hidden = true;
  button.textContent = 'Enviar para análise';
}
cancel.addEventListener('click', () => {
  resetCorrection();
  message.textContent = '';
});

async function loadHistory() {
  try {
    const { requests } = await invoke({ action: 'list' });
    const labels = { em_analise: 'Aguardando análise', correcao_solicitada: 'Correção solicitada', aprovado: 'Aprovado' };
    const items = requests.map(request => {
      const item = document.createElement('li');
      item.textContent = `${request.company_name} · ${labels[request.status]} · ${request.protocol}`;
      if (request.review_note) {
        const note = document.createElement('p');
        note.textContent = request.review_note;
        item.append(note);
      }
      if (request.status === 'correcao_solicitada') {
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'btn';
        edit.textContent = 'Corrigir e reenviar';
        edit.addEventListener('click', () => {
          resetCorrection();
          form.elements.correction_id.value = request.id;
          cancel.hidden = false;
          form.elements.company_name.value = request.company_name;
          button.textContent = 'Enviar correção';
          message.textContent = `Corrigindo o pedido ${request.protocol}. Preencha os dados e anexe o termo corrigido.`;
          form.elements.student_name.focus();
        });
        item.append(edit);
      }
      return item;
    });
    if (!items.length) {
      const item = document.createElement('li');
      item.textContent = 'Você ainda não tem pedidos de registro.';
      items.push(item);
    }
    history.replaceChildren(...items);
  } catch (error) {
    const item = document.createElement('li');
    item.textContent = error.message;
    history.replaceChildren(item);
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  button.disabled = true;
  message.textContent = 'Enviando termo…';
  try {
    const { protocol } = await invoke(new FormData(form));
    resetCorrection();
    message.textContent = `Termo recebido. Seu protocolo é ${protocol}.`;
    await loadHistory();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

if (await gateStudentForm(form, form.elements.student_email, getClient, '/registrar-estagio-externo.html')) await loadHistory();
