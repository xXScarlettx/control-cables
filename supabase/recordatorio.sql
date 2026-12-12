-- Control de cables: recordatorio diario 1 día antes de la devolución.
-- Todos los días a las 12:00 UTC (9:00 en Chile en horario de verano, 8:00 en invierno)
-- llama a la función "correo" con tipo "recordatorio". La función solo avisa los préstamos
-- en uso que vencen mañana y marca cada uno, así que no se repite.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('recordatorio-devolucion')
where exists (select 1 from cron.job where jobname = 'recordatorio-devolucion');

select cron.schedule(
  'recordatorio-devolucion',
  '0 12 * * *',
  $$
  select net.http_post(
    url := 'https://gknudrrnuyblqtlpknqq.supabase.co/functions/v1/correo',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{"tipo": "recordatorio", "sitio": "https://xxscarlettx.github.io/prototipo_1_controlCables/"}'::jsonb
  );
  $$
);
