-- Registro de actividad del editor y bloqueo de pegado.
--
-- Después de usar la plataforma con una clase se vio mucho código traído de
-- una IA. Dos piezas:
--
-- 1. 'salas.bloquear_pegado': en los ejercicios de la sala, el editor del
--    alumno no acepta texto pegado de afuera ni abrir archivos. Lo decide el
--    docente; viene activado.
-- 2. 'actividad': los rastros que deja traer código hecho afuera (bloques que
--    aparecen de golpe, tecleo más rápido que una persona, irse de la página y
--    volver). Son señales para saber a quién preguntarle cómo lo resolvió, no
--    pruebas: todo se mide en el navegador del alumno.
--
-- Idempotente, como la primera.

alter table salas add column if not exists bloquear_pegado boolean not null default true;

create or replace function cambiar_bloqueo_pegado(p_sala uuid, p_bloquear boolean)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not es_docente(p_sala) then
    raise exception 'Solo un docente de la sala puede cambiar esto.';
  end if;
  update salas set bloquear_pegado = p_bloquear where id = p_sala;
end $$;

-- Una fila por evento, y solo se agregan: un alumno no puede editar ni borrar
-- lo que ya se registró. Lo que sí puede es no mandarlo (el registro vive en su
-- navegador); por eso esto es una señal y no una prueba.
--
-- 'momento' lo pone el servidor y no el navegador: el orden de los eventos
-- ("volvió de otra ventana y enseguida apareció el programa") es lo que más
-- dice, y un reloj del cliente se puede correr.
create table if not exists actividad (
  id bigint generated always as identity primary key,
  sala uuid not null references salas on delete cascade,
  ejercicio text not null references ejercicios on delete cascade,
  alumno uuid not null references perfiles on delete cascade,
  tipo text not null check (tipo in (
    'pegado', 'pegado-bloqueado', 'insercion-grande', 'tecleo-rapido',
    'salida', 'archivo', 'archivo-bloqueado'
  )),
  -- Caracteres, segundos, línea y una muestra recortada del texto. El tope
  -- evita que alguien llene la base mandando eventos enormes a mano.
  detalle jsonb not null default '{}' check (pg_column_size(detalle) <= 8192),
  momento timestamptz not null default now()
);

create index if not exists actividad_por_sala on actividad (sala, momento desc);

alter table actividad enable row level security;

-- El docente ve toda su sala; el alumno, lo suyo (sabe que se registra y
-- puede ver qué).
drop policy if exists "ver actividad" on actividad;
create policy "ver actividad" on actividad
  for select to authenticated
  using (alumno = auth.uid() or es_docente(sala));

-- Se registra a nombre propio, en una sala propia y sobre un ejercicio
-- publicado en esa sala.
drop policy if exists "registrar mi actividad" on actividad;
create policy "registrar mi actividad" on actividad
  for insert to authenticated
  with check (
    alumno = auth.uid()
    and es_miembro(sala)
    and exists (select 1 from ejercicios e where e.id = ejercicio and e.sala = actividad.sala)
  );

-- Sin política de update: nadie la reescribe. Borrar, solo el docente (para
-- limpiar al cerrar un curso).
drop policy if exists "borrar actividad" on actividad;
create policy "borrar actividad" on actividad
  for delete to authenticated
  using (es_docente(sala));

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'actividad'
  ) then
    alter publication supabase_realtime add table actividad;
  end if;
end $$;

notify pgrst, 'reload schema';
