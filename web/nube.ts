/**
 * Capa opcional en la nube.
 *
 * La regla de esta capa: **el editor tiene que funcionar igual sin ella**. Un
 * laboratorio sin internet, un navegador viejo o un `nube.json` ausente no son
 * errores, son el caso normal en una escuela. Por eso todo acá devuelve `null`
 * en vez de lanzar: sin nube, el núcleo sigue andando y los botones de la nube
 * simplemente no aparecen. Es el mismo criterio de `cargarIndice`.
 *
 * La configuración se lee en tiempo de ejecución y no se hornea en el bundle,
 * así se puede cambiar de proyecto Supabase sin recompilar. La clave
 * *publishable* es pública por diseño (va en el JavaScript del navegador); lo
 * que protege los datos son las políticas RLS, no esconderla. La clave secreta
 * no aparece nunca en este repositorio.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** Proveedores de identidad soportados. 'azure' es como Supabase llama a Microsoft. */
export type Proveedor = "google" | "azure";

const PROVEEDORES: Proveedor[] = ["google", "azure"];

export interface ConfigNube {
  url: string;
  publishableKey: string;
  /**
   * Qué botones de inicio de sesión mostrar.
   *
   * Está en la configuración y no en el código porque un proveedor sin registrar
   * en Supabase da un error feo al hacer clic: es mejor no ofrecerlo. Así se
   * agrega Microsoft el día que se registre, sin recompilar.
   */
  proveedores: Proveedor[];
  /**
   * Si se ofrece entrar con usuario y contraseña de clase. Necesita la Edge
   * Function `cuentas-de-clase` desplegada y el proveedor Email activo en
   * Supabase: por eso se prende acá y no está siempre.
   */
  cuentasDeClase: boolean;
}

/** `undefined` = todavía no se intentó; `null` = no hay nube configurada. */
let config: ConfigNube | null | undefined;
let clientePendiente: Promise<SupabaseClient | null> | null = null;

function configValida(datos: unknown): datos is ConfigNube {
  if (typeof datos !== "object" || datos === null) return false;
  const c = datos as Partial<ConfigNube>;
  return (
    typeof c.url === "string" &&
    c.url.startsWith("https://") &&
    typeof c.publishableKey === "string" &&
    c.publishableKey !== ""
  );
}

/** Lee `nube.json`. Ausente, incompleto o ilegible: no hay nube, y está bien. */
export async function leerConfig(): Promise<ConfigNube | null> {
  if (config !== undefined) return config;
  try {
    const respuesta = await fetch("./nube.json", { cache: "no-cache" });
    if (!respuesta.ok) {
      config = null;
      return null;
    }
    const datos: unknown = await respuesta.json();
    if (!configValida(datos)) {
      config = null;
      return null;
    }
    // Sin lista explícita se asume solo Google: mostrar un botón que no funciona
    // es peor que no mostrarlo.
    const pedidos = Array.isArray((datos as { proveedores?: unknown }).proveedores)
      ? ((datos as { proveedores: unknown[] }).proveedores.filter((p): p is Proveedor =>
          PROVEEDORES.includes(p as Proveedor),
        ) as Proveedor[])
      : (["google"] as Proveedor[]);

    config = {
      // La URL base, no la de REST: el cliente le agrega '/rest/v1' por su cuenta.
      url: datos.url.replace(/\/+(rest\/v1\/?)?$/, ""),
      publishableKey: datos.publishableKey,
      proveedores: pedidos,
      cuentasDeClase: (datos as { cuentasDeClase?: unknown }).cuentasDeClase === true,
    };
    return config;
  } catch {
    config = null;
    return null;
  }
}

/**
 * Cliente de Supabase, o `null` si no hay nube.
 *
 * El `import()` es dinámico para que quien nunca inicia sesión no pague el peso
 * de la librería. Se memoriza la promesa, no el cliente: dos llamadas seguidas
 * no pueden crear dos clientes ni pedir el módulo dos veces.
 */
export function cliente(): Promise<SupabaseClient | null> {
  clientePendiente ??= (async () => {
    const cfg = await leerConfig();
    if (cfg === null) return null;
    try {
      const { createClient } = await import("@supabase/supabase-js");
      return createClient(cfg.url, cfg.publishableKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          // El OAuth vuelve con '#access_token=...' en el hash, justo donde
          // viven los enlaces para compartir. Que lo consuma el cliente y deje
          // el hash limpio antes de que nadie más lo lea.
          detectSessionInUrl: true,
        },
      });
    } catch {
      // Sin internet el import falla: no es motivo para romper el editor.
      return null;
    }
  })();
  return clientePendiente;
}

/** `true` si hay nube configurada y alcanzable. Para decidir si mostrar la interfaz. */
export async function hayNube(): Promise<boolean> {
  return (await cliente()) !== null;
}
