/**
 * El editor mirando de dónde viene el código, en los ejercicios de la sala.
 *
 * Dos cosas, y solo para un alumno con un ejercicio de su sala abierto:
 *
 * - **Pegar texto de afuera** (y abrir archivos, y soltar texto arrastrado) se
 *   bloquea si la sala lo pide. Copiar y pegar *dentro* del editor sigue
 *   funcionando: mover un bloque propio de lugar es parte de programar, y
 *   prohibirlo castiga a quien trabaja bien. Para eso el editor guarda su
 *   propio portapapeles, y lo que se copia de acá no sale al del sistema: lo
 *   que llega a otra ventana es un aviso, no el código del ejercicio.
 * - **Se registran** los rastros de código traído: lo que pegó (o intentó),
 *   bloques que aparecen de golpe, tecleo sobrehumano y salidas de la página.
 *   Qué cuenta como rastro lo decide `src/actividad.ts`, con pruebas.
 *
 * Nada de esto es infalible —se puede copiar a mano desde el celular— y no
 * pretende serlo. Lo que hace es volver caro el atajo y dejar una huella que
 * le diga al docente a quién preguntarle cómo lo resolvió.
 */
import type { Extension, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { DetectorDeActividad, significativos, type EventoActividad, type OrigenEdicion } from "../src/actividad.ts";

export interface ReglasDeActividad {
  /** Si se registra la actividad (alumno, ejercicio de la sala). */
  registrar: boolean;
  /** Si además se bloquea lo que entra de afuera. */
  bloquearPegado: boolean;
}

export const SIN_REGLAS: ReglasDeActividad = { registrar: false, bloquearPegado: false };

export interface OpcionesVigilancia {
  /** Se consulta en cada evento: las reglas cambian al abrir otro ejercicio. */
  reglas(): ReglasDeActividad;
  registrar(evento: EventoActividad): void;
  avisar(mensaje: string): void;
}

export interface Vigilancia {
  extension: Extension;
  /** Antes de reemplazar el código con un archivo. `false` = no abrirlo. */
  permitirArchivo(contenido: string): boolean;
}

/** Lo que recibe otra ventana cuando se copia del ejercicio. */
export const AVISO_COPIA = "(El código de los ejercicios de la sala no se copia fuera del editor.)";

/** Marca de las inserciones del portapapeles propio: no son de afuera. */
const PEGADO_INTERNO = "input.paste.interno";

/** Tope por pestaña: un bucle o un abuso no pueden llenar la base. */
const MAXIMO_EVENTOS = 300;

function origenDe(tr: Transaction): OrigenEdicion | null {
  if (tr.isUserEvent(PEGADO_INTERNO)) return null;
  if (tr.isUserEvent("input.paste") || tr.isUserEvent("input.drop")) return "pegado";
  if (tr.isUserEvent("input")) return "tecleo";
  // Deshacer, borrar, mover, y todo lo que hace el propio programa (cargar un
  // ejercicio, formatear, la barra de símbolos) no trae nada nuevo de afuera.
  return null;
}

export function crearVigilancia(op: OpcionesVigilancia): Vigilancia {
  const detector = new DetectorDeActividad();
  let enviados = 0;
  let portapapeles: string | null = null;
  /** Si lo que se arrastra salió de este mismo editor. */
  let arrastrandoPropio = false;

  function registrar(e: EventoActividad): void {
    if (enviados >= MAXIMO_EVENTOS) return;
    enviados++;
    op.registrar(e);
  }

  function textoSeleccionado(vista: EditorView): string {
    return vista.state.selection.ranges
      .filter((r) => !r.empty)
      .map((r) => vista.state.sliceDoc(r.from, r.to))
      .join("\n");
  }

  function copiar(e: ClipboardEvent, vista: EditorView, cortar: boolean): boolean {
    const texto = textoSeleccionado(vista);
    if (texto === "") return false;
    portapapeles = texto;
    if (!op.reglas().bloquearPegado) return false; // que lo copie el editor, como siempre

    e.preventDefault();
    e.clipboardData?.setData("text/plain", AVISO_COPIA);
    if (cortar) {
      vista.dispatch(vista.state.replaceSelection(""), { userEvent: "delete.cut" });
    }
    return true;
  }

  function pegar(e: ClipboardEvent, vista: EditorView): boolean {
    const reglas = op.reglas();
    if (!reglas.registrar) return false;
    const texto = e.clipboardData?.getData("text/plain") ?? "";

    // Lo que se copió de este mismo editor vuelve a entrar sin problema.
    const propio = portapapeles !== null && (texto === portapapeles || texto === AVISO_COPIA);
    if (propio) {
      e.preventDefault();
      vista.dispatch(vista.state.replaceSelection(portapapeles!), {
        userEvent: PEGADO_INTERNO,
        scrollIntoView: true,
      });
      return true;
    }

    if (!reglas.bloquearPegado) return false; // pasa, y el listener lo registra

    e.preventDefault();
    if (significativos(texto) > 0) {
      registrar({
        tipo: "pegado-bloqueado",
        momento: Date.now(),
        caracteres: significativos(texto),
        muestra: texto.slice(0, 500),
      });
    }
    op.avisar("En los ejercicios de esta sala no se puede pegar texto de afuera: escribilo vos.");
    return true;
  }

  function soltar(e: DragEvent): boolean {
    const reglas = op.reglas();
    if (!reglas.bloquearPegado) return false;
    const tipos = Array.from(e.dataTransfer?.types ?? []);
    // Los archivos los maneja el editor (y pasan por permitirArchivo); mover
    // texto dentro del propio editor tampoco es traer nada.
    if (tipos.includes("Files") || arrastrandoPropio) return false;
    const texto = e.dataTransfer?.getData("text/plain") ?? "";
    e.preventDefault();
    if (significativos(texto) > 0) {
      registrar({ tipo: "pegado-bloqueado", momento: Date.now(), caracteres: significativos(texto), muestra: texto.slice(0, 500) });
    }
    op.avisar("En los ejercicios de esta sala no se puede soltar texto de afuera.");
    return true;
  }

  // --- Salir de la página ---
  // Perder el foco cubre otra ventana (una app de chat de escritorio); ocultar
  // la pestaña cubre otra pestaña del mismo navegador. Son la misma salida.
  const salio = (): void => {
    if (op.reglas().registrar) detector.salio(Date.now());
  };
  const volvio = (): void => {
    if (document.visibilityState !== "visible") return;
    const e = detector.volvio(Date.now());
    if (e !== null && op.reglas().registrar) registrar(e);
  };
  window.addEventListener("blur", salio);
  window.addEventListener("focus", volvio);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") salio();
    else if (document.hasFocus()) volvio();
  });

  const extension: Extension = [
    EditorView.domEventHandlers({
      copy: (e, vista) => copiar(e, vista, false),
      cut: (e, vista) => copiar(e, vista, true),
      paste: (e, vista) => pegar(e, vista),
      dragstart: () => {
        arrastrandoPropio = true;
        return false;
      },
      dragend: () => {
        arrastrandoPropio = false;
        return false;
      },
      drop: (e) => {
        const r = soltar(e);
        arrastrandoPropio = false;
        return r;
      },
    }),
    EditorView.updateListener.of((u) => {
      if (!u.docChanged || !op.reglas().registrar) return;
      const ahora = Date.now();
      for (const tr of u.transactions) {
        if (!tr.docChanged) continue;
        const origen = origenDe(tr);
        if (origen === null) continue;
        let texto = "";
        let desde = -1;
        tr.changes.iterChanges((_fa, _ta, fb, _tb, insertado) => {
          if (desde < 0) desde = fb;
          texto += insertado.toString();
        });
        const linea = desde < 0 ? undefined : tr.state.doc.lineAt(desde).number;
        for (const e of detector.insercion(ahora, texto, origen, linea)) registrar(e);
      }
    }),
  ];

  return {
    extension,
    permitirArchivo(contenido) {
      const reglas = op.reglas();
      if (!reglas.registrar) return true;
      if (reglas.bloquearPegado) {
        registrar({ tipo: "archivo-bloqueado", momento: Date.now(), caracteres: significativos(contenido) });
        op.avisar("En los ejercicios de esta sala no se pueden abrir archivos: escribí la solución en el editor.");
        return false;
      }
      registrar({
        tipo: "archivo",
        momento: Date.now(),
        caracteres: significativos(contenido),
        muestra: contenido.slice(0, 2_000),
      });
      return true;
    },
  };
}
