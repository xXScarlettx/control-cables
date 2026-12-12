-- Control de cables: base de datos en Supabase
-- Pega todo este archivo en el SQL Editor de Supabase y ejecútalo una vez.

-- 1. Tablas ---------------------------------------------------------------

create table if not exists public.encargados (
  user_id uuid primary key references auth.users on delete cascade,
  creado  timestamptz not null default now()
);

create table if not exists public.maquinas (
  code     text primary key,
  n        int  not null unique,
  nombre   text not null,
  cables   jsonb not null default '[]',
  datos    jsonb not null default '{}',
  ref      jsonb not null default '{}',
  foto     text,
  baja     boolean not null default false,
  ejemplo  boolean not null default false,
  creada   timestamptz not null default now()
);

create table if not exists public.prestamos (
  id          text primary key,
  maquina     text not null references public.maquinas(code),
  cliente     text not null,
  entrega     date not null,
  devolucion  date not null,
  estado      text not null default 'en_uso'
              check (estado in ('en_uso','por_revisar','incidencia','cerrado')),
  codigo      text not null,
  salida      jsonb not null default '{}',
  regreso     jsonb not null default '{}',
  devuelto_en timestamptz,
  atraso      int,
  resultado   text,
  nota        text,
  incidencia  jsonb,
  revisado_en timestamptz,
  resuelta_en timestamptz,
  ejemplo     boolean not null default false,
  creado      timestamptz not null default now()
);
-- Un código de préstamo no se puede repetir entre préstamos abiertos
create unique index if not exists prestamos_codigo_activo
  on public.prestamos (codigo) where estado = 'en_uso';

-- Correos: el de quien recibe y qué correos ya se enviaron
alter table public.prestamos add column if not exists correo text;
alter table public.prestamos add column if not exists envios jsonb not null default '{}';

create table if not exists public.config (
  clave text primary key,
  valor jsonb
);

-- Intentos fallidos de código (para bloquear a quien intente adivinar)
create table if not exists public.intentos (
  id      bigserial primary key,
  maquina text not null,
  ts      timestamptz not null default now()
);

-- 2. ¿Quién es encargado? -------------------------------------------------

create or replace function public.es_encargado() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.encargados where user_id = auth.uid());
$$;

-- La primera cuenta que lo pida queda como encargada. Después nadie más puede.
create or replace function public.reclamar_encargado() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return false; end if;
  if exists (select 1 from public.encargados) then
    return public.es_encargado();
  end if;
  insert into public.encargados(user_id) values (auth.uid());
  return true;
end $$;

-- 3. Reglas de seguridad (RLS) --------------------------------------------

alter table public.encargados enable row level security;
alter table public.maquinas   enable row level security;
alter table public.prestamos  enable row level security;
alter table public.config     enable row level security;
alter table public.intentos   enable row level security;

drop policy if exists "ver mi fila" on public.encargados;
create policy "ver mi fila" on public.encargados
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "encargado maquinas" on public.maquinas;
create policy "encargado maquinas" on public.maquinas
  for all to authenticated using (public.es_encargado()) with check (public.es_encargado());

drop policy if exists "encargado prestamos" on public.prestamos;
create policy "encargado prestamos" on public.prestamos
  for all to authenticated using (public.es_encargado()) with check (public.es_encargado());

drop policy if exists "encargado config" on public.config;
create policy "encargado config" on public.config
  for all to authenticated using (public.es_encargado()) with check (public.es_encargado());
-- intentos: sin políticas, solo lo usan las funciones del portal

-- Permisos de la API (las reglas de arriba deciden qué filas ve cada uno)
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.maquinas, public.prestamos, public.config to authenticated;
grant select on public.encargados to authenticated;
revoke all on public.maquinas, public.prestamos, public.config, public.encargados, public.intentos from anon;

-- 4. Portal del usuario (entra con el código de préstamo) -----------------

create or replace function public.norm_codigo(p text) returns text
language sql immutable as $$
  select case when length(x) = 6 then substr(x,1,3) || '-' || substr(x,4,3) else x end
  from (select upper(regexp_replace(coalesce(p,''), '[^A-Za-z0-9]', '', 'g')) as x) t;
$$;

create or replace function public.portal_abrir(p_maquina text, p_codigo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_maq text := upper(trim(p_maquina));
  v_cod text := public.norm_codigo(p_codigo);
  v_p public.prestamos;
  v_m public.maquinas;
  v_pol text;
begin
  if (select count(*) from public.intentos
      where maquina = v_maq and ts > now() - interval '10 minutes') >= 5 then
    return jsonb_build_object('error', 'Demasiados intentos. Espera 10 minutos y vuelve a probar.');
  end if;
  select * into v_p from public.prestamos
    where maquina = v_maq and codigo = v_cod and estado = 'en_uso';
  if not found then
    insert into public.intentos(maquina) values (v_maq);
    return jsonb_build_object('error', 'El código no es correcto o el préstamo ya está cerrado.');
  end if;
  select * into v_m from public.maquinas where code = v_p.maquina;
  select valor->>'texto' into v_pol from public.config where clave = 'politicas';
  return jsonb_build_object(
    'prestamo', jsonb_build_object('id', v_p.id, 'maquina', v_p.maquina, 'entrega', v_p.entrega,
                                   'devolucion', v_p.devolucion, 'regreso', v_p.regreso,
                                   'estado', v_p.estado, 'creado', v_p.creado),
    'maquina',  jsonb_build_object('code', v_m.code, 'nombre', v_m.nombre, 'cables', v_m.cables,
                                   'foto', v_m.foto, 'datos', jsonb_build_object('politicas', v_m.datos->>'politicas')),
    'politicas', v_pol);
end $$;

create or replace function public.portal_foto(p_maquina text, p_codigo text, p_cable text, p_foto jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_maq text := upper(trim(p_maquina));
  v_cab text := upper(trim(p_cable));
  v_p public.prestamos;
  v_url text := p_foto->>'url';
begin
  select * into v_p from public.prestamos
    where maquina = v_maq and codigo = public.norm_codigo(p_codigo) and estado = 'en_uso' for update;
  if not found then
    return jsonb_build_object('error', 'El préstamo ya no está abierto.');
  end if;
  if v_cab <> v_maq and v_cab <> v_maq || '-G' and not exists (select 1 from public.maquinas m, jsonb_array_elements(m.cables) c
                 where m.code = v_maq and c->>'code' = v_cab) then
    return jsonb_build_object('error', 'Ese cable no es de este equipo.');
  end if;
  if v_url is null or v_url not like '%/storage/v1/object/public/fotos/devoluciones/%' then
    return jsonb_build_object('error', 'La foto no es válida.');
  end if;
  update public.prestamos
     set regreso = regreso || jsonb_build_object(v_cab, jsonb_build_object(
           'url', v_url, 'ts', (extract(epoch from now()) * 1000)::bigint,
           'manual', coalesce((p_foto->>'manual')::boolean, false)))
   where id = v_p.id
   returning * into v_p;
  return jsonb_build_object('ok', true, 'regreso', v_p.regreso);
end $$;

create or replace function public.portal_enviar(p_maquina text, p_codigo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_maq text := upper(trim(p_maquina));
  v_p public.prestamos;
  v_faltan int;
begin
  select * into v_p from public.prestamos
    where maquina = v_maq and codigo = public.norm_codigo(p_codigo) and estado = 'en_uso' for update;
  if not found then
    return jsonb_build_object('error', 'El préstamo ya no está abierto.');
  end if;
  select count(*) into v_faltan
    from public.maquinas m, jsonb_array_elements(m.cables) c
   where m.code = v_maq and not (v_p.regreso ? (c->>'code'));
  if v_faltan > 0 then
    return jsonb_build_object('error', case when v_faltan = 1 then 'Falta 1 cable por fotografiar.' else 'Faltan ' || v_faltan || ' cables por fotografiar.' end);
  end if;
  if not (v_p.regreso ? v_maq) then
    return jsonb_build_object('error', 'Falta la foto de la máquina completa.');
  end if;
  if not (v_p.regreso ? (v_maq || '-G')) then
    return jsonb_build_object('error', 'Falta la foto general de los 6 cables.');
  end if;
  update public.prestamos
     set estado = 'por_revisar', devuelto_en = now(),
         atraso = greatest(0, (now() at time zone 'America/Santiago')::date - devolucion)
   where id = v_p.id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.portal_abrir(text,text) from public;
revoke all on function public.portal_foto(text,text,text,jsonb) from public;
revoke all on function public.portal_enviar(text,text) from public;
grant execute on function public.portal_abrir(text,text) to anon, authenticated;
grant execute on function public.portal_foto(text,text,text,jsonb) to anon, authenticated;
grant execute on function public.portal_enviar(text,text) to anon, authenticated;
grant execute on function public.reclamar_encargado() to authenticated;
grant execute on function public.es_encargado() to authenticated;

-- 5. Fotos (Storage) ------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', false, 3145728, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 3145728, allowed_mime_types = array['image/jpeg'];

drop policy if exists "encargado fotos" on storage.objects;
create policy "encargado fotos" on storage.objects
  for all to authenticated
  using (bucket_id = 'fotos' and public.es_encargado())
  with check (bucket_id = 'fotos' and public.es_encargado());

-- El usuario solo puede subir fotos nuevas a la carpeta devoluciones/
drop policy if exists "usuario sube devoluciones" on storage.objects;
create policy "usuario sube devoluciones" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'fotos' and (storage.foldername(name))[1] = 'devoluciones');

-- 6. Tiempo real para el panel del encargado ------------------------------

do $$
begin
  begin alter publication supabase_realtime add table public.maquinas;  exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.prestamos; exception when duplicate_object then null; end;
end $$;

-- 7. La función "correo" (Edge Function) lee con service_role
grant usage on schema public to service_role;
grant select, insert, update, delete on public.encargados, public.maquinas, public.prestamos, public.config to service_role;
