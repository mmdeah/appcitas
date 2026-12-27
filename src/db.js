// Base de datos SQLite (viene incluida en Node). Todo queda en un solo archivo.

const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const ARCHIVO = path.join(__dirname, '..', 'data', 'taller.db');

function abrir(archivo = ARCHIVO) {
  if (archivo !== ':memory:') fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const db = new DatabaseSync(archivo);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS citas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      servicio TEXT NOT NULL,
      fecha TEXT NOT NULL,                     -- YYYY-MM-DD, hora de Colombia
      hora TEXT NOT NULL,                      -- HH:MM
      puesto INTEGER NOT NULL,                 -- 1..capacidad de esa hora
      cliente TEXT NOT NULL,
      telefono TEXT NOT NULL,
      vehiculo TEXT,
      placa TEXT,
      notas TEXT,
      estado TEXT NOT NULL DEFAULT 'AGENDADA', -- AGENDADA | CONFIRMADA | LLEGO | NO_ASISTIO | CANCELADA
      origen TEXT NOT NULL DEFAULT 'MANUAL',   -- MANUAL | BOT
      creada TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Garantía de que dos citas activas nunca ocupan el mismo puesto a la misma hora.
    CREATE UNIQUE INDEX IF NOT EXISTS citas_sin_cruce
      ON citas (fecha, hora, puesto) WHERE estado <> 'CANCELADA';
    CREATE INDEX IF NOT EXISTS citas_por_fecha ON citas (fecha);

    CREATE TABLE IF NOT EXISTS bloqueos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fecha TEXT NOT NULL,
      hora TEXT,                               -- NULL = todo el día
      motivo TEXT,
      creado TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS bloqueos_por_fecha ON bloqueos (fecha);

    -- En qué paso va cada cliente que está agendando por el bot de Kommo.
    -- Ajustes que se cambian desde la app (horario, cupos, precio…); mandan sobre config.js.
    CREATE TABLE IF NOT EXISTS ajustes (
      clave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );

    -- Lo que decidió el agente de IA en cada mensaje (para ver en la app qué pensó y por qué).
    CREATE TABLE IF NOT EXISTS decisiones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead TEXT,
      mensaje TEXT,
      accion TEXT,
      turno TEXT,
      motivo TEXT,
      aprobada INTEGER NOT NULL,
      razon TEXT,
      creado TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS decisiones_por_lead ON decisiones (lead, id);

    CREATE TABLE IF NOT EXISTS mensajes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead TEXT NOT NULL,                      -- ID del lead en Kommo
      rol TEXT NOT NULL,                       -- cliente | taller
      texto TEXT NOT NULL,
      creado TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS mensajes_por_lead ON mensajes (lead, id);

    CREATE TABLE IF NOT EXISTS conversaciones (
      lead TEXT PRIMARY KEY,                   -- ID del lead en Kommo
      datos TEXT NOT NULL,                     -- JSON con el paso y lo que ya respondió
      actualizada TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Secretaria: el chat con David. rol: david | secretaria | error | nota (avisos de la app para la IA) | corte (charla nueva)
    CREATE TABLE IF NOT EXISTS secretaria_mensajes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rol TEXT NOT NULL,
      texto TEXT NOT NULL,
      voz INTEGER NOT NULL DEFAULT 0,          -- 1 = dictado (o respuesta a algo dictado)
      adjuntos TEXT,                           -- JSON: documentos para descargar
      costo REAL NOT NULL DEFAULT 0,           -- en dólares, según OpenRouter
      creado TEXT NOT NULL DEFAULT (datetime('now'))
    );
    -- Cambios y mensajes que propone la secretaria. Nada se ejecuta sin que David lo apruebe.
    CREATE TABLE IF NOT EXISTS secretaria_propuestas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mensaje INTEGER,                         -- mensaje del chat donde aparece la tarjeta
      accion TEXT NOT NULL,
      args TEXT NOT NULL,
      tarjeta TEXT NOT NULL,                   -- lo que ve David (sale de los datos reales)
      estado TEXT NOT NULL DEFAULT 'pendiente', -- pendiente | ejecutando | hecha | fallo | rechazada | retirada
      resultado TEXT,
      forzable INTEGER NOT NULL DEFAULT 0,     -- la app del taller lo frenó, pero permite hacerlo de todos modos
      seguir INTEGER NOT NULL DEFAULT 0,       -- al resolverse, la secretaria continúa con lo que falta
      creado TEXT NOT NULL DEFAULT (datetime('now')),
      resuelto TEXT
    );
    CREATE INDEX IF NOT EXISTS secretaria_propuestas_por_estado ON secretaria_propuestas (estado, id);
  `);

  // Columnas agregadas después de la primera versión.
  const columnas = db.prepare('PRAGMA table_info(citas)').all().map((c) => c.name);
  if (!columnas.includes('kommo_lead')) db.exec('ALTER TABLE citas ADD COLUMN kommo_lead TEXT');
  if (!columnas.includes('recordada')) db.exec('ALTER TABLE citas ADD COLUMN recordada TEXT'); // cuándo se mandó el recordatorio

  // Turnos cada 30 min con capacidad por hora: dos citas activas no pueden tener el mismo puesto en la misma hora.
  try {
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS citas_sin_cruce_por_hora
      ON citas (fecha, substr(hora, 1, 2), puesto) WHERE estado <> 'CANCELADA'`);
  } catch (err) {
    // Solo pasaría con citas viejas forzadas a mano en la misma hora; la app sigue validando al reservar.
    console.warn('No pude crear el índice de cupos por hora:', err.message);
  }

  return db;
}

module.exports = { abrir };
