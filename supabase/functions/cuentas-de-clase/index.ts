/**
 * Edge Function: crear cuentas de clase y resetear sus contraseñas.
 *
 * Tiene que vivir en el servidor porque crear usuarios ajenos pide la clave
 * secreta de Supabase, que nunca puede ir en el navegador. Todas las reglas
 * (quién puede crear, quién puede resetear) están en `_shared/cuentas.ts`,
 * probadas en Node; acá solo se conecta eso con Supabase.
 *
 * Se despliega sin la verificación de JWT de la plataforma (que no entiende las
 * claves nuevas) porque el token del usuario se valida acá adentro:
 *   supabase functions deploy cuentas-de-clase --no-verify-jwt
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { atender, type Servicios } from "../_shared/cuentas.ts";

function claveSecreta(): string {
  const nuevas = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (nuevas) {
    const clave = (JSON.parse(nuevas) as Record<string, string>)["default"];
    if (clave) return clave;
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}

const admin = createClient(Deno.env.get("SUPABASE_URL")!, claveSecreta(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const servicios: Servicios = {
  async usuarioDelToken(token) {
    const { data, error } = await admin.auth.getUser(token);
    return error !== null || data.user === null ? null : data.user.id;
  },

  async esDocenteDe(sala, usuario) {
    const { data } = await admin
      .from("miembros")
      .select("rol")
      .eq("sala", sala)
      .eq("usuario", usuario)
      .eq("rol", "docente")
      .maybeSingle();
    return data !== null;
  },

  async esDocente(usuario) {
    const { count } = await admin
      .from("miembros")
      .select("sala", { count: "exact", head: true })
      .eq("usuario", usuario)
      .eq("rol", "docente");
    return (count ?? 0) > 0;
  },

  async crearUsuario({ correo, contrasena, nombre }) {
    const { data, error } = await admin.auth.admin.createUser({
      email: correo,
      password: contrasena,
      // No hay correo que confirmar: el dominio no existe a propósito.
      email_confirm: true,
      // El trigger 'crear_perfil' toma el nombre de acá.
      user_metadata: { full_name: nombre },
    });
    if (error !== null) {
      return /already|registered|exists/i.test(error.message) ? "ocupado" : { error: error.message };
    }
    return { id: data.user.id };
  },

  async anotarCuenta({ id, usuario, creadaPor }) {
    const { error } = await admin
      .from("cuentas_de_clase")
      .insert({ id, usuario, creada_por: creadaPor });
    return error === null ? null : error.message;
  },

  async agregarASala(sala, usuario) {
    await admin.from("miembros").upsert({ sala, usuario, rol: "alumno" }, { ignoreDuplicates: true });
  },

  async creadorDe(id) {
    const { data } = await admin
      .from("cuentas_de_clase")
      .select("creada_por, usuario")
      .eq("id", id)
      .maybeSingle();
    return data === null ? null : { creadaPor: data.creada_por, usuario: data.usuario };
  },

  async cambiarContrasena(id, contrasena) {
    const { error } = await admin.auth.admin.updateUserById(id, { password: contrasena });
    return error === null ? null : error.message;
  },

  azar(n) {
    // Rechazo para que no haya sesgo por el módulo.
    const limite = Math.floor(0x1_0000_0000 / n) * n;
    const caja = new Uint32Array(1);
    do crypto.getRandomValues(caja);
    while (caja[0]! >= limite);
    return caja[0]! % n;
  },
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response("Método no permitido", { status: 405, headers: CORS });

  const encabezado = req.headers.get("Authorization") ?? "";
  const token = encabezado.startsWith("Bearer ") ? encabezado.slice(7) : null;

  let datos: unknown = null;
  try {
    datos = await req.json();
  } catch {
    // Queda en null: atender() responde "mal formado".
  }

  const r = await atender(datos, token, servicios);
  return new Response(JSON.stringify(r.cuerpo), {
    status: r.estado,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
});
