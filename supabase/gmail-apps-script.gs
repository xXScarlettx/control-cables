// Control de cables · envío de correos desde tu Gmail
// 1. Cambia el SECRETO por una frase larga inventada (la misma va en Supabase como GMAIL_SECRETO).
// 2. Implementar → Nueva implementación → Aplicación web → Ejecutar como: Yo · Acceso: Cualquier persona.
const SECRETO = 'CAMBIA-ESTO-POR-UNA-FRASE-LARGA';

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (!d || d.secreto !== SECRETO || SECRETO.indexOf('CAMBIA-ESTO') === 0) return salida({ error: 'No autorizado.' });
    const msg = {
      to: d.para,
      subject: d.asunto,
      htmlBody: d.html,
      name: d.nombre || 'Control de cables',
    };
    if (d.adjunto && d.adjunto.content) {
      msg.attachments = [Utilities.newBlob(Utilities.base64Decode(d.adjunto.content), 'application/pdf', d.adjunto.name || 'ficha.pdf')];
    }
    MailApp.sendEmail(msg);
    return salida({ ok: true, quedan: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return salida({ error: String(err) });
  }
}

function salida(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// Ejecuta esta función una vez desde el editor para dar el permiso de enviar correos.
function probarPermiso() {
  MailApp.sendEmail(Session.getActiveUser().getEmail(), 'Control de cables: permiso listo', 'El script ya puede enviar correos.');
}
