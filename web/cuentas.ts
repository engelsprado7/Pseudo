/**
 * Cuentas de clase desde el navegador: pedirle a la Edge Function que las
 * cree o resetee, y listar las que creó uno.
 *
 * Crear y resetear pasan por la función porque piden la clave secreta. Listar
 * no: es una lectura de la propia tabla, y RLS deja ver solo las que uno creó.
 */
import { cliente } from "./nube.ts";
import type { CuentaCreada } from "../supabase/functions/_shared/cuentas.ts";
import type { Resultado } from "./salas.ts";

export type { CuentaCreada };

const SIN_NUBE = "No hay conexión con la nube.";
const FUNCION = "cuentas-de-clase";

/** El mensaje que devolvió la función, o uno genérico si no hay ninguno. */
async function mensajeDeError(error: unknown): Promise<string> {
  // Se mira la forma y no la clase: importar FunctionsHttpError metería toda
  // la librería en el bundle principal, que la carga recién al iniciar sesión.
  const respuesta = (error as { context?: unknown } | null)?.context;
  if (respuesta instanceof Response) {
    try {
      const cuerpo = (await respuesta.json()) as { error?: string };
      if (typeof cuerpo.error === "string") return cuerpo.error;
    } catch {
      // Sin cuerpo legible: cae al genérico.
    }
  }
  return "No se pudo hablar con el servidor de cuentas. ¿Está desplegada la función cuentas-de-clase?";
}

export async function crearCuentas(
  nombres: string[],
  sala: string | null,
): Promise<Resultado<{ cuentas: CuentaCreada[]; errores: string[] }>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };
  const { data, error } = await c.functions.invoke(FUNCION, { body: { accion: "crear", nombres, sala } });
  if (error !== null) return { ok: false, mensaje: await mensajeDeError(error) };
  const r = data as { cuentas?: CuentaCreada[]; errores?: string[] };
  return { ok: true, dato: { cuentas: r.cuentas ?? [], errores: r.errores ?? [] } };
}

export async function resetearContrasena(id: string): Promise<Resultado<{ usuario: string; contrasena: string }>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };
  const { data, error } = await c.functions.invoke(FUNCION, { body: { accion: "resetear", id } });
  if (error !== null) return { ok: false, mensaje: await mensajeDeError(error) };
  return { ok: true, dato: data as { usuario: string; contrasena: string } };
}

export interface CuentaListada {
  id: string;
  usuario: string;
  nombre: string;
}

export async function misCuentasCreadas(): Promise<Resultado<CuentaListada[]>> {
  const c = await cliente();
  if (c === null) return { ok: false, mensaje: SIN_NUBE };
  const { data, error } = await c
    .from("cuentas_de_clase")
    // Dos claves apuntan a 'perfiles' (la cuenta y quien la creó): hay que
    // decir cuál traer.
    .select("id, usuario, perfiles!cuentas_de_clase_id_fkey ( nombre )")
    .order("usuario");
  if (error !== null) return { ok: false, mensaje: error.message };
  return {
    ok: true,
    dato: (data as unknown as Array<{ id: string; usuario: string; perfiles: { nombre: string | null } | null }>).map(
      (f) => ({ id: f.id, usuario: f.usuario, nombre: f.perfiles?.nombre ?? f.usuario }),
    ),
  };
}
