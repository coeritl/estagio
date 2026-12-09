const $ = selector => document.querySelector(selector);
const labels = { em_analise: 'Aguardando análise', correcao_solicitada: 'Correção solicitada', aprovado: 'Aprovado' };
const dateLabel = date => date ? date.split('-').reverse().join('/') : '';
const cpfLabel = cpf => String(cpf || '').replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');

function field(parent, label, tag) {
  const wrapper = document.createElement('label');
  const control = document.createElement(tag);
  wrapper.append(label, control);
  parent.append(wrapper);
  return control;
}

function action(text) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'admin-button ghost';
  button.textContent = text;
  return button;
}

export async function renderExternalTerms(client, internships, agreements, refresh) {
  const list = $('#external-admin-list');
  const message = $('#external-admin-message');
  const { data, error } = await client.from('external_internship_requests').select('*')
    .order('created_at', { ascending: false }).limit(200);
  if (error) {
    message.textContent = 'Não foi possível carregar os pedidos de registro.';
    return;
  }
  const pendingCount = data.filter(request => request.status === 'em_analise').length;
  $('#external-term-count').textContent = pendingCount;
  $('#external-term-count').dataset.hasItems = String(pendingCount > 0);
  if (!data.length) {
    list.textContent = 'Nenhum pedido de registro recebido.';
    return;
  }
  list.replaceChildren(...data.map(request => {
    const card = document.createElement('section');
    card.className = 'admin-panel external-term-card';
    const heading = document.createElement('header');
    heading.className = 'external-term-heading';
    const title = document.createElement('h3');
    title.textContent = request.student_name;
    const status = document.createElement('span');
    status.className = 'external-term-status';
    status.dataset.status = request.status;
    status.textContent = labels[request.status] || request.status;
    heading.append(title, status);
    const protocol = document.createElement('p');
    protocol.className = 'external-term-protocol';
    protocol.textContent = `Protocolo ${request.protocol}`;
    const details = document.createElement('dl');
    details.className = 'external-term-details';
    for (const [label, value] of [
      ['CPF', cpfLabel(request.student_cpf)], ['E-mail', request.student_email], ['Curso', request.course],
      ['Empresa', request.company_name], ['Agência', request.agency_name],
      ['Número do termo', request.term_number], ['Orientador', request.advisor_name],
      ['Supervisor', request.supervisor_name], ['E-mail do supervisor', request.supervisor_email],
      ['Formação ou experiência do supervisor', request.supervisor_qualification],
      ['Modalidade', request.internship_type], ['Início', dateLabel(request.start_date)],
      ['Término', dateLabel(request.end_date)], ['Carga horária', request.total_hours ? `${request.total_hours} h` : ''],
      ['Orientações para correção', request.review_note]
    ]) {
      if (!value) continue;
      const term = document.createElement('dt');
      term.textContent = label;
      const description = document.createElement('dd');
      description.textContent = value;
      const group = document.createElement('div');
      if (label === 'Formação ou experiência do supervisor') group.classList.add('external-term-wide');
      if (label === 'Orientações para correção') group.classList.add('external-term-wide', 'external-term-correction');
      group.append(term, description);
      details.append(group);
    }
    const download = action('Baixar termo assinado');
    download.addEventListener('click', async () => {
      const { data, error } = await client.storage.from('external-internship-terms').download(request.pdf_path);
      if (error) { message.textContent = 'Não foi possível baixar o termo.'; return; }
      const url = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${request.protocol}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    card.append(heading, protocol, details, download);
    if (request.status !== 'em_analise') return card;

    const fields = document.createElement('div');
    fields.className = 'admin-form-grid';
    const existing = field(fields, 'Vincular a um estágio ativo', 'select');
    const matches = internships.filter(record => record.status === 'em_andamento' &&
      String(record.student_cpf || '').replace(/\D/g, '') === request.student_cpf);
    existing.add(new Option(matches.length ? 'Selecione o estágio correspondente' : 'Criar acompanhamento', ''));
    matches.forEach(record => existing.add(new Option(`${record.internship_number || 'Sem número'} · ${record.company_name} · ${record.start_date || 'Sem data'}`, record.id)));
    const agreement = field(fields, 'Convênio vinculado', 'select');
    agreement.add(new Option('Sem convênio vinculado', ''));
    agreements.filter(item => !item.deleted_at).forEach(item => agreement.add(new Option(
      `${item.external_institution} · ${item.agreement_number || item.academic_agreement_id}`, item.academic_agreement_id
    )));
    const partial = field(fields, 'Prazo do relatório parcial (opcional)', 'input');
    const final = field(fields, 'Prazo do relatório final', 'input');
    partial.type = final.type = 'date';
    final.value = request.end_date;
    existing.addEventListener('change', () => {
      const record = matches.find(item => item.id === existing.value);
      partial.value = record?.partial_report_date || '';
      final.value = record?.final_report_date || record?.expected_end_date || request.end_date;
    });
    const note = field(fields, 'Orientações para correção', 'textarea');
    note.maxLength = 2000;
    const approve = action('Aprovar e liberar relatórios');
    approve.className = 'admin-button primary';
    const correction = action('Solicitar correção');
    const controls = document.createElement('div');
    controls.className = 'card-actions';
    controls.append(approve, correction);
    const reviewPanel = document.createElement('div');
    reviewPanel.className = 'external-term-review';
    const reviewTitle = document.createElement('h4');
    reviewTitle.textContent = 'Análise da COERI';
    reviewPanel.append(reviewTitle, fields, controls);
    card.append(reviewPanel);
    async function review(correctionRequested) {
      if (correctionRequested && note.value.trim().length < 5) {
        message.textContent = 'Escreva o que o estudante precisa corrigir.';
        note.focus();
        return;
      }
      if (!correctionRequested && matches.length && !existing.value) {
        message.textContent = 'Selecione o estágio ativo correspondente.';
        return;
      }
      if (!correctionRequested && !confirm('Aprovar este termo e liberar o envio de relatórios?')) return;
      approve.disabled = correction.disabled = true;
      const { data: notificationId, error } = await client.rpc('review_external_internship', {
        p_id: request.id, p_note: correctionRequested ? note.value.trim() : null,
        p_existing: existing.value || null, p_agreement: agreement.value || null,
        p_partial: partial.value || null, p_final: final.value || null
      });
      if (error) {
        message.textContent = error.message;
        approve.disabled = correction.disabled = false;
        return;
      }
      message.textContent = correctionRequested ? 'Correção registrada.' : 'Estágio aprovado e relatórios liberados.';
      const delivery = await client.functions.invoke('manage-email-notification', {
        body: { action: 'retry', notification_id: notificationId }
      });
      message.textContent += delivery.data?.sent
        ? ' Estudante notificado por e-mail.'
        : ' Confira o envio do e-mail na Central de notificações.';
      await refresh();
    }
    approve.addEventListener('click', () => review(false));
    correction.addEventListener('click', () => review(true));
    return card;
  }));
}
