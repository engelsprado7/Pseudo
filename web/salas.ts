/**
 * Salas de clase: publicar ejercicios y programas, y verlos aparecer en vivo.
 *
 * Cada operación devuelve un `Resultado` en vez de lanzar. El motivo es el
 * mismo de siempre: un error de red o un permiso denegado tienen que poder
 * mostrarse como un mensaje en español, no romper el editor.
 *
 * El contenido de un ejercicio es el `.md` tal cual, el mismo formato de
 * `ejercicios/*.md`. Publicar no inventa un formato nuevo: lo que se guarda lo
 * lee `leerEjercicio()` sin tocar nada.
 */
import type { RealtimeChannel } from "@supabase/supabase-js";
import { cliente } from "./nube.ts";
import type { EventoActividad, FilaActividad } from "../src/actividad.ts";

export type Resultado<T> = { ok: true; dato: T } | { ok: false; mensaje: string };

export interface Sala {
  id: string;
  codigo: string;
  nombre: string;
  rol: "docente" | "alumno";
  /** Si los alumnos ven las entregas de sus compañeros. */
  entregasVisibles: boolean;
  /** Si en los ejercicios de la sala el alumno no puede pegar texto de afuera. */
  bloquearPegado: boolean;
}

export interface Publicacion {
  id: string;
  titulo: string;
  autor: string;
  /** Id del autor, para saber si se puede editar sin que RLS tenga que negarlo. */
  autorId: string;
  creado: string;
}

const SIN_NUBE = "No hay nube configurada en este sitio.";

/** Traduce el error de Postgres a algo que un docente pueda entender. */
function explicarError(mensaje: string): string {
  if (/row-level security|permission denied/i.test(mensaje)) {
    return "No tenés permiso para eso. ¿Seguís siendo miembro de la sala?";
  }
  if (/Failed to fetch|NetworkError/i.test(mensaje)) {
    return "No se pudo conectar. Revisá la conexión a internet.";
  }
  return mensaje;
}

// ------------------------------------------------------------------
// Salas
// ------------------------------------------------------------------

/**
 * Las salas donde estoy, con **mi** rol en cada una.
 *
 * El filtro por usuario es imprescindible, no una optimización: la política de
 * `miembros` deja ver todas las filas de una sala propia —hace falta para la
 * lista de miembros—, así que sin él esta consulta devuelve una fila por cada
 * integrante. En una sala de dos, un alumno recibía también la fila del docente
 * y terminaba tomando ese rol como propio: le aparecían los botones de
 * administrar y el panel de la clase.
 */
export async function misSalas(): Promise<Resultado<Sala[]>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data: sesion } = await c.auth.getUser();
  if (sesion.user === null) return { ok: true, dato: [] };

  const { data, error } = await c
    .from("miembros")
    // `*` y no la lista de columnas: si la migración de actividad todavía no
    // se aplicó, pedir `bloquear_pegado` por nombre haría fallar la consulta
    // entera y nadie vería sus salas. Así, sin la columna, se asume bloqueado.
    .select("rol, salas ( * )")
    .eq("usuario", sesion.user.id);

  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };

  const salas: Sala[] = [];
  for (const fila of data as unknown as Array<{
    rol: "docente" | "alumno";
    salas: {
      id: string;
      codigo: string;
      nombre: string;
      entregas_visibles: boolean;
      bloquear_pegado?: boolean;
    } | null;
  }>) {
    if (fila.salas === null) continue;
    const { id, codigo, nombre, entregas_visibles, bloquear_pegado } = fila.salas;
    salas.push({
      id,
      codigo,
      nombre,
      rol: fila.rol,
      entregasVisibles: entregas_visibles,
      bloquearPegado: bloquear_pegado ?? true,
    });
  }
  return { ok: true, dato: salas };
}

export async function crearSala(nombre: string): Promise<Resultado<Sala>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data, error } = await c.rpc("crear_sala", { p_nombre: nombre }).single();
  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };

  const fila = data as { id: string; codigo: string };
  return {
    ok: true,
    dato: { id: fila.id, codigo: fila.codigo, nombre, rol: "docente", entregasVisibles: false, bloquearPegado: true },
  };
}

export async function unirseASala(codigo: string): Promise<Resultado<string>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data, error } = await c.rpc("unirse_a_sala", { p_codigo: codigo });
  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: data as string };
}

// ------------------------------------------------------------------
// Miembros
// ------------------------------------------------------------------

export interface Miembro {
  id: string;
  nombre: string;
  rol: "docente" | "alumno";
}

export async function listarMiembros(sala: string): Promise<Resultado<Miembro[]>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data, error } = await c
    .from("miembros")
    .select("usuario, rol, perfiles:usuario ( nombre )")
    .eq("sala", sala);

  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };

  const filas = data as unknown as Array<{
    usuario: string;
    rol: "docente" | "alumno";
    perfiles: { nombre: string | null } | null;
  }>;
  return {
    ok: true,
    // Docentes primero, y dentro de cada grupo por nombre: la lista se lee
    // buscando quién manda antes que buscando a alguien en particular.
    dato: filas
      .map((f) => ({ id: f.usuario, nombre: f.perfiles?.nombre ?? "Alguien", rol: f.rol }))
      .sort((a, b) =>
        a.rol === b.rol ? a.nombre.localeCompare(b.nombre) : a.rol === "docente" ? -1 : 1,
      ),
  };
}

export async function cambiarRol(
  sala: string,
  usuario: string,
  rol: "docente" | "alumno",
): Promise<Resultado<null>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { error } = await c.rpc("cambiar_rol", {
    p_sala: sala,
    p_usuario: usuario,
    p_rol: rol,
  });
  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: null };
}

export async function quitarMiembro(sala: string, usuario: string): Promise<Resultado<null>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { error } = await c.rpc("quitar_miembro", { p_sala: sala, p_usuario: usuario });
  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: null };
}

/**
 * Abre o cierra la vista de las entregas para el resto de la clase.
 *
 * Con un ejercicio en curso, ver el código de los compañeros es una invitación a
 * copiar; terminado el ejercicio, comparar soluciones es una buena actividad. Lo
 * decide el docente, y lo hace cumplir RLS, no la interfaz.
 */
export async function verEntregas(sala: string, visibles: boolean): Promise<Resultado<null>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { error } = await c.rpc("ver_entregas", { p_sala: sala, p_visibles: visibles });
  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: null };
}

/** Solo el docente decide si en la sala se puede pegar. */
export async function bloquearPegado(sala: string, bloquear: boolean): Promise<Resultado<null>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { error } = await c.rpc("cambiar_bloqueo_pegado", { p_sala: sala, p_bloquear: bloquear });
  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: null };
}

// ------------------------------------------------------------------
// Registro de actividad
// ------------------------------------------------------------------

/**
 * Manda un evento del editor. Silencioso, como el progreso: si falla la red,
 * el alumno sigue trabajando y el evento se pierde.
 */
export async function registrarActividad(
  sala: string,
  ejercicio: string,
  evento: EventoActividad,
): Promise<void> {
  const c = await cliente();
  if (c === null) return;
  const { data: sesion } = await c.auth.getUser();
  if (sesion.user === null) return;
  const { tipo, momento: _momento, ...detalle } = evento;
  await c.from("actividad").insert({
    sala,
    ejercicio,
    alumno: sesion.user.id,
    tipo,
    detalle,
  });
}

export async function listarActividad(sala: string): Promise<Resultado<FilaActividad[]>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data, error } = await c
    .from("actividad")
    .select("ejercicio, alumno, tipo, detalle, momento")
    .eq("sala", sala)
    .order("momento", { ascending: true })
    .limit(5000);

  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: data as unknown as FilaActividad[] };
}

// ------------------------------------------------------------------
// Progreso de la clase
// ------------------------------------------------------------------

export interface FilaProgreso {
  ejercicio: string;
  alumno: string;
  aprobados: number;
  total: number;
  fallados: string[];
  intentos: number;
}

/** Resumen por ejercicio, que es como el docente lo mira. */
export interface ResumenEjercicio {
  ejercicio: string;
  titulo: string;
  aprobaron: number;
  intentaron: number;
  /** Casos que más gente falla, del peor al mejor. */
  casosDificiles: Array<{ nombre: string; cuantos: number }>;
}

/** Registra cómo le fue al alumno. Silencioso: no debe estorbar al verificar. */
export async function registrarProgreso(
  sala: string,
  ejercicio: string,
  aprobados: number,
  total: number,
  fallados: string[],
): Promise<void> {
  const c = await cliente();
  if (c === null) return;
  await c.rpc("registrar_progreso", {
    p_sala: sala,
    p_ejercicio: ejercicio,
    p_aprobados: aprobados,
    p_total: total,
    p_fallados: fallados,
  });
}

export async function listarProgreso(sala: string): Promise<Resultado<FilaProgreso[]>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data, error } = await c
    .from("progreso")
    .select("ejercicio, alumno, aprobados, total, fallados, intentos")
    .eq("sala", sala);

  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: data as unknown as FilaProgreso[] };
}

/**
 * Agrupa las filas por ejercicio.
 *
 * Se hace en el cliente y no en SQL porque la clase entra en una consulta y la
 * cuenta es trivial: una vista o una función serían más piezas que mantener
 * para ahorrar milisegundos que nadie va a notar.
 */
export function resumirProgreso(
  filas: FilaProgreso[],
  titulos: Map<string, string>,
): ResumenEjercicio[] {
  const porEjercicio = new Map<string, FilaProgreso[]>();
  for (const f of filas) {
    const lista = porEjercicio.get(f.ejercicio) ?? [];
    lista.push(f);
    porEjercicio.set(f.ejercicio, lista);
  }

  const resumen: ResumenEjercicio[] = [];
  for (const [ejercicio, lista] of porEjercicio) {
    const cuenta = new Map<string, number>();
    for (const f of lista) {
      for (const caso of f.fallados) cuenta.set(caso, (cuenta.get(caso) ?? 0) + 1);
    }
    resumen.push({
      ejercicio,
      titulo: titulos.get(ejercicio) ?? "Ejercicio",
      aprobaron: lista.filter((f) => f.total > 0 && f.aprobados === f.total).length,
      intentaron: lista.length,
      casosDificiles: [...cuenta.entries()]
        .map(([nombre, cuantos]) => ({ nombre, cuantos }))
        .sort((a, b) => b.cuantos - a.cuantos)
        .slice(0, 3),
    });
  }
  return resumen.sort((a, b) => a.titulo.localeCompare(b.titulo));
}

// ------------------------------------------------------------------
// Publicaciones
// ------------------------------------------------------------------

/** Filas crudas con el perfil embebido, como las devuelve PostgREST. */
interface FilaPublicacion {
  id: string;
  titulo: string | null;
  autor: string;
  creado: string;
  perfiles: { nombre: string | null } | null;
}

const CAMPOS = "id, titulo, autor, creado, perfiles:autor ( nombre )";

function aPublicaciones(filas: FilaPublicacion[], porDefecto: string): Publicacion[] {
  return filas.map((f) => ({
    id: f.id,
    titulo: f.titulo ?? porDefecto,
    autor: f.perfiles?.nombre ?? "Alguien",
    autorId: f.autor,
    creado: f.creado,
  }));
}

export async function listarEjercicios(sala: string): Promise<Resultado<Publicacion[]>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data, error } = await c
    .from("ejercicios")
    .select(CAMPOS)
    .eq("sala", sala)
    .order("creado", { ascending: false })
    .limit(100);

  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: aPublicaciones(data as unknown as FilaPublicacion[], "Sin título") };
}

export async function listarProgramas(sala: string): Promise<Resultado<Publicacion[]>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data, error } = await c
    .from("programas")
    .select(CAMPOS)
    .eq("sala", sala)
    .order("creado", { ascending: false })
    .limit(100);

  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: aPublicaciones(data as unknown as FilaPublicacion[], "Sin título") };
}

/**
 * Guarda un ejercicio sin sala: queda en el taller privado del autor.
 *
 * Es el mismo registro que uno publicado, solo que sin sala. Publicarlo después
 * es agregarle una, no copiarlo a otro lado.
 */
export async function guardarEjercicioPersonal(
  titulo: string,
  contenido: string,
  codigo: string | null,
): Promise<Resultado<string>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data: sesion } = await c.auth.getUser();
  if (sesion.user === null) return { ok: false, mensaje: "Hay que iniciar sesión." };

  const { data, error } = await c
    .from("ejercicios")
    .insert({ sala: null, autor: sesion.user.id, titulo, contenido, codigo })
    .select("id")
    .single();

  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: (data as { id: string }).id };
}

/** Ejercicios propios sin publicar. */
export async function misEjercicios(): Promise<Resultado<Publicacion[]>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data, error } = await c
    .from("ejercicios")
    .select(CAMPOS)
    .is("sala", null)
    .order("creado", { ascending: false })
    .limit(100);

  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: aPublicaciones(data as unknown as FilaPublicacion[], "Sin título") };
}

export async function publicarEjercicio(
  sala: string,
  titulo: string,
  contenido: string,
  codigo: string | null,
): Promise<Resultado<string>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data: sesion } = await c.auth.getUser();
  if (sesion.user === null) return { ok: false, mensaje: "Hay que iniciar sesión." };

  const { data, error } = await c
    .from("ejercicios")
    .insert({ sala, autor: sesion.user.id, titulo, contenido, codigo })
    .select("id")
    .single();

  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: (data as { id: string }).id };
}

/**
 * Comparte el código del editor como solución.
 *
 * Reemplaza la anterior del mismo autor para el mismo ejercicio en vez de
 * agregar otra: quien comparte, corrige y vuelve a compartir dejaba varias
 * versiones suyas y el docente no sabía cuál mirar.
 */
export async function compartirPrograma(
  sala: string,
  titulo: string,
  codigo: string,
  ejercicio: string | null = null,
): Promise<Resultado<string>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data, error } = await c.rpc("compartir_solucion", {
    p_sala: sala,
    p_ejercicio: ejercicio,
    p_titulo: titulo,
    p_codigo: codigo,
  });
  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: data as string };
}

export interface EjercicioPublicado {
  titulo: string;
  /** El `.md`, tal como lo lee `leerEjercicio()`. */
  contenido: string;
  /** Seudocódigo que lo acompaña, o `null` si se publicó sin código. */
  codigo: string | null;
}

/**
 * Cambia un ejercicio existente. Solo su autor puede: lo impone RLS.
 *
 * No toca la sala, así que editar un ejercicio publicado no lo despublica ni
 * uno privado se publica sin querer.
 */
export async function actualizarEjercicio(
  id: string,
  titulo: string,
  contenido: string,
  codigo: string | null,
): Promise<Resultado<string>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { error } = await c
    .from("ejercicios")
    .update({ titulo, contenido, codigo })
    .eq("id", id);

  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: id };
}

/**
 * Publica un borrador: le pone la sala.
 *
 * Es un cambio de estado, no una copia. El ejercicio sale de los borradores y
 * aparece en la sala siendo la misma fila, así que no hay manera de terminar
 * con dos versiones de la misma cosa —que es exactamente lo que pasaba cuando
 * publicar creaba un registro nuevo.
 */
export async function publicarBorrador(id: string, sala: string): Promise<Resultado<string>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { error } = await c.from("ejercicios").update({ sala }).eq("id", id);
  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: id };
}

/** Lo saca de la sala y lo devuelve a borradores. Tampoco copia nada. */
export async function despublicarEjercicio(id: string): Promise<Resultado<string>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { error } = await c.from("ejercicios").update({ sala: null }).eq("id", id);
  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: id };
}

/** Borra un ejercicio propio (o cualquiera de la sala, si sos docente). */
export async function borrarEjercicio(id: string): Promise<Resultado<string>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { error } = await c.from("ejercicios").delete().eq("id", id);
  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: id };
}

/** Borra un programa compartido. */
export async function borrarPrograma(id: string): Promise<Resultado<string>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { error } = await c.from("programas").delete().eq("id", id);
  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  return { ok: true, dato: id };
}

/**
 * Copia un ejercicio de la sala al taller privado de quien lo pide.
 *
 * Es una copia de verdad, no un enlace: si el original cambia o se borra, la
 * copia sigue igual. Un alumno que se lleva un ejercicio se lo lleva de verdad.
 */
export async function copiarEjercicio(id: string): Promise<Resultado<string>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const original = await traerEjercicio(id);
  if (!original.ok) return original;

  return guardarEjercicioPersonal(
    original.dato.titulo,
    original.dato.contenido,
    original.dato.codigo,
  );
}

export async function traerEjercicio(id: string): Promise<Resultado<EjercicioPublicado>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data, error } = await c
    .from("ejercicios")
    .select("titulo, contenido, codigo")
    .eq("id", id)
    .single();

  if (error !== null) return { ok: false, mensaje: explicarError(error.message) };
  const fila = data as { titulo: string; contenido: string; codigo: string | null };
  return {
    ok: true,
    dato: { titulo: fila.titulo, contenido: fila.contenido, codigo: fila.codigo },
  };
}

/** Trae el código de un programa compartido (enlace corto `#s=...`). */
export interface EntregaAbierta {
  codigo: string;
  /** Ejercicio al que responde, o `null` si es código suelto. */
  ejercicio: string | null;
}

/**
 * Trae una entrega junto con el ejercicio al que responde.
 *
 * El vínculo es lo que permite abrir la solución de un alumno **con su
 * enunciado y sus casos**, y por lo tanto poder verificarla. Sin él, el docente
 * abría un programa suelto y no tenía contra qué corregirlo.
 */
export async function traerPrograma(id: string): Promise<Resultado<EntregaAbierta>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };

  const { data, error } = await c
    .from("programas")
    .select("codigo, ejercicio")
    .eq("id", id)
    .single();

  if (error !== null) {
    if (/multiple|no rows/i.test(error.message)) {
      return {
        ok: false,
        mensaje: "Ese enlace no existe, o es de una sala a la que no perteneces.",
      };
    }
    return { ok: false, mensaje: explicarError(error.message) };
  }
  const fila = data as { codigo: string; ejercicio: string | null };
  return { ok: true, dato: { codigo: fila.codigo, ejercicio: fila.ejercicio } };
}

// ------------------------------------------------------------------
// Realtime
// ------------------------------------------------------------------

/**
 * Avisa cuando alguien publica algo en la sala.
 *
 * Al llegar un evento se vuelve a pedir la lista en vez de usar la fila del
 * evento. Es una consulta de más, pero la fila cruda no trae el nombre del
 * autor (el join no viaja en el evento) y en una clase la lista es corta. Vale
 * la simpleza.
 *
 * Los eventos respetan RLS: nadie recibe novedades de una sala ajena.
 */
export async function escucharSala(
  sala: string,
  alCambiar: () => void,
  alRegistrarActividad: () => void = () => {},
): Promise<(() => void) | null> {
  const c = await cliente();
  if (c === null) return null;

  const canal: RealtimeChannel = c
    .channel(`sala:${sala}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "ejercicios", filter: `sala=eq.${sala}` },
      alCambiar,
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "programas", filter: `sala=eq.${sala}` },
      alCambiar,
    )
    // El progreso es lo que más cambia durante una clase: es justo lo que el
    // docente quiere ver moverse sin recargar.
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "progreso", filter: `sala=eq.${sala}` },
      alCambiar,
    )
    // Aparte: la actividad solo le interesa a la planilla del docente, y
    // rehacer el feed entero por cada evento sería pedir datos de balde.
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "actividad", filter: `sala=eq.${sala}` },
      alRegistrarActividad,
    );

  canal.subscribe();
  return () => void c.removeChannel(canal);
}
