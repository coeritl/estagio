export async function dispatch(service: any, notification: any) {
  const url = Deno.env.get("GOOGLE_APPS_SCRIPT_URL") || "";
  const secret = Deno.env.get("GOOGLE_APPS_SCRIPT_SECRET") || "";
  if (!url || !secret) {
    const error = "Google Apps Script ainda não configurado.";
    await service.from("email_notifications").update({ status: "falhou", error_message: error, attempts: notification.attempts + 1 }).eq("id", notification.id);
    return { sent: false, error };
  }
  try {
    if (["convenio_renovacao", "termo_externo_revisado", "termo_externo_recebido"].includes(notification.event_type)) {
      const probe = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret, action: "capabilities" }) });
      const capabilities = await probe.json().catch(() => ({}));
      if (!probe.ok || !capabilities.types?.includes(notification.event_type)) throw new Error("A implantação do Google Apps Script ainda não oferece este tipo de aviso.");
    }
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret,
        notificationId: notification.id,
        type: notification.event_type,
        to: notification.recipient_email,
        subject: notification.subject,
        studentName: notification.student_name,
        data: notification.template_data,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) throw new Error(result.error || `Google respondeu com HTTP ${response.status}.`);
    await service.from("email_notifications").update({
      status: "enviado", attempts: notification.attempts + 1, error_message: null,
      provider_response: result, sent_at: new Date().toISOString(),
    }).eq("id", notification.id);
    return { sent: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await service.from("email_notifications").update({ status: "falhou", error_message: message.slice(0, 1000), attempts: notification.attempts + 1 }).eq("id", notification.id);
    return { sent: false, error: message };
  }
}
