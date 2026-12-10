/**
 * Registro de actividad del editor: señales de que el código no se escribió ahí.
 *
 * Nada de esto *prueba* que un alumno usó una IA. Lo que hace es juntar los
 * rastros que deja traer código hecho afuera —un bloque que aparece de golpe,
 * un ritmo de tecleo que ninguna persona sostiene, irse de la página un rato y
 * volver escribiendo a toda velocidad— para que el docente sepa **a quién
 * preguntarle cómo lo resolvió**. La conversación es la verificación real; esto
 * solo dice dónde tenerla.
 *
 * Está en el núcleo y no en la capa web porque los umbrales son la parte donde
 * es fácil equivocarse sin notarlo: demasiado sensibles y marcan a toda la
 * clase (y una alarma que suena siempre se ignora), demasiado laxos y no marcan
 * nada. Acá se prueban en Node con el tiempo inyectado.
 */

export type TipoEvento =
  /** Se pegó texto de afuera y se dejó pasar (la sala permite pegar). */
  | "pegado"
  /** Se intentó pegar texto de afuera y se bloqueó. */
  | "pegado-bloqueado"
  /** Una sola edición agregó mucho código de una vez sin pasar por pegar. */
  | "insercion-grande"
  /** Más caracteres por segundo de los que una persona teclea. */
  | "tecleo-rapido"
  /** Se fue de la página (otra pestaña u otra ventana) y volvió. */
  | "salida"
  /** Se abrió un archivo con el ejercicio abierto, reemplazando el código. */
  | "archivo"
  /** Se intentó abrir un archivo y se bloqueó. */
  | "archivo-bloqueado";

export const TIPOS_DE_EVENTO: readonly TipoEvento[] = [
  "pegado",
  "pegado-bloqueado",
  "insercion-grande",
  "tecleo-rapido",
  "salida",
  "archivo",
  "archivo-bloqueado",
];

export interface EventoActividad {
  tipo: TipoEvento;
  /** Milisegundos desde la época. */
  momento: number;
  /** Caracteres que no son espacios: la sangría automática no cuenta. */
  caracteres?: number;
  /** Duración, para salidas y ráfagas. */
  segundos?: number;
  /** Línea donde ocurrió, 1-based. */
  linea?: number;
  /** El texto que entró, recortado: lo que el docente quiere ver. */
  muestra?: string;
}

export interface Umbrales {
  /** Una edición con más caracteres que esto es "de golpe". */
  insercion: number;
  /** Ventana para medir el ritmo de tecleo, en ms. */
  ventanaTecleo: number;
  /** Caracteres dentro de la ventana que ya no son de una persona. */
  tecleoMaximo: number;
  /** Ausencias más cortas no se registran: mirar el celular no es noticia. */
  salidaMinima: number;
  /** Largo máximo de la muestra que se guarda. */
  largoMuestra: number;
}

/**
 * Por qué estos números.
 *
 * - 40 caracteres significativos es una línea larga completa. Ninguna tecla, ni
 *   la sangría automática, ni el teclado predictivo del celular (que completa
 *   una palabra) llegan a eso; un bloque pegado lo supera enseguida.
 * - 80 en 10 segundos son 8 por segundo sostenidos, unas 480 por minuto, sin
 *   contar espacios. Escribiendo código —que se piensa mientras se escribe—
 *   un alumno anda por debajo de la mitad. Pasarlo de forma sostenida es lo que
 *   hace alguien que copia de otra pantalla a toda velocidad, o un programa
 *   que "teclea" por él.
 * - 15 segundos fuera de la página: menos que eso es mirar otra cosa un
 *   momento y registrarlo llenaría el registro de ruido.
 */
export const UMBRALES: Umbrales = {
  insercion: 40,
  ventanaTecleo: 10_000,
  tecleoMaximo: 80,
  salidaMinima: 15_000,
  largoMuestra: 2_000,
};

/** Caracteres que cuentan: espacios, tabulaciones y saltos de línea no. */
export function significativos(texto: string): number {
  return texto.replace(/\s/g, "").length;
}

function recortar(texto: string, largo: number): string {
  return texto.length <= largo ? texto : texto.slice(0, largo) + "…";
}

/** De dónde vino una edición, según la etiqueta que le pone el editor. */
export type OrigenEdicion = "tecleo" | "pegado" | "otro";

/**
 * Mira las ediciones a medida que llegan y devuelve los eventos que merecen
 * registrarse. El tiempo entra como argumento: así se prueba sin esperar.
 */
export class DetectorDeActividad {
  private readonly u: Umbrales;
  private recientes: Array<{ momento: number; caracteres: number }> = [];
  private fueraDesde: number | null = null;

  constructor(umbrales: Partial<Umbrales> = {}) {
    this.u = { ...UMBRALES, ...umbrales };
  }

  /**
   * Una edición que agregó `texto`.
   *
   * Lo que no viene del usuario (cargar un ejercicio, formatear, deshacer) no
   * se pasa por acá: el editor ya lo filtra por la etiqueta de la transacción.
   */
  insercion(momento: number, texto: string, origen: OrigenEdicion, linea?: number): EventoActividad[] {
    const n = significativos(texto);
    if (n === 0) return [];

    if (origen === "pegado") {
      return [{ tipo: "pegado", momento, caracteres: n, linea, muestra: recortar(texto, this.u.largoMuestra) }];
    }

    const eventos: EventoActividad[] = [];
    if (n > this.u.insercion) {
      eventos.push({
        tipo: "insercion-grande",
        momento,
        caracteres: n,
        linea,
        muestra: recortar(texto, this.u.largoMuestra),
      });
      // Ya se registró entero: contarlo también como ritmo lo duplicaría.
      return eventos;
    }

    if (origen !== "tecleo") return eventos;

    this.recientes.push({ momento, caracteres: n });
    const desde = momento - this.u.ventanaTecleo;
    this.recientes = this.recientes.filter((r) => r.momento > desde);
    const suma = this.recientes.reduce((t, r) => t + r.caracteres, 0);
    if (suma > this.u.tecleoMaximo) {
      const primero = this.recientes[0]!.momento;
      eventos.push({
        tipo: "tecleo-rapido",
        momento,
        caracteres: suma,
        linea,
        segundos: Math.max(1, Math.round((momento - primero) / 1000)),
      });
      // Se vacía la ventana: una ráfaga larga es un evento por tramo, no uno
      // por tecla de ahí en adelante.
      this.recientes = [];
    }
    return eventos;
  }

  /** La página dejó de estar a la vista o perdió el foco. */
  salio(momento: number): void {
    this.fueraDesde ??= momento;
  }

  /** Volvió. Devuelve la salida si duró lo suficiente para importar. */
  volvio(momento: number): EventoActividad | null {
    if (this.fueraDesde === null) return null;
    const duracion = momento - this.fueraDesde;
    this.fueraDesde = null;
    if (duracion < this.u.salidaMinima) return null;
    return { tipo: "salida", momento, segundos: Math.round(duracion / 1000) };
  }
}

// ------------------------------------------------------------------
// Evaluación, para el docente
// ------------------------------------------------------------------

export type Nivel = "normal" | "revisar" | "alto";

export interface Evaluacion {
  nivel: Nivel;
  /** Frases cortas que explican el nivel, de la más grave a la más leve. */
  motivos: string[];
}

/** Más grande que esto ya es un programa entero, no una línea. */
const BLOQUE_GRANDE = 150;
/** Volver y escribir de golpe dentro de este margen es el patrón a mirar. */
const MARGEN_TRAS_VOLVER = 120_000;

function plural(n: number, uno: string, varios: string): string {
  return `${n} ${n === 1 ? uno : varios}`;
}

function minutos(segundos: number): string {
  if (segundos < 60) return `${segundos} s`;
  return `${Math.round(segundos / 60)} min`;
}

/**
 * Resume los eventos de un alumno en un ejercicio.
 *
 * Tres niveles y no un puntaje: un número invita a ordenar a la clase de "más
 * tramposo" a "menos", que es justo lo que no hay que hacer con una señal
 * indirecta. "Revisar" quiere decir "preguntale cómo lo hizo"; "alto", que hay
 * varios rastros juntos o uno muy claro.
 */
export function evaluarActividad(eventos: readonly EventoActividad[]): Evaluacion {
  const ordenados = [...eventos].sort((a, b) => a.momento - b.momento);
  const de = (t: TipoEvento): EventoActividad[] => ordenados.filter((e) => e.tipo === t);

  const pegados = de("pegado");
  const bloqueados = de("pegado-bloqueado");
  const grandes = de("insercion-grande");
  const rapidos = de("tecleo-rapido");
  const salidas = de("salida");
  const archivos = de("archivo");
  const archivosBloqueados = de("archivo-bloqueado");

  const motivos: Array<{ peso: number; texto: string }> = [];
  let alto = false;
  let revisar = false;

  const mayor = (lista: EventoActividad[]): number =>
    lista.reduce((m, e) => Math.max(m, e.caracteres ?? 0), 0);

  // Lo que entró de golpe tras volver de otra ventana es lo más elocuente.
  const trasVolver = [...grandes, ...rapidos, ...pegados].filter((e) =>
    salidas.some((s) => e.momento >= s.momento && e.momento - s.momento <= MARGEN_TRAS_VOLVER && (s.segundos ?? 0) >= 30),
  );
  if (trasVolver.length > 0) {
    alto = true;
    motivos.push({
      peso: 4,
      texto: `Escribió o pegó mucho código justo después de volver de otra ventana (${plural(trasVolver.length, "vez", "veces")})`,
    });
  }

  if (pegados.length > 0) {
    const m = mayor(pegados);
    if (m >= BLOQUE_GRANDE) alto = true;
    else revisar = true;
    motivos.push({
      peso: 3,
      texto: `Pegó texto de afuera ${plural(pegados.length, "vez", "veces")} (el más largo, ${m} caracteres)`,
    });
  }

  if (grandes.length > 0) {
    const m = mayor(grandes);
    if (m >= BLOQUE_GRANDE || grandes.length >= 2) alto = true;
    else revisar = true;
    motivos.push({
      peso: 3,
      texto: `Aparecieron bloques de código de golpe ${plural(grandes.length, "vez", "veces")} (el más largo, ${m} caracteres)`,
    });
  }

  if (rapidos.length > 0) {
    if (rapidos.length >= 2) alto = true;
    else revisar = true;
    motivos.push({
      peso: 2,
      texto: `Tecleó más rápido de lo que escribe una persona ${plural(rapidos.length, "vez", "veces")}`,
    });
  }

  if (archivos.length > 0) {
    revisar = true;
    motivos.push({ peso: 2, texto: `Reemplazó el código abriendo un archivo ${plural(archivos.length, "vez", "veces")}` });
  }

  if (bloqueados.length + archivosBloqueados.length > 0) {
    revisar = true;
    const partes: string[] = [];
    if (bloqueados.length > 0) partes.push(`pegar ${plural(bloqueados.length, "vez", "veces")}`);
    if (archivosBloqueados.length > 0) partes.push(`abrir un archivo ${plural(archivosBloqueados.length, "vez", "veces")}`);
    motivos.push({ peso: 1, texto: `Intentó ${partes.join(" y ")} (se bloqueó)` });
  }

  if (salidas.length > 0) {
    const total = salidas.reduce((t, s) => t + (s.segundos ?? 0), 0);
    // Irse un rato no dice nada por sí solo; muchas veces o mucho tiempo, sí
    // vale saberlo, pero sin subir el nivel más que a "revisar".
    if (salidas.length >= 5 || total >= 300) revisar = true;
    motivos.push({
      peso: 0,
      texto: `Salió de la página ${plural(salidas.length, "vez", "veces")} (${minutos(total)} en total)`,
    });
  }

  const nivel: Nivel = alto ? "alto" : revisar ? "revisar" : "normal";
  return { nivel, motivos: motivos.sort((a, b) => b.peso - a.peso).map((m) => m.texto) };
}

/** Una línea por evento, para la línea de tiempo del docente. */
export function describirEvento(e: EventoActividad): string {
  const en = e.linea === undefined ? "" : ` en la línea ${e.linea}`;
  switch (e.tipo) {
    case "pegado":
      return `Pegó ${e.caracteres ?? 0} caracteres${en}`;
    case "pegado-bloqueado":
      return `Intentó pegar ${e.caracteres ?? 0} caracteres de afuera (bloqueado)`;
    case "insercion-grande":
      return `Aparecieron ${e.caracteres ?? 0} caracteres de una vez${en}`;
    case "tecleo-rapido":
      return `Tecleó ${e.caracteres ?? 0} caracteres en ${e.segundos ?? 0} s${en}`;
    case "salida":
      return `Volvió después de ${minutos(e.segundos ?? 0)} en otra pestaña o ventana`;
    case "archivo":
      return `Abrió un archivo con ${e.caracteres ?? 0} caracteres`;
    case "archivo-bloqueado":
      return "Intentó abrir un archivo (bloqueado)";
  }
}

/** Fila de la tabla `actividad`, tal como la trae la API. */
export interface FilaActividad {
  ejercicio: string;
  alumno: string;
  tipo: TipoEvento;
  detalle: Omit<EventoActividad, "tipo" | "momento">;
  momento: string;
}

/** Clave de una celda de la planilla. */
export function claveCelda(alumno: string, ejercicio: string): string {
  return `${alumno}|${ejercicio}`;
}

/** Agrupa las filas por alumno y ejercicio, con la hora del servidor. */
export function agruparActividad(filas: readonly FilaActividad[]): Map<string, EventoActividad[]> {
  const grupos = new Map<string, EventoActividad[]>();
  for (const f of filas) {
    if (!TIPOS_DE_EVENTO.includes(f.tipo)) continue;
    const momento = new Date(f.momento).getTime();
    if (Number.isNaN(momento)) continue;
    const clave = claveCelda(f.alumno, f.ejercicio);
    const lista = grupos.get(clave) ?? [];
    lista.push({ ...f.detalle, tipo: f.tipo, momento });
    grupos.set(clave, lista);
  }
  for (const lista of grupos.values()) lista.sort((a, b) => a.momento - b.momento);
  return grupos;
}
