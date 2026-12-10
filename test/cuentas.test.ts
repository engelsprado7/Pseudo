import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  DOMINIO,
  atender,
  candidatos,
  contrasenaFacil,
  correoDe,
  esCuentaDeClase,
  nombresDeLista,
  usuarioBase,
  usuarioParaEntrar,
  type Servicios,
} from "../supabase/functions/_shared/cuentas.ts";

describe("usuarios y contraseñas", () => {
  test("nombre y primer apellido, sin tildes ni eñes", () => {
    assert.equal(usuarioBase("Ana Gómez"), "ana.gomez");
    assert.equal(usuarioBase("  José   Peña Ruiz "), "jose.pena");
    assert.equal(usuarioBase("Ana María Gómez Pérez"), "ana.gomez");
    assert.equal(usuarioBase("Lautaro"), "lautaro");
    assert.equal(usuarioBase("123 !!"), "alumno");
  });

  test("los repetidos llevan un número", () => {
    const g = candidatos("ana.gomez");
    assert.deepEqual([g.next().value, g.next().value, g.next().value], ["ana.gomez", "ana.gomez2", "ana.gomez3"]);
  });

  test("la contraseña es una palabra y tres cifras", () => {
    let i = 0;
    const azar = (n: number): number => (i++ === 0 ? 1 : n - 1);
    assert.equal(contrasenaFacil(azar), "sol-999");
    for (let k = 0; k < 200; k++) {
      assert.match(contrasenaFacil((n) => Math.floor(Math.random() * n)), /^[a-z]+-[1-9]\d{2}$/);
    }
  });

  test("lo que escribe el alumno se perdona", () => {
    assert.equal(usuarioParaEntrar("  Ana.Gomez "), "ana.gomez");
    assert.equal(usuarioParaEntrar("@ana.gomez"), "ana.gomez");
    assert.equal(usuarioParaEntrar(correoDe("ana.gomez")), "ana.gomez");
    assert.equal(usuarioParaEntrar("ana gomez"), null);
    assert.equal(usuarioParaEntrar("ana@gmail.com"), null);
    assert.equal(usuarioParaEntrar(""), null);
  });

  test("reconoce las cuentas de clase por el dominio", () => {
    assert.ok(esCuentaDeClase(`x@${DOMINIO}`));
    assert.ok(!esCuentaDeClase("x@gmail.com"));
    assert.ok(!esCuentaDeClase(null));
  });

  test("la lista de nombres ignora líneas vacías", () => {
    assert.deepEqual(nombresDeLista("Ana Gómez\r\n\n  Juan   Pérez \n"), ["Ana Gómez", "Juan Pérez"]);
  });
});

/** Un Supabase de mentira: dos salas, un docente en cada una. */
function falso() {
  const usuarios = new Map<string, { correo: string; contrasena: string; nombre: string }>();
  const cuentas = new Map<string, { usuario: string; creadaPor: string }>();
  const miembros: Array<{ sala: string; usuario: string; rol: string }> = [
    { sala: "s1", usuario: "profe", rol: "docente" },
    { sala: "s2", usuario: "otra-profe", rol: "docente" },
    { sala: "s1", usuario: "alumna", rol: "alumno" },
  ];
  let n = 0;
  const s: Servicios = {
    usuarioDelToken: async (t) => (t.startsWith("token-") ? t.slice(6) : null),
    esDocenteDe: async (sala, u) => miembros.some((m) => m.sala === sala && m.usuario === u && m.rol === "docente"),
    esDocente: async (u) => miembros.some((m) => m.usuario === u && m.rol === "docente"),
    crearUsuario: async (d) => {
      if ([...usuarios.values()].some((x) => x.correo === d.correo)) return "ocupado";
      const id = `u${++n}`;
      usuarios.set(id, d);
      return { id };
    },
    anotarCuenta: async ({ id, usuario, creadaPor }) => {
      cuentas.set(id, { usuario, creadaPor });
      return null;
    },
    agregarASala: async (sala, usuario) => void miembros.push({ sala, usuario, rol: "alumno" }),
    creadorDe: async (id) => {
      const c = cuentas.get(id);
      return c === undefined ? null : { creadaPor: c.creadaPor, usuario: c.usuario };
    },
    cambiarContrasena: async (id, contrasena) => {
      usuarios.get(id)!.contrasena = contrasena;
      return null;
    },
    azar: (k) => Math.floor(Math.random() * k),
  };
  return { s, usuarios, cuentas, miembros };
}

describe("la función", () => {
  test("sin sesión o con un token inválido, nada", async () => {
    const { s } = falso();
    assert.equal((await atender({ accion: "crear", nombres: ["A"] }, null, s)).estado, 401);
    assert.equal((await atender({ accion: "crear", nombres: ["A"] }, "basura", s)).estado, 401);
  });

  test("un pedido mal formado se rechaza", async () => {
    const { s } = falso();
    assert.equal((await atender({ accion: "borrar-todo" }, "token-profe", s)).estado, 400);
    assert.equal((await atender({ accion: "crear", nombres: [1, 2] }, "token-profe", s)).estado, 400);
    assert.equal((await atender({ accion: "crear", nombres: ["", " "] }, "token-profe", s)).estado, 400);
  });

  test("un alumno no puede crear cuentas", async () => {
    const { s, usuarios } = falso();
    assert.equal((await atender({ accion: "crear", nombres: ["Ana Gómez"] }, "token-alumna", s)).estado, 403);
    assert.equal((await atender({ accion: "crear", nombres: ["Ana Gómez"], sala: "s1" }, "token-alumna", s)).estado, 403);
    assert.equal(usuarios.size, 0);
  });

  test("un docente no agrega alumnos a una sala que no es suya", async () => {
    const { s } = falso();
    assert.equal((await atender({ accion: "crear", nombres: ["Ana Gómez"], sala: "s1" }, "token-otra-profe", s)).estado, 403);
  });

  test("crea las cuentas, resuelve repetidos y las agrega a la sala pedida", async () => {
    const { s, usuarios, miembros } = falso();
    const r = await atender({ accion: "crear", nombres: ["Ana Gómez", "Ana Gómez", "Juan Pérez"], sala: "s1" }, "token-profe", s);
    assert.equal(r.estado, 200);
    assert.deepEqual(r.cuerpo.cuentas!.map((c) => c.usuario), ["ana.gomez", "ana.gomez2", "juan.perez"]);
    assert.deepEqual(r.cuerpo.errores, []);
    assert.equal(usuarios.size, 3);
    assert.equal([...usuarios.values()][0]!.nombre, "Ana Gómez");
    assert.equal(miembros.filter((m) => m.sala === "s1" && m.rol === "alumno").length, 4);
  });

  test("sin sala, la cuenta queda suelta: sirve para entrar a cualquiera", async () => {
    const { s, miembros } = falso();
    const antes = miembros.length;
    const r = await atender({ accion: "crear", nombres: ["Ana Gómez"] }, "token-otra-profe", s);
    assert.equal(r.cuerpo.cuentas!.length, 1);
    assert.equal(miembros.length, antes);
  });

  test("solo quien creó la cuenta la resetea", async () => {
    const { s, usuarios } = falso();
    await atender({ accion: "crear", nombres: ["Ana Gómez"] }, "token-profe", s);
    const [id, antes] = [...usuarios.entries()][0]!;
    const original = antes.contrasena;

    assert.equal((await atender({ accion: "resetear", id }, "token-otra-profe", s)).estado, 403);
    assert.equal((await atender({ accion: "resetear", id: "profe" }, "token-profe", s)).estado, 403, "una cuenta de Google no se resetea");
    assert.equal(usuarios.get(id)!.contrasena, original);

    const r = await atender({ accion: "resetear", id }, "token-profe", s);
    assert.equal(r.estado, 200);
    assert.equal(r.cuerpo.usuario, "ana.gomez");
    assert.equal(usuarios.get(id)!.contrasena, r.cuerpo.contrasena);
  });

  test("hay un tope por pedido", async () => {
    const { s } = falso();
    const nombres = Array.from({ length: 61 }, (_, i) => `Alumno ${i}`);
    assert.equal((await atender({ accion: "crear", nombres }, "token-profe", s)).estado, 400);
  });
});
