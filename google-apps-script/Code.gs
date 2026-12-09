/**
 * COERI — notificações automáticas do acompanhamento de estágios.
 * Publique como aplicativo da web, executando como a conta da COERI.
 * Em Configurações do projeto > Propriedades do script, crie WEBHOOK_SECRET.
 */
function doPost(e) {
  try {
    var input = JSON.parse(e.postData.contents || '{}');
    var expected = PropertiesService.getScriptProperties().getProperty('WEBHOOK_SECRET');
    if (!expected || input.secret !== expected) return output_({ success: false, error: 'Não autorizado.' });
    if (input.action === 'capabilities') return output_({ success: true, types: ['convenio_renovacao', 'termo_externo_revisado', 'termo_externo_recebido'], actions: ['archive_internship_report'] });
    if (input.action === 'archive_internship_report') return output_(archiveInternshipReport_(input));
    if (!input.notificationId || !input.to || !input.type) return output_({ success: false, error: 'Dados incompletos.' });

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var properties = PropertiesService.getScriptProperties();
      var key = 'SENT_' + input.notificationId;
      var previous = properties.getProperty(key);
      var inboxAlert = notifyCoeriInbox_(input, properties, Boolean(previous));
      if (previous) return output_({ success: true, duplicate: true, sentAt: previous, inboxAlert: inboxAlert });

      var model = emailModel_(input.type, input.studentName || 'estudante', input.data || {});
      model.html = sanitizeEmailHtml_(model.html);
      var mailOptions = {
        htmlBody: model.html,
        name: 'COERI · IFMS Campus Três Lagoas',
        replyTo: 'coeri.tl@ifms.edu.br'
      };
      if (input.data && Array.isArray(input.data.ccEmails) && input.data.ccEmails.length) {
        mailOptions.cc = input.data.ccEmails.join(',');
      }
      GmailApp.sendEmail(input.to, input.subject || model.subject, model.plainText, mailOptions);
      var sentAt = new Date().toISOString();
      properties.setProperty(key, sentAt);
      return output_({ success: true, sentAt: sentAt, inboxAlert: inboxAlert });
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    return output_({ success: false, error: String(error && error.message || error) });
  }
}

function notifyCoeriInbox_(input, properties, receiptAlreadySent) {
  var titles = {
    tce_recebido: 'Nova solicitação de TCE',
    relatorios_recebidos: 'Nova entrega de relatórios',
    termo_externo_recebido: 'Novo pedido de registro com termo externo'
  };
  var title = titles[input.type];
  if (typeof title !== 'string') return null;
  var key = 'INBOX_ALERT_' + input.notificationId;
  var status = properties.getProperty(key);
  if (status === 'sent') return 'sent';
  if (receiptAlreadySent && status !== 'pending') return null;
  var url = 'https://coeri.tl.ifms.edu.br/admin.html';
  var model = {
    title: title,
    intro: 'Há um novo item aguardando análise na Caixa de entrada da COERI.',
    details: [],
    steps: [],
    link: [url, 'Abrir painel da COERI'],
    tone: 'success'
  };
  try {
    properties.setProperty(key, 'pending');
    GmailApp.sendEmail('coeri.tl@ifms.edu.br', title + ' · Caixa de entrada',
      model.intro + '\n\nAbra a Caixa de entrada: ' + url,
      { htmlBody: renderEmail_(model, ''), name: 'Portal da COERI' });
    properties.setProperty(key, 'sent');
    return 'sent';
  } catch (error) {
    console.error('Falha ao notificar a Caixa de entrada da COERI', input.notificationId, String(error));
    return 'failed';
  }
}

function archiveInternshipReport_(input) {
  var rootFolderId = String(input.rootFolderId || '11oRAHUOpZa21JU71WW1PzRwXJdFhF4_J');
  var courseName = sanitizeDriveName_(input.courseName);
  var fileName = sanitizeDriveName_(input.fileName);
  var downloadUrl = String(input.downloadUrl || '');
  var expectedSize = Number(input.fileSize || 0);
  if (!courseName || !fileName || !/^https:\/\//i.test(downloadUrl) || expectedSize < 1) {
    throw new Error('Dados incompletos para arquivamento.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var root = DriveApp.getFolderById(rootFolderId);
    var folders = root.getFoldersByName(courseName);
    var courseFolder = folders.hasNext() ? folders.next() : root.createFolder(courseName);
    var destination = input.archiveKey ? studentArchiveFolder_(rootFolderId, courseFolder, input) : courseFolder;
    var existing = destination.getFilesByName(fileName);
    if (existing.hasNext()) return verifiedDriveFile_(existing.next(), expectedSize, true);

    var response = UrlFetchApp.fetch(downloadUrl, { muteHttpExceptions: true, followRedirects: true });
    if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
      throw new Error('Supabase respondeu com HTTP ' + response.getResponseCode() + '.');
    }
    var blob = response.getBlob().setName(fileName).setContentType('application/pdf');
    if (blob.getBytes().length !== expectedSize) throw new Error('Tamanho recebido do Supabase não confere.');
    return saveArchiveBlob_(destination, blob, expectedSize);
  } finally {
    lock.releaseLock();
  }
}

function studentArchiveFolder_(rootFolderId, courseFolder, input) {
  var archiveKey = String(input.archiveKey);
  var name = sanitizeDriveName_(input.studentName);
  if (!name || !/^[a-zA-Z0-9-]{1,80}$/.test(archiveKey)) throw new Error('Identificação do estágio inválida.');
  var properties = PropertiesService.getScriptProperties();
  var key = 'REPORT_FOLDER_' + rootFolderId + '_' + archiveKey;
  var folderId = properties.getProperty(key);
  if (folderId) {
    var saved = DriveApp.getFolderById(folderId);
    if (saved.isTrashed()) throw new Error('A pasta do estudante está na lixeira.');
    return saved;
  }
  var marker = 'COERI: ' + archiveKey;
  var candidates = courseFolder.getFoldersByName(name);
  while (candidates.hasNext()) {
    var candidate = candidates.next();
    if (candidate.getDescription() === marker) {
      properties.setProperty(key, candidate.getId());
      return candidate;
    }
    name = sanitizeDriveName_(input.studentName).slice(0, 95) + ' - ' + archiveKey;
  }
  var folder = courseFolder.createFolder(name);
  folder.setDescription(marker);
  properties.setProperty(key, folder.getId());
  return folder;
}

function saveArchiveBlob_(folder, blob, expectedSize) {
  var file = folder.createFile(blob);
  try {
    return verifiedDriveFile_(DriveApp.getFileById(file.getId()), expectedSize, false);
  } catch (error) {
    file.setTrashed(true);
    throw error;
  }
}

/** Teste manual obrigatório antes de ativar REPORT_DRIVE_ARCHIVE_ENABLED. */
function testArchiveInternshipReport() {
  var root = DriveApp.getFolderById('11oRAHUOpZa21JU71WW1PzRwXJdFhF4_J');
  var courseName = 'Análise e Desenvolvimento de Sistemas';
  var folders = root.getFoldersByName(courseName);
  var courseFolder = folders.hasNext() ? folders.next() : root.createFolder(courseName);
  var stamp = Utilities.formatDate(new Date(), 'America/Cuiaba', 'yyyyMMdd-HHmmss');
  var fileName = 'TESTE - Relatório fictício - ' + stamp + '.pdf';
  var content = '%PDF-1.4\n% Arquivo ficticio para validar o arquivamento COERI\n%%EOF\n';
  var blob = Utilities.newBlob(content, 'application/pdf', fileName);
  var result = saveArchiveBlob_(courseFolder, blob, blob.getBytes().length);
  console.log(JSON.stringify(result));
  return result;
}

/** Diagnóstico temporário: informa a identidade efetiva e testa o acesso à pasta raiz. */
function diagnoseReportArchiveAccess() {
  var folderId = '11oRAHUOpZa21JU71WW1PzRwXJdFhF4_J';
  var result = {
    effectiveUser: Session.getEffectiveUser().getEmail(),
    activeUser: Session.getActiveUser().getEmail(),
    folderId: folderId
  };
  try {
    var folder = DriveApp.getFolderById(folderId);
    result.folderName = folder.getName();
    result.folderUrl = folder.getUrl();
    result.access = true;
  } catch (error) {
    result.access = false;
    result.error = String(error && error.message || error);
  }
  console.log(JSON.stringify(result));
  return result;
}

function pingReportArchiveScript() {
  return {
    success: true,
    effectiveUser: Session.getEffectiveUser().getEmail(),
    activeUser: Session.getActiveUser().getEmail()
  };
}

function verifiedDriveFile_(file, expectedSize, duplicate) {
  if (file.getMimeType() !== MimeType.PDF) throw new Error('O arquivo gravado no Drive não é PDF.');
  if (file.getSize() !== expectedSize) throw new Error('O tamanho do arquivo gravado no Drive não confere.');
  return {
    success: true,
    duplicate: duplicate,
    fileId: file.getId(),
    fileUrl: file.getUrl(),
    mimeType: file.getMimeType(),
    fileSize: file.getSize(),
    fileName: file.getName()
  };
}

function sanitizeDriveName_(value) {
  return String(value || '').replace(/[\\\/:*?\"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 180);
}

/** Executada diariamente por um acionador baseado em tempo. */
function checkEndingInternships() {
  var properties = PropertiesService.getScriptProperties();
  var url = properties.getProperty('SUPABASE_DUE_CHECK_URL');
  var secret = properties.getProperty('WEBHOOK_SECRET');
  if (!url || !secret) throw new Error('Configuração da verificação diária incompleta.');
  var response = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ secret: secret })
  });
  var result = JSON.parse(response.getContentText() || '{}');
  if (response.getResponseCode() >= 300 || !result.success) throw new Error(result.error || 'Falha na verificação diária.');
  return result;
}

/** Execute uma vez para criar ou substituir o acionador diário das 8h. */
function installDailyEndingTrigger() {
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === 'checkEndingInternships') ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger('checkEndingInternships')
    .timeBased().atHour(8).everyDays(1).inTimezone('America/Cuiaba').create();
}

function emailModel_(type, studentName, data) {
  var base = 'https://coeri.tl.ifms.edu.br/';
  var first = String(studentName || 'estudante').trim().split(/\s+/)[0];
  var model = { intro: '', details: [], steps: [], tone: 'success' };
  var protocol = data.protocol ? 'Protocolo: ' + data.protocol : '';
  var reportLink = [base + 'relatorios', 'Acessar relatórios'];
  var protocolLink = [base + 'consultar-protocolo', 'Consultar protocolo'];
  var correction = data.correctionNote;
  switch (type) {
    case 'tce_recebido':
      model.title = 'Solicitação de TCE recebida';
      model.intro = 'A COERI recebeu sua solicitação de Termo de Compromisso de Estágio.';
      model.details = [protocol];
      model.steps = ['Acompanhe a solicitação pelo protocolo.', 'Aguarde o link do Autentique nos contatos informados. Confira também o spam.'];
      model.warning = 'Inicie o estágio somente após todas as partes assinarem o TCE.';
      model.link = protocolLink;
      break;
    case 'tce_gerado':
      model.title = 'Seu TCE foi gerado';
      model.intro = 'O documento foi encaminhado para assinatura eletrônica pelo Autentique.';
      model.details = [protocol, data.deliveryNotice || 'Os links individuais serão encaminhados aos contatos informados no TCE.'];
      model.steps = ['Cada signatário deve conferir o canal informado e assinar o documento. Se necessário, verifique a pasta de spam.'];
      model.warning = 'Aguarde todas as assinaturas antes de iniciar o estágio.';
      model.link = /^https:\/\//i.test(String(data.documentUrl || '')) ? [data.documentUrl, 'Abrir documento'] : protocolLink;
      break;
    case 'tce_correcao':
      model.title = 'Sua solicitação de TCE precisa de correção';
      model.tone = 'attention';
      model.details = [protocol, correction];
      model.steps = ['Responda a este e-mail com os dados corrigidos ou siga a orientação da COERI.', 'Acompanhe o protocolo após encaminhar a correção.'];
      model.link = protocolLink;
      break;
    case 'relatorios_recebidos':
      model.title = 'Documentos de estágio recebidos';
      model.intro = 'A COERI vai conferir o preenchimento e as assinaturas dos documentos.';
      model.details = Array.isArray(data.documentTypes) && data.documentTypes.length
        ? ['Documentos recebidos:'].concat(data.documentTypes) : [];
      model.steps = ['Acompanhe seu e-mail institucional para receber a confirmação ou um pedido de ajuste.', 'Aguarde as orientações da COERI antes de reenviar.'];
      model.link = reportLink;
      break;
    case 'relatorio_correcao':
      model.title = 'Documento precisa de correção';
      model.tone = 'attention';
      model.details = [data.reportType, correction];
      model.steps = ['Ajuste o documento e confira os campos e as assinaturas.', 'Salve o PDF corrigido e reenvie pelo portal para nova conferência.'];
      model.link = [base + 'enviar-relatorios.html', 'Reenviar documento'];
      break;
    case 'relatorio_parcial':
      model.title = 'Prazo do relatório parcial atingido';
      model.tone = 'attention';
      model.details = [data.partialReportDateFormatted || data.partialReportDate
        ? 'Data prevista: ' + (data.partialReportDateFormatted || data.partialReportDate) : ''];
      model.steps = ['Baixe o modelo, preencha e providencie as assinaturas.', 'Envie o PDF pelo portal e acompanhe seu e-mail institucional.'];
      model.link = reportLink;
      break;
    case 'previsao_termino':
      model.title = 'Previsão de término do estágio atingida';
      model.tone = 'attention';
      model.details = [data.expectedEndDateFormatted || data.expectedEndDate
        ? 'Data prevista: ' + (data.expectedEndDateFormatted || data.expectedEndDate) : ''];
      model.steps = ['Se o estágio terminou, envie o relatório final e a avaliação do supervisor, preenchidos e assinados.', 'Se o estágio continuar, responda a este e-mail para a COERI orientar a prorrogação.'];
      model.link = reportLink;
      break;
    case 'estagio_concluido':
      model.title = 'Estágio registrado e finalizado';
      model.intro = 'A COERI concluiu o encerramento do seu estágio no sistema. Guarde uma cópia dos documentos assinados.';
      break;
    case 'termo_externo_recebido':
      model.title = 'Pedido de registro de estágio recebido';
      model.intro = 'A COERI recebeu seu termo externo. O pedido aguarda análise.';
      model.details = [protocol];
      model.steps = ['Acompanhe o pedido com sua conta institucional. A COERI avisará quando a análise for concluída ou se precisar de ajustes.'];
      model.link = [base + 'registrar-estagio-externo.html', 'Acompanhar pedido'];
      break;
    case 'termo_externo_revisado':
      model.title = correction ? 'O registro do estágio precisa de correção' : 'Seu estágio foi registrado';
      model.tone = correction ? 'attention' : 'success';
      model.intro = correction ? 'A COERI analisou o termo externo e solicitou um ajuste.' : 'A COERI aprovou seu termo externo. O estágio já está em acompanhamento.';
      model.details = [protocol, correction];
      model.steps = correction ? ['Abra o pedido, corrija os dados e reenvie o termo pelo mesmo protocolo.'] : [];
      model.link = correction ? [base + 'registrar-estagio-externo.html', 'Corrigir pedido'] : reportLink;
      break;
    case 'atraso_longo':
      model.title = 'Documentação final em atraso';
      model.subject = 'URGENTE: estágio em atraso há ' + Number(data.overdueDays || 0) + ' dias — regularização necessária';
      model.tone = 'danger';
      model.intro = 'A previsão de término foi atingida há ' + Number(data.overdueDays || 0) + ' dias. A coordenação do curso recebeu cópia deste aviso.';
      model.details = [
        data.expectedEndDate ? 'Previsão de término: ' + data.expectedEndDate : '',
        data.course ? 'Curso: ' + data.course : ''
      ].concat(Array.isArray(data.pendingDocuments) && data.pendingDocuments.length
        ? ['Documentos ainda não localizados:'].concat(data.pendingDocuments) : []);
      model.steps = ['Baixe os modelos, preencha, colha as assinaturas e envie os PDFs pelo portal.', 'Se houve prorrogação ou você já enviou os documentos, responda a este e-mail.'];
      model.link = [base + 'relatorios', 'Regularizar documentação'];
      break;
    case 'orientador_pendencias':
      var students = Array.isArray(data.students) ? data.students : [];
      model.title = 'Orientandos com documentos de estágio pendentes';
      model.tone = 'attention';
      model.intro = 'Há ' + students.length + ' estudante(s) com documentos pendentes. A coordenação de curso está em cópia.';
      model.details = students.map(function(student) {
        return [student.name, student.course, student.internshipNumber ? 'Estágio nº ' + student.internshipNumber : '',
          (student.pending || []).join(', '),
          student.partialReportDate ? 'Parcial: ' + student.partialReportDate : '',
          student.expectedEndDate ? 'Término: ' + student.expectedEndDate : ''].filter(Boolean).join(' · ');
      });
      model.steps = ['Oriente os estudantes a baixar os modelos, coletar as assinaturas e enviar os PDFs pelo portal.'];
      model.link = reportLink;
      break;
    case 'convenio_renovacao':
      if (!data.body) throw new Error('Mensagem de renovação sem conteúdo.');
      model.title = data.kind === 'term' ? 'Termo de renovação para assinatura' : 'Proposta de renovação de convênio';
      model.subject = data.subject;
      model.intro = String(data.body);
      if (data.kind === 'term') {
        var signature = model.intro.match(/https:\/\/assina\.ae\/[a-z0-9_-]+(?:\?[^\s<>]*)?/i);
        if (signature) {
          model.link = [signature[0], 'Assinar termo no Autentique'];
          model.intro = model.intro.replace(signature[0], '').replace(/\n{3,}/g, '\n\n');
        }
      }
      first = '';
      break;
    case 'tce_recusado':
    case 'relatorio_recusado':
    case 'termo_externo_recusado':
      model.title = 'Solicitação recusada';
      model.tone = 'danger';
      model.details = [protocol, data.rejectionReason || data.correctionNote];
      model.steps = ['Responda a este e-mail se precisar de orientação sobre o motivo da recusa.'];
      break;
    default:
      throw new Error('Tipo de mensagem inválido.');
  }
  return {
    subject: model.subject || model.title,
    plainText: [first ? 'Olá, ' + first + '!' : '', model.intro].concat(model.details, model.steps,
      [model.warning, model.link ? model.link[1] + ': ' + model.link[0] : '', 'COERI · coeri.tl@ifms.edu.br']).filter(Boolean).join('\n\n'),
    html: renderEmail_(model, first)
  };
}

function renderEmail_(model, first) {
  var palettes = {
    success: ['#104b34', '#edf6f0', '&#10003;'],
    attention: ['#8a450d', '#fff5e7', '!'],
    danger: ['#8e2028', '#fff0f1', '&#215;']
  };
  var palette = palettes[model.tone] || palettes.success;
  var accent = palette[0];
  var text = function(value) { return escapeHtml_(String(value)).replace(/\n/g, '<br>'); };
  var details = model.details.filter(Boolean).map(function(item) {
    return '<div style="margin:0 0 3px">' + text(item) + '</div>';
  }).join('');
  var steps = model.steps.length ? '<p style="margin:14px 0 4px;font-size:14px"><strong>Próximos passos</strong></p><ol style="margin:0;padding-left:20px;font-size:14px;line-height:21px">' +
    model.steps.map(function(step) { return '<li style="margin:0 0 4px">' + text(step) + '</li>'; }).join('') + '</ol>' : '';
  var warning = model.warning ? '<p style="margin:12px 0 0;padding:8px 10px;background:#fff7e6;border-left:3px solid #ad7619;color:#614715;font-size:13px;line-height:19px">' + text(model.warning) + '</p>' : '';
  var url = model.link ? safeUrl_(model.link[0]) : '';
  var cta = url ? '<table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:14px"><tr><td bgcolor="' + accent +
    '" style="border-radius:8px"><a href="' + url + '" style="display:inline-block;padding:12px 16px;color:#fff;font-size:14px;font-weight:bold;text-decoration:none">' +
    text(model.link[1]) + '</a></td></tr></table>' : '';
  return '<!doctype html><html lang="pt-BR"><body style="margin:0;background:#eef3f0;color:#172b22;font-family:Arial,Helvetica,sans-serif">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:20px 12px">' +
    '<!--[if mso]><table role="presentation" width="520"><tr><td><![endif]-->' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#fff;border:1px solid #d4e2d9;border-radius:14px">' +
    '<tr><td bgcolor="' + accent + '" style="padding:12px 20px;color:#fff;border-radius:13px 13px 0 0;font-size:13px"><strong>COERI</strong> &nbsp;·&nbsp; IFMS Campus Três Lagoas</td></tr>' +
    '<tr><td style="padding:18px 20px"><h1 style="margin:0 0 8px;color:' + accent + ';font-size:22px;line-height:27px"><span aria-hidden="true">' +
    palette[2] + '</span> ' + text(model.title) + '</h1>' +
    ((first || model.intro) ? '<p style="margin:0 0 10px;font-size:15px;line-height:21px">' +
      (first ? 'Olá, ' + text(first) + '! ' : '') + text(model.intro) + '</p>' : '') +
    (details ? '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:' + palette[1] +
      ';border-radius:8px"><tr><td style="padding:8px 10px;font-size:13px;line-height:19px;overflow-wrap:anywhere">' + details + '</td></tr></table>' : '') +
    steps + warning + cta + '</td></tr>' +
    '<tr><td style="padding:10px 20px;border-top:1px solid #e3ece6;color:#4f6157;font-size:12px">Dúvidas? <a href="mailto:coeri.tl@ifms.edu.br" style="color:#0a603b;font-weight:bold">coeri.tl@ifms.edu.br</a></td></tr></table>' +
    '<!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>';
}

function output_(value) { return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON); }
function sanitizeEmailHtml_(html) {
  return String(html)
    .split('🔎').join('1').split('📩').join('2').split('✍️').join('3')
    .split('✅').join('').split('📚').join('1').split('🔄').join('2');
}
function escapeHtml_(value) { return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function safeUrl_(value) { var url = String(value); return /^https:\/\//i.test(url) ? escapeHtml_(url) : ''; }
function stripHtml_(value) { return String(value).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(); }
