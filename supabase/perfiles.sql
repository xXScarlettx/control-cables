-- Control de cables: apartado "Perfiles" protegido con una contraseña única.
-- La contraseña NO se guarda: solo una sal y su huella SHA-256.
-- Reemplaza SAL_AQUI y HUELLA_AQUI antes de ejecutarlo en el SQL Editor.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.clave_perfiles (
  id     int primary key default 1 check (id = 1),
  sal    text not null,
  huella text not null
);
alter table public.clave_perfiles enable row level security;
revoke all on public.clave_perfiles from anon, authenticated;

insert into public.clave_perfiles(id, sal, huella)
values (1, 'SAL_AQUI', 'HUELLA_AQUI')
on conflict (id) do update set sal = excluded.sal, huella = excluded.huella;

drop function if exists public.ver_perfiles(text);
create or replace function public.ver_perfiles(clave text)
returns table(id uuid, correo text, ingreso timestamptz, ultimo timestamptz, encargado boolean, bloqueado boolean)
language plpgsql security definer set search_path = public, extensions as $$
declare v_sal text; v_huella text;
begin
  if not public.es_encargado() then
    raise exception 'Solo el encargado puede ver los perfiles.';
  end if;
  select c.sal, c.huella into v_sal, v_huella from public.clave_perfiles c where c.id = 1;
  if v_sal is null or encode(extensions.digest(v_sal || coalesce(clave,''), 'sha256'), 'hex') <> v_huella then
    perform pg_sleep(1);
    raise exception 'Contraseña incorrecta.';
  end if;
  return query
    select u.id, u.email::text, u.created_at, u.last_sign_in_at,
           exists (select 1 from public.encargados e where e.user_id = u.id),
           coalesce(u.banned_until > now(), false)
    from auth.users u
    order by u.created_at;
end $$;

revoke all on function public.ver_perfiles(text) from public, anon;
grant execute on function public.ver_perfiles(text) to authenticated;

-- Bloquear / desbloquear un perfil: no podrá volver a iniciar sesión.
create or replace function public.bloquear_perfil(clave text, perfil uuid, bloquear boolean)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare v_sal text; v_huella text;
begin
  if not public.es_encargado() then
    raise exception 'Solo el encargado puede bloquear perfiles.';
  end if;
  select c.sal, c.huella into v_sal, v_huella from public.clave_perfiles c where c.id = 1;
  if v_sal is null or encode(extensions.digest(v_sal || coalesce(clave,''), 'sha256'), 'hex') <> v_huella then
    perform pg_sleep(1);
    raise exception 'Contraseña incorrecta.';
  end if;
  if exists (select 1 from public.encargados e where e.user_id = perfil) then
    raise exception 'No puedes bloquear al encargado.';
  end if;
  update auth.users
     set banned_until = case when bloquear then now() + interval '100 years' else null end
   where id = perfil;
  if bloquear then
    delete from auth.sessions where user_id = perfil;
    delete from auth.refresh_tokens where user_id::text = perfil::text;
  end if;
end $$;

revoke all on function public.bloquear_perfil(text, uuid, boolean) from public, anon;
grant execute on function public.bloquear_perfil(text, uuid, boolean) to authenticated;
