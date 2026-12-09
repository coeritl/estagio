import { createClient } from "npm:@supabase/supabase-js@2";
import { verifiedStudentEmail } from "../_shared/student-google.ts";
import { dispatch } from "../_shared/dispatch-email.ts";

const origin = "https://coeri.tl.ifms.edu.br";
const bucket = "external-internship-terms";
const headers = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json"
};
const reply = (status: number, data: object) => new Response(JSON.stringify(data), { status, headers });
const clean = (value: unknown, limit = 180) => String(value || "").trim().slice(0, limit);
const validDate = (value: string) => {
  const date = new Date(value + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST" || request.headers.get("Origin") !== origin) return reply(403, { error: "Acesso não autorizado." });
  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  try {
    const email = await verifiedStudentEmail(request, service.auth);
    if (!email) return reply(401, { error: "Entre com sua conta Google @estudante.ifms.edu.br." });
    if (request.headers.get("Content-Type")?.includes("application/json")) {
      const { action } = await request.json();
      if (action !== "list") return reply(400, { error: "Ação inválida." });
      const { data, error } = await service.from("external_internship_requests")
        .select("id,protocol,status,company_name,review_note,created_at")
        .eq("student_email", email).order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      return reply(200, { requests: data });
    }
    const form = await request.formData();
    const file = form.get("term_pdf");
    if (!(file instanceof File) || file.size > 5 * 1024 * 1024 || file.size < 5 ||
      new TextDecoder().decode(await file.slice(0, 5).arrayBuffer()) !== "%PDF-") {
      return reply(400, { error: "Anexe o termo assinado em PDF de até 5 MB." });
    }
    const agencyKind = clean(form.get("agency_kind"), 10);
    const agencyOther = clean(form.get("agency_other"));
    if (!["none", "CIEE", "IEL", "other"].includes(agencyKind) || (agencyKind === "other" && !agencyOther)) {
      return reply(400, { error: "Selecione a agência integradora e informe o nome se escolher Outra." });
    }
    const hours = clean(form.get("total_hours"), 20);
    const values = {
      student_email: email,
      student_name: clean(form.get("student_name")),
      student_cpf: clean(form.get("student_cpf"), 30).replace(/\D/g, ""),
      course: clean(form.get("course")),
      company_name: clean(form.get("company_name")),
      agency_name: agencyKind === "none" ? null : agencyKind === "other" ? agencyOther : agencyKind,
      term_number: clean(form.get("term_number"), 100) || null,
      advisor_name: clean(form.get("advisor_name")) || null,
      supervisor_name: clean(form.get("supervisor_name")),
      supervisor_email: clean(form.get("supervisor_email"), 254).toLowerCase(),
      supervisor_qualification: clean(form.get("supervisor_qualification"), 1000),
      internship_type: clean(form.get("internship_type")),
      start_date: clean(form.get("start_date"), 10),
      end_date: clean(form.get("end_date"), 10),
      total_hours: hours ? Number(hours) : null
    };
    if (!values.supervisor_name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(values.supervisor_email) || !values.supervisor_qualification) {
      return reply(400, { error: "Informe o nome completo, o e-mail e a formação ou experiência do supervisor." });
    }
    if (!values.student_name || !/^\d{11}$/.test(values.student_cpf) || !values.course || !values.company_name ||
      !["Obrigatório", "Não obrigatório"].includes(values.internship_type) ||
      !validDate(values.start_date) || !validDate(values.end_date) || values.end_date < values.start_date ||
      (values.total_hours !== null && (!Number.isInteger(values.total_hours) || values.total_hours < 1 || values.total_hours > 10000))) {
      return reply(400, { error: "Confira os dados do estudante, da concedente e do período de estágio." });
    }
    const correctionId = clean(form.get("correction_id"), 36);
    let previousPath = "";
    if (correctionId) {
      const { data, error } = await service.from("external_internship_requests")
        .select("pdf_path").eq("id", correctionId).eq("student_email", email)
        .eq("status", "correcao_solicitada").maybeSingle();
      if (error || !data) return reply(409, { error: "Pedido indisponível para correção." });
      previousPath = data.pdf_path;
    }
    const path = `${crypto.randomUUID()}/termo.pdf`;
    const { error: uploadError } = await service.storage.from(bucket).upload(path, file, { contentType: "application/pdf" });
    if (uploadError) throw uploadError;
    const payload = { ...values, pdf_path: path, status: "em_analise", review_note: null, reviewed_at: null };
    const table = service.from("external_internship_requests");
    const write = correctionId
      ? table.update(payload).eq("id", correctionId).eq("student_email", email).eq("status", "correcao_solicitada")
      : table.insert(payload);
    const { data, error } = await write.select("id,protocol").maybeSingle();
    if (error || !data) {
      await service.storage.from(bucket).remove([path]);
      if (error?.code === "23505") return reply(409, { error: "Já existe um pedido em análise para este estágio." });
      if (error) throw error;
      return reply(409, { error: "O pedido já foi atualizado. Confira seus protocolos." });
    }
    if (previousPath) await service.storage.from(bucket).remove([previousPath]);
    if (!correctionId) {
      const { data: receipt } = await service.from("email_notifications").select("*")
        .eq("event_type", "termo_externo_recebido").eq("reference_key", data.id).maybeSingle();
      if (receipt && receipt.status !== "enviado") await dispatch(service, receipt);
    }
    return reply(200, { protocol: data.protocol });
  } catch {
    return reply(500, { error: "Não foi possível concluir a operação. Tente novamente ou escreva para coeri.tl@ifms.edu.br." });
  }
});
