const { test } = require('node:test');
const assert = require('node:assert/strict');
const config = require('../config');
const { abrir } = require('../src/db');
const { crearAgenda } = require('../src/agenda');
const { crearConversacionLibre, partir } = require('../src/libre');
const { crearAgente, verificar, instrucciones } = require('../src/agente');

// Lunes 30 de noviembre de 2026, 9 a. m. en Colombia.
const reloj = () => new Date('2026-11-30T14:00:00Z');
const textos = (r) => [r.acuse, ...r.handlers.map((h) => h.params.value)].filter(Boolean);
const callado = async (fn) => {
  const { log, warn } = console;
  console.log = console.warn = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
    console.warn = warn;
  }
};

test('mensajes largos: cada burbuja cabe en 80 (contando emojis como Kommo) y no parte "3:30 p. m." ni "el jueves 3"', () => {
  const largo = 'Entiendo, Carlos. Si ya cambiaste bujías y sigue igual, lo más probable es que la falla esté en otro lado. Justo por eso hacemos el diagnóstico con osciloscopio: para no seguir cambiando piezas a ciegas. Son $60.000 y se abonan a la reparación. ¿Te queda bien el jueves 3 a las 8:30 a. m.?';
  const partes = partir(largo);
  for (const p of partes) assert.ok(p.length <= 80, `más de 80: ${p}`);
  assert.equal(partes.join(' '), largo); // no se pierde ni se cambia nada
  assert.ok(partes.some((p) => p.includes('el jueves 3 a las 8:30 a. m.')));
  // Cada burbuja termina donde se lee natural (punto, coma, dos puntos o pregunta), no a mitad de frase.
  for (const p of partes.slice(0, -1)) assert.match(p, /[.,:?!]$/, p);

  const conEmojis = '👨‍🔧 Diagnóstico con escáner profesional y osciloscopio, sin adivinar ni cambiar piezas de más. 📋 Te entregamos reporte.';
  for (const p of partir(conEmojis)) assert.ok(p.length <= 80, `más de 80 contando el emoji: ${p}`);
  // Nunca deja "p. m." solo en otra burbuja.
  for (const p of partir('Para el lunes 19 a las 9:30 a. m. ya no tenemos cupo, pero te puedo ofrecer el martes 20 a las 3:30 p. m. ¿Te sirve?')) {
    assert.doesNotMatch(p, /^[ap]\. m\./);
  }
});

test('check engine: es un servicio con precio que se abona, bienvenida y guía para la IA', () => {
  const s = config.servicios.CHECK_ENGINE;
  assert.equal(s.precio, '$60.000');
  assert.match(s.bienvenida, /¿Se te prendió el Check Engine\? 🚨/);
  assert.match(s.bienvenida, /nombre, vehículo y placa/);
  const t = instrucciones({ hoy: '2026-11-30', hora: '09:00', servicio: 'CHECK_ENGINE' });
  assert.match(t, /EL TALLER YA LE ENVIÓ ESTE MENSAJE DE BIENVENIDA/);
  assert.match(t, /Precio \(Diagnóstico de Check Engine\): \$60\.000, que se abonan a la reparación/);
  assert.match(t, /osciloscopio/);
  // El mensaje del estilo de David pasa la revisión de la app (precio, año del carro y el turno).
  const libres = new Set(['2026-12-03 08:30']);
  const v = verificar(
    {
      accion: 'ofrecer',
      datos: { nombre: 'Carlos', vehiculo: 'Chevrolet Spark 2015' },
      turno: { fecha: '2026-12-03', hora: '08:30' },
      mensaje: 'Entiendo, Carlos. Si ya cambiaste bujías y sigue igual, lo más probable es que la falla esté en otro lado. Justo por eso hacemos el diagnóstico con osciloscopio. Son $60.000 y se abonan a la reparación. ¿Te queda bien el jueves 3 a las 8:30 a. m.?',
    },
    { libres, datos: {}, texto: 'Chevrolet Spark 2015, hace 2 semanas, ya cambié bujías', servicio: 'CHECK_ENGINE' }
  );
  assert.equal(v.ok, true, v.razon);
});

test('check engine: conversación completa con la IA; los síntomas quedan en las notas de la cita', async () => {
  const agenda = crearAgenda(abrir(':memory:'), undefined, reloj);
  const respuestas = [
    {
      accion: 'ofrecer',
      datos: { nombre: 'Carlos', vehiculo: 'Chevrolet Spark 2015', notas: 'Testigo hace 2 semanas, pierde fuerza, ya cambió bujías en otro taller' },
      turno: { fecha: '2026-12-03', hora: '08:30' },
      mensaje: 'Entiendo, Carlos. Si ya cambiaste bujías y sigue igual, la falla puede estar en otro lado. Por eso diagnosticamos con osciloscopio. Son $60.000 y se abonan a la reparación. ¿Te queda bien el jueves 3 a las 8:30 a. m.?',
    },
    { accion: 'preguntar', datos: {}, turno: null, mensaje: 'Perfecto. ¿Me compartes la placa del Spark para dejar la cita lista?' },
    { accion: 'agendar', datos: { placa: 'KLM458' }, turno: { fecha: '2026-12-03', hora: '08:30' }, mensaje: '' },
  ];
  const ia = { activa: true, json: async () => respuestas.shift() };
  const libre = crearConversacionLibre(agenda, { ia, agente: crearAgente({ ia, agenda, reloj, modo: 'si' }), reloj });
  let estado = null;
  const r = [];
  await callado(async () => {
    for (const mensaje of ['Carlos, Spark 2015, hace 2 semanas, pierde fuerza, ya me cambiaron bujías en otro taller', 'sí, el jueves me sirve', 'KLM458']) {
      const x = await libre.responder({ estado, mensaje, servicio: 'CHECK_ENGINE', contacto: { telefono: '3001234567' }, lead: '5' });
      r.push(x);
      estado = x.siguiente;
    }
  });
  assert.match(textos(r[0]).join(' '), /osciloscopio/);
  for (const t of textos(r[0])) assert.ok(t.length <= 80, t);
  assert.equal(r[2].estado, 'listo');
  assert.equal(r[2].cita.servicio, 'CHECK_ENGINE');
  assert.match(r[2].cita.notas, /pierde fuerza/);
  assert.match(textos(r[2])[0], /Diagnóstico de Check Engine/);
});

test('bot de reglas: si ya está agendando y falta un dato, lo vuelve a pedir (con otras palabras) en vez de cortar', async () => {
  const agenda = crearAgenda(abrir(':memory:'), undefined, reloj);
  const libre = crearConversacionLibre(agenda, { reloj });
  let estado = null;
  const r = [];
  for (const mensaje of ['Juan Pérez, Mazda 3 2018', 'ok', 'ya te mando', 'un momento', 'jajaja']) {
    const x = await libre.responder({ estado, mensaje, servicio: 'REVISION', contacto: { telefono: '3001234567' }, lead: '7' });
    r.push(x);
    estado = x.siguiente;
  }
  assert.equal(r[1].estado, 'esperar');
  assert.match(textos(r[1]).join(' '), /Me falta ese dato para agendarte/);
  assert.match(textos(r[2]).join(' '), /Ya casi queda lista tu cita/);
  assert.match(textos(r[3]).join(' '), /Solo me falta eso/);
  assert.notEqual(textos(r[1]).join(' '), textos(r[2]).join(' '));
  // Después de 3 veces sin avanzar, ya lo atiende una persona.
  assert.equal(r[4].estado, 'asesor');
  // Sin ningún dato, un mensaje que no es para agendar se corta de una (como antes).
  const otro = await libre.responder({ estado: null, mensaje: 'jajaja', servicio: 'REVISION', contacto: { telefono: '3001234567' }, lead: '8' });
  assert.equal(otro.estado, 'asesor');
});
