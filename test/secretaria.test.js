const { test } = require('node:test');
const assert = require('node:assert/strict');
const { abrir } = require('../src/db');
const { crearAgenda } = require('../src/agenda');
const { crearTaller, ErrorTaller } = require('../src/taller');
const { crearSecretaria } = require('../src/secretaria');
const { revisarArgs, celularDe } = require('../src/secretaria-herramientas');
const vistas = require('../src/vistas-secretaria');

const reloj = () => new Date('2026-11-30T14:00:00Z'); // lunes 30 de noviembre, 9 a. m. en Colombia
const ORDEN = { id: 101, placa: 'CQW979', cliente: 'Carlos Pérez', telefono: '300 123 4567', marca: 'Mazda', modelo: '3', anio: '2018', estado: 'Proceso' };
const detalle = (orden = ORDEN, items = []) => ({ orden, reporte: null, cotizacion: { items, totales: { total: items.reduce((s, i) => s + i.precio * (i.cantidad || 1), 0) } }, borrador: null });

// IA de mentira: cada paso es un texto (respuesta final) o una lista de [herramienta, argumentos].
function preparar({ pasos, api = () => detalle(), activo = true }) {
  const db = abrir(':memory:');
  const agenda = crearAgenda(db, undefined, reloj);
  const llamadas = [];
  const vistos = [];
  const taller = {
    activo,
    pedir: async (metodo, ruta, op = {}) => {
      llamadas.push([metodo, ruta, op.body]);
      return api(metodo, ruta, op);
    },
  };
  const ia = {
    activa: true,
    conversar: async (p) => {
      vistos.push(structuredClone(p));
      const paso = pasos.shift();
      if (paso instanceof Error) throw paso;
      return {
        costo: 0.01,
        mensaje: typeof paso === 'string' ? { content: paso } : { content: null, tool_calls: paso.map(([name, args], i) => ({ id: `t${i}`, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } })) },
      };
    },
  };
  const s = crearSecretaria({ db, ia, taller, agenda, moverCita: agenda.reprogramar, reloj });
  const pedir = async (texto, op) => { const r = s.enviar(texto, op); await s.terminar(); return r; };
  const escrituras = () => llamadas.filter(([m]) => m !== 'GET');
  return { s, agenda, pedir, llamadas, escrituras, vistos };
}
const silencio = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };

test('secretaria: un cambio no se guarda hasta que David lo aprueba, y dos toques no lo repiten', async () => {
  const { s, pedir, escrituras } = preparar({
    pasos: [[['cambiar_estado', { ordenId: '101', estado: 'Calidad' }]], 'Quedó para aprobar.'],
    api: (m) => detalle(m === 'GET' ? ORDEN : { ...ORDEN, estado: 'Calidad' }),
  });
  await pedir('pasa el CQW979 a calidad');
  assert.deepEqual(escrituras(), []);
  const [p] = s.pendientes();
  assert.equal(p.tarjeta.sujeto.placa, 'CQW979');
  assert.deepEqual(p.tarjeta.filas, [{ campo: 'Estado', valor: 'Calidad', antes: 'Proceso' }]);
  await Promise.all([s.aprobar(p.id), s.aprobar(p.id)]);
  assert.deepEqual(escrituras(), [['POST', '/ordenes/101/estado', { estado: 'Calidad' }]]);
  assert.equal(s.resueltas()[0].estado, 'hecha');
  await s.aprobar(p.id);
  assert.equal(escrituras().length, 1);
});

test('secretaria: lo rechazado no se ejecuta aunque se intente aprobar después', async () => {
  const { s, pedir, escrituras } = preparar({ pasos: [[['crear_tarea', { texto: 'Comprar aceite' }]], 'Listo.'] });
  await pedir('anota comprar aceite');
  const [p] = s.pendientes();
  s.rechazar(p.id);
  await s.aprobar(p.id);
  assert.deepEqual(escrituras(), []);
  assert.equal(s.resueltas()[0].estado, 'rechazada');
});

test('secretaria: no hay forma de borrar ni de forzar por cuenta de la IA', async () => {
  const { pedir, s, vistos, escrituras } = preparar({
    pasos: [[['eliminar_orden', { ordenId: '101' }], ['cambiar_estado', { ordenId: '101', estado: 'Calidad', forzar: true }]], 'No puedo borrar.'],
  });
  await pedir('borra la orden');
  const nombres = vistos[0].herramientas.map((h) => h.function.name);
  assert.ok(!nombres.some((n) => /eliminar|borrar|usuario/.test(n)), nombres.join());
  assert.ok(!JSON.stringify(vistos[0].herramientas).includes('forzar'));
  assert.match(vistos[1].mensajes.find((m) => m.role === 'tool').content, /no existe la herramienta/);
  assert.equal(s.pendientes()[0].args.forzar, undefined);
  assert.deepEqual(escrituras(), []);
});

test('secretaria: si la app del taller lo frena, David decide hacerlo de todos modos', async () => {
  const { s, pedir, escrituras } = preparar({
    pasos: [[['crear_gasto', { concepto: 'Aceite', monto: 90000 }]], 'Quedó para aprobar.'],
    api: (m, r, op) => {
      if (!op.body.forzar) throw new ErrorTaller(409, 'Ya hay un gasto igual. Si de verdad son dos, repite con forzar=true.');
      return { monto: 90000 };
    },
  });
  await pedir('registra un gasto de 90 mil en aceite');
  const id = s.pendientes()[0].id;
  const falla = await s.aprobar(id);
  assert.equal(falla.estado, 'fallo');
  assert.equal(falla.resultado, 'Ya hay un gasto igual.');
  assert.match(vistas.tarjeta(falla), /Hacerlo de todos modos/);
  assert.equal((await s.aprobar(id, { forzar: true })).estado, 'hecha');
  assert.equal(escrituras().at(-1)[2].forzar, true);
});

test('secretaria: "seguir" continúa la orden cuando se aprueba el primer paso', async () => {
  const { s, pedir, vistos } = preparar({
    pasos: [
      [['agregar_lineas', { ordenId: '101', lineas: [{ descripcion: 'Bujías', cantidad: 4, precio: 25000 }], seguir: true }]], 'Quedó la cotización para aprobar.',
      [['mensaje_cliente', { ordenId: '101', texto: 'Hola, Carlos. El total es $100.000.' }]], 'Te dejé el mensaje.',
    ],
    api: (m) => detalle(ORDEN, m === 'GET' ? [] : [{ descripcion: 'Bujías', cantidad: 4, precio: 25000 }]),
  });
  await pedir('agrega bujías y avísale a Carlos', { voz: true });
  assert.deepEqual(s.pendientes()[0].tarjeta.filas.at(-1), { campo: 'Total', valor: '$100.000', antes: '$0' });
  await s.aprobar(s.pendientes()[0].id);
  await s.terminar();
  assert.ok(vistos[2].mensajes.some((m) => /aprobó la propuesta #1 .*Total: \$100\.000/.test(m.content)));
  const [p] = s.pendientes();
  assert.equal(p.args.telefono, '573001234567');
  assert.equal(s.chat().at(-1).voz, 1); // la respuesta también se lee en voz alta
});

for (const [caso, error] of [['rechazada', new ErrorTaller(400, 'Dato inválido.')], ['sin respuesta', new ErrorTaller(0, 'No respondió.', { incierto: true })]]) test(`secretaria: varias líneas a medias (${caso}) dejan por aprobar solo las que faltaron`, async () => {
  let n = 0;
  const { s, pedir } = preparar({
    pasos: [[['agregar_lineas', { ordenId: '101', lineas: [{ descripcion: 'A', precio: 1000 }, { descripcion: 'B', precio: 2000 }] }]], 'Ok.'],
    api: (m) => {
      if (m === 'POST' && ++n === 2) throw error;
      return detalle();
    },
  });
  await pedir('agrega A y B');
  const p = await s.aprobar(s.pendientes()[0].id);
  assert.equal(p.estado, 'fallo');
  assert.deepEqual(p.args.lineas, [{ descripcion: 'B', precio: 2000 }]);
  assert.match(vistas.tarjeta(p), new RegExp(`corregir=${p.id}`));
});

test('secretaria: el mensaje al cliente lo envía David, con el texto que haya corregido', async () => {
  const { s, pedir, escrituras } = preparar({ pasos: [[['mensaje_cliente', { ordenId: '101', texto: 'Hola, Carlos.' }]], 'Listo.'] });
  await pedir('salúdalo');
  const [p] = s.pendientes();
  assert.match(vistas.tarjeta(p), /https:\/\/wa\.me\/573001234567\?text=Hola%2C%20Carlos\./);
  await s.aprobar(p.id); // "aprobar" no hace nada con un mensaje
  assert.equal(s.pendientes().length, 1);
  s.enviado(p.id, 'Hola, Carlos. Tu carro está listo.');
  assert.equal(s.resueltas()[0].args.texto, 'Hola, Carlos. Tu carro está listo.');
  assert.deepEqual(escrituras(), []);
});

test('secretaria: agenda y mueve citas con las reglas de la agenda, sin la app del taller', async () => {
  const { s, agenda, pedir, vistos } = preparar({
    activo: false,
    pasos: [
      [['crear_cita', { servicio: 'REVISION', fecha: '2026-12-01', hora: '09:00', cliente: 'Luis', telefono: '3001112233', placa: 'ABC122' }]], 'Ojo con el pico y placa.',
      [['reprogramar_cita', { citaId: '1', fecha: '2026-12-02', hora: '10:00' }]], 'Quedó para aprobar.',
    ],
  });
  await pedir('agenda a Luis mañana a las 9');
  assert.ok(!vistos[0].herramientas.some((h) => h.function.name === 'ver_orden'));
  assert.match(vistos[0].variable, /NO está conectada/);
  let [p] = s.pendientes();
  assert.match(p.tarjeta.aviso, /pico y placa/); // martes: 1 y 2
  p = await s.aprobar(p.id);
  assert.equal(p.estado, 'fallo');
  assert.equal(p.forzable, 1);
  await s.aprobar(p.id, { forzar: true });
  assert.equal(agenda.cita(1).fecha, '2026-12-01');
  await pedir('pásala para el miércoles a las 10');
  await s.aprobar(s.pendientes()[0].id);
  assert.equal(agenda.cita(1).fecha, '2026-12-02');
});

test('secretaria: si la IA falla o manda datos malos, avisa y se puede seguir', async () => {
  const { s, pedir, vistos } = preparar({ pasos: [new Error('sin saldo'), [['ver_orden', '{mal'], ['cambiar_estado', { ordenId: '101', estado: 'Volando' }]], 'Corrijo.'] });
  await silencio(() => pedir('hola'));
  assert.equal(s.chat().at(-1).rol, 'error');
  await pedir('otra vez');
  const errores = vistos[2].mensajes.filter((m) => m.role === 'tool').map((m) => m.content);
  assert.match(errores[0], /no llegaron completos/);
  assert.match(errores[1], /"estado" debe ser uno de/);
  assert.equal(s.pendientes().length, 0);
});

test('secretaria: para corregir una propuesta, la IA ve lo que tenía y la reemplaza', async () => {
  const { s, pedir, vistos } = preparar({
    pasos: [
      [['agregar_lineas', { ordenId: '101', lineas: [{ descripcion: 'Bujías', cantidad: 4, precio: 25000 }] }]], 'Quedó para aprobar.',
      [['retirar_propuesta', { propuesta: 1 }], ['agregar_lineas', { ordenId: '101', lineas: [{ descripcion: 'Bujías', cantidad: 3, precio: 25000 }] }]], 'Corregida.',
    ],
  });
  await pedir('agrega 4 bujías a 25 mil');
  await pedir('Corrige la propuesta 1: son 3');
  assert.match(vistos[2].variable, /#1 .*agregar_lineas .*"cantidad":4,"precio":25000/);
  assert.deepEqual(s.pendientes().map((p) => [p.id, p.args.lineas[0].cantidad]), [[2, 3]]);
  assert.equal(s.resueltas()[0].estado, 'retirada');
});

test('secretaria: charla nueva empieza sin lo anterior, pero lo pendiente se conserva', async () => {
  const { s, pedir, vistos } = preparar({ pasos: [[['crear_tarea', { texto: 'X' }]], 'Uno.', 'Dos.'] });
  await pedir('primero');
  s.nueva();
  assert.equal(s.chat().length, 0);
  await pedir('segundo');
  assert.equal(vistos[2].mensajes.length, 1);
  assert.match(vistos[2].variable, /#1 Anotar tarea/);
});

test('taller: manda la llave, quita las fotos y explica los errores', async () => {
  const pedidos = [];
  const respuesta = (estado, datos) => async (url, op) => { pedidos.push([String(url), op]); return new Response(JSON.stringify(datos), { status: estado }); };
  const t = (http) => crearTaller({ url: 'https://taller.test/', llave: 'k', http });
  const r = await t(respuesta(200, { orden: { id: 1, foto: `data:image/jpeg;base64,${'A'.repeat(9000)}` } })).pedir('GET', '/ordenes', { query: { placa: 'CQW979', estado: undefined } });
  assert.equal(r.orden.foto, '(foto)');
  assert.equal(pedidos[0][0], 'https://taller.test/api/agent/ordenes?placa=CQW979');
  assert.equal(pedidos[0][1].headers.Authorization, 'Bearer k');
  await assert.rejects(t(respuesta(401, {})).pedir('GET', '/resumen'), /no aceptó la llave/);
  await assert.rejects(t(respuesta(503, {})).pedir('GET', '/resumen'), /apagada/);
  await silencio(async () => {
    const w = console.warn; console.warn = () => {};
    await assert.rejects(t(async () => { throw new Error('red'); }).pedir('POST', '/gastos', { body: {} }), (e) => e.incierto && /alcanzó a quedar/.test(e.message));
    console.warn = w;
  });
  assert.equal(crearTaller({ url: '', llave: '' }).activo, false);
});

test('secretaria: celulares, argumentos y lectura en voz alta', () => {
  assert.equal(celularDe('(300) 123-4567 / 310 999 8877'), '573001234567');
  assert.equal(celularDe('+57 310 999 8877'), '573109998877');
  assert.equal(celularDe('6023334455'), null);
  const esquema = { type: 'object', properties: { a: { type: 'number' }, b: { type: 'string' } }, required: ['a'] };
  assert.deepEqual(revisarArgs(esquema, { a: '5', b: '', otro: 1 }), { args: { a: 5 }, errores: [] });
  assert.deepEqual(revisarArgs(esquema, {}).errores, ['falta "a"']);
  assert.equal(vistas.paraVoz('El **CQW979** va en $180.000.\n- Falta el aceite'), 'El C Q W 9 7 9 va en 180000 pesos. Falta el aceite');
  // Lo que venga en los datos nunca se vuelve HTML.
  assert.ok(!vistas.mensaje({ id: 1, rol: 'secretaria', texto: '<img src=x onerror=1>', adjuntos: [], propuestas: [] }).includes('<img'));
});
