// Función "correo": envía los correos de Control de cables.
// Opción A (recomendada): tu Gmail con Google Apps Script.
//   Secretos en Supabase: GMAIL_SCRIPT_URL (URL de la aplicación web) y GMAIL_SECRETO (la misma frase del script).
// Opción B: Brevo. Secreto en Supabase: BREVO_API_KEY.
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los pone Supabase solo.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const esc = (t: unknown) =>
  String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const fecha = (d: string) => {
  const [y, m, dd] = String(d || "").split("-");
  return y ? `${dd}-${m}-${y}` : "—";
};
const caja = (titulo: string, cuerpo: string) =>
  `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#15181c">
   <h2 style="margin:0 0 12px">${titulo}</h2>${cuerpo}
   <p style="color:#6b7280;font-size:12px;margin-top:24px">Correo automático de Control de cables.</p></div>`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const gUrl = Deno.env.get("GMAIL_SCRIPT_URL") || "";
    const gSec = Deno.env.get("GMAIL_SECRETO") || "";
    const key = Deno.env.get("BREVO_API_KEY") || "";
    const usaGmail = gUrl.startsWith("https://script.google.com/");
    if (!usaGmail && !key) return json({ error: "Falta configurar el envío: GMAIL_SCRIPT_URL y GMAIL_SECRETO en Supabase." });
    const db = createClient(Deno.env.get("SUPABASE_URL")!, (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SECRET_KEY"))!);
    const b = await req.json();
    const tipo = String(b.tipo || "");

    // ¿Quién llama? Todo menos el aviso de devolución lo puede pedir solo un encargado.
    let encargado = false, motivo = "sin sesión";
    const tok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (tok && tok.split(".").length === 3) {
      const { data, error } = await db.auth.getUser(tok);
      if (data?.user) {
        const r = await db.from("encargados").select("user_id").eq("user_id", data.user.id).maybeSingle();
        encargado = !!r.data;
        motivo = r.error ? "error al leer encargados: " + r.error.message : encargado ? "" : "la cuenta no es encargada";
      } else motivo = "sesión no válida: " + (error?.message || "");
    }
    if (tipo !== "aviso_devolucion" && tipo !== "recordatorio" && !encargado) return json({ error: "Solo el encargado puede enviar correos (" + motivo + ")." }, 403);

    const cfgR = await db.from("config").select("valor").eq("clave", "correos").maybeSingle();
    const cfg = (cfgR.data?.valor || {}) as { lista?: any[]; remitente?: string; nombre?: string };
    const dest = (cfg.lista || []).map((x: any) => typeof x === "string" ? { m: x, p: true, r: true, d: true, f: true } : x)
      .filter((x: any) => x && MAIL.test(x.m || ""));
    const lista = dest.map((x: any) => x.m);
    const listaDe = (k: string) => dest.filter((x: any) => x[k] !== false).map((x: any) => x.m);
    const remitente = cfg.remitente || "";
    if (!usaGmail && !MAIL.test(remitente)) return json({ error: "Falta el correo remitente en Registro → Correos de envío." });

    const enviar = async (para: string[], asunto: string, html: string, adjunto?: { name: string; content: string }) => {
      let n = 0;
      const errs: string[] = [];
      for (const to of [...new Set(para)].filter((x) => MAIL.test(x))) {
        if (usaGmail) {
          const r = await fetch(gUrl, {
            method: "POST",
            headers: { "content-type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ secreto: gSec, para: to, asunto, html, nombre: cfg.nombre || "Control de cables", adjunto: adjunto || null }),
            redirect: "follow",
          });
          const t = await r.text();
          let o: { ok?: boolean; error?: string } = {};
          try { o = JSON.parse(t); } catch { o = { error: "El script de Gmail no respondió bien. ¿Lo publicaste como aplicación web para 'Cualquier persona'?" }; }
          if (o.ok) n++;
          else errs.push(`${to}: ${o.error || t.slice(0, 160)}`);
          continue;
        }
        const r = await fetch("https://api.brevo.com/v3/smtp/email", {
          method: "POST",
          headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            sender: { email: remitente, name: cfg.nombre || "Control de cables" },
            to: [{ email: to }],
            subject: asunto,
            htmlContent: html,
            ...(adjunto ? { attachment: [adjunto] } : {}),
          }),
        });
        if (r.ok) n++;
        else errs.push(`${to}: ${(await r.text()).slice(0, 160)}`);
      }
      return { n, errs };
    };

    if (tipo === "estado") {
      // Comprueba que el envío responde, sin mandar ningún correo.
      try {
        if (usaGmail) {
          const r = await fetch(gUrl, { method: "POST", headers: { "content-type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ secreto: gSec, para: "", asunto: "ping", html: "" }), redirect: "follow" });
          const t = await r.text();
          let o: { ok?: boolean; error?: string } = {};
          try { o = JSON.parse(t); } catch { return json({ ok: true, estado: "offline", motivo: "el script de Gmail no responde (HTTP " + r.status + ")" }); }
          if (o.error === "No autorizado.") return json({ ok: true, estado: "offline", motivo: "la clave GMAIL_SECRETO no coincide con el script" });
          return json({ ok: true, estado: "online", via: "gmail" });
        }
        const r = await fetch("https://api.brevo.com/v3/account", { headers: { "api-key": key, accept: "application/json" } });
        return json({ ok: true, estado: r.ok ? "online" : "offline", via: "brevo", motivo: r.ok ? "" : "Brevo respondió " + r.status });
      } catch (e) {
        return json({ ok: true, estado: "offline", motivo: "no se pudo conectar: " + ((e as Error)?.message || e) });
      }
    }

    if (tipo === "prueba") {
      const para = lista.length ? lista : (MAIL.test(remitente) ? [remitente] : []);
      if (!para.length) return json({ error: "Agrega al menos un correo en la lista para la prueba." });
      const r = await enviar(para, "Prueba de Control de cables",
        caja("Correo de prueba", "<p>Si te llegó este correo, los envíos automáticos funcionan.</p>"));
      return r.n ? json({ ok: true, enviados: r.n, errores: r.errs }) : json({ error: r.errs.join(" · ") || "No se envió nada." });
    }

    // Recordatorio: lo llama el programador diario de Supabase (pg_cron). No necesita sesión porque
    // solo avisa los préstamos que vencen mañana y marca cada uno para no repetirlo.
    if (tipo === "recordatorio") {
      const hoy = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Santiago" }));
      hoy.setDate(hoy.getDate() + 1);
      const man = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}-${String(hoy.getDate()).padStart(2, "0")}`;
      const r = await db.from("prestamos").select("*").eq("estado", "en_uso").eq("devolucion", man);
      let total = 0;
      const errs: string[] = [];
      for (const q of r.data || []) {
        if (q.envios?.recordatorio) continue;
        const m2 = (await db.from("maquinas").select("code,nombre").eq("code", q.maquina).maybeSingle()).data || { code: q.maquina, nombre: q.maquina };
        const eq = `${esc(m2.code)} · ${esc(m2.nombre)}`;
        const link = String(b.sitio || "").startsWith("https://") ? `${b.sitio}#equipo-${m2.code}` : "";
        let n = 0;
        if (MAIL.test(q.correo || "")) {
          const x = await enviar([q.correo], `Recordatorio: mañana devuelves ${m2.nombre || m2.code}`, caja("Mañana vence tu préstamo", `
            <p>Hola ${esc(q.cliente)}. Te recordamos que mañana, <b>${fecha(q.devolucion)}</b>, debes devolver <b>${eq}</b>.</p>
            <p>Para devolverlo, escanea el QR de cualquier cable${link ? ` o abre <a href="${esc(link)}">este link</a>` : ""} e ingresa tu código de préstamo.</p>`));
          n += x.n; errs.push(...x.errs);
        }
        const enc = listaDe("r");
        if (enc.length) {
          const x = await enviar(enc, `Recordatorio: ${m2.code} se devuelve mañana`, caja("Devolución mañana",
            `<p><b>${eq}</b>, prestada a ${esc(q.cliente)}, se devuelve mañana <b>${fecha(q.devolucion)}</b>.</p>`));
          n += x.n; errs.push(...x.errs);
        }
        if (n) await db.from("prestamos").update({ envios: { ...(q.envios || {}), recordatorio: new Date().toISOString() } }).eq("id", q.id);
        total += n;
      }
      return json({ ok: true, prestamos: (r.data || []).length, enviados: total, errores: errs });
    }

    // El resto de los tipos trabaja con un préstamo
    let p: Record<string, any> | null = null;
    if (tipo === "aviso_devolucion") {
      const cod = String(b.codigo || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      const r = await db.from("prestamos").select("*").eq("maquina", String(b.maquina || "").toUpperCase())
        .eq("estado", "por_revisar").order("devuelto_en", { ascending: false }).limit(1).maybeSingle();
      p = r.data;
      if (!p || p.codigo.replace("-", "") !== cod) return json({ error: "Préstamo no encontrado." }, 404);
      if (p.envios?.aviso_devolucion) return json({ ok: true, enviados: 0 });
      if (Date.now() - Date.parse(p.devuelto_en) > 30 * 60 * 1000) return json({ ok: true, enviados: 0 });
    } else {
      const r = await db.from("prestamos").select("*").eq("id", String(b.prestamo || "")).maybeSingle();
      p = r.data;
      if (!p) return json({ error: "Préstamo no encontrado." }, 404);
    }
    const mr = await db.from("maquinas").select("code,nombre").eq("code", p.maquina).maybeSingle();
    const mq = mr.data || { code: p.maquina, nombre: p.maquina };
    const equipo = `${esc(mq.code)} · ${esc(mq.nombre)}`;
    const sitio = String(b.sitio || "").startsWith("https://") ? String(b.sitio) : "";
    let res = { n: 0, errs: [] as string[] };

    if (tipo === "codigo") {
      if (!MAIL.test(p.correo || "")) return json({ error: "Este préstamo no tiene correo de quien recibe." });
      const link = sitio ? `${sitio}#equipo-${mq.code}` : "";
      res = await enviar([p.correo], `Préstamo ${mq.code}: tu código de devolución`, caja("Tu préstamo", `
        <p>Hola ${esc(p.cliente)}, recibiste el equipo <b>${equipo}</b>.</p>
        <p>Código de préstamo:</p><p style="font-size:28px;font-family:monospace;letter-spacing:3px;margin:4px 0 12px"><b>${esc(p.codigo)}</b></p>
        <p>Entrega: ${fecha(p.entrega)} · Devolución: <b>${fecha(p.devolucion)}</b></p>
        <p>Para devolverlo, escanea el QR de cualquier cable${link ? ` o abre <a href="${esc(link)}">este link</a>` : ""} e ingresa el código.</p>`));
    } else if (tipo === "aviso_prestamo") {
      res = await enviar(listaDe("p"), `Aviso: ${mq.code} prestada a ${p.cliente}`, caja("Equipo prestado",
        `<p><b>${equipo}</b> se prestó a ${esc(p.cliente)}.</p><p>Entrega: ${fecha(p.entrega)} · Devolución: ${fecha(p.devolucion)}</p>`));
      if (MAIL.test(p.correo || "")) {
        const x = await enviar([p.correo], `Préstamo de ${mq.nombre || mq.code}`, caja("Aviso de préstamo",
          `<p>Hola ${esc(p.cliente)}. Se registró a tu nombre el préstamo de <b>${equipo}</b>.</p>
           <p>Entrega: ${fecha(p.entrega)} · Devolución: <b>${fecha(p.devolucion)}</b></p>
           <p>Un día antes de la devolución te llegará un recordatorio.</p>`));
        res = { n: res.n + x.n, errs: [...res.errs, ...x.errs] };
      }
    } else if (tipo === "aviso_devolucion") {
      res = await enviar(listaDe("d"), `Aviso: ${mq.code} devuelta, por revisar`, caja("Equipo devuelto",
        `<p>${esc(p.cliente)} devolvió <b>${equipo}</b>. Falta que el encargado revise las fotos y dé el OK.</p>`));
    } else if (tipo === "ficha") {
      const pdf = String(b.pdf || "");
      if (!pdf || pdf.length > 14_000_000) return json({ error: "Falta el PDF o es demasiado grande." });
      const extra = (Array.isArray(b.extra) ? b.extra : []).map((x: unknown) => String(x).trim().toLowerCase()).filter((x: string) => MAIL.test(x)).slice(0, 10);
      const para = [...new Set([...listaDe("f"), ...(MAIL.test(p.correo || "") && b.incluirCliente !== false ? [p.correo] : []), ...extra].map((x: string) => x.toLowerCase()))];
      if (!para.length) return json({ error: "No hay correos a quién enviar." });
      const est = p.estado === "incidencia" ? "con una incidencia abierta" : p.resultado === "incidencia" ? "con una incidencia resuelta" : "conforme";
      res = await enviar(para, `Ficha del préstamo del equipo ${mq.nombre || mq.code}`, caja("Ficha del préstamo", `
        <p>Adjuntamos la ficha del préstamo de <b>${equipo}</b> a ${esc(p.cliente)}.</p>
        <p>Entrega: ${fecha(p.entrega)} · Devolución: ${fecha(p.devolucion)} · Resultado: <b>${est}</b></p>
        ${b.nota ? `<p>Nota del encargado: ${esc(b.nota)}</p>` : ""}`),
        { name: `ficha-${mq.code}-${String(p.entrega).slice(0, 10)}.pdf`, content: pdf });
    } else return json({ error: "Tipo de correo desconocido." }, 400);

    if (res.n) {
      const envios = { ...(p.envios || {}), [tipo]: new Date().toISOString() };
      await db.from("prestamos").update({ envios }).eq("id", p.id);
    }
    return res.n ? json({ ok: true, enviados: res.n, errores: res.errs }) : json({ error: res.errs.join(" · ") || "No había correos válidos." });
  } catch (e) {
    return json({ error: "Error en la función: " + ((e as Error)?.message || e) }, 500);
  }
});
