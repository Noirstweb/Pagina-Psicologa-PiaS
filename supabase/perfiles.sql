-- Perfiles del panel
--   director:  ve y modifica todas las reservas de box, administra boxes y profesionales.
--   psicologo: ve la grilla (horas ajenas sin datos del paciente) y solo crea, edita o cancela sus propias reservas.
--   agenda_web: el profesional dueño de la agenda pública del sitio (Pía). Él y los directores gestionan citas, bloqueos y correos.
-- Cada usuario del panel es una fila en profesionales con su correo de login (Supabase Auth).

alter table public.profesionales
  add column rol text not null default 'psicologo' check (rol in ('director','psicologo')),
  add column agenda_web boolean not null default false;
create unique index profesionales_correo_lower on public.profesionales (lower(correo)) where correo is not null;
update public.profesionales set rol = 'director', agenda_web = true where lower(correo) = 'pia@noirstweb.com';

create or replace function public.mi_profesional_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.profesionales
  where activo and correo is not null and lower(correo) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;
$$;

create or replace function public.es_director()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profesionales
                 where activo and rol = 'director' and lower(correo) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

-- es_admin = puede gestionar la agenda web (citas, bloqueos, correos)
create or replace function public.es_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profesionales
                 where activo and (rol = 'director' or agenda_web)
                   and lower(correo) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

create or replace function public.mi_perfil()
returns table (id uuid, nombre text, rol text, agenda_web boolean, gestiona_web boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.nombre, p.rol, p.agenda_web, (p.rol = 'director' or p.agenda_web)
  from public.profesionales p
  where p.activo and lower(p.correo) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;
$$;

alter table public.pacientes add column creado_por uuid references public.profesionales(id) default public.mi_profesional_id();

-- Grilla del día para cualquier usuario del panel: las horas ajenas no muestran al paciente (salvo a directores)
create or replace function public.grilla_dia(p_desde timestamptz, p_hasta timestamptz)
returns table (id uuid, box_id int, inicio timestamptz, fin timestamptz, propia boolean,
               profesional_id uuid, profesional text, paciente_id uuid, paciente text, telefono text,
               serie_id uuid, cita_id uuid)
language sql stable security definer set search_path = '' as $$
  with yo as (select public.mi_profesional_id() as id, public.es_director() as dir)
  select r.id, r.box_id, lower(r.horario), upper(r.horario), r.profesional_id = yo.id,
         r.profesional_id, pr.nombre,
         case when yo.dir or r.profesional_id = yo.id then r.paciente_id end,
         case when yo.dir or r.profesional_id = yo.id then pa.nombre end,
         case when yo.dir or r.profesional_id = yo.id then pa.telefono end,
         r.serie_id, r.cita_id
  from public.reservas_box r
  join public.profesionales pr on pr.id = r.profesional_id
  join public.pacientes pa on pa.id = r.paciente_id, yo
  where yo.id is not null and r.estado = 'activa'
    and r.horario && tstzrange(p_desde, p_hasta) and p_hasta - p_desde <= interval '8 days';
$$;

-- Un psicólogo no puede ligar su reserva a una cita de la agenda web
create or replace function public.validar_cita_reserva()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.cita_id is not null and (tg_op = 'INSERT' or new.cita_id is distinct from old.cita_id)
     and auth.uid() is not null and not public.es_admin() then
    raise exception 'SIN_PERMISO_CITA';
  end if;
  return new;
end $$;
create trigger reservas_box_cita_permiso before insert or update on public.reservas_box
  for each row execute function public.validar_cita_reserva();

-- Políticas por rol
drop policy "admin boxes" on public.boxes;
drop policy "admin profesionales" on public.profesionales;
drop policy "admin pacientes" on public.pacientes;
drop policy "admin reservas_box" on public.reservas_box;

create policy "panel ve boxes" on public.boxes for select to authenticated using (public.mi_profesional_id() is not null);
create policy "director edita boxes" on public.boxes for all to authenticated using (public.es_director()) with check (public.es_director());

create policy "panel ve profesionales" on public.profesionales for select to authenticated using (public.mi_profesional_id() is not null);
create policy "director edita profesionales" on public.profesionales for all to authenticated using (public.es_director()) with check (public.es_director());

create policy "ve sus pacientes" on public.pacientes for select to authenticated using (
  public.es_director() or creado_por = public.mi_profesional_id()
  or exists (select 1 from public.reservas_box r where r.paciente_id = pacientes.id and r.profesional_id = public.mi_profesional_id()));
create policy "crea pacientes" on public.pacientes for insert to authenticated with check (
  public.es_director() or (public.mi_profesional_id() is not null and creado_por = public.mi_profesional_id()));
create policy "edita sus pacientes" on public.pacientes for update to authenticated
  using (public.es_director() or creado_por = public.mi_profesional_id())
  with check (public.es_director() or creado_por = public.mi_profesional_id());

create policy "ve sus reservas" on public.reservas_box for select to authenticated
  using (public.es_director() or profesional_id = public.mi_profesional_id());
create policy "crea sus reservas" on public.reservas_box for insert to authenticated
  with check (public.es_director() or profesional_id = public.mi_profesional_id());
create policy "edita sus reservas" on public.reservas_box for update to authenticated
  using (public.es_director() or profesional_id = public.mi_profesional_id())
  with check (public.es_director() or profesional_id = public.mi_profesional_id());

revoke execute on function public.mi_profesional_id(), public.es_director(), public.mi_perfil(), public.grilla_dia(timestamptz, timestamptz) from public, anon;
grant execute on function public.mi_profesional_id(), public.es_director(), public.mi_perfil(), public.grilla_dia(timestamptz, timestamptz) to authenticated;
revoke execute on function public.validar_cita_reserva() from public, anon, authenticated;

-- La tabla admins queda reemplazada por profesionales.rol / agenda_web
drop table public.admins;
