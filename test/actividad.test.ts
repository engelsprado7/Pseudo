import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  DetectorDeActividad,
  agruparActividad,
  claveCelda,
  describirEvento,
  evaluarActividad,
  significativos,
  type EventoActividad,
} from "../src/actividad.ts";

const PROGRAMA = `Inicio
    Definir a, b Como Entero
    Leer a, b
    Escribir "La suma es: ", a + b
Fin
`;

describe("detector", () => {
  test("los espacios y la sangría no cuentan", () => {
    assert.equal(significativos("    \n\t  x  "), 1);
  });

  test("teclear normal no registra nada", () => {
    const d = new DetectorDeActividad();
    let t = 0;
    const eventos: EventoActividad[] = [];
    // Tres caracteres por segundo durante un minuto: un alumno rápido.
    for (let i = 0; i < 180; i++) {
      t += 333;
      eventos.push(...d.insercion(t, "x", "tecleo"));
    }
    assert.deepEqual(eventos, []);
  });

  test("Enter con sangría automática no es una inserción grande", () => {
    const d = new DetectorDeActividad();
    assert.deepEqual(d.insercion(0, "\n" + " ".repeat(40), "tecleo"), []);
  });

  test("un bloque que entra de una sola vez se registra con su texto", () => {
    const d = new DetectorDeActividad();
    const [e] = d.insercion(1000, PROGRAMA, "otro", 3);
    assert.equal(e?.tipo, "insercion-grande");
    assert.equal(e?.caracteres, significativos(PROGRAMA));
    assert.equal(e?.muestra, PROGRAMA);
    assert.equal(e?.linea, 3);
  });

  test("lo pegado se registra aunque sea corto", () => {
    const d = new DetectorDeActividad();
    const [e] = d.insercion(0, "a + b", "pegado");
    assert.equal(e?.tipo, "pegado");
    assert.equal(e?.caracteres, 3);
  });

  test("la muestra se recorta", () => {
    const d = new DetectorDeActividad({ largoMuestra: 10 });
    const [e] = d.insercion(0, "x".repeat(100), "pegado");
    assert.equal(e?.muestra, "x".repeat(10) + "…");
  });

  test("teclear más rápido que una persona se registra una vez por tramo", () => {
    const d = new DetectorDeActividad();
    const eventos: EventoActividad[] = [];
    // Veinte caracteres por segundo durante diez segundos: un programa que teclea.
    for (let i = 0; i < 200; i++) eventos.push(...d.insercion(i * 50, "x", "tecleo"));
    const rapidos = eventos.filter((e) => e.tipo === "tecleo-rapido");
    assert.equal(rapidos.length, 2);
    assert.ok((rapidos[0]!.caracteres ?? 0) > 80);
  });

  test("las ediciones que no son tecleo no suman al ritmo", () => {
    const d = new DetectorDeActividad();
    const eventos: EventoActividad[] = [];
    for (let i = 0; i < 200; i++) eventos.push(...d.insercion(i * 10, "xx", "otro"));
    assert.deepEqual(eventos, []);
  });

  test("las salidas cortas no se registran; las largas sí, con su duración", () => {
    const d = new DetectorDeActividad();
    d.salio(0);
    assert.equal(d.volvio(5_000), null);
    d.salio(10_000);
    d.salio(12_000); // perder el foco y ocultar la pestaña es una sola salida
    assert.deepEqual(d.volvio(70_000), { tipo: "salida", momento: 70_000, segundos: 60 });
    assert.equal(d.volvio(80_000), null, "volver sin haber salido no es nada");
  });
});

describe("evaluación", () => {
  test("sin eventos, normal", () => {
    assert.deepEqual(evaluarActividad([]), { nivel: "normal", motivos: [] });
  });

  test("irse un par de veces no alarma", () => {
    const r = evaluarActividad([
      { tipo: "salida", momento: 0, segundos: 20 },
      { tipo: "salida", momento: 100_000, segundos: 40 },
    ]);
    assert.equal(r.nivel, "normal");
    assert.match(r.motivos[0]!, /Salió de la página 2 veces/);
  });

  test("irse muchas veces pide revisar", () => {
    const salidas = Array.from({ length: 5 }, (_, i) => ({ tipo: "salida" as const, momento: i * 1e6, segundos: 20 }));
    assert.equal(evaluarActividad(salidas).nivel, "revisar");
  });

  test("un intento de pegar bloqueado pide revisar", () => {
    const r = evaluarActividad([{ tipo: "pegado-bloqueado", momento: 0, caracteres: 300 }]);
    assert.equal(r.nivel, "revisar");
    assert.match(r.motivos[0]!, /Intentó pegar 1 vez/);
  });

  test("un bloque corto de golpe pide revisar; uno de programa entero, alto", () => {
    assert.equal(evaluarActividad([{ tipo: "insercion-grande", momento: 0, caracteres: 60 }]).nivel, "revisar");
    assert.equal(evaluarActividad([{ tipo: "insercion-grande", momento: 0, caracteres: 200 }]).nivel, "alto");
  });

  test("volver de otra ventana y escribir de golpe es alto, y va primero", () => {
    const r = evaluarActividad([
      { tipo: "salida", momento: 60_000, segundos: 90 },
      { tipo: "tecleo-rapido", momento: 90_000, caracteres: 90, segundos: 10 },
    ]);
    assert.equal(r.nivel, "alto");
    assert.match(r.motivos[0]!, /después de volver de otra ventana/);
  });

  test("el tecleo rápido antes de irse no cuenta como 'tras volver'", () => {
    const r = evaluarActividad([
      { tipo: "tecleo-rapido", momento: 10_000, caracteres: 90, segundos: 10 },
      { tipo: "salida", momento: 60_000, segundos: 90 },
    ]);
    assert.equal(r.nivel, "revisar");
  });
});

describe("para mostrar", () => {
  test("cada evento tiene su frase", () => {
    assert.equal(describirEvento({ tipo: "pegado", momento: 0, caracteres: 12, linea: 4 }), "Pegó 12 caracteres en la línea 4");
    assert.equal(describirEvento({ tipo: "salida", momento: 0, segundos: 150 }), "Volvió después de 3 min en otra pestaña o ventana");
  });

  test("agrupa por alumno y ejercicio, en orden, e ignora lo desconocido", () => {
    const g = agruparActividad([
      { alumno: "a", ejercicio: "e", tipo: "salida", detalle: { segundos: 20 }, momento: "2026-12-10T10:05:00Z" },
      { alumno: "a", ejercicio: "e", tipo: "pegado", detalle: { caracteres: 5 }, momento: "2026-12-10T10:00:00Z" },
      { alumno: "b", ejercicio: "e", tipo: "otra-cosa" as "pegado", detalle: {}, momento: "2026-12-10T10:00:00Z" },
    ]);
    assert.deepEqual([...g.keys()], [claveCelda("a", "e")]);
    assert.deepEqual(g.get(claveCelda("a", "e"))!.map((e) => e.tipo), ["pegado", "salida"]);
  });
});
