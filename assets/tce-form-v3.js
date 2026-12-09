import { gateStudentForm } from './ifms-google-auth.js?v=20261209-5';

const $ = (selector, root = document) => root.querySelector(selector);
const form = $('#tce-form');
const config = window.SUPABASE_CONFIG || {};
const query = new URLSearchParams(location.search);
const previewMode = query.get('preview') === '1';
const coordinationMode = query.get('origem') === 'coordenacao';
let captchaToken = '';
let widgetId;
let captchaAvailable = false;
let syncCompanyFields = () => {};
let syncGuardianFields = () => {};
let syncScholarshipField = () => {};
let syncOtherBenefitsField = () => {};
let syncInsuranceCompanyFields = () => {};
let supabasePromise;
let agreementsByLabel = new Map();
let selectedAgreement = null;

function getSupabase() {
  if (!supabasePromise) {
    supabasePromise = import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm')
      .then(({ createClient }) => createClient(config.url, config.anonKey, {
        auth: coordinationMode ? {} : { storageKey: 'coeri-student-auth' }
      }));
  }
  return supabasePromise;
}

function addBusinessDays(date, count) {
  const result = new Date(date);
  let added = 0;
  while (added < count) {
    result.setDate(result.getDate() + 1);
    if (result.getDay() !== 0 && result.getDay() !== 6) added++;
  }
  return `${result.getFullYear()}-${String(result.getMonth() + 1).padStart(2, '0')}-${String(result.getDate()).padStart(2, '0')}`;
}

function setConditional(name, expected, container, fields, requiredWhenVisible = true) {
  const sync = () => {
    const visible = form.elements[name]?.value === expected;
    container.hidden = !visible;
    fields.forEach(field => {
      field.disabled = !visible;
      field.required = visible && requiredWhenVisible;
      if (!visible) field.value = '';
    });
  };
  form.addEventListener('change', event => { if (event.target.name === name) sync(); });
  sync();
  return sync;
}

function buildWeeklySchedule() {
  const selected = [...document.querySelectorAll('.weekday-row')].filter(row => $('.weekday-check', row).checked);
  const scheduleMessage = $('#schedule-message');
  if (!selected.length) {
    scheduleMessage.textContent = 'Marque pelo menos um dia da semana.';
    return '';
  }
  const schedule = [];
  for (const row of selected) {
    const start1 = $('.time-start-1', row).value;
    const end1 = $('.time-end-1', row).value;
    const start2 = $('.time-start-2', row).value;
    const end2 = $('.time-end-2', row).value;
    if (!start1 || !end1) {
      scheduleMessage.textContent = `Informe os horários do primeiro período de ${row.dataset.weekday.toLowerCase()}.`;
      return '';
    }
    if ((start2 && !end2) || (!start2 && end2)) {
      scheduleMessage.textContent = `Preencha a entrada e a saída do segundo período de ${row.dataset.weekday.toLowerCase()}.`;
      return '';
    }
    const minutes = value => {
      const [hour, minute] = value.split(':').map(Number);
      return hour * 60 + minute;
    };
    const start1Minutes = minutes(start1);
    const end1Minutes = minutes(end1);
    if (end1Minutes <= start1Minutes) {
      scheduleMessage.textContent = `A saída do primeiro período de ${row.dataset.weekday.toLowerCase()} deve ser posterior à entrada.`;
      return '';
    }
    let duration = end1Minutes - start1Minutes;
    let formatted = `${start1} / ${end1}`;
    if (start2 && end2) {
      const start2Minutes = minutes(start2);
      const end2Minutes = minutes(end2);
      if (end2Minutes <= start2Minutes) {
        scheduleMessage.textContent = `A saída do segundo período de ${row.dataset.weekday.toLowerCase()} deve ser posterior à entrada.`;
        return '';
      }
      if (start2Minutes < end1Minutes) {
        scheduleMessage.textContent = `O segundo período de ${row.dataset.weekday.toLowerCase()} deve começar após o término do primeiro.`;
        return '';
      }
      duration += end2Minutes - start2Minutes;
      formatted += ` e ${start2} / ${end2}`;
    }
    if (duration > 360) {
      scheduleMessage.textContent = `${row.dataset.weekday} ultrapassa o limite de 6 horas diárias.`;
      return '';
    }
    schedule.push(`${row.dataset.weekday}: ${formatted}`);
  }
  scheduleMessage.textContent = '';
  return schedule.join('\n');
}

const digits = value => value.replace(/\D/g, '');

function validateUniqueContacts() {
  for (const suffix of ['email', 'phone']) {
    const seen = new Map();
    for (const role of ['student', 'guardian', 'company', 'supervisor']) {
      const field = form.elements[`${role}_${suffix}`];
      field.setCustomValidity('');
      if (field.disabled) continue;
      const value = suffix === 'email' ? field.value.trim().toLowerCase() : digits(field.value).replace(/^55(?=\d{11}$)/, '');
      if (!value) continue;
      const label = field.closest('label').firstChild.textContent.trim();
      if (seen.has(value)) field.setCustomValidity(`${label}: este contato já foi informado em “${seen.get(value)}”. Informe um contato diferente.`);
      else seen.set(value, label);
    }
  }
}

form.addEventListener('input', validateUniqueContacts);
form.addEventListener('change', validateUniqueContacts);

function formatCpf(value) {
  const number = digits(value).slice(0, 11);
  return number.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
}

function formatCnpj(value) {
  const number = digits(value).slice(0, 14);
  return number.replace(/(\d{2})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1/$2').replace(/(\d{4})(\d{1,2})$/, '$1-$2');
}

function extractCnpj(...values) {
  for (const value of values) {
    const match = String(value || '').match(/(?:\d{2}[.\s]?\d{3}[.\s]?\d{3}\s*\/\s*\d{4}-?\d{2}|\b\d{14}\b)/);
    if (!match) continue;
    const formatted = formatCnpj(match[0]);
    if (digits(formatted).length === 14 && validCnpj(formatted)) return formatted;
  }
  return '';
}

function cleanCompanyName(value) {
  return String(value || '')
    .replace(/^\s*INATIVO\s*[-–—:]?\s*/i, '')
    .replace(/\bCNPJ\s*[:.-]?\s*(?:\d{2}[.\s]?\d{3}[.\s]?\d{3}\s*\/\s*\d{4}-?\d{2}|\d{14})\s*[-–—:]?\s*/i, '')
    .trim();
}

function clearAgreementSelection(clearSearch = false) {
  selectedAgreement = null;
  form.elements.agreement_id.value = '';
  form.elements.company_name.value = '';
  form.elements.company_cnpj.value = '';
  form.elements.company_email.value = '';
  form.elements.company_representative_name.value = '';
  form.elements.company_representative_role.value = '';
  if (clearSearch) form.elements.agreement_search.value = '';
}

function selectAgreementFromSearch() {
  const search = form.elements.agreement_search;
  const agreement = agreementsByLabel.get(search.value.trim());
  if (!agreement) {
    clearAgreementSelection(false);
    search.setCustomValidity(search.value.trim() ? 'Selecione uma opção válida da lista de convênios.' : 'Selecione a unidade concedente conveniada.');
    return;
  }
  selectedAgreement = agreement;
  form.elements.agreement_id.value = agreement.academic_agreement_id;
  form.elements.company_name.value = agreement.companyName;
  form.elements.company_cnpj.value = agreement.cnpj;
  search.setCustomValidity('');
  $('.agreement-picker').classList.remove('is-error');
  $('#agreement-help').textContent = 'Nome e CNPJ preenchidos automaticamente a partir do convênio selecionado.';
  if (agreement.contactRequested) return;
  agreement.contactRequested = true;
  getSupabase().then(client => client.rpc('get_agreement_tce_contact', { p_agreement_id: agreement.academic_agreement_id })).then(({ data, error }) => {
    if (selectedAgreement !== agreement) { agreement.contactRequested = false; return; }
    agreement.contactRequested = false;
    if (error) throw error;
    const contact = data?.[0];
    if (!contact) return;
    for (const [field, value] of [['company_email', contact.company_email], ['company_representative_name', contact.representative_name], ['company_representative_role', contact.representative_role]]) {
      if (!form.elements[field].value.trim()) form.elements[field].value = value || '';
    }
    validateUniqueContacts();
    $('#agreement-help').textContent = 'Dados do convênio preenchidos. Confira o e-mail e o representante; atualize-os se necessário.';
  }).catch(() => {
    agreement.contactRequested = false;
    if (selectedAgreement === agreement) $('#agreement-help').textContent = 'Contatos indisponíveis. Preencha o e-mail e o representante manualmente.';
  });
}

async function loadAgreements() {
  const help = $('#agreement-help');
  const search = form.elements.agreement_search;
  const datalist = $('#agreement-options');
  try {
    search.disabled = true;
    const supabase = await getSupabase();
    const { data, error } = await supabase.from('internship_agreements').select('academic_agreement_id,description,end_date,agreement_number,external_institution').order('external_institution');
    if (error) throw error;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    agreementsByLabel = new Map();
    datalist.replaceChildren();
    for (const item of data || []) {
      const cnpj = extractCnpj(item.description, item.external_institution);
      if (!cnpj) continue;
      const companyName = cleanCompanyName(item.external_institution) || cleanCompanyName(item.description);
      if (!companyName) continue;
      const inactive = item.end_date && new Date(`${item.end_date}T00:00:00`) < today;
      const status = inactive ? ' · Inativo' : ' · Ativo';
      const suffix = item.agreement_number ? ` · Convênio ${item.agreement_number}` : ` · ID ${item.academic_agreement_id}`;
      const label = `${companyName} · ${cnpj}${suffix}${status}`;
      const agreement = { ...item, companyName, cnpj, label };
      agreementsByLabel.set(label, agreement);
      const option = document.createElement('option');
      option.value = label;
      datalist.append(option);
    }
    if (!agreementsByLabel.size) throw new Error('Nenhum convênio com CNPJ cadastrado foi localizado.');
    search.disabled = form.elements.request_type.value !== 'externo';
    help.textContent = `${agreementsByLabel.size} convênio${agreementsByLabel.size === 1 ? '' : 's'} disponível${agreementsByLabel.size === 1 ? '' : 'is'}, incluindo ativos e inativos. Digite parte do nome ou do CNPJ e selecione uma opção.`;
    $('#agreement-missing-notice').hidden = false;
  } catch (error) {
    agreementsByLabel.clear();
    clearAgreementSelection(true);
    search.disabled = true;
    $('.agreement-picker').classList.add('is-error');
    help.textContent = 'A lista de convênios não pôde ser carregada. Atualize a página ou entre em contato com a COERI.';
    $('#agreement-missing-notice').hidden = false;
  }
}

function formatPhone(value) {
  const number = digits(value).slice(0, 11);
  if (number.length <= 2) return number ? `(${number}` : '';
  if (number.length <= 7) return `(${number.slice(0, 2)}) ${number.slice(2)}`;
  return `(${number.slice(0, 2)}) ${number.slice(2, 7)}-${number.slice(7)}`;
}

function validCpf(value) {
  const number = digits(value);
  if (number.length !== 11 || /^(\d)\1+$/.test(number)) return false;
  const check = size => {
    let sum = 0;
    for (let index = 0; index < size; index++) sum += Number(number[index]) * (size + 1 - index);
    const remainder = (sum * 10) % 11;
    return Number(number[size]) === (remainder === 10 ? 0 : remainder);
  };
  return check(9) && check(10);
}

function validCnpj(value) {
  const number = digits(value);
  if (number.length !== 14 || /^(\d)\1+$/.test(number)) return false;
  const calculate = base => {
    let weight = base.length - 7;
    const sum = [...base].reduce((total, digit) => {
      const result = total + Number(digit) * weight--;
      if (weight < 2) weight = 9;
      return result;
    }, 0);
    const remainder = sum % 11;
    return remainder < 2 ? 0 : 11 - remainder;
  };
  const first = calculate(number.slice(0, 12));
  const second = calculate(number.slice(0, 12) + first);
  return number.endsWith(`${first}${second}`);
}

function validateDocuments() {
  const cpfFields = [...form.querySelectorAll('.mask-cpf')].filter(field => !field.disabled && field.required);
  for (const field of cpfFields) {
    field.setCustomValidity(validCpf(field.value) ? '' : 'Informe um CPF válido.');
    if (!field.checkValidity()) { field.reportValidity(); field.focus(); return false; }
  }
  const cnpj = form.querySelector('.mask-cnpj');
  if (!cnpj.disabled) {
    cnpj.setCustomValidity(validCnpj(cnpj.value) ? '' : 'Informe um CNPJ válido.');
    if (!cnpj.checkValidity()) { cnpj.reportValidity(); cnpj.focus(); return false; }
  }
  return true;
}

async function initializeForm() {
  if ((!config.turnstileSiteKey && !previewMode && !coordinationMode) || !config.url || !config.anonKey) return;
  $('#legacy-forms').hidden = true;
  if (!coordinationMode && !previewMode && !await gateStudentForm(form, form.elements.student_email, getSupabase, '/formulario-tce.html')) return;
  $('#student-form-notices').hidden = false;
  form.hidden = false;
  if (coordinationMode) {
    const supabase = await getSupabase();
    const { data } = await supabase.auth.getSession();
    const notice = document.createElement('div');
    notice.className = 'callout green coordination-mode-notice';
    const title = document.createElement('strong');
    const copy = document.createElement('p');
    if (!data.session) {
      title.textContent = 'Sessão da coordenação não encontrada';
      copy.textContent = 'Volte ao painel, entre novamente e use o atalho “Solicitar TCE para estudante”.';
      form.querySelector('[type="submit"]').disabled = true;
    } else {
      title.textContent = 'Solicitação realizada pela coordenação';
      copy.textContent = `Conta responsável: ${data.session.user.email}. O envio será registrado sem CAPTCHA e seguirá para a caixa da COERI.`;
    }
    notice.append(title, copy);
    form.prepend(notice);
    $('#turnstile-widget').hidden = true;
    $('#tce-captcha-hint').hidden = true;
  }
  if (previewMode) {
    const notice = document.createElement('div');
    notice.className = 'callout orange preview-notice';
    const title = document.createElement('strong');
    const copy = document.createElement('p');
    title.textContent = 'Modo de visualização';
    copy.textContent = 'Confira todos os campos abaixo. O envio ficará disponível depois da ativação do CAPTCHA no Supabase.';
    notice.append(title, copy);
    form.prepend(notice);
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    submit.textContent = 'Envio disponível após a ativação';
  }
  const params = new URLSearchParams(location.search);
  if (params.get('tipo') === 'interno') form.elements.request_type.value = 'interno';
  form.elements.start_date.min = addBusinessDays(new Date(), 5);

  const guardianFields = $('#guardian-fields');
  syncCompanyFields = setConditional('request_type', 'externo', $('#company-fields'), [...$('#company-fields').querySelectorAll('input')]);
  const optionalRepresentative = () => {
    form.elements.company_representative_name.required = false;
    form.elements.company_representative_role.required = false;
  };
  optionalRepresentative();
  form.elements.request_type.addEventListener('change', optionalRepresentative);
  const syncAgreementNotice = () => { $('#agreement-missing-notice').hidden = form.elements.request_type.value !== 'externo'; };
  form.elements.request_type.addEventListener('change', () => {
    clearAgreementSelection(true);
    syncAgreementNotice();
    if (form.elements.request_type.value === 'externo' && agreementsByLabel.size) form.elements.agreement_search.disabled = false;
  });
  form.elements.agreement_search.addEventListener('input', () => {
    clearAgreementSelection(false);
    form.elements.agreement_search.setCustomValidity('');
    $('#agreement-help').textContent = 'Selecione uma opção da lista para preencher nome e CNPJ.';
  });
  form.elements.agreement_search.addEventListener('change', selectAgreementFromSearch);
  form.elements.agreement_search.addEventListener('blur', () => {
    if (form.elements.request_type.value === 'externo') selectAgreementFromSearch();
  });
  syncAgreementNotice();
  loadAgreements();
  syncGuardianFields = setConditional('is_minor', 'true', guardianFields, [...guardianFields.querySelectorAll('input')]);
  syncScholarshipField = setConditional('is_paid', 'true', $('#scholarship-fields'), [form.elements.scholarship_payment_basis, form.elements.scholarship_amount]);
  syncOtherBenefitsField = setConditional('is_paid', 'true', $('#other-benefits-field'), [form.elements.other_benefits], false);
  const syncScholarshipHelp = () => {
    const basis = form.elements.scholarship_payment_basis.value;
    $('#scholarship-amount-help').textContent = basis === 'hora'
      ? 'Informe quanto a empresa paga por hora trabalhada.'
      : basis === 'mensal'
        ? 'Informe o valor mensal da bolsa.'
        : 'Informe o valor conforme a forma de pagamento selecionada.';
  };
  form.elements.scholarship_payment_basis.addEventListener('change', syncScholarshipHelp);
  syncScholarshipHelp();
  syncInsuranceCompanyFields = setConditional('insurance_provider', 'Empresa concedente', $('#insurance-company-fields'), [form.elements.insurance_company_name, form.elements.insurance_policy_number, form.elements.insurance_coverage_amount]);
  form.addEventListener('change', event => {
    if (event.target.name !== 'requires_epi') return;
    const needsEpi = event.target.value === 'true';
    form.elements.epi_types.required = needsEpi;
    if (!needsEpi) form.elements.epi_types.value = '';
  });
  form.elements.activity_plan.addEventListener('input', () => {
    $('#activity-count').textContent = `${form.elements.activity_plan.value.length}/50 caracteres mínimos`;
  });
  form.querySelectorAll('.mask-cpf').forEach(field => field.addEventListener('input', () => { field.value = formatCpf(field.value); field.setCustomValidity(''); }));
  form.querySelectorAll('.mask-cnpj').forEach(field => field.addEventListener('input', () => { field.value = formatCnpj(field.value); field.setCustomValidity(''); }));
  form.querySelectorAll('.mask-phone').forEach(field => field.addEventListener('input', () => { field.value = formatPhone(field.value); }));
  document.querySelectorAll('.weekday-check').forEach(check => check.addEventListener('change', () => {
    const row = check.closest('.weekday-row');
    const timeFields = [...row.querySelectorAll('input[type="time"]')];
    timeFields.forEach(field => {
      field.disabled = !check.checked;
      field.required = check.checked && (field.classList.contains('time-start-1') || field.classList.contains('time-end-1'));
      if (!check.checked) field.value = '';
    });
    $('#schedule-message').textContent = '';
  }));

  if (coordinationMode) return;
  let captchaAttempts = 0;
  const waitForTurnstile = setInterval(() => {
    captchaAttempts++;
    if (captchaAttempts > 150) {
      clearInterval(waitForTurnstile);
      $('#tce-form-message').textContent = 'O módulo de segurança não carregou. Atualize a página, desative bloqueadores para este site e tente novamente.';
      return;
    }
    if (!window.turnstile) return;
    clearInterval(waitForTurnstile);
    widgetId = window.turnstile.render('#turnstile-widget', {
      sitekey: config.turnstileSiteKey || '1x00000000000000000000AA',
      size: 'flexible',
      theme: 'light',
      callback: token => {
        captchaToken = token;
        captchaAvailable = true;
        const formMessage = $('#tce-form-message');
        if (!formMessage.classList.contains('success')) formMessage.textContent = '';
      },
      'expired-callback': () => { captchaToken = ''; captchaAvailable = false; },
      'error-callback': () => {
        captchaToken = '';
        captchaAvailable = false;
        const formMessage = $('#tce-form-message');
        if (!formMessage.classList.contains('success')) {
          formMessage.textContent = 'Não foi possível ativar a verificação de segurança. Atualize a página e tente novamente.';
        }
      }
    });
  }, 100);
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const message = $('#tce-form-message');
  validateUniqueContacts();
  if (!form.reportValidity()) return;
  const email = form.elements.student_email.value.trim().toLowerCase();
  if (form.elements.request_type.value === 'externo') {
    selectAgreementFromSearch();
    if (!selectedAgreement) {
      $('.agreement-picker').classList.add('is-error');
      $('#agreement-help').textContent = 'Selecione uma unidade concedente válida na lista de convênios.';
      form.elements.agreement_search.reportValidity();
      form.elements.agreement_search.focus();
      return;
    }
  }
  if (!validateDocuments()) return;
  if (!/^[^@\s]+@(?:estudante\.)?ifms\.edu\.br$/.test(email)) {
    message.textContent = 'Use seu e-mail institucional @estudante.ifms.edu.br ou @ifms.edu.br.';
    form.elements.student_email.focus();
    return;
  }
  if (form.elements.start_date.value < form.elements.start_date.min) {
    message.textContent = 'A data de início deve respeitar pelo menos 5 dias úteis de antecedência.';
    form.elements.start_date.focus();
    return;
  }
  const weeklySchedule = buildWeeklySchedule();
  if (!weeklySchedule) {
    $('.weekly-schedule').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  form.elements.weekly_schedule.value = weeklySchedule;
  if (!coordinationMode && (!captchaToken || !captchaAvailable)) { message.textContent = 'Aguarde a confirmação verde do CAPTCHA antes de enviar.'; return; }

  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  message.classList.remove('success');
  message.textContent = 'Enviando sua solicitação com segurança…';
  const values = Object.fromEntries(new FormData(form).entries());
  const payload = {
    ...values,
    student_name: values.student_name.trim().toLocaleUpperCase('pt-BR'),
    weekly_schedule: weeklySchedule,
    student_email: email,
    is_minor: values.is_minor === 'true',
    is_paid: values.is_paid === 'true',
    requires_epi: values.requires_epi === 'true',
    scholarship_payment_basis: values.is_paid === 'true' ? values.scholarship_payment_basis : null,
    scholarship_amount: values.scholarship_amount || null,
    other_benefits: values.other_benefits?.trim() || null,
    privacy_consent: Boolean(values.privacy_consent),
    acknowledgment_start: Boolean(values.acknowledgment_start),
    acknowledgment_reports: Boolean(values.acknowledgment_reports),
    acknowledgment_changes: Boolean(values.acknowledgment_changes),
    submission_origin: coordinationMode ? 'coordenacao' : 'estudante'
  };

  try {
    $('#tce-form-progress').hidden = false;
    const supabase = await getSupabase();
    const protocolBytes = crypto.getRandomValues(new Uint8Array(8));
    const protocolCode = [...protocolBytes].map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase();
    const requestedProtocol = `TCE-${protocolCode.match(/.{4}/g).join('-')}`;
    const { data, error } = await supabase.functions.invoke('submit-tce', {
      body: { token: captchaToken, protocol: requestedProtocol, payload }
    });
    if (error) {
      let serverMessage = data?.error || '';
      try {
        const details = await error.context?.json();
        serverMessage = details?.error || serverMessage;
      } catch {}
      if (serverMessage) throw new Error(serverMessage);
      const technicalMessage = String(error.message || '');
      if (/non-2xx|edge function|fetch/i.test(technicalMessage)) {
        throw new Error('Não foi possível validar a verificação de segurança. Atualize a página, confirme novamente o CAPTCHA e reenvie. Se o problema continuar, escreva para coeri.tl@ifms.edu.br.');
      }
      throw new Error(data?.error || technicalMessage || 'Não foi possível enviar a solicitação.');
    }
    let responseData = data;
    if (typeof responseData === 'string') {
      try { responseData = JSON.parse(responseData); } catch { responseData = {}; }
    }
    const protocol = responseData?.protocol || responseData?.data?.protocol || responseData?.public_protocol || requestedProtocol;
    if (!protocol) {
      throw new Error('A solicitação foi recebida, mas o protocolo não foi retornado. Entre em contato com a COERI antes de reenviar o formulário.');
    }
    form.reset();
    syncCompanyFields();
    form.elements.company_representative_name.required = false;
    form.elements.company_representative_role.required = false;
    clearAgreementSelection(true);
    syncGuardianFields();
    syncScholarshipField();
    syncOtherBenefitsField();
    syncInsuranceCompanyFields();
    document.querySelectorAll('.weekday-row input[type="time"]').forEach(field => { field.disabled = true; field.required = false; });
    form.elements.start_date.min = addBusinessDays(new Date(), 5);
    message.classList.add('success');
    const confirmationTitle = document.createElement('strong');
    confirmationTitle.textContent = 'Solicitação enviada à COERI.';
    const protocolLine = document.createElement('strong');
    protocolLine.className = 'protocol-number';
    protocolLine.textContent = `PROTOCOLO: ${protocol}`;
    const saveInstruction = document.createElement('strong');
    saveInstruction.textContent = 'Salve este número ou tire uma captura de tela. Ele será necessário para acompanhar sua solicitação.';
    const consultationInstruction = document.createElement('span');
    consultationInstruction.textContent = 'Para consultar posteriormente, acesse “Consultar protocolo” e informe o número acima.';
    const consultationLink = document.createElement('a');
    consultationLink.href = 'consultar-protocolo';
    consultationLink.textContent = 'Consultar protocolo';
    message.replaceChildren(confirmationTitle, protocolLine, saveInstruction, consultationInstruction, consultationLink);
    if (!coordinationMode) window.turnstile?.reset(widgetId);
    captchaToken = '';
    captchaAvailable = false;
    message.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (error) {
    message.textContent = error.message || 'Não foi possível enviar. Tente novamente.';
    if (!coordinationMode) window.turnstile?.reset(widgetId);
    captchaToken = '';
    captchaAvailable = false;
  } finally {
    $('#tce-form-progress').hidden = true;
    submit.disabled = false;
  }
});

initializeForm();
