// Datos del taller. Todo lo que cambia cómo se reparten las citas está aquí.

module.exports = {
  negocio: 'Automotriz Online SD',
  direccion: 'Av. 6 Norte #18-22, B/ Granada, Cali',
  zonaHoraria: 'America/Bogota',

  // Cuenta de Kommo (autoonlinesdclientes.kommo.com). Las llaves van en variables de entorno.
  // etapaAsesor: adonde pasa el lead cuando el bot corta (LLAMAR), para que el asesor lo vea.
  // pasoAsesor: número del bloque del bot Agenda que pasa a LLAMAR (salida "Pasar a asesor"); plan B si Kommo no deja terminar el bot.
  kommo: { subdominio: 'autoonlinesdclientes', embudo: 13701499, etapaAsesor: 105739403, pasoAsesor: 5 },

  // Recordatorio por WhatsApp el día anterior a la cita: a esta hora la app pasa el lead a la etapa
  // de recordatorio (variable KOMMO_ETAPA_RECORDATORIO) y el bot de esa etapa manda la plantilla.
  recordatorio: { desde: '07:00', hasta: '18:00' }, // si algo se activa tarde, igual salen ese mismo día

  // Horas en las que puede EMPEZAR una cita, por día de la semana
  // (0 = domingo, 1 = lunes … 6 = sábado). Un día que no aparece no recibe citas.
  // "hasta" es la última hora de inicio. Turnos cada 30 min (8:30, 9:00, 9:30…).
  horario: {
    1: { desde: '08:30', hasta: '15:30' },
    2: { desde: '08:30', hasta: '15:30' },
    3: { desde: '08:30', hasta: '15:30' },
    4: { desde: '08:30', hasta: '15:30' },
    5: { desde: '08:30', hasta: '15:30' },
    6: { desde: '08:30', hasta: '15:30' },
  },
  intervaloMinutos: 30,

  // Cuántos vehículos se pueden recibir dentro de la misma hora (9:00 y 9:30 cuentan juntos).
  capacidadPorHora: 2,

  // Máximo de citas por día, en cualquier turno del horario (sin dividir mañana y tarde).
  citasPorDia: 4,

  // Qué significa "en la mañana" y "en la tarde" cuando el cliente no dice una hora exacta.
  franjas: { manana: { desde: '08:30', hasta: '11:00' }, tarde: { desde: '13:00', hasta: '15:00' } },

  // Pico y placa: por día de la semana (1 = lunes … 5 = viernes), los últimos números de placa que no pueden
  // circular. Ese día no se le agenda cita a ese vehículo. El sábado no hay pico y placa.
  picoYPlaca: { 1: [0, 9], 2: [1, 2], 3: [3, 4], 4: [5, 6], 5: [7, 8] },

  // Límites para lo que agenda el bot (las citas que pones tú a mano no los usan).
  diasAdelante: 14, // hasta cuántos días en el futuro se puede agendar
  anticipacionMinutos: 120, // no ofrecer horas que empiezan en menos de 2 horas

  // Los festivos de Colombia se calculan solos y no reciben citas.
  cerrarFestivos: true,

  servicios: {
    REVISION: {
      nombre: 'Revisión General Preventiva',
      corto: 'Revisión',
      precio: 'Precio: $60.000',
      duracionMinutos: 45,
    },
    SINCRONIZACION: {
      nombre: 'Sincronización',
      corto: 'Sincronización',
      precio: 'Desde $180.000 (automóviles) y $210.000 (camionetas)',
      duracionMinutos: 240,
    },
    // Anuncio de Check Engine: el bot principal de Kommo manda "bienvenida" y la IA sigue la conversación con "guia".
    CHECK_ENGINE: {
      nombre: 'Diagnóstico de Check Engine',
      corto: 'Diagnóstico',
      precio: '$60.000',
      abono: 'se abonan a la reparación si la haces con nosotros',
      duracionMinutos: 60,
      bienvenida: "Hola 👋 Soy David de Automotriz Online SD 🚗⚡\n\n¿Se te prendió el Check Engine? 🚨\n\nNo cambies bobinas, sensores ni catalizador todavía.\n\nAquí encontramos la causa real con escáner + osciloscopio, sin adivinar.\n\nDiagnóstico: $60.000 y si lo reparas con nosotros, te lo abonamos.\n\nTe entregamos reporte y cotización detallada.\n\nConfírmame por favor nombre, vehículo y placa y con esos datos te dejamos el turno separado.\n\n¿En qué día y en qué horario te quedaría bien?\n📍 Av. 6 Norte #18-22, Cali",
      guia: [
        'Es el diagnóstico del Check Engine (el testigo de falla del motor) para vehículos a GASOLINA: escáner profesional y osciloscopio para encontrar la causa real, sin adivinar ni cambiar piezas de más. Se entrega reporte y cotización detallada.',
        'Cuesta $60.000 y si el cliente hace la reparación con nosotros, ese valor se le abona.',
        'La bienvenida ya le pidió nombre, vehículo, placa y el día y horario que prefiere: el cliente suele responder con esos datos y a veces cuenta síntomas (desde cuándo está el testigo, si pierde fuerza, si ya cambió piezas o lo revisaron en otro taller).',
        'Cómo conversar: si cuenta algo del problema, muéstrale que lo escuchaste: en 2 a 4 frases cortas conecta lo que contó con por qué le sirve el diagnóstico (y recuerda el precio y el abono si viene al caso). Luego pide lo que falte u ofrece UN turno.',
        'Ejemplo del estilo (adáptalo a lo que cuente el cliente y usa un turno real de TURNOS LIBRES): «Entiendo, Carlos. Si ya cambiaste bujías y sigue igual, lo más probable es que la falla esté en otro lado. Justo por eso hacemos el diagnóstico con osciloscopio: para no seguir cambiando piezas a ciegas. Son $60.000 y se abonan a la reparación. ¿Te queda bien el jueves a las 8:30 a. m.?»',
        'No diagnostiques la falla por chat ni prometas qué es ni cuánto cuesta arreglarla: orienta y lleva a la cita. Si el vehículo es diésel, eléctrico o una moto, la acción es "cortar" (solo vehículos a gasolina).',
        'En datos.notas guarda un resumen corto de lo que contó del problema (desde cuándo está el testigo, síntomas, piezas cambiadas, si ya lo revisaron en otro taller).',
      ].join('\n'),
    },
  },
};
