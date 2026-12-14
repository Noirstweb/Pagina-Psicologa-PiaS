-- Boxes del centro: solo administración (los pacientes nunca eligen box)
-- Reglas garantizadas por la base de datos:
--   1. Un box no puede tener dos reservas que se crucen.
--   2. Un profesional no puede estar en dos reservas a la vez.
--   3. Un paciente no puede tener dos reservas a la vez.
--   4. Todas las sesiones duran exactamente 1 hora.
--   5. Niños, niñas y adolescentes solo usan boxes "solo niños", y esos boxes son exclusivos para ellos.

create extension if not exists btree_gist with schema extensions;

create table public.boxes (
  id serial primary key,
  nombre text not null unique check (char_length(nombre) between 1 and 60),
  solo_ninos boolean not null default false,
  activo boolean not null default true,
  orden int not null default 0
);

create table public.profesionales (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (char_length(nombre) between 2 and 120),
  correo text unique,
  activo boolean not null default true
);

create table public.pacientes (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (char_length(nombre) between 2 and 120),
  telefono text,
  correo text,
  es_nino boolean not null default false,
  created_at timestamptz not null default now()
);
create index pacientes_nombre_idx on public.pacientes (lower(nombre));

create table public.reservas_box (
  id uuid primary key default gen_random_uuid(),
  box_id int not null references public.boxes(id),
  profesional_id uuid not null references public.profesionales(id),
  paciente_id uuid not null references public.pacientes(id),
  cita_id uuid references public.citas(id) on delete set null,
  horario tstzrange not null,
  estado text not null default 'activa' check (estado in ('activa','cancelada')),
  serie_id uuid,
  nota text check (char_length(nota) <= 300),
  created_at timestamptz not null default now(),
  constraint sesion_de_una_hora check (not isempty(horario) and (estado = 'cancelada' or upper(horario) - lower(horario) = interval '1 hour')),
  constraint box_sin_choque exclude using gist (box_id with =, horario with &&) where (estado = 'activa'),
  constraint profesional_sin_choque exclude using gist (profesional_id with =, horario with &&) where (estado = 'activa'),
  constraint paciente_sin_choque exclude using gist (paciente_id with =, horario with &&) where (estado = 'activa')
);
create index reservas_box_horario_idx on public.reservas_box using gist (horario);
create unique index reservas_box_cita_activa on public.reservas_box (cita_id) where estado = 'activa' and cita_id is not null;

-- Regla del box de niños
create or replace function public.validar_box_paciente()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_nino boolean; v_solo boolean; v_activo boolean;
begin
  if new.estado <> 'activa' then return new; end if;
  select es_nino into v_nino from public.pacientes where id = new.paciente_id;
  select solo_ninos, activo into v_solo, v_activo from public.boxes where id = new.box_id;
  if not v_activo then raise exception 'BOX_INACTIVO'; end if;
  if v_nino and not v_solo then raise exception 'NINO_REQUIERE_BOX_NINOS'; end if;
  if not v_nino and v_solo then raise exception 'BOX_EXCLUSIVO_NINOS'; end if;
  return new;
end $$;

create trigger reservas_box_regla_ninos
  before insert or update on public.reservas_box
  for each row execute function public.validar_box_paciente();

-- Si se cancela la cita web, se libera su box
create or replace function public.liberar_box_de_cita()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.estado = 'cancelada' and old.estado <> 'cancelada' then
    update public.reservas_box set estado = 'cancelada' where cita_id = new.id and estado = 'activa';
  end if;
  return new;
end $$;

create trigger citas_libera_box
  after update of estado on public.citas
  for each row execute function public.liberar_box_de_cita();

-- Solo administración
alter table public.boxes enable row level security;
alter table public.profesionales enable row level security;
alter table public.pacientes enable row level security;
alter table public.reservas_box enable row level security;

create policy "admin boxes" on public.boxes for all to authenticated using (public.es_admin()) with check (public.es_admin());
create policy "admin profesionales" on public.profesionales for all to authenticated using (public.es_admin()) with check (public.es_admin());
create policy "admin pacientes" on public.pacientes for all to authenticated using (public.es_admin()) with check (public.es_admin());
create policy "admin reservas_box" on public.reservas_box for all to authenticated using (public.es_admin()) with check (public.es_admin());

revoke all on public.boxes, public.profesionales, public.pacientes, public.reservas_box from anon;
revoke execute on function public.validar_box_paciente() from public, anon, authenticated;
revoke execute on function public.liberar_box_de_cita() from public, anon, authenticated;

-- Datos iniciales (editables desde el panel)
insert into public.boxes (nombre, solo_ninos, orden) values
  ('Box 1', false, 1),
  ('Box 2 (niños)', true, 2),
  ('Box 3', false, 3);
insert into public.profesionales (nombre, correo) values ('Pía Santana Estay', 'pia@noirstweb.com');
