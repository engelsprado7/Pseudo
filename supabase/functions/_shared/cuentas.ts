/**
 * Cuentas de clase: usuario y contraseña que el docente genera para sus alumnos.
 *
 * Existen porque entrar con Google en clase costaba: muchos alumnos no recuerdan
 * la contraseña de su Gmail, algunos no tienen cuenta propia, y el ida y vuelta
 * se comía el arranque de la clase.
 *
 * La cuenta es del alumno, no de una sala: con ella entra a cualquier sala
 * poniendo el código, igual que con Google. Crearla desde una sala solo la
 * agrega a esa sala como atajo.
 *
 * Este archivo lo usan las tres partes —la Edge Function, el navegador y las
 * pruebas en Node—, así que no importa nada: ni Deno ni el cliente de Supabase.
 * Lo que la función necesita del mundo entra por `Servicios`, y eso es lo que
 * permite probar los permisos sin desplegar nada.
 */

/**
 * Dominio de los correos internos. Supabase identifica a cada usuario por un
 * correo, y un alumno no tiene por qué tener uno: se arma con su usuario.
 * `.invalid` es un dominio reservado que nunca existe, así que ningún correo
 * va a salir hacia ahí ni puede chocar con el de una persona real.
 */
export const DOMINIO = "alumnos.pseudo.invalid";

/** Tope de cuentas por pedido: una clase grande entra, un abuso no. */
export const MAXIMO_POR_PEDIDO = 60;

const PALABRAS = [
  "luna", "sol", "tigre", "nube", "rio", "mar", "gato", "perro", "lobo", "oso",
  "puma", "zorro", "flor", "arbol", "roca", "lago", "isla", "faro", "tren", "barco",
  "avion", "cohete", "nave", "robot", "mango", "pera", "uva", "limon", "kiwi", "coco",
  "menta", "queso", "pan", "miel", "maiz", "trigo", "leon", "cebra", "foca", "delfin",
  "ballena", "pato", "buho", "aguila", "rana", "sapo", "pez", "tortuga", "conejo", "raton",
  "ardilla", "nieve", "lluvia", "rayo", "trueno", "viento", "fuego", "hielo", "arena", "bosque",
  "selva", "valle", "monte", "cielo", "estrella", "cometa", "planeta", "volcan", "playa", "piedra",
  "hoja", "rama", "semilla", "jardin", "puente", "torre", "castillo", "llave", "reloj", "lapiz",
  "libro", "mapa", "globo", "pelota", "guitarra", "piano", "tambor", "flauta", "bici", "moto",
  "camion", "ancla", "vela", "brujula", "lente", "iman", "cubo", "dado", "perla", "coral",
];

/** Un entero al azar en [0, n). En el servidor sale de `crypto`. */
export type Azar = (n: number) => number;

/**
 * Contraseña fácil de recordar: una palabra y tres cifras (`tigre-482`).
 *
 * Palabras y no letras al azar porque la tiene que recordar un chico de doce
 * años: `xK9#mP2q` termina escrita en un papel pegado al monitor. Son 90.000
 * combinaciones, y Supabase limita los intentos de inicio de sesión, así que
 * adivinarla a ciegas lleva días; si un alumno se la pasa a otro, el docente
 * la resetea.
 */
export function contrasenaFacil(azar: Azar): string {
  const palabra = PALABRAS[azar(PALABRAS.length)]!;
  return `${palabra}-${100 + azar(900)}`;
}

/** Saca tildes y todo lo que no sea letra: "Gómez Peña" → ["gomez", "pena"]. */
function palabrasDe(nombre: string): string[] {
  return nombre
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((p) => p !== "");
}

/**
 * Usuario a partir del nombre: nombre y primer apellido, `ana.gomez`.
 *
 * Con cuatro palabras o más se asume "dos nombres, dos apellidos" y se salta
 * el segundo nombre: "Ana María Gómez Pérez" es `ana.gomez`, que es como la
 * llaman. Con menos, nombre y la palabra siguiente.
 */
export function usuarioBase(nombre: string): string {
  const p = palabrasDe(nombre);
  if (p.length === 0) return "alumno";
  const apellido = p.length >= 4 ? p[2] : p[1];
  const base = apellido === undefined ? p[0]! : `${p[0]}.${apellido}`;
  return base.slice(0, 24);
}

/** `ana.gomez`, `ana.gomez2`, `ana.gomez3`... */
export function* candidatos(base: string): Generator<string> {
  yield base;
  for (let i = 2; ; i++) yield `${base}${i}`;
}

export function correoDe(usuario: string): string {
  return `${usuario}@${DOMINIO}`;
}

export function esCuentaDeClase(correo: string | null | undefined): boolean {
  return typeof correo === "string" && correo.endsWith("@" + DOMINIO);
}

/**
 * Lo que escribió el alumno en "usuario", listo para entrar, o `null`.
 *
 * Se perdona lo que un chico escribe de más: mayúsculas, espacios, una arroba
 * adelante o el correo completo.
 */
export function usuarioParaEntrar(texto: string): string | null {
  let u = texto.trim().toLowerCase().replace(/^@/, "");
  if (u.endsWith("@" + DOMINIO)) u = u.slice(0, -DOMINIO.length - 1);
  return /^[a-z][a-z0-9.]{1,29}$/.test(u) ? u : null;
}

/** Nombres pegados de una lista: uno por línea, sin vacíos, recortados. */
export function nombresDeLista(texto: string): string[] {
  return texto
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim().slice(0, 80))
    .filter((l) => l !== "");
}

// ------------------------------------------------------------------
// El servidor
// ------------------------------------------------------------------

/** Lo que la función necesita de Supabase. En las pruebas es un doble. */
export interface Servicios {
  /** Id del usuario dueño del token, o `null` si no es válido. */
  usuarioDelToken(token: string): Promise<string | null>;
  /** Si es docente de esa sala. */
  esDocenteDe(sala: string, usuario: string): Promise<boolean>;
  /** Si es docente de alguna sala. */
  esDocente(usuario: string): Promise<boolean>;
  /** Crea el usuario. `"ocupado"` si ese correo ya existe. */
  crearUsuario(datos: { correo: string; contrasena: string; nombre: string }): Promise<{ id: string } | "ocupado" | { error: string }>;
  /** Anota quién creó la cuenta: es quien puede resetearla. */
  anotarCuenta(datos: { id: string; usuario: string; creadaPor: string }): Promise<string | null>;
  agregarASala(sala: string, usuario: string): Promise<void>;
  /** Quién creó la cuenta, o `null` si no es una cuenta de clase. */
  creadorDe(id: string): Promise<{ creadaPor: string | null; usuario: string } | null>;
  cambiarContrasena(id: string, contrasena: string): Promise<string | null>;
  azar: Azar;
}

export interface CuentaCreada {
  nombre: string;
  usuario: string;
  contrasena: string;
}

export type Pedido =
  | { accion: "crear"; nombres: string[]; sala?: string | null }
  | { accion: "resetear"; id: string };

export interface Respuesta {
  estado: number;
  cuerpo: { cuentas?: CuentaCreada[]; usuario?: string; contrasena?: string; errores?: string[]; error?: string };
}

function fallo(estado: number, error: string): Respuesta {
  return { estado, cuerpo: { error } };
}

function leerPedido(datos: unknown): Pedido | null {
  if (typeof datos !== "object" || datos === null) return null;
  const d = datos as Record<string, unknown>;
  if (d.accion === "crear") {
    if (!Array.isArray(d.nombres) || !d.nombres.every((n) => typeof n === "string")) return null;
    if (d.sala !== undefined && d.sala !== null && typeof d.sala !== "string") return null;
    return { accion: "crear", nombres: d.nombres as string[], sala: (d.sala as string | null | undefined) ?? null };
  }
  if (d.accion === "resetear" && typeof d.id === "string") return { accion: "resetear", id: d.id };
  return null;
}

/** Atiende un pedido. Todas las reglas de quién puede qué están acá. */
export async function atender(datos: unknown, token: string | null, s: Servicios): Promise<Respuesta> {
  if (token === null) return fallo(401, "Hay que iniciar sesión.");
  const yo = await s.usuarioDelToken(token);
  if (yo === null) return fallo(401, "La sesión venció. Volvé a entrar.");

  const pedido = leerPedido(datos);
  if (pedido === null) return fallo(400, "Pedido mal formado.");

  if (pedido.accion === "resetear") {
    const cuenta = await s.creadorDe(pedido.id);
    // Solo quien la creó. Cualquiera puede crear una sala y ser su "docente":
    // si bastara con eso, un alumno invitaría a otro a su sala y le cambiaría
    // la contraseña.
    if (cuenta === null || cuenta.creadaPor !== yo) {
      return fallo(403, "Solo quien creó esa cuenta puede cambiarle la contraseña.");
    }
    const contrasena = contrasenaFacil(s.azar);
    const error = await s.cambiarContrasena(pedido.id, contrasena);
    if (error !== null) return fallo(500, "No se pudo cambiar la contraseña. Probá de nuevo.");
    return { estado: 200, cuerpo: { usuario: cuenta.usuario, contrasena } };
  }

  const nombres = nombresDeLista(pedido.nombres.join("\n"));
  if (nombres.length === 0) return fallo(400, "La lista de nombres está vacía.");
  if (nombres.length > MAXIMO_POR_PEDIDO) {
    return fallo(400, `Son ${nombres.length} nombres; el máximo es ${MAXIMO_POR_PEDIDO} por vez.`);
  }

  // Crear cuentas es cosa de docentes, de cualquier sala: la cuenta no queda
  // atada a ninguna. Agregarla a una sala sí pide ser docente de esa.
  if (pedido.sala) {
    if (!(await s.esDocenteDe(pedido.sala, yo))) return fallo(403, "Solo un docente de la sala puede agregar alumnos.");
  } else if (!(await s.esDocente(yo))) {
    return fallo(403, "Solo un docente puede crear cuentas para alumnos.");
  }

  const cuentas: CuentaCreada[] = [];
  const errores: string[] = [];
  for (const nombre of nombres) {
    const contrasena = contrasenaFacil(s.azar);
    let hecho = false;
    let intentos = 0;
    for (const usuario of candidatos(usuarioBase(nombre))) {
      if (++intentos > 50) break;
      const r = await s.crearUsuario({ correo: correoDe(usuario), contrasena, nombre });
      if (r === "ocupado") continue;
      if ("error" in r) break;
      const error = await s.anotarCuenta({ id: r.id, usuario, creadaPor: yo });
      if (error !== null) break;
      if (pedido.sala) await s.agregarASala(pedido.sala, r.id);
      cuentas.push({ nombre, usuario, contrasena });
      hecho = true;
      break;
    }
    if (!hecho) errores.push(`No se pudo crear la cuenta de ${nombre}.`);
  }
  return { estado: 200, cuerpo: { cuentas, errores } };
}
