// @ts-nocheck
import { createClient } from "npm:@supabase/supabase-js@2";
import { verifiedStudentEmail } from "../_shared/student-google.ts";

const allowedOrigins = new Set([
  "https://coeritl.github.io",
  "https://coeri.tl.ifms.edu.br",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
]);

function cors(origin: string | null) {
  const allowed = origin && allowedOrigins.has(origin) ? origin : "https://coeritl.github.io";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function response(origin: string | null, status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(origin), "Content-Type": "application/json; charset=utf-8" },
  });
}

const text = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max);
const bool = (value: unknown) => value === true;
const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");

function formatCnpj(value: unknown) {
  const number = digits(value).slice(0, 14);
  return number.length === 14
    ? number.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5")
    : "";
}

function extractCnpj(...values: unknown[]) {
  for (const value of values) {
    const match = String(value ?? "").match(/(?:\d{2}[.\s]?\d{3}[.\s]?\d{3}\s*\/\s*\d{4}-?\d{2}|\b\d{14}\b)/);
    const cnpj = match ? formatCnpj(match[0]) : "";
    if (cnpj) return cnpj;
  }
  return "";
}

function cleanCompanyName(value: unknown) {
  return text(value, 300)
    .replace(/^\s*INATIVO\s*[-–—:]?\s*/i, "")
    .replace(/\bCNPJ\s*[:.-]?\s*(?:\d{2}[.\s]?\d{3}[.\s]?\d{3}\s*\/\s*\d{4}-?\d{2}|\d{14})\s*[-–—:]?\s*/i, "")
    .trim();
}

function courseKey(value: unknown) {
  const normalized = text(value, 180).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (normalized.includes("analise e desenvolvimento de sistemas")) return "ads";
  if (normalized.includes("engenharia de computacao")) return "engenharia_computacao";
  if (normalized.includes("engenharia de controle e automacao")) return "engenharia_controle_automacao";
  if (normalized.includes("eletrotecnica")) return "tecnico_eletrotecnica";
  if (normalized.includes("informatica")) return "tecnico_informatica";
  if (normalized.includes("automacao industrial")) return "tecnologia_automacao_industrial";
  if (normalized.includes("docencia") && normalized.includes("epct")) return "especializacao_docencia_epct";
  if (normalized.includes("administracao")) return "tecnico_administracao";
  return "outro";
}

async function coordinatorContext(request: Request, service: any) {
  const authorization = request.headers.get("authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data: userResult, error: userError } = await service.auth.getUser(token);
  const email = userResult?.user?.email?.trim().toLowerCase();
  if (userError || !email) return null;
  const { data: access, error } = await service.from("course_coordination_access")
    .select("course_key").eq("is_active", true).ilike("email", email);
  if (error || !access?.length) return null;
  return { email, courses: access.map((item: any) => item.course_key) };
}

async function notifyTceReceived(supabase: any, payload: any, protocol: string) {
  const { data: notification, error } = await supabase.from("email_notifications").upsert({
    event_type: "tce_recebido",
    reference_key: protocol,
    recipient_email: payload.student_email,
    student_name: payload.student_name,
    subject: "Solicitação de TCE recebida pela COERI",
    template_data: { protocol },
  }, { onConflict: "event_type,reference_key", ignoreDuplicates: true }).select("*").maybeSingle();
  if (error || !notification) return;
  const scriptUrl = Deno.env.get("GOOGLE_APPS_SCRIPT_URL") || "";
  const scriptSecret = Deno.env.get("GOOGLE_APPS_SCRIPT_SECRET") || "";
  if (!scriptUrl || !scriptSecret) {
    await supabase.from("email_notifications").update({ status: "falhou", attempts: 1, error_message: "Google Apps Script ainda não configurado." }).eq("id", notification.id);
    return;
  }
  try {
    const scriptResponse = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: scriptSecret, notificationId: notification.id, type: notification.event_type,
        to: notification.recipient_email, subject: notification.subject,
        studentName: notification.student_name, data: notification.template_data,
      }),
    });
    const result = await scriptResponse.json().catch(() => ({}));
    if (!scriptResponse.ok || !result.success) throw new Error(result.error || `Google respondeu com HTTP ${scriptResponse.status}.`);
    await supabase.from("email_notifications").update({ status: "enviado", attempts: 1, error_message: null, provider_response: result, sent_at: new Date().toISOString() }).eq("id", notification.id);
  } catch (notificationError) {
    const message = notificationError instanceof Error ? notificationError.message : String(notificationError);
    await supabase.from("email_notifications").update({ status: "falhou", attempts: 1, error_message: message.slice(0, 1000) }).eq("id", notification.id);
  }
}

export default { async fetch(request: Request) {
  const origin = request.headers.get("origin");
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (request.method !== "POST") return response(origin, 405, { error: "Método não permitido." });

  try {
    const { token, protocol: requestedProtocol, payload: input } = await request.json();
    if (!input || typeof input !== "object") {
      return response(origin, 400, { error: "Preencha o formulário e confirme o CAPTCHA." });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } },
    );
    const coordinationSubmission = input.submission_origin === "coordenacao";
    const coordinator = coordinationSubmission ? await coordinatorContext(request, supabase) : null;
    if (coordinationSubmission && !coordinator) {
      return response(origin, 401, { error: "Sua sessão de coordenação expirou. Entre novamente no painel." });
    }

    const googleEmail = coordinator ? null : await verifiedStudentEmail(request, supabase.auth);
    if (!coordinator && !googleEmail) {
      return response(origin, 401, { error: "Entre com sua conta Google @estudante.ifms.edu.br." });
    }
    if (!coordinator) {
      if (!token) return response(origin, 400, { error: "Preencha o formulário e confirme o CAPTCHA." });
      const captchaForm = new FormData();
      captchaForm.append("secret", Deno.env.get("TURNSTILE_SECRET_KEY") ?? "");
      captchaForm.append("response", text(token, 2048));
      const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
      if (forwarded) captchaForm.append("remoteip", forwarded);
      const captchaResponse = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        body: captchaForm,
      });
      const captcha = await captchaResponse.json();
      if (!captcha.success) return response(origin, 403, { error: "Não foi possível validar o CAPTCHA. Tente novamente." });
    }

    const studentEmail = googleEmail ?? text(input.student_email, 254).toLowerCase();
    if (!/^[^@\s]+@(?:estudante\.)?ifms\.edu\.br$/.test(studentEmail)) {
      return response(origin, 400, { error: "Use seu e-mail institucional @estudante.ifms.edu.br ou @ifms.edu.br." });
    }

    const isMinor = bool(input.is_minor);
    const isPaid = bool(input.is_paid);
    const scholarshipPaymentBasis = isPaid ? text(input.scholarship_payment_basis, 20) || "mensal" : null;
    const requiresEpi = bool(input.requires_epi);
    const requestType = text(input.request_type, 10);
    const insuranceProvider = text(input.insurance_provider, 30);
    if (!["externo", "interno"].includes(requestType)) return response(origin, 400, { error: "Selecione o tipo de estágio." });
    const isInternal = requestType === "interno";
    if (coordinator && !coordinator.courses.includes(courseKey(input.student_course))) {
      return response(origin, 403, { error: "Este curso não está vinculado à sua coordenação." });
    }
    let companyName = "IFMS Campus Três Lagoas";
    let companyCnpj = "";
    if (!isInternal) {
      const agreementId = text(input.agreement_id, 100);
      if (!agreementId) return response(origin, 400, { error: "Selecione uma unidade concedente na lista de convênios." });
      const { data: agreement, error: agreementError } = await supabase
        .from("internship_agreements")
        .select("academic_agreement_id,description,end_date,external_institution")
        .eq("academic_agreement_id", agreementId)
        .is("deleted_at", null)
        .maybeSingle();
      if (agreementError || !agreement) return response(origin, 400, { error: "O convênio selecionado não foi localizado. Atualize a página e selecione novamente." });
      companyName = cleanCompanyName(agreement.external_institution) || cleanCompanyName(agreement.description);
      companyCnpj = extractCnpj(agreement.description, agreement.external_institution);
      if (!companyName || !companyCnpj) return response(origin, 409, { error: "O cadastro deste convênio não possui nome e CNPJ completos. Entre em contato com a COERI para atualização." });
    }
    const normalizedRequestedProtocol = text(requestedProtocol, 24).toUpperCase();
    const protocolBytes = crypto.getRandomValues(new Uint8Array(8));
    const protocolCode = [...protocolBytes].map(value => value.toString(16).padStart(2, "0")).join("").toUpperCase();
    const generatedProtocol = `TCE-${protocolCode.match(/.{4}/g)!.join("-")}`;
    const publicProtocol = /^TCE-[0-9A-F]{4}(?:-[0-9A-F]{4}){3}$/.test(normalizedRequestedProtocol)
      ? normalizedRequestedProtocol
      : generatedProtocol;
    const payload = {
      public_protocol: publicProtocol,
      request_type: requestType,
      student_name: text(input.student_name, 180).toLocaleUpperCase("pt-BR"),
      student_cpf: text(input.student_cpf, 14),
      student_sex: text(input.student_sex, 20),
      student_birth_date: text(input.student_birth_date, 10),
      student_email: studentEmail,
      student_course: text(input.student_course, 180),
      student_period: text(input.student_period, 80),
      student_phone: text(input.student_phone, 30),
      is_minor: isMinor,
      guardian_name: isMinor ? text(input.guardian_name, 180) : null,
      guardian_email: isMinor ? text(input.guardian_email, 254) : null,
      guardian_cpf: isMinor ? text(input.guardian_cpf, 14) : null,
      guardian_phone: isMinor ? text(input.guardian_phone, 30) : null,
      company_name: companyName.slice(0, 180),
      company_cnpj: companyCnpj,
      company_email: isInternal ? "" : text(input.company_email, 254),
      company_phone: isInternal ? "" : text(input.company_phone, 30),
      company_representative_name: isInternal ? null : text(input.company_representative_name, 180) || null,
      company_representative_role: isInternal ? null : text(input.company_representative_role, 180) || null,
      internship_modality: text(input.internship_modality, 30),
      advisor_name: text(input.advisor_name, 180),
      is_paid: isPaid,
      scholarship_payment_basis: scholarshipPaymentBasis,
      scholarship_amount: isPaid ? Number(input.scholarship_amount) : null,
      other_benefits: isPaid ? text(input.other_benefits, 500) || null : null,
      insurance_provider: insuranceProvider,
      insurance_company_name: insuranceProvider === "Empresa concedente" ? text(input.insurance_company_name, 180) : null,
      insurance_policy_number: insuranceProvider === "Empresa concedente" ? text(input.insurance_policy_number, 100) : null,
      insurance_coverage_amount: insuranceProvider === "Empresa concedente" ? Number(input.insurance_coverage_amount) : null,
      weekly_schedule: text(input.weekly_schedule, 1500),
      start_date: text(input.start_date, 10),
      expected_end_date: text(input.expected_end_date, 10),
      internship_sector: text(input.internship_sector, 180),
      activity_plan: text(input.activity_plan, 6000),
      supervisor_name: text(input.supervisor_name, 180),
      supervisor_email: text(input.supervisor_email, 254),
      supervisor_phone: text(input.supervisor_phone, 30),
      supervisor_education: text(input.supervisor_education, 80),
      supervisor_experience: text(input.supervisor_experience, 1000),
      requires_epi: requiresEpi,
      epi_types: requiresEpi ? text(input.epi_types, 1000) : "Não se aplica",
      privacy_consent: bool(input.privacy_consent),
      acknowledgment_start: bool(input.acknowledgment_start),
      acknowledgment_reports: bool(input.acknowledgment_reports),
      acknowledgment_changes: bool(input.acknowledgment_changes),
      submission_origin: coordinator ? "coordenacao" : "estudante",
      submitted_by_email: coordinator?.email || null,
    };

    const required = [
      "request_type", "student_name", "student_cpf", "student_sex", "student_birth_date",
      "student_course", "student_period", "student_phone",
      "internship_modality", "advisor_name", "insurance_provider", "weekly_schedule",
      "start_date", "expected_end_date", "internship_sector", "activity_plan", "supervisor_name",
      "supervisor_email", "supervisor_phone", "supervisor_education", "supervisor_experience", "epi_types",
    ] as const;
    if (required.some((field) => !payload[field])) return response(origin, 400, { error: "Preencha todos os campos obrigatórios." });
    if (!isInternal && (!payload.company_name || !payload.company_cnpj || !payload.company_email || !payload.company_phone)) {
      return response(origin, 400, { error: "Preencha os dados da unidade concedente." });
    }
    if (isPaid && (!Number.isFinite(payload.scholarship_amount) || payload.scholarship_amount <= 0)) {
      return response(origin, 400, { error: "Informe um valor de bolsa válido." });
    }
    if (isPaid && !["mensal", "hora"].includes(payload.scholarship_payment_basis || "")) {
      return response(origin, 400, { error: "Informe se a bolsa é mensal ou paga por hora trabalhada." });
    }
    if (!["IFMS", "Empresa concedente"].includes(payload.insurance_provider)) {
      return response(origin, 400, { error: "Informe quem oferece o seguro do estagiário." });
    }
    if (payload.insurance_provider === "Empresa concedente" && (!payload.insurance_company_name || !payload.insurance_policy_number || !Number.isFinite(payload.insurance_coverage_amount) || payload.insurance_coverage_amount <= 0)) {
      return response(origin, 400, { error: "Informe a seguradora, o número da apólice e o valor do capital segurado." });
    }
    if (payload.activity_plan.length < 50) return response(origin, 400, { error: "O plano de atividades deve ter pelo menos 50 caracteres." });
    if (isMinor && (!payload.guardian_name || !payload.guardian_email || !payload.guardian_cpf || !payload.guardian_phone)) {
      return response(origin, 400, { error: "Preencha os dados do responsável legal." });
    }
    if (!payload.privacy_consent || !payload.acknowledgment_start || !payload.acknowledgment_reports || !payload.acknowledgment_changes) {
      return response(origin, 400, { error: "Confirme todas as declarações antes do envio." });
    }

    for (const suffix of ["email", "phone"] as const) {
      const seen = new Map<string, string>();
      for (const [role, label] of [["student", "estudante"], ["guardian", "responsável legal"], ["company", "unidade concedente"], ["supervisor", "supervisor"]] as const) {
        const raw = String(payload[`${role}_${suffix}`] || "").trim();
        const value = suffix === "email" ? raw.toLowerCase() : raw.replace(/\D/g, "").replace(/^55(?=\d{11}$)/, "");
        if (!value) continue;
        if (seen.has(value)) return response(origin, 400, { error: `O ${suffix === "email" ? "e-mail" : "telefone/WhatsApp"} do ${label} já foi informado para ${seen.get(value)}. Informe contatos diferentes.` });
        seen.set(value, label);
      }
    }

    const { data, error } = await supabase.from("tce_requests").insert(payload).select("id").single();
    if (error) throw error;
    const { error: reservationError } = await supabase.rpc("reserve_advisor_slot", {
      p_advisor_name: payload.advisor_name,
      p_protocol: publicProtocol,
      p_start_date: payload.start_date,
    });
    if (reservationError) {
      await supabase.from("tce_requests").delete().eq("id", data.id);
      if (reservationError.message?.includes("ADVISOR_CAPACITY_REACHED")) {
        return response(origin, 409, { error: "Este professor atingiu o limite de cinco orientações neste semestre. Escolha outro orientador." });
      }
      if (reservationError.message?.includes("ADVISOR_NOT_AVAILABLE")) {
        return response(origin, 409, { error: "O professor selecionado não está disponível para novas orientações neste semestre." });
      }
      throw reservationError;
    }
    const { error: statusError } = await supabase.from("tce_protocol_statuses").insert({ protocol: publicProtocol, status: "recebido" });
    if (statusError) {
      await supabase.rpc("release_advisor_slot", { p_protocol: publicProtocol });
      await supabase.from("tce_requests").delete().eq("id", data.id);
      throw statusError;
    }
    await notifyTceReceived(supabase, payload, publicProtocol);
    return response(origin, 201, { protocol: publicProtocol });
  } catch (error) {
    console.error(error);
    return response(origin, 500, { error: "Não foi possível registrar a solicitação. Tente novamente mais tarde." });
  }
} };
