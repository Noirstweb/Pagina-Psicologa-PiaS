// Correos automáticos de la agenda de Pía Santana
// - 08:00 (Santiago): resumen del día para Pía
// - 16:00 (Santiago): recordatorio a los pacientes de mañana con botones Confirmo / Necesito cambiar
// Se llama cada hora desde pg_cron (con x-cron-secret) o a mano desde /admin (con la sesión de Pía).
import { createClient } from "npm:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const RESEND = Deno.env.get("RESEND_API_KEY");
const FROM = Deno.env.get("MAIL_FROM") ?? "Agenda Pía Santana <onboarding@resend.dev>";
const SITE = (Deno.env.get("SITE_URL") ?? "https://pagina-psicologa-pias.netlify.app").replace(/\/$/, "");
const HORA_RESUMEN = 8;
const HORA_RECORDATORIO = 16;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(SB_URL, SERVICE, { auth: { persistSession: false } });

const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function ahoraSantiago() {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date()).map((x) => [x.type, x.value]),
  );
  const hoy = `${p.year}-${p.month}-${p.day}`;
  const m = new Date(Date.UTC(+p.year, +p.month - 1, +p.day + 1));
  const manana = m.toISOString().slice(0, 10);
  return { hoy, manana, hora: +p.hour };
}

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const fechaLarga = (iso: string) => {
  const [y, mo, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return `${DIAS[dt.getUTCDay()]} ${d} de ${MESES[mo - 1]}`;
};
const horaDe = (ts: string) =>
  new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date(ts));

const ESTADOS: Record<string, string> = {
  pendiente: "Sin confirmar", confirmada: "Confirmada", cambio_solicitado: "Pidió cambiar la hora",
  cancelada: "Cancelada", asistio: "Asistió", no_asistio: "No asistió",
};

const marco = (titulo: string, cuerpo: string) => `
<div style="background:#f6f4f2;padding:28px 12px;font-family:Arial,Helvetica,sans-serif;color:#2a1f2c">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden">
    <div style="background:#40283f;color:#f3ecf2;padding:22px 26px;font-family:Georgia,serif;font-size:22px">${titulo}</div>
    <div style="padding:24px 26px;font-size:16px;line-height:1.55">${cuerpo}</div>
  </div>
  <p style="text-align:center;font-size:12px;color:#6b5d6d;margin-top:14px">Pía Santana Estay, psicóloga. Huérfanos 757, oficina 302, Santiago.</p>
</div>`;

async function enviar(to: string[], subject: string, html: string) {
  if (!RESEND) return { preview: true };
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to, subject, html }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
  return { preview: false };
}

async function resumen(fecha: string, forzar: boolean) {
  if (!forzar) {
    // Sin key de Resend no se envía nada, así que tampoco se marca como enviado
    if (!RESEND) return { tipo: "resumen", omitido: "correo no configurado (falta RESEND_API_KEY)" };
    const { error } = await db.from("envios_log").insert({ tipo: "resumen", fecha });
    if (error) return { tipo: "resumen", omitido: "ya enviado hoy" };
  }
  const { data: citas, error } = await db.rpc("citas_del_dia", { p_fecha: fecha });
  if (error) throw error;
  const activas = (citas ?? []).filter((c: any) => c.estado !== "cancelada");
  // El resumen de la agenda web va al profesional dueño de esa agenda (Pía)
  const { data: duenos } = await db.from("profesionales").select("correo").eq("agenda_web", true).eq("activo", true).not("correo", "is", null);
  const to = (duenos ?? []).map((a: any) => a.correo);
  if (!to.length) return { tipo: "resumen", omitido: "no hay profesional con agenda web y correo" };

  const filas = activas.map((c: any) => `
    <tr>
      <td style="padding:10px 0;border-top:1px solid #eee;white-space:nowrap;vertical-align:top"><b>${horaDe(c.inicio)}</b></td>
      <td style="padding:10px 0 10px 14px;border-top:1px solid #eee">
        ${esc(c.nombre)}<br><span style="color:#6b5d6d;font-size:14px">${esc(c.modo)}, ${esc(c.para)}. ${esc(ESTADOS[c.estado])}.</span>
      </td>
    </tr>`).join("");
  const cuerpo = activas.length
    ? `<p>Hoy tienes ${activas.length} ${activas.length === 1 ? "sesión" : "sesiones"}:</p><table style="width:100%;border-collapse:collapse">${filas}</table>
       <p style="margin-top:22px"><a href="${SITE}/admin/" style="color:#40283f">Abrir el panel</a></p>`
    : `<p>Hoy no tienes sesiones agendadas.</p>`;
  const subject = `Tu agenda de hoy, ${fechaLarga(fecha)}`;
  const html = marco(subject, cuerpo);
  const r = await enviar(to, subject, html);
  return { tipo: "resumen", para: to, sesiones: activas.length, ...r, ...(r.preview ? { subject, html } : {}) };
}

async function recordatorios(fecha: string, forzar: boolean) {
  const { data: citas, error } = await db.rpc("citas_del_dia", { p_fecha: fecha });
  if (error) throw error;
  const lista = (citas ?? []).filter((c: any) => c.estado === "pendiente" && (forzar || !c.recordatorio_enviado_at));
  const out: any[] = [];
  for (const c of lista) {
    const base = `${SITE}/confirmar/?t=${c.token}`;
    const lugar = c.modo === "Presencial" ? "en Huérfanos 757, oficina 302, Santiago" : "por videollamada";
    const subject = `Recordatorio: tu sesión de mañana a las ${horaDe(c.inicio)}`;
    const html = marco("Recordatorio de tu sesión", `
      <p>Hola ${esc(c.nombre.split(" ")[0])}:</p>
      <p>Te recuerdo tu sesión de mañana <b>${fechaLarga(fecha)} a las ${horaDe(c.inicio)}</b>, ${lugar}.</p>
      <p>¿Me confirmas si podrás asistir?</p>
      <p style="margin:24px 0">
        <a href="${base}&a=confirmar" style="display:inline-block;background:#40283f;color:#fff;text-decoration:none;padding:13px 22px;border-radius:999px;margin:0 8px 8px 0">Confirmo</a>
        <a href="${base}&a=cambiar" style="display:inline-block;border:1.5px solid #40283f;color:#40283f;text-decoration:none;padding:12px 22px;border-radius:999px">Necesito cambiar la hora</a>
      </p>
      <p style="color:#6b5d6d;font-size:14px">Si necesitas cancelar, te pido avisar con anticipación para ofrecer la hora a otra persona.</p>
      <p>Un abrazo,<br>Pía</p>`);
    try {
      const r = await enviar([c.correo], subject, html);
      if (!r.preview) await db.from("citas").update({ recordatorio_enviado_at: new Date().toISOString() }).eq("id", c.id);
      out.push({ correo: c.correo, ...r, ...(r.preview ? { subject, html } : {}) });
    } catch (e) {
      out.push({ correo: c.correo, error: String(e) });
    }
  }
  return { tipo: "recordatorios", fecha, total: lista.length, detalle: out };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  // Autorización: cron (secreto en Vault) o Pía con su sesión
  let desdeCron = false;
  const secreto = req.headers.get("x-cron-secret");
  if (secreto) {
    const { data } = await db.rpc("cron_secret_ok", { p: secreto });
    desdeCron = data === true;
    if (!desdeCron) return json({ error: "No autorizado" }, 401);
  } else {
    const auth = req.headers.get("Authorization") ?? "";
    const user = createClient(SB_URL, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data } = await user.rpc("es_admin");
    if (data !== true) return json({ error: "No autorizado" }, 401);
  }

  const body = await req.json().catch(() => ({}));
  const { hoy, manana, hora } = ahoraSantiago();

  try {
    if (desdeCron) {
      const res: any[] = [];
      if (hora === HORA_RESUMEN) res.push(await resumen(hoy, false));
      if (hora === HORA_RECORDATORIO) res.push(await recordatorios(manana, false));
      return json({ hora, res });
    }
    if (body.tipo === "resumen") return json(await resumen(hoy, true));
    if (body.tipo === "recordatorios") return json(await recordatorios(manana, !!body.forzar));
    return json({ error: "Indica tipo: resumen o recordatorios" }, 400);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
