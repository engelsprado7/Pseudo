-- Cuentas de clase: usuario y contraseña generados por el docente.
--
-- Los usuarios los crea la Edge Function 'cuentas-de-clase' con la clave
-- secreta (el navegador no puede crear usuarios ajenos). Esta tabla anota
-- quién creó cada cuenta, que es lo que decide quién puede resetearle la
-- contraseña.
--
-- La cuenta no pertenece a ninguna sala: con ella el alumno entra a
-- cualquiera poniendo el código, igual que con Google.
--
-- Idempotente, como las anteriores.

create table if not exists cuentas_de_clase (
  -- Apunta a 'perfiles' y no a 'auth.users' para que PostgREST pueda traer el
  -- nombre junto con la fila, como en el resto del esquema.
  id uuid primary key references perfiles on delete cascade,
  usuario text not null unique,
  -- Si el docente borra su cuenta, las de sus alumnos siguen andando; solo
  -- se pierde quién puede resetearlas.
  creada_por uuid references perfiles on delete set null,
  creada timestamptz not null default now()
);

create index if not exists cuentas_por_creador on cuentas_de_clase (creada_por);

alter table cuentas_de_clase enable row level security;

-- Cada docente ve las cuentas que creó, para resetearlas. Nadie las escribe
-- por la API: solo la función, con la clave secreta, que se saltea RLS.
drop policy if exists "ver las cuentas que creé" on cuentas_de_clase;
create policy "ver las cuentas que creé" on cuentas_de_clase
  for select to authenticated
  using (creada_por = auth.uid());

notify pgrst, 'reload schema';
