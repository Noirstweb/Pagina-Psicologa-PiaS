-- Agenda Pía Santana — esquema, seguridad y automatización
-- Zona horaria de negocio: America/Santiago

create extension if not exists pgcrypto;
create extension if not exists pg_cron;
create extension if not exists pg_net schema extensions;

-- ───────── Tablas ─────────
create table public.admins (
  email text primary key
);

create table public.citas (
  id uuid primary key default gen_random_uuid(),
  inicio timestamptz not null,
  modo text not null check (modo in ('Presencial','Online')),
  para text not null check (para in ('Adulto','Niño, niña o adolescente')),
  nombre text not null check (char_length(nombre) between 2 and 120),
  telefono text not null check (char_length(telefono) between 8 and 30),
  correo text not null check (correo ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(correo) <= 160),
  comentario text check (char_length(comentario) <= 600),
  estado text not null default 'pendiente'
    check (estado in ('pendiente','confirmada','cambio_solicitado','cancelada','asistio','no_asistio')),
  origen text not null default 'web' check (origen in ('web','manual')),
  token uuid not null default gen_random_uuid() unique,
  recordatorio_enviado_at timestamptz,
  respondida_at timestamptz,
  created_at timestamptz not null default now()
);
-- Una sola cita activa por hora (presencial y online comparten la agenda de Pía)
create unique index citas_inicio_activa on public.citas (inicio) where estado <> 'cancelada';
create index citas_inicio_idx on public.citas (inicio);

create table public.bloqueos (
  id uuid primary key default gen_random_uuid(),
  inicio timestamptz not null,
  fin timestamptz not null,
  motivo text check (char_length(motivo) <= 200),
  created_at timestamptz not null default now(),
  check (fin > inicio)
);

create table public.envios_log (
  tipo text not null,
  fecha date not null,
  enviado_at timestamptz not null default now(),
  primary key (tipo, fecha)
);

-- ───────── Seguridad (RLS) ─────────
alter table public.admins enable row level security;
alter table public.citas enable row level security;
alter table public.bloqueos enable row level security;
alter table public.envios_log enable row level security;

create or replace function public.es_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.admins
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

create policy "admin ve su fila" on public.admins
  for select to authenticated using (lower(email) = lower(auth.jwt() ->> 'email'));
create policy "admin gestiona citas" on public.citas
  for all to authenticated using (public.es_admin()) with check (public.es_admin());
create policy "admin gestiona bloqueos" on public.bloqueos
  for all to authenticated using (public.es_admin()) with check (public.es_admin());
-- envios_log: sin políticas, solo lo usa la función de correos (service role)

-- ───────── Reglas de horario ─────────
-- Devuelve null si la hora es válida, o un código de error
create or replace function public.validar_horario(p_inicio timestamptz, p_modo text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  l timestamp := p_inicio at time zone 'America/Santiago';
  h int := extract(hour from l);
  dow int := extract(isodow from l);
begin
  -- Presencial (horario del centro): lun-vie 09:00-20:00 y sábado 09:00-14:00 (hora de inicio)
  -- Online: lun-vie 09:00-20:00, sin sábados
  if extract(minute from l) <> 0 then return 'HORA_INVALIDA'; end if;
  if dow = 7 then return 'DIA_SIN_ATENCION'; end if;
  if dow = 6 and p_modo <> 'Presencial' then return 'DIA_SIN_ATENCION'; end if;
  if h < 9 then return 'FUERA_DE_HORARIO'; end if;
  if dow = 6 and h > 14 then return 'FUERA_DE_HORARIO'; end if;
  if dow < 6 and h > 20 then return 'FUERA_DE_HORARIO'; end if;
  if exists (select 1 from public.bloqueos b
             where b.inicio < p_inicio + interval '1 hour' and b.fin > p_inicio) then
    return 'HORA_BLOQUEADA';
  end if;
  return null;
end $$;

-- Horas ocupadas (sin datos personales) para la agenda pública
create or replace function public.horas_ocupadas(p_desde date, p_hasta date)
returns table (fecha date, hora text)
language sql stable security definer set search_path = '' as $$
  with r as (
    select (p_desde::timestamp at time zone 'America/Santiago') as a,
           ((least(p_hasta, p_desde + 62) + 1)::timestamp at time zone 'America/Santiago') as b
  )
  select (c.inicio at time zone 'America/Santiago')::date,
         to_char(c.inicio at time zone 'America/Santiago', 'HH24:MI')
  from public.citas c, r
  where c.estado <> 'cancelada' and c.inicio >= r.a and c.inicio < r.b
  union
  select (s at time zone 'America/Santiago')::date,
         to_char(s at time zone 'America/Santiago', 'HH24:MI')
  from public.bloqueos bl, r,
       generate_series(date_trunc('hour', bl.inicio), bl.fin - interval '1 second', interval '1 hour') s
  where bl.fin > r.a and bl.inicio < r.b;
$$;

-- Reserva desde la web pública
create or replace function public.reservar_cita(
  p_fecha date, p_hora text, p_modo text, p_para text,
  p_nombre text, p_telefono text, p_correo text, p_comentario text default null
) returns text language plpgsql volatile security definer set search_path = '' as $$
declare
  v_inicio timestamptz;
  v_err text;
begin
  if p_hora !~ '^\d{2}:00$' then raise exception 'HORA_INVALIDA'; end if;
  v_inicio := (p_fecha + p_hora::time) at time zone 'America/Santiago';
  if v_inicio < now() + interval '2 hours' then raise exception 'MUY_PRONTO'; end if;
  if v_inicio > now() + interval '60 days' then raise exception 'MUY_LEJOS'; end if;
  v_err := public.validar_horario(v_inicio, p_modo);
  if v_err is not null then raise exception '%', v_err; end if;

  insert into public.citas (inicio, modo, para, nombre, telefono, correo, comentario)
  values (v_inicio, p_modo, p_para, trim(p_nombre), trim(p_telefono), lower(trim(p_correo)),
          nullif(trim(coalesce(p_comentario, '')), ''));
  return 'OK';
exception
  when unique_violation then raise exception 'HORA_OCUPADA';
end $$;

-- Página /confirmar: ver la cita y responder (Confirmo / Necesito cambiar)
create or replace function public.responder_cita(p_token uuid, p_accion text default null)
returns table (nombre text, fecha text, hora text, modo text, estado text)
language plpgsql volatile security definer set search_path = '' as $$
declare c public.citas;
begin
  select * into c from public.citas where token = p_token;
  if not found then raise exception 'NO_ENCONTRADA'; end if;

  if p_accion is not null then
    if p_accion not in ('confirmar','cambiar') then raise exception 'ACCION_INVALIDA'; end if;
    if c.inicio < now() then raise exception 'YA_PASO'; end if;
    if c.estado not in ('pendiente','confirmada','cambio_solicitado') then raise exception 'NO_EDITABLE'; end if;
    update public.citas
       set estado = case p_accion when 'confirmar' then 'confirmada' else 'cambio_solicitado' end,
           respondida_at = now()
     where id = c.id
     returning * into c;
  end if;

  return query select split_part(c.nombre, ' ', 1),
                      to_char(c.inicio at time zone 'America/Santiago', 'YYYY-MM-DD'),
                      to_char(c.inicio at time zone 'America/Santiago', 'HH24:MI'),
                      c.modo, c.estado;
end $$;

-- Verificación del cron (solo la usa la función de correos con service role)
create or replace function public.cron_secret_ok(p text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'cron_secret' and decrypted_secret = p);
$$;

-- Permisos de ejecución
revoke execute on function public.es_admin() from public, anon;
revoke execute on function public.validar_horario(timestamptz, text) from public, anon, authenticated;
revoke execute on function public.cron_secret_ok(text) from public, anon, authenticated;
grant execute on function public.es_admin() to authenticated;
grant execute on function public.horas_ocupadas(date, date) to anon, authenticated;
grant execute on function public.reservar_cita(date, text, text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.responder_cita(uuid, text) to anon, authenticated;
grant execute on function public.cron_secret_ok(text) to service_role;

-- Solo la función de correos (service role) lee las citas de un día
create or replace function public.citas_del_dia(p_fecha date)
returns setof public.citas language sql stable security definer set search_path = '' as $$
  select * from public.citas
  where inicio >= (p_fecha::timestamp at time zone 'America/Santiago')
    and inicio < ((p_fecha + 1)::timestamp at time zone 'America/Santiago')
  order by inicio;
$$;
revoke execute on function public.citas_del_dia(date) from public, anon, authenticated;
grant execute on function public.citas_del_dia(date) to service_role;

-- ───────── Automatización ─────────
-- Secreto aleatorio en Vault para que el cron se identifique ante la función
select vault.create_secret(encode(gen_random_bytes(24),'hex'), 'cron_secret', 'Secreto para que pg_cron llame a la función correos');

-- Corre cada hora; la función decide según la hora de Santiago (08:00 resumen, 16:00 recordatorios),
-- así no se descuadra con el cambio de horario de verano/invierno.
select cron.schedule('correos-cada-hora', '0 * * * *', $cron$
  select net.http_post(
    url := 'https://vhabfthqbwtyhonlaxdk.supabase.co/functions/v1/correos',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
$cron$);
