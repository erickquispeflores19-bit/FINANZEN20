// Pruebas del conector de Claude de finanzen20 (netlify/functions/claude-conector/logica-conector.js), con una
// base falsa en memoria: nada toca Firebase. Correr con: npm test   (o: node --test)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { crearManejador, esArchivoDelTipo, leerMonto, leerFecha, leerTope, errorDeTope, hoyLima, leerDescripcion } = require("./netlify/functions/claude-conector/logica-conector.js");

const CLAVE = "clave-de-prueba-larga-1234567890";
const UID = "UsuarioDePrueba123";
const AHORA = new Date("2026-12-15T20:30:00Z"); // 15/12/2026 3:30 pm en Lima

function baseFalsa(inicial) {
  const datos = new Map(Object.entries(structuredClone(inicial)));
  const snapDoc = (path) => ({ id: path.split("/").pop(), exists: datos.has(path), data: () => structuredClone(datos.get(path)) });
  const ref = (path) => ({
    path, id: path.split("/").pop(),
    get: async () => snapDoc(path),
    create: async (d) => { if (datos.has(path)) throw new Error("ya existe"); datos.set(path, structuredClone(d)); }
  });
  return {
    datos,
    doc: (p) => ref(p),
    async runTransaction(fn) {
      const escrituras = [];
      const tx = {
        get: async (r) => snapDoc(r.path),
        update: (r, d) => escrituras.push(() => { const a = datos.get(r.path); if (!a) throw new Error("no existe " + r.path); Object.assign(a, structuredClone(d)); }),
        set: (r, d) => escrituras.push(() => datos.set(r.path, structuredClone(d)))
      };
      const res = await fn(tx);
      for (const w of escrituras) w();
      return res;
    }
  };
}

const FIN = `usuarios/${UID}/datos/finanzas`;
const INICIAL = {
  [FIN]: {
    accounts: [
      { id: 1700000000001, name: "Yape", type: "billetera", icon: "📱", balance: 500, moneda: "PEN" },
      { id: 1700000000002, name: "BCP", type: "banco", icon: "🏦", balance: 2000, moneda: "PEN" }
    ],
    txs: [{ id: 1700000000100, tipo: "gasto", monto: 20, accountId: 1700000000001, accountName: "Yape", accountIcon: "📱", cat: "Alimentación", fecha: "2026-12-10", desc: "Pan" }],
    catIngresos: ["Sueldo", "Negocio", "Otro"],
    catGastos: ["Alimentación", "Transporte", "Otro"]
  },
  "usuarios/OtroUsuario999/datos/finanzas": { accounts: [{ id: 5, name: "Ajena", balance: 99 }], txs: [] }
};

function almacenFalso() {
  const archivos = new Map(), tokens = new Map(), firmadas = [];
  return {
    archivos, tokens, firmadas,
    subir: (path, bytes) => archivos.set(path, Buffer.from(bytes)),
    urlDeSubida: async (path, tipo, venceMs) => { firmadas.push({ path, tipo, venceMs }); return `https://storage.googleapis.com/b/${encodeURIComponent(path)}?firma=x`; },
    info: async (path) => archivos.has(path) ? { tamano: archivos.get(path).length } : null,
    primerosBytes: async (path, n) => archivos.get(path).subarray(0, n),
    ponerToken: async (path, token) => { tokens.set(path, token); },
    urlPublica: (path, token) => `https://firebasestorage.googleapis.com/v0/b/bucket/o/${encodeURIComponent(path)}?alt=media&token=${token}`,
    borrar: async (path) => { archivos.delete(path); }
  };
}

function armar({ inicial = INICIAL, tope, uid = UID } = {}) {
  const db = baseFalsa(inicial);
  const almacen = almacenFalso();
  const log = [];
  const h = crearManejador({ db, clave: CLAVE, uid, tope, ahora: () => AHORA, almacen, registro: (t) => log.push(t) });
  let id = 0;
  const rpc = async (method, params, clave = CLAVE) => {
    const r = await h({ httpMethod: "POST", queryStringParameters: { clave }, headers: {}, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    return { ...r, json: r.body ? JSON.parse(r.body) : null };
  };
  const herramienta = async (name, args) => (await rpc("tools/call", { name, arguments: args })).json.result;
  return { db, almacen, rpc, herramienta, log };
}
const texto = (r) => r.content[0].text;
const datosDe = (r) => JSON.parse(texto(r));
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3]);

test("piezas puras: monto, fecha de Lima, tope, descripción", () => {
  assert.deepEqual(leerMonto(44), { monto: 44 });
  assert.deepEqual(leerMonto("1,250.40"), { monto: 1250.4 });
  assert.ok(leerMonto(0).error); assert.ok(leerMonto(10.123).error);
  assert.equal(hoyLima(new Date("2026-12-16T03:00:00Z")), "2026-12-15", "a las 10 pm de Lima sigue siendo el 15");
  assert.ok(leerFecha("2026-12-16", AHORA).error, "mañana es futuro");
  assert.equal(leerFecha("", AHORA).iso, "2026-12-15");
  assert.equal(leerTope(undefined), 3000); assert.equal(leerTope("0"), 0); assert.equal(leerTope("abc"), 0);
  assert.equal(errorDeTope(3000, 3000), null); assert.ok(errorDeTope(3000.01, 3000)); assert.ok(errorDeTope(1, 0));
  assert.equal(leerDescripcion('Yape <b>"Juan"</b>').texto, "Yape bJuan/b");
  assert.ok(esArchivoDelTipo(JPG, "image/jpeg")); assert.ok(!esArchivoDelTipo(JPG, "application/pdf"));
});

test("sin la clave correcta no atiende; sin uid configurado responde 503", async () => {
  const { rpc } = armar();
  assert.equal((await rpc("tools/list", {}, "otra")).statusCode, 401);
  assert.equal((await rpc("tools/list", {}, "")).statusCode, 401);
  const sinUid = armar({ uid: "" });
  assert.equal((await sinUid.rpc("tools/list", {})).statusCode, 503);
  const uidRaro = armar({ uid: "../otro" });
  assert.equal((await uidRaro.rpc("tools/list", {})).statusCode, 503);
});

test("initialize y tools/list", async () => {
  const { rpc } = armar();
  const ini = (await rpc("initialize", { protocolVersion: "2025-06-18" })).json.result;
  assert.equal(ini.serverInfo.name, "finanzen20");
  const nombres = (await rpc("tools/list", {})).json.result.tools.map(t => t.name).sort();
  assert.deepEqual(nombres, ["confirmar_comprobante", "preparar_comprobante", "registrar_movimiento", "ultimos_movimientos", "ver_cuentas_y_categorias"]);
});

test("ver_cuentas_y_categorias no muestra saldos ni toca a otro usuario", async () => {
  const { herramienta } = armar();
  const d = datosDe(await herramienta("ver_cuentas_y_categorias", {}));
  assert.deepEqual(d.cuentas.map(c => c.nombre), ["Yape", "BCP"]);
  assert.ok(!JSON.stringify(d).includes("balance") && !JSON.stringify(d).includes("Ajena"));
  assert.deepEqual(d.categorias_de_gasto, ["Alimentación", "Transporte", "Otro"]);
});

test("registrar_movimiento: guarda el gasto, baja el saldo y no duplica con el mismo código", async () => {
  const { herramienta, db } = armar();
  const args = { tipo: "gasto", cuenta_id: "1700000000001", categoria: "alimentacion", monto: 44, descripcion: "Yape a Juan por almuerzo", fecha: "2026-12-14", codigo: "yape-juan-001" };
  const r = datosDe(await herramienta("registrar_movimiento", args));
  assert.equal(r.registrado, true);
  assert.equal(r.movimiento.categoria, "Alimentación", "usa el nombre exacto de la app");
  const fin = db.datos.get(FIN);
  assert.equal(fin.accounts[0].balance, 456);
  assert.equal(fin.accounts[1].balance, 2000);
  assert.equal(fin.txs.length, 2);
  const t = fin.txs[0];
  assert.equal(typeof t.id, "number", "id numérico como los de la app");
  assert.deepEqual([t.tipo, t.monto, t.accountId, t.cat, t.fecha, t.hechoEn, t.claudeCodigo], ["gasto", 44, 1700000000001, "Alimentación", "2026-12-14", "claude", "yape-juan-001"]);
  const otra = datosDe(await herramienta("registrar_movimiento", args));
  assert.equal(otra.ya_existia, true);
  assert.equal(db.datos.get(FIN).accounts[0].balance, 456, "el reintento no vuelve a descontar");
  assert.equal(db.datos.get(FIN).txs.length, 2);
});

test("registrar_movimiento: rechaza cuenta ajena, categoría de otro tipo, fecha futura y monto sobre el tope", async () => {
  const { herramienta, db } = armar({ tope: "100" });
  const base = { tipo: "gasto", cuenta_id: 1700000000001, categoria: "Transporte", monto: 10, descripcion: "Taxi", codigo: "x-0001" };
  assert.ok((await herramienta("registrar_movimiento", { ...base, cuenta_id: 5 })).isError, "la cuenta de otro usuario no existe para el conector");
  assert.ok((await herramienta("registrar_movimiento", { ...base, categoria: "Sueldo" })).isError);
  assert.ok((await herramienta("registrar_movimiento", { ...base, fecha: "2026-12-16" })).isError);
  assert.ok((await herramienta("registrar_movimiento", { ...base, monto: 100.01 })).isError);
  assert.ok((await herramienta("registrar_movimiento", { ...base, tipo: "traspaso" })).isError);
  assert.equal(db.datos.get(FIN).txs.length, 1, "no se registró nada");
  assert.equal(db.datos.get("usuarios/OtroUsuario999/datos/finanzas").accounts[0].balance, 99);
  const apagado = armar({ tope: "0" });
  assert.ok((await apagado.herramienta("registrar_movimiento", base)).isError);
});

test("registrar_movimiento: un código que el dueño ya borró en la app no se vuelve a registrar", async () => {
  const inicial = structuredClone(INICIAL); inicial[FIN].claudeVistos = ["borrado-123"];
  const { herramienta, db } = armar({ inicial });
  const r = await herramienta("registrar_movimiento", { tipo: "ingreso", cuenta_id: 1700000000002, categoria: "Negocio", monto: 50, descripcion: "Venta", codigo: "borrado-123" });
  assert.ok(r.isError);
  assert.equal(db.datos.get(FIN).txs.length, 1);
});

test("comprobante: preparar → subir → confirmar deja la foto en el movimiento", async () => {
  const { herramienta, db, almacen } = armar();
  const reg = datosDe(await herramienta("registrar_movimiento", { tipo: "gasto", cuenta_id: 1700000000001, categoria: "Alimentación", monto: 44, descripcion: "Yape almuerzo", codigo: "mov-aaa1" }));
  const id = reg.movimiento.id;
  assert.ok((await herramienta("confirmar_comprobante", { codigo: "foto-aaa1" })).isError, "sin preparar no hay nada");
  const p = datosDe(await herramienta("preparar_comprobante", { movimiento_id: String(id), tipo_archivo: "image/jpeg", codigo: "foto-aaa1" }));
  assert.equal(p.listo_para_subir, true);
  const path = almacen.firmadas[0].path;
  assert.ok(path.startsWith(`usuarios/${UID}/comprobantes/`) && path.endsWith(".jpg"));
  assert.ok((await herramienta("confirmar_comprobante", { codigo: "foto-aaa1" })).isError, "todavía no llegó");
  almacen.subir(path, JPG);
  const c = datosDe(await herramienta("confirmar_comprobante", { codigo: "foto-aaa1" }));
  assert.equal(c.guardado, true);
  const t = db.datos.get(FIN).txs.find(x => x.id === id);
  assert.ok(t.fotoUrl.startsWith("https://firebasestorage.googleapis.com/") && t.fotoUrl.includes(almacen.tokens.get(path)));
  assert.equal(t.fotoTipo, "image/jpeg");
  assert.equal(datosDe(await herramienta("confirmar_comprobante", { codigo: "foto-aaa1" })).ya_existia, true);
  assert.equal(datosDe(await herramienta("ultimos_movimientos", {})).movimientos[0].con_comprobante, true);
  assert.ok((await herramienta("preparar_comprobante", { movimiento_id: id, tipo_archivo: "image/png", codigo: "foto-aaa2" })).isError, "ya tiene comprobante");
});

test("comprobante: rechaza un archivo que no es lo que dice y movimientos que no son de Claude", async () => {
  const { herramienta, almacen } = armar();
  assert.ok((await herramienta("preparar_comprobante", { movimiento_id: 1700000000100, tipo_archivo: "image/jpeg", codigo: "foto-bbb1" })).isError, "el pan lo registró el dueño");
  const reg = datosDe(await herramienta("registrar_movimiento", { tipo: "gasto", cuenta_id: 1700000000001, categoria: "Otro", monto: 5, descripcion: "Algo", codigo: "mov-bbb2" }));
  await herramienta("preparar_comprobante", { movimiento_id: reg.movimiento.id, tipo_archivo: "application/pdf", codigo: "foto-bbb2" });
  const path = almacen.firmadas[0].path;
  almacen.subir(path, JPG);
  assert.ok((await herramienta("confirmar_comprobante", { codigo: "foto-bbb2" })).isError);
  assert.ok(!almacen.archivos.has(path), "lo borró");
  assert.ok((await herramienta("preparar_comprobante", { movimiento_id: reg.movimiento.id, tipo_archivo: "image/heic", codigo: "foto-bbb3" })).isError);
});

// ---------- La mezcla que hace la app (index.html) antes de guardar ----------
function cargarMezcla(estado) {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const ini = html.indexOf("function mezclarMovimientosDeClaude(");
  const fin = html.indexOf("function refrescarTrasClaude(");
  assert.ok(ini > 0 && fin > ini, "la función está en index.html");
  const ctx = vm.createContext({ ...estado });
  vm.runInContext(`let txs = estadoTxs, accounts = estadoAccounts, claudeVistos = estadoVistos;\n${html.slice(ini, fin)}\nthis.leer = () => ({ txs, accounts, claudeVistos }); this.mezclar = mezclarMovimientosDeClaude;`, ctx);
  return ctx;
}

test("app: suma lo de Claude que no conoce, una sola vez, y no revive lo que el dueño borró", async () => {
  const { herramienta, db } = armar();
  // La app se abrió antes de que Claude registrara: tiene el estado inicial.
  const local = structuredClone(INICIAL[FIN]);
  const ctx = cargarMezcla({ estadoTxs: local.txs, estadoAccounts: local.accounts, estadoVistos: [] });
  const reg = datosDe(await herramienta("registrar_movimiento", { tipo: "gasto", cuenta_id: 1700000000001, categoria: "Transporte", monto: 12.5, descripcion: "Yape mototaxi", codigo: "mov-ccc1" }));
  const servidor = db.datos.get(FIN);
  assert.equal(ctx.mezclar(servidor), 1);
  assert.equal(ctx.mezclar(servidor), 0, "una transacción que se repite no suma dos veces");
  let s = ctx.leer();
  assert.equal(s.txs.length, 2);
  assert.equal(s.accounts[0].balance, 487.5, "el saldo local queda igual que el del servidor");
  assert.deepEqual([...s.claudeVistos], ["mov-ccc1"]);
  // Llega la foto después: se copia al movimiento que ya está.
  const p = datosDe(await herramienta("preparar_comprobante", { movimiento_id: reg.movimiento.id, tipo_archivo: "image/jpeg", codigo: "foto-ccc1" }));
  assert.ok(p.listo_para_subir);
  const conFoto = structuredClone(db.datos.get(FIN));
  conFoto.txs[0].fotoUrl = "https://firebasestorage.googleapis.com/v0/b/x/o/y?alt=media&token=t";
  assert.equal(ctx.mezclar(conFoto), 1);
  assert.equal(ctx.leer().txs[0].fotoUrl, conFoto.txs[0].fotoUrl);
  // El dueño lo borra en la app (delTx saca el tx y devuelve el saldo): en el servidor sigue, pero no vuelve.
  vm.runInContext(`txs = txs.filter(t => t.claudeCodigo !== "mov-ccc1"); accounts[0].balance += 12.5;`, ctx);
  assert.equal(ctx.mezclar(conFoto), 0);
  s = ctx.leer();
  assert.equal(s.txs.length, 1);
  assert.equal(s.accounts[0].balance, 500);
});

// ---------- El guardado completo de la app: mezcla de Claude + protecciones contra pérdida de datos ----------
function cargarGuardado(estado, documento) {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const ini = html.indexOf("window._fbSaveUserData = async function");
  const fin = html.indexOf("function refrescarTrasClaude(");
  assert.ok(ini > 0 && fin > ini, "el guardado está en index.html");
  const nube = { doc: documento, escrituras: 0, alLeer: () => {} };
  const avisos = [];
  const window = {
    _fbCurrentUID: UID, _fbDataLoadedUID: UID, _fbDb: {},
    _fbFns: {
      doc: (_db, ...partes) => partes.join("/"),
      runTransaction: async (_db, fn) => {
        const escrituras = [];
        await fn({
          get: async () => { nube.alLeer(); return { exists: () => !!nube.doc, data: () => structuredClone(nube.doc) }; },
          set: (_ref, d) => escrituras.push(structuredClone(d))
        });
        for (const d of escrituras) { nube.doc = d; nube.escrituras++; }
      }
    }
  };
  const ctx = vm.createContext({
    window, TextEncoder, setTimeout: (f) => f(), structuredClone, estado: structuredClone(estado),
    console: { log() {}, warn() {}, error() {} },
    document: { getElementById: () => null },
    showSaveIndicator: (x) => avisos.push(x), toast() {}, alert: () => avisos.push("alerta"),
    _fbMostrarErrorCarga: () => avisos.push("carga-fallida"), refrescarTrasClaude() {}
  });
  vm.runInContext(`let { txs, accounts, catIngresos, catGastos } = estado, claudeVistos = [], transfers = [], creditCards = [], ccMovs = [],
    presupuestos = {}, metas = [], prestamos = [], inversiones = [], MONEDAS = [{}], monedaConfig = MONEDAS[0], isAdmin = false, currentUser = {};
    ${html.slice(ini, fin)}
    this.leer = () => ({ txs, accounts });`, ctx);
  return { window, nube, avisos, ctx, guardar: () => window._fbSaveUserData() };
}

test("app: al guardar conserva lo que Claude registró con la app abierta", async () => {
  const { herramienta, db } = armar();
  await herramienta("registrar_movimiento", { tipo: "gasto", cuenta_id: 1700000000001, categoria: "Transporte", monto: 30, descripcion: "Taxi", codigo: "mov-guardar1" });
  const app = cargarGuardado(INICIAL[FIN], db.datos.get(FIN));
  await app.guardar(); await app.guardar();
  assert.equal(app.nube.doc.txs.length, 2);
  assert.equal(app.nube.doc.accounts[0].balance, 470);
  assert.equal(app.avisos.at(-1), "ok");
});

test("app: si la carga falló, no escribe nada en la nube", async () => {
  const app = cargarGuardado({ txs: [], accounts: [], catIngresos: [], catGastos: [] }, structuredClone(INICIAL[FIN]));
  app.window._fbDataLoadedUID = null;
  await app.guardar();
  assert.equal(app.nube.escrituras, 0);
  assert.ok(app.avisos.includes("carga-fallida"));
});

test("app: si los datos pasan de 1 MB, no guarda, no recorta y no dice que guardó", async () => {
  const local = structuredClone(INICIAL[FIN]);
  local.txs = Array.from({ length: 5000 }, (_, i) => ({ id: i, desc: "x".repeat(250) }));
  const app = cargarGuardado(local, structuredClone(INICIAL[FIN]));
  await app.guardar();
  assert.equal(app.nube.escrituras, 0);
  assert.equal(app.ctx.leer().txs.length, 5000);
  assert.ok(app.avisos.includes("alerta") && !app.avisos.includes("ok"));
});

test("app: si se cierra la sesión mientras guarda, no pisa la nube con datos ajenos o vacíos", async () => {
  const app = cargarGuardado(INICIAL[FIN], structuredClone(INICIAL[FIN]));
  app.nube.alLeer = () => { app.window._fbDataLoadedUID = null; };
  await app.guardar();
  assert.equal(app.nube.escrituras, 0);
  assert.ok(!app.avisos.includes("ok"));
});
