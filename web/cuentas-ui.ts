/**
 * Interfaz de las cuentas de clase: el ingreso con usuario, el diálogo donde el
 * docente las crea y resetea, las tarjetas para imprimir, y el cierre de sesión
 * por inactividad.
 */
import { notificar } from "./avisos.ts";
import { entrarConUsuario, salir, type Usuario } from "./auth.ts";
import {
  crearCuentas,
  misCuentasCreadas,
  resetearContrasena,
  type CuentaCreada,
} from "./cuentas.ts";
import { nombresDeLista } from "../supabase/functions/_shared/cuentas.ts";

export interface EnlaceCuentas {
  /** La sala que está elegida, si sos docente de ella. */
  salaDocente(): { id: string; nombre: string } | null;
  /** Si sos docente de alguna sala: es lo que habilita crear cuentas. */
  soyDocente(): boolean;
  usuario(): Usuario | null;
  /** Después de agregar alumnos a la sala, para redibujar la lista. */
  alAgregarALaSala(): void;
}

export interface ControlesCuentas {
  /** Muestra u oculta el botón del docente según la sesión y las salas. */
  refrescar(): void;
}

/** Escapa texto para meterlo en el HTML de las tarjetas. */
function html(texto: string): string {
  return texto.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Abre una página con una tarjeta por alumno, lista para imprimir y recortar.
 *
 * Lleva la dirección del sitio: el primer día el alumno no sabe ni a dónde ir.
 */
function imprimirTarjetas(cuentas: CuentaCreada[]): void {
  const sitio = location.origin + location.pathname;
  const tarjetas = cuentas
    .map(
      (c) => `<div class="t"><div class="n">${html(c.nombre)}</div>
<div><span>Usuario</span><b>${html(c.usuario)}</b></div>
<div><span>Contraseña</span><b>${html(c.contrasena)}</b></div>
<div class="s">Entrá a ${html(sitio)} → Sala → «Entrar»</div></div>`,
    )
    .join("\n");
  const ventana = window.open("", "_blank");
  if (ventana === null) {
    notificar("El navegador bloqueó la ventana de impresión. Permití ventanas emergentes para este sitio.", "error");
    return;
  }
  ventana.document.write(`<!doctype html><html lang="es"><meta charset="utf-8"><title>Cuentas de alumnos</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 12mm; }
  .grilla { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6mm; }
  .t { border: 1px dashed #888; border-radius: 3mm; padding: 4mm 5mm; break-inside: avoid; font-size: 12pt; }
  .t .n { font-weight: 600; margin-bottom: 2mm; }
  .t span { display: inline-block; width: 28mm; color: #555; }
  .t b { font-family: ui-monospace, monospace; font-size: 13pt; }
  .t .s { margin-top: 2mm; font-size: 9pt; color: #666; word-break: break-all; }
</style>
<div class="grilla">${tarjetas}</div>
<script>window.onload = () => window.print();</script>`);
  ventana.document.close();
}

/** Cuánto sin tocar nada antes de cerrar una sesión de clase. */
const INACTIVIDAD = 30 * 60_000;
const CLAVE_ACTIVIDAD = "pseudo:ultima-actividad";

/**
 * Cierra la sesión de una cuenta de clase tras media hora sin uso.
 *
 * En el laboratorio la máquina es de todos: si un alumno se va sin cerrar
 * sesión, el siguiente entra como él, y su trabajo (y el registro de
 * actividad) queda a nombre de otro. Con Google pasa lo mismo, pero ahí no
 * podemos decidir por la persona; las cuentas de clase son del aula.
 *
 * La última actividad se guarda en el navegador, así que también se cierra al
 * abrir la página la clase siguiente.
 */
function vigilarInactividad(usuario: () => Usuario | null): void {
  let ultimaEscritura = 0;
  const marcar = (): void => {
    const ahora = Date.now();
    if (ahora - ultimaEscritura < 30_000) return;
    ultimaEscritura = ahora;
    try {
      localStorage.setItem(CLAVE_ACTIVIDAD, String(ahora));
    } catch {
      // Sin almacenamiento se cuenta solo mientras la página esté abierta.
    }
  };
  for (const evento of ["keydown", "pointerdown", "scroll"]) {
    document.addEventListener(evento, marcar, { passive: true, capture: true });
  }

  const revisar = (): void => {
    if (usuario()?.deClase !== true) return;
    const ultima = Number(localStorage.getItem(CLAVE_ACTIVIDAD) ?? "0");
    if (ultima > 0 && Date.now() - ultima > INACTIVIDAD) {
      localStorage.removeItem(CLAVE_ACTIVIDAD);
      void salir();
      notificar("Se cerró tu sesión por inactividad. Volvé a entrar con tu usuario.");
    } else if (ultima === 0) {
      marcar();
    }
  };
  revisar();
  setInterval(revisar, 60_000);
}

export function iniciarCuentasUI(enlace: EnlaceCuentas, ofrecer: boolean): ControlesCuentas {
  const form = document.querySelector<HTMLFormElement>("#form-cuenta-clase")!;
  const campoUsuario = document.querySelector<HTMLInputElement>("#clase-usuario")!;
  const campoContrasena = document.querySelector<HTMLInputElement>("#clase-contrasena")!;
  const elError = document.querySelector<HTMLElement>("#clase-error")!;
  const btnEntrar = document.querySelector<HTMLButtonElement>("#btn-entrar-usuario")!;

  const btnCuentas = document.querySelector<HTMLButtonElement>("#btn-cuentas-alumnos")!;
  const dialogo = document.querySelector<HTMLDialogElement>("#dialogo-cuentas")!;
  const nombres = document.querySelector<HTMLTextAreaElement>("#cuentas-nombres")!;
  const agregar = document.querySelector<HTMLInputElement>("#cuentas-agregar")!;
  const agregarTexto = document.querySelector<HTMLElement>("#cuentas-agregar-texto")!;
  const btnCrear = document.querySelector<HTMLButtonElement>("#btn-crear-cuentas")!;
  const aviso = document.querySelector<HTMLElement>("#cuentas-aviso")!;
  const resultado = document.querySelector<HTMLElement>("#cuentas-resultado")!;
  const tabla = document.querySelector<HTMLTableElement>("#cuentas-tabla")!;
  const lista = document.querySelector<HTMLElement>("#cuentas-lista")!;

  vigilarInactividad(enlace.usuario);

  if (!ofrecer) return { refrescar: () => {} };
  form.hidden = false;

  // --- Entrar ---
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    elError.hidden = true;
    btnEntrar.disabled = true;
    void entrarConUsuario(campoUsuario.value, campoContrasena.value).then((error) => {
      btnEntrar.disabled = false;
      if (error !== null) {
        elError.textContent = error;
        elError.hidden = false;
        campoContrasena.select();
        return;
      }
      campoContrasena.value = "";
      try {
        localStorage.setItem(CLAVE_ACTIVIDAD, String(Date.now()));
      } catch {
        // Ídem.
      }
    });
  });

  // --- Crear y resetear ---
  let recientes: CuentaCreada[] = [];

  function mostrarAviso(texto: string, error = false): void {
    aviso.textContent = texto;
    aviso.style.color = error ? "var(--err)" : "";
    aviso.hidden = texto === "";
  }

  function pintarRecientes(): void {
    tabla.textContent = "";
    resultado.hidden = recientes.length === 0;
    const cabecera = tabla.insertRow();
    for (const t of ["Alumno", "Usuario", "Contraseña"]) {
      const th = document.createElement("th");
      th.textContent = t;
      cabecera.appendChild(th);
    }
    for (const c of recientes) {
      const fila = tabla.insertRow();
      fila.insertCell().textContent = c.nombre;
      const u = fila.insertCell();
      u.className = "dato";
      u.textContent = c.usuario;
      const p = fila.insertCell();
      p.className = "dato";
      p.textContent = c.contrasena;
    }
  }

  async function pintarLista(): Promise<void> {
    const r = await misCuentasCreadas();
    lista.textContent = "";
    if (!r.ok || r.dato.length === 0) {
      const vacio = document.createElement("p");
      vacio.className = "vacio";
      vacio.textContent = r.ok ? "Todavía no creaste ninguna." : "No se pudo traer la lista.";
      lista.appendChild(vacio);
      return;
    }
    for (const cuenta of r.dato) {
      const fila = document.createElement("div");
      fila.className = "cuenta-fila";
      const nombre = document.createElement("span");
      nombre.className = "cuenta-nombre";
      nombre.textContent = cuenta.nombre;
      const usuario = document.createElement("span");
      usuario.className = "dato";
      usuario.textContent = cuenta.usuario;
      const boton = document.createElement("button");
      boton.type = "button";
      boton.className = "sutil";
      boton.textContent = "Nueva contraseña";
      boton.title = "Para quien se olvidó la suya. La anterior deja de servir.";
      boton.addEventListener("click", () => {
        if (!confirm(`¿Darle una contraseña nueva a ${cuenta.nombre}? La anterior deja de servir.`)) return;
        boton.disabled = true;
        void resetearContrasena(cuenta.id).then((r) => {
          boton.disabled = false;
          if (!r.ok) {
            mostrarAviso(r.mensaje, true);
            return;
          }
          const nueva = document.createElement("span");
          nueva.className = "nueva";
          nueva.textContent = r.dato.contrasena;
          boton.replaceWith(nueva);
          recientes = [
            ...recientes.filter((c) => c.usuario !== r.dato.usuario),
            { nombre: cuenta.nombre, usuario: r.dato.usuario, contrasena: r.dato.contrasena },
          ];
          pintarRecientes();
        });
      });
      fila.append(nombre, usuario, boton);
      lista.appendChild(fila);
    }
  }

  btnCrear.addEventListener("click", () => {
    const lista = nombresDeLista(nombres.value);
    if (lista.length === 0) {
      mostrarAviso("Escribí al menos un nombre.", true);
      return;
    }
    const sala = agregar.checked ? enlace.salaDocente() : null;
    btnCrear.disabled = true;
    mostrarAviso(`Creando ${lista.length} ${lista.length === 1 ? "cuenta" : "cuentas"}…`);
    void crearCuentas(lista, sala?.id ?? null).then((r) => {
      btnCrear.disabled = false;
      if (!r.ok) {
        mostrarAviso(r.mensaje, true);
        return;
      }
      recientes = [...recientes, ...r.dato.cuentas];
      pintarRecientes();
      nombres.value = "";
      const hechas = r.dato.cuentas.length;
      mostrarAviso(
        [`Se ${hechas === 1 ? "creó 1 cuenta" : `crearon ${hechas} cuentas`}.`, ...r.dato.errores].join(" "),
        r.dato.errores.length > 0,
      );
      void pintarLista();
      if (sala !== null) enlace.alAgregarALaSala();
    });
  });

  document.querySelector<HTMLButtonElement>("#btn-imprimir-cuentas")!.addEventListener("click", () => {
    imprimirTarjetas(recientes);
  });

  document.querySelector<HTMLButtonElement>("#btn-cerrar-cuentas")!.addEventListener("click", () => {
    // Las contraseñas no se pueden volver a ver: cerrar sin imprimirlas las
    // pierde. Se pregunta solo si hay alguna en pantalla.
    if (recientes.length > 0 && !confirm("Las contraseñas no se van a poder ver de nuevo. ¿Ya las imprimiste o anotaste?")) {
      return;
    }
    recientes = [];
    pintarRecientes();
    dialogo.close();
  });
  dialogo.addEventListener("cancel", (e) => {
    if (recientes.length > 0) e.preventDefault();
  });

  btnCuentas.addEventListener("click", () => {
    const sala = enlace.salaDocente();
    agregar.disabled = sala === null;
    agregar.checked = sala !== null;
    agregarTexto.textContent = sala === null ? "Agregarlos a una sala (elegí una de la que seas docente)" : `Agregarlos también a «${sala.nombre}»`;
    mostrarAviso("");
    pintarRecientes();
    dialogo.showModal();
    void pintarLista();
    nombres.focus();
  });

  return {
    refrescar() {
      btnCuentas.hidden = enlace.usuario() === null || !enlace.soyDocente();
    },
  };
}
