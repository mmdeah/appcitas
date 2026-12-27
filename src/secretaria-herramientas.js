// Lo que la secretaria sabe hacer. Hay dos clases de herramientas:
//  - consultas: se ejecutan de una vez y no cambian nada.
//  - cambios: NUNCA se ejecutan aquí. "preparar" lee los datos reales y arma la tarjeta que ve David; solo cuando
//    él la aprueba corre "ejecutar". No hay herramientas para borrar.
// Lo que muestra la tarjeta sale de la app del taller, no de lo que diga la IA.

const config = require('../config');
const { ahora, sumarDias, diasEntre, esFecha, esHora, fechaLarga, horaCorta } = require('./fechas');
const { ErrorTaller } = require('./taller');
const { ErrorAgenda, ESTADOS: ESTADOS_CITA } = require('./agenda');

const ESTADOS = ['Con Cita', 'Recepción', 'Proceso', 'Calidad', 'Ingresos Rápidos', 'Entregado'];
const PAGOS = ['Efectivo', 'Nequi', 'Bancolombia', 'Banco de Bogota', 'Tarjeta'];
const CATEGORIAS = ['Repuestos', 'Insumos', 'Nómina', 'Arriendo', 'Servicios Públicos', 'Herramientas', 'Impuestos', 'Otros'];
const PRIORIDADES = ['urgente', 'plazo_medio', 'plazo_largo'];
const PERIODOS = ['hoy', '7d', '30d', '90d', 'semana', 'mes', 'mes_anterior', 'año', 'personalizado'];
const ESTADOS_ITEM = ['Bueno', 'Regular', 'Malo', 'Necesario', 'Realizar'];
const DESGASTE = ['bajo_nivel', 'rayado', 'cristalizado'];
const DOCUMENTOS = { cotizacion: 'Cotización', cuenta_cobro: 'Cuenta de cobro', reporte: 'Reporte de revisión' };

// ---------- Esquemas ----------
const S = (description, extra = {}) => ({ type: 'string', description, ...extra });
const N = (description) => ({ type: 'number', description });
const B = (description) => ({ type: 'boolean', description });
const objeto = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

const ORDEN = S('Id de la orden (el número "id" que devuelven buscar_ordenes o ver_orden, no la placa)');
const LINEA = {
  descripcion: S('Descripción de la línea'), cantidad: N('Cantidad, por defecto 1'), precio: N('Valor unitario en pesos, sin IVA'),
  aplicaIva: B('true para sumar IVA del 19%'), prioridad: S('Urgencia', { enum: PRIORIDADES }), categoria: S('Categoría para agrupar'),
};
const ITEM = {
  category: S('Categoría del formulario (Frenos, Suspensión…; ver "opciones")'), item: S('Nombre del ítem'),
  state: S('Estado', { enum: ESTADOS_ITEM }), prioridad: S('Urgencia', { enum: PRIORIDADES }), manoObra: N('Mano de obra $'),
  requiereRepuesto: B('Necesita repuesto'), cantidadRepuesto: N('Cantidad de repuestos'), valorRepuesto: N('Valor unitario del repuesto $'),
  recibeReparacion: B('Se repara'), valorReparacion: N('Valor de la reparación $'),
  desgaste: { type: 'array', items: { type: 'string', enum: DESGASTE }, description: 'Obligatorio si pastillas o discos están en Malo: la causa que dijo el técnico' },
  cantidad: N('Solo insumos'),
};
const GASTO = {
  concepto: S('Qué se compró'), monto: N('Total pagado, IVA incluido'), fecha: S('YYYY-MM-DD, por defecto hoy'),
  categoria: S('Categoría', { enum: CATEGORIAS }), metodoPago: S('Con qué se pagó', { enum: PAGOS }), vendedor: S('Proveedor'),
  facturaIva: B('¿La factura discrimina IVA?'), ivaValor: N('Valor del IVA en pesos'), verificado: B('Gasto revisado'),
};
const DATOS_ORDEN = {
  placa: S('Placa'), cliente: S('Nombre del cliente'), telefono: S('Celular'), documento: S('CC o NIT'), correo: S('Correo'),
  marca: S('Marca'), modelo: S('Modelo'), anio: S('Año'), kilometraje: S('Kilometraje'), servicios: S('Servicios solicitados'), notas: S('Notas de recepción'),
};
const SLOT = S('"real" (la que ve el cliente, por defecto) o "borrador" (privada)', { enum: ['real', 'borrador'] });
const CICLO = S('Ciclo YYYY-MM');
const FLOTA = S('Cliente de flota', { enum: ['ald', 'cn', 'laascension'] });

// ---------- Textos ----------
const pesos = (n) => `$${Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const NOMBRES = {
  placa: 'Placa', cliente: 'Cliente', telefono: 'Celular', documento: 'CC / NIT', correo: 'Correo', marca: 'Marca', modelo: 'Modelo', anio: 'Año',
  kilometraje: 'Kilometraje', servicios: 'Servicios', notas: 'Notas', notasEntrega: 'Notas y garantía', metodoPago: 'Pago', concepto: 'Concepto',
  monto: 'Monto', fecha: 'Fecha', categoria: 'Categoría', vendedor: 'Proveedor', facturaIva: 'Factura con IVA', ivaValor: 'Valor del IVA', verificado: 'Verificado',
  descripcion: 'Descripción', cantidad: 'Cantidad', precio: 'Precio', aplicaIva: 'IVA 19%', prioridad: 'Urgencia', category: 'Categoría', item: 'Ítem',
  state: 'Estado', manoObra: 'Mano de obra', requiereRepuesto: 'Necesita repuesto', cantidadRepuesto: 'Cantidad de repuestos', valorRepuesto: 'Valor del repuesto',
  recibeReparacion: 'Se repara', valorReparacion: 'Valor de la reparación', desgaste: 'Causa del desgaste', text: 'Tarea', completed: 'Hecha',
};
const PLATA = new Set(['monto', 'precio', 'ivaValor', 'manoObra', 'valorRepuesto', 'valorReparacion', 'total']);
const bonito = (campo, v) => {
  if (v === undefined || v === null || v === '') return '(vacío)';
  if (typeof v === 'boolean') return v ? 'Sí' : 'No';
  if (PLATA.has(campo)) return pesos(v);
  if (Array.isArray(v)) return v.map((x) => bonito('', x)).join(', ') || '(vacío)';
  return String(v).replace(/^plazo_medio$/, 'plazo medio').replace(/^plazo_largo$/, 'plazo largo').replace(/^bajo_nivel$/, 'bajo de nivel');
};
const fila = (campo, valor, antes) => ({ campo: NOMBRES[campo] || campo, valor: bonito(campo, valor), ...(antes === undefined ? {} : { antes: bonito(campo, antes) }) });
const filasDe = (datos, omitir = []) => Object.entries(datos).filter(([k, v]) => !omitir.includes(k) && v !== undefined && v !== '').map(([k, v]) => fila(k, v));
// Solo lo que de verdad cambia, con el valor de antes.
const cambiosDe = (actual, nuevos) => {
  const igual = (a, b) => bonito('', a).trim().toLowerCase() === bonito('', b).trim().toLowerCase();
  const claves = Object.keys(nuevos).filter((k) => nuevos[k] !== undefined && !igual(actual[k], nuevos[k]));
  if (!claves.length) throw new ErrorTaller(400, 'No hay nada que cambiar: ya está así.');
  return { datos: Object.fromEntries(claves.map((k) => [k, nuevos[k]])), filas: claves.map((k) => fila(k, nuevos[k], actual[k] ?? '')) };
};

// Primer celular colombiano que aparezca en el texto ("300 123 4567 / 310…"), con el 57 adelante.
function celularDe(texto) {
  const m = String(texto || '').replace(/[\s().-]/g, '').match(/(?:^|\D|57)(3\d{9})(?!\d)/);
  return m ? `57${m[1]}` : null;
}
const enlaceWhatsApp = (telefono, texto) => `https://wa.me/${telefono}?text=${encodeURIComponent(texto)}`;

const vehiculoDe = (o) => [o.marca, o.modelo, o.anio].filter(Boolean).join(' ');
const sujetoOrden = (o) => ({ placa: o.placa || '', texto: [o.cliente, vehiculoDe(o), o.estado].filter(Boolean).join(' · ') });
const sujetoCita = (c) => ({ placa: c.placa || '', texto: [c.cliente, c.vehiculo, config.servicios[c.servicio]?.corto].filter(Boolean).join(' · ') });
const cuando = (fecha, hora) => `${fechaLarga(fecha)}, ${horaCorta(hora)}`;
const totalDe = (detalle, slot = 'real') => (slot === 'borrador' ? detalle.borrador : detalle.cotizacion)?.totales?.total || 0;
const nombreSlot = (slot) => (slot === 'borrador' ? 'el borrador' : 'la cotización');

// Resultado de un cambio que quedó a medias: lo que falta se puede volver a aprobar.
class ErrorParcial extends Error {
  constructor(mensaje, args) {
    super(mensaje);
    this.args = args;
  }
}

function crearHerramientas({ taller, agenda, moverCita, reloj = () => new Date() }) {
  const id = (v) => encodeURIComponent(String(v));
  const verOrden = (ordenId) => taller.pedir('GET', `/ordenes/${id(ordenId)}`);
  const linea = (detalle, slot, idx) => {
    const l = (slot === 'borrador' ? detalle.borrador : detalle.cotizacion)?.items?.[Number(idx)];
    if (!l) throw new ErrorTaller(404, `No existe la línea ${idx} en ${nombreSlot(slot)}. Vuelve a leer la orden.`);
    return l;
  };
  const cita = (citaId) => agenda.cita(Number(citaId)) || (() => { throw new ErrorAgenda('NO_EXISTE', `No existe la cita ${citaId}.`); })();
  // Por qué ese turno no se podría agendar (o null si está libre).
  const problemaTurno = (fecha, hora, placa) => {
    if (!esFecha(fecha)) throw new ErrorAgenda('DATOS', 'La fecha debe ser YYYY-MM-DD.');
    if (!esHora(hora)) throw new ErrorAgenda('DATOS', 'La hora debe ser HH:MM (24 horas).');
    if (fecha < ahora(reloj()).fecha) throw new ErrorAgenda('DATOS', 'Esa fecha ya pasó.');
    if (agenda.tienePicoYPlaca(placa, fecha)) return `Ese día el vehículo ${placa} tiene pico y placa.`;
    const d = agenda.dia(fecha);
    if (d.cierre) return `Ese día no hay citas (${d.cierre.toLowerCase()}).`;
    const h = d.horas.find((x) => x.hora === hora);
    if (!h?.enHorario) return 'Esa hora está fuera del horario de citas.';
    return h.libres > 0 ? null : 'Esa hora no tiene cupo.';
  };
  const cicloDe = async (cliente, ciclo) => {
    const r = await taller.pedir('GET', `/facturacion/${id(cliente)}`, { query: { ciclo } });
    return { nombre: r.cliente, ciclo: r.ciclos[0] || { ciclo, total: 0, totalAprobado: 0, ordenes: [], manuales: [] } };
  };

  // ═════════ Consultas ═════════
  const consultas = {
    resumen_taller: {
      paso: 'Revisando los pendientes', descripcion: 'Cómo está el taller hoy: órdenes por estado, pendientes por atender, citas próximas y cifras del mes.',
      esquema: objeto({}), correr: () => taller.pedir('GET', '/resumen'),
    },
    buscar_ordenes: {
      paso: 'Buscando vehículos', descripcion: 'Buscar órdenes por placa (completa o parte), cliente, estado o fechas. Devuelve el id de cada orden.',
      esquema: objeto({
        placa: S('Placa completa o parte de ella'), cliente: S('Parte del nombre del cliente'), estado: S('Estado', { enum: ESTADOS }),
        activas: B('true = las que están en el taller (ni entregadas ni solo con cita)'), desde: S('YYYY-MM-DD'), hasta: S('YYYY-MM-DD'), limite: N('Por defecto 25'),
      }),
      correr: (a) => taller.pedir('GET', '/ordenes', { query: { limite: 25, ...a } }),
    },
    ver_orden: {
      paso: 'Leyendo la orden', descripcion: 'Todo sobre una orden: cliente, celular, vehículo, revisión del técnico, cotización real, borrador y alertas.',
      esquema: objeto({ ordenId: ORDEN }, ['ordenId']), correr: (a) => verOrden(a.ordenId),
    },
    historial_vehiculo: {
      paso: 'Leyendo el historial', descripcion: 'Todas las visitas de un vehículo por su placa exacta, con lo que se le hizo y cuánto se cobró.',
      esquema: objeto({ placa: S('Placa exacta') }, ['placa']), correr: (a) => taller.pedir('GET', `/vehiculos/${id(a.placa)}`),
    },
    buscar_precios: {
      paso: 'Buscando precios', descripcion: 'Cuánto se ha cobrado antes por un repuesto o servicio (envía al menos un filtro).',
      esquema: objeto({ repuesto: S('Repuesto o servicio'), marca: S('Marca'), modelo: S('Modelo'), anio: S('Año'), limite: N('Por defecto 20') }),
      correr: (a) => taller.pedir('GET', '/precios', { query: { limite: 20, ...a } }),
    },
    estimar_repuestos: {
      paso: 'Calculando precios sugeridos', descripcion: 'Precios sugeridos, según el historial, para los repuestos del reporte que no tienen valor.',
      esquema: objeto({ ordenId: ORDEN }, ['ordenId']), correr: (a) => taller.pedir('GET', `/ordenes/${id(a.ordenId)}/reporte/estimados`),
    },
    ver_gastos: {
      paso: 'Revisando los gastos', descripcion: 'Listar y sumar gastos.',
      esquema: objeto({
        periodo: S('Por defecto mes', { enum: PERIODOS }), desde: S('YYYY-MM-DD'), hasta: S('YYYY-MM-DD'), categoria: S('Categoría', { enum: CATEGORIAS }),
        metodoPago: S('Método de pago', { enum: PAGOS }), q: S('Texto en el concepto o proveedor'), placa: S('Placa relacionada'), limite: N('Por defecto 40'),
      }),
      correr: (a) => taller.pedir('GET', '/gastos', { query: { limite: 40, ...a } }),
    },
    ver_finanzas: {
      paso: 'Sumando las cuentas', descripcion: 'Ingresos, gastos, ganancia, saldos por método de pago, mejores clientes y servicios de un periodo.',
      esquema: objeto({ periodo: S('Por defecto mes', { enum: PERIODOS }), desde: S('YYYY-MM-DD'), hasta: S('YYYY-MM-DD'), tendencia: S('Serie por', { enum: ['dia', 'semana', 'mes'] }) }),
      correr: (a) => taller.pedir('GET', '/finanzas', { query: a }),
    },
    ver_iva: {
      paso: 'Revisando el IVA', descripcion: 'IVA facturado frente a IVA comprado en un periodo.',
      esquema: objeto({ periodo: S('Por defecto mes', { enum: PERIODOS }), desde: S('YYYY-MM-DD'), hasta: S('YYYY-MM-DD') }),
      correr: async (a) => {
        const { ventas, compras, ...r } = await taller.pedir('GET', '/iva', { query: a });
        return { ...r, ventas: ventas.map(({ items, ...v }) => v), compras };
      },
    },
    ver_facturacion: {
      paso: 'Revisando los cortes', descripcion: 'Cortes de facturación de flotas: ald (Ayvens), cn (Consult Networks) o laascension. Sin ciclo devuelve los últimos 6 sin detalle.',
      esquema: objeto({ cliente: FLOTA, ciclo: CICLO }, ['cliente']),
      correr: async (a) => {
        const r = await taller.pedir('GET', `/facturacion/${id(a.cliente)}`, { query: { ciclo: a.ciclo } });
        return a.ciclo ? r : { ...r, ciclos: r.ciclos.slice(0, 6).map(({ ordenes, manuales, ...c }) => ({ ...c, vehiculos: ordenes.length + manuales.length })) };
      },
    },
    ver_tareas: {
      paso: 'Revisando las tareas', descripcion: 'Tareas pendientes de David.',
      esquema: objeto({ todas: B('Incluir las hechas') }), correr: (a) => taller.pedir('GET', '/tareas', { query: a }),
    },
    opciones: {
      paso: 'Revisando las opciones', descripcion: 'Valores permitidos: categorías e ítems del formulario del técnico, estados, pagos.',
      esquema: objeto({}), correr: () => taller.pedir('GET', '/opciones'),
    },
    documento: {
      paso: 'Preparando el documento',
      descripcion: 'Dejarle a David el botón para descargar el PDF de la cotización, la cuenta de cobro o el reporte. También devuelve su texto, útil para un mensaje de WhatsApp.',
      esquema: objeto({ ordenId: ORDEN, tipo: S('Documento', { enum: Object.keys(DOCUMENTOS) }) }, ['ordenId', 'tipo']),
      correr: async (a, turno) => {
        const [{ texto }, { orden }] = await Promise.all([
          taller.pedir('GET', `/ordenes/${id(a.ordenId)}/documento`, { query: { tipo: a.tipo, formato: 'texto' } }),
          verOrden(a.ordenId),
        ]);
        turno.adjuntar({ ordenId: String(a.ordenId), tipo: a.tipo, placa: orden.placa || '' });
        return { listo: 'David ya tiene el botón de descarga en el chat.', texto };
      },
    },
    ver_citas: {
      local: true, paso: 'Mirando la agenda', descripcion: 'Citas de la agenda entre dos fechas (máximo 31 días), con las horas que quedan libres.',
      esquema: objeto({ desde: S('YYYY-MM-DD'), hasta: S('YYYY-MM-DD, por defecto igual a "desde"') }, ['desde']),
      correr: (a) => {
        const hasta = a.hasta || a.desde;
        if (!esFecha(a.desde) || !esFecha(hasta) || hasta < a.desde || diasEntre(a.desde, hasta) > 31) throw new ErrorAgenda('DATOS', 'Fechas YYYY-MM-DD, máximo 31 días.');
        const dias = [];
        for (let f = a.desde; f <= hasta; f = sumarDias(f, 1)) {
          const d = agenda.dia(f);
          dias.push({
            fecha: f, dia: fechaLarga(f), ...(d.cierre ? { cerrado: d.cierre } : {}),
            citas: d.horas.flatMap((h) => h.citas).map((c) => ({ citaId: c.id, hora: c.hora, cliente: c.cliente, telefono: c.telefono, vehiculo: c.vehiculo, placa: c.placa, servicio: config.servicios[c.servicio]?.nombre || c.servicio, estado: c.estado, notas: c.notas })),
            horasLibres: d.horas.filter((h) => h.libres > 0).map((h) => h.hora),
          });
        }
        return { dias };
      },
    },
  };

  // ═════════ Cambios (con aprobación) ═════════
  // preparar(args) → { titulo, sujeto, filas, aviso?, args } · ejecutar(args, { forzar }) → { texto, datos? }
  const cambios = {
    crear_orden: {
      descripcion: 'Ingresar un vehículo al taller. Si ya tiene una orden "Con Cita", usa cambiar_estado a Recepción.',
      esquema: objeto({ tipo: S('"ingreso" (Recepción, por defecto) o "rapido" (Ingresos Rápidos)', { enum: ['ingreso', 'rapido'] }), ...DATOS_ORDEN }, ['placa', 'cliente', 'marca', 'modelo']),
      preparar: async (a) => {
        const faltan = a.tipo === 'rapido' ? [] : ['anio', 'telefono', 'servicios'].filter((k) => !String(a[k] || '').trim());
        if (faltan.length) throw new ErrorTaller(400, `Faltan datos para el ingreso: ${faltan.map((k) => NOMBRES[k]).join(', ')}. Pídeselos a David.`);
        const { ordenes } = await taller.pedir('GET', '/ordenes', { query: { placa: a.placa, limite: 20 } });
        const abierta = ordenes.find((o) => o.estado !== 'Entregado');
        if (abierta?.estado === 'Con Cita') throw new ErrorTaller(409, `Ese vehículo ya tiene la orden ${abierta.id} en "Con Cita": usa cambiar_estado a "Recepción".`);
        return {
          titulo: a.tipo === 'rapido' ? 'Crear ingreso rápido' : 'Ingresar vehículo', sujeto: { placa: a.placa.toUpperCase(), texto: [a.cliente, vehiculoDe(a)].join(' · ') },
          filas: filasDe(a, ['tipo', 'placa', 'cliente', 'marca', 'modelo', 'anio']), ...(abierta ? { aviso: `Ya hay una orden abierta con esa placa (${abierta.estado}).` } : {}),
        };
      },
      ejecutar: async (a, { forzar }) => {
        const r = await taller.pedir('POST', '/ordenes', { body: { ...a, ...(forzar ? { forzar: true } : {}) } });
        return { texto: `Orden ${r.orden.id} creada en ${r.orden.estado}.`, orden: r.orden };
      },
    },
    editar_orden: {
      descripcion: 'Corregir datos de la orden, del cliente o del vehículo. Envía solo lo que cambia.',
      esquema: objeto({ ordenId: ORDEN, ...DATOS_ORDEN, notasEntrega: S('Notas y garantía (salen en la cotización)'), metodoPago: S('Método de pago', { enum: PAGOS }) }, ['ordenId']),
      preparar: async ({ ordenId, ...nuevos }) => {
        const { orden } = await verOrden(ordenId);
        const c = cambiosDe(orden, nuevos);
        return { titulo: 'Editar datos de la orden', sujeto: sujetoOrden(orden), filas: c.filas, args: { ordenId, ...c.datos } };
      },
      ejecutar: async ({ ordenId, ...datos }) => ({ texto: 'Datos guardados.', orden: (await taller.pedir('PATCH', `/ordenes/${id(ordenId)}`, { body: datos })).orden }),
    },
    cambiar_estado: {
      descripcion: 'Mover la orden de columna en el tablero. Para entregar el vehículo usa entregar_orden.',
      esquema: objeto({ ordenId: ORDEN, estado: S('Nuevo estado', { enum: ESTADOS.filter((e) => e !== 'Entregado') }) }, ['ordenId', 'estado']),
      preparar: async (a) => {
        const { orden } = await verOrden(a.ordenId);
        if (orden.estado === a.estado) throw new ErrorTaller(400, `La orden ya está en ${a.estado}.`);
        return { titulo: `Pasar a ${a.estado}`, sujeto: sujetoOrden(orden), filas: [fila('Estado', a.estado, orden.estado)], ...(orden.estado === 'Entregado' ? { aviso: 'La orden ya está entregada: reabrirla cambia la facturación.' } : {}) };
      },
      ejecutar: async (a, { forzar }) => {
        const r = await taller.pedir('POST', `/ordenes/${id(a.ordenId)}/estado`, { body: { estado: a.estado, ...(forzar ? { forzar: true } : {}) } });
        return { texto: `Ahora está en ${r.orden.estado}.`, orden: r.orden };
      },
    },
    entregar_orden: {
      descripcion: 'Entregar el vehículo y registrar cómo pagó. Entra a la facturación. El método de pago lo dice David.',
      esquema: objeto({ ordenId: ORDEN, metodoPago: S('Cómo pagó', { enum: PAGOS }), notasEntrega: S('Notas y garantía'), fechaEntrega: S('YYYY-MM-DD si fue otro día') }, ['ordenId', 'metodoPago']),
      preparar: async (a) => {
        const d = await verOrden(a.ordenId);
        if (d.orden.estado === 'Entregado') throw new ErrorTaller(409, 'La orden ya estaba entregada.');
        const total = totalDe(d);
        return {
          titulo: 'Entregar vehículo y registrar pago', sujeto: sujetoOrden(d.orden),
          filas: [fila('Total', pesos(total)), ...filasDe(a, ['ordenId'])], ...(total ? {} : { aviso: 'La cotización está vacía o en $0.' }),
        };
      },
      ejecutar: async ({ ordenId, ...datos }, { forzar }) => {
        const r = await taller.pedir('POST', `/ordenes/${id(ordenId)}/entregar`, { body: { ...datos, ...(forzar ? { permitirSinValor: true } : {}) } });
        return { texto: `Entregado. Pago en ${r.orden.metodoPago}: ${pesos(totalDe(r))}.`, orden: r.orden };
      },
    },
    agregar_item_reporte: {
      descripcion: 'Agregar un ítem a la revisión del técnico.',
      esquema: objeto({ ordenId: ORDEN, ...ITEM }, ['ordenId', 'category', 'item', 'state']),
      preparar: async (a) => ({ titulo: 'Agregar a la revisión', sujeto: sujetoOrden((await verOrden(a.ordenId)).orden), filas: filasDe(a, ['ordenId']) }),
      ejecutar: async ({ ordenId, ...datos }) => ({ texto: `${datos.item} quedó en la revisión.`, orden: (await taller.pedir('POST', `/ordenes/${id(ordenId)}/reporte/items`, { body: datos })).orden }),
    },
    editar_item_reporte: {
      descripcion: 'Cambiar estado, precios o causa de desgaste de un ítem de la revisión.',
      esquema: objeto({ ordenId: ORDEN, idx: N('idx del ítem en reporte.items'), ...ITEM }, ['ordenId', 'idx']),
      preparar: async ({ ordenId, idx, ...nuevos }) => {
        const d = await verOrden(ordenId);
        const actual = d.reporte?.items?.[idx];
        if (!actual) throw new ErrorTaller(404, `No existe el ítem ${idx} en la revisión. Vuelve a leer la orden.`);
        const c = cambiosDe(actual, nuevos);
        return { titulo: `Editar revisión: ${actual.item}`, sujeto: sujetoOrden(d.orden), filas: c.filas, args: { ordenId, idx, itemActual: actual.item, ...c.datos } };
      },
      ejecutar: async ({ ordenId, idx, ...datos }) => ({ texto: 'Revisión actualizada.', orden: (await taller.pedir('PATCH', `/ordenes/${id(ordenId)}/reporte/items/${id(idx)}`, { body: datos })).orden }),
    },
    observacion_reporte: {
      descripcion: 'Editar la observación general de la revisión y decidir si el cliente la ve.',
      esquema: objeto({ ordenId: ORDEN, texto: S('Texto; si se omite queda el actual'), aprobada: B('true = la ve el cliente') }, ['ordenId', 'aprobada']),
      preparar: async (a) => {
        const d = await verOrden(a.ordenId);
        return {
          titulo: a.aprobada ? 'Mostrar la observación al cliente' : 'Ocultar la observación al cliente', sujeto: sujetoOrden(d.orden),
          filas: [a.texto !== undefined ? fila('Observación', a.texto, d.reporte?.observacionGeneral || '') : fila('Observación', d.reporte?.observacionGeneral || '')],
        };
      },
      ejecutar: async ({ ordenId, ...datos }) => { await taller.pedir('PUT', `/ordenes/${id(ordenId)}/reporte/observacion`, { body: datos }); return { texto: 'Observación guardada.' }; },
    },
    aplicar_estimados: {
      descripcion: 'Poner en la revisión los precios sugeridos por el historial a los repuestos que no tienen valor.',
      esquema: objeto({ ordenId: ORDEN, indices: { type: 'array', items: { type: 'number' }, description: 'idx a aplicar; si se omite, todos los sugeridos' } }, ['ordenId']),
      preparar: async (a) => {
        const [d, { estimados }] = await Promise.all([verOrden(a.ordenId), taller.pedir('GET', `/ordenes/${id(a.ordenId)}/reporte/estimados`)]);
        const usar = estimados.filter((e) => !e.sinDatos && (!a.indices || a.indices.includes(e.idx)));
        if (!usar.length) throw new ErrorTaller(409, 'No hay precios sugeridos para aplicar.');
        return {
          titulo: 'Aplicar precios sugeridos', sujeto: sujetoOrden(d.orden), args: { ordenId: a.ordenId, indices: usar.map((e) => e.idx) },
          filas: usar.map((e) => ({ campo: e.item, valor: `${pesos(e.sugerido)} (${e.origen.toLowerCase()}, ${e.muestras} ${e.muestras === 1 ? 'dato' : 'datos'})` })),
        };
      },
      ejecutar: async ({ ordenId, indices }) => {
        const r = await taller.pedir('POST', `/ordenes/${id(ordenId)}/reporte/estimados/aplicar`, { body: { indices } });
        return { texto: `Precios aplicados: ${r.aplicados.map((e) => `${e.item} ${pesos(e.sugerido)}`).join(', ')}.` };
      },
    },
    cotizacion_desde_reporte: {
      descripcion: 'Armar la cotización con lo que encontró el técnico: agrega las líneas que falten, sin quitar las que ya están.',
      esquema: objeto({ ordenId: ORDEN, cotizacion: SLOT }, ['ordenId']),
      preparar: async (a) => {
        const d = await verOrden(a.ordenId);
        const hallazgos = (d.reporte?.items || []).filter((i) => i.state !== 'Bueno');
        if (!hallazgos.length) throw new ErrorTaller(409, 'La revisión no tiene nada para cotizar.');
        return {
          titulo: `Pasar la revisión a ${nombreSlot(a.cotizacion)}`, sujeto: sujetoOrden(d.orden),
          filas: [
            ...hallazgos.map((i) => ({ campo: i.item, valor: [['Mano de obra', i.manoObra], ['Reparación', i.recibeReparacion && (i.valorReparacion || 0)], ['Repuesto', i.requiereRepuesto && (i.valorRepuesto || 0)]].filter(([, v]) => v !== false && v !== undefined && v !== '').map(([n, v]) => `${n} ${pesos(v)}`).join(' + ') || i.state })),
            fila('Total actual', pesos(totalDe(d, a.cotizacion))),
          ],
        };
      },
      ejecutar: async ({ ordenId, cotizacion }) => {
        const r = await taller.pedir('POST', `/ordenes/${id(ordenId)}/cotizacion/desde-reporte`, { body: { cotizacion: cotizacion || 'real' } });
        const sinPrecio = ((cotizacion === 'borrador' ? r.orden.borrador : r.orden.cotizacion)?.items || []).filter((i) => !(Number(i.precio) > 0)).map((i) => i.descripcion);
        return { texto: `${r.agregadas} ${r.agregadas === 1 ? 'línea agregada' : 'líneas agregadas'}. Total: ${pesos(totalDe(r.orden, cotizacion))}.${sinPrecio.length ? ` Sin precio: ${sinPrecio.join(', ')}.` : ''}`, orden: r.orden.orden };
      },
    },
    agregar_lineas: {
      descripcion: 'Agregar una o varias líneas a la cotización. Los precios los dice David o salen de buscar_precios; nunca los inventes.',
      esquema: objeto({ ordenId: ORDEN, cotizacion: SLOT, lineas: { type: 'array', minItems: 1, items: objeto(LINEA, ['descripcion', 'precio']), description: 'Líneas a agregar' } }, ['ordenId', 'lineas']),
      preparar: async (a) => {
        const d = await verOrden(a.ordenId);
        const suma = a.lineas.reduce((s, l) => s + (l.precio || 0) * (l.cantidad || 1) * (l.aplicaIva ? 1.19 : 1), 0);
        const total = totalDe(d, a.cotizacion);
        return {
          titulo: `Agregar a ${nombreSlot(a.cotizacion)}`, sujeto: sujetoOrden(d.orden),
          filas: [
            ...a.lineas.map((l) => ({ campo: l.descripcion, valor: `${(l.cantidad || 1) === 1 ? '' : `${l.cantidad} × `}${pesos(l.precio)}${l.aplicaIva ? ' + IVA' : ''}` })),
            fila('Total', pesos(total + suma), pesos(total)),
          ],
        };
      },
      ejecutar: async (a) => {
        let r;
        for (const [i, l] of a.lineas.entries()) {
          try {
            r = await taller.pedir('POST', `/ordenes/${id(a.ordenId)}/cotizacion/${a.cotizacion || 'real'}/items`, { body: l });
          } catch (err) {
            if (!i) throw err;
            // Las que ya quedaron salen de la propuesta: al intentar de nuevo solo se agregan las que faltan.
            throw new ErrorParcial(`Quedaron ${i} de ${a.lineas.length} líneas. Falló "${l.descripcion}": ${err.message} Si lo intentas de nuevo, solo se agregan las que faltan.`, { ...a, lineas: a.lineas.slice(i) });
          }
        }
        return { texto: `${a.lineas.length === 1 ? 'Línea agregada' : `${a.lineas.length} líneas agregadas`}. Total: ${pesos(totalDe(r, a.cotizacion))}.`, orden: r.orden };
      },
    },
    editar_linea: {
      descripcion: 'Cambiar descripción, precio, cantidad, IVA o urgencia de una línea de la cotización.',
      esquema: objeto({ ordenId: ORDEN, cotizacion: SLOT, idx: N('idx de la línea en cotizacion.items'), ...LINEA }, ['ordenId', 'idx']),
      preparar: async ({ ordenId, cotizacion, idx, ...nuevos }) => {
        const d = await verOrden(ordenId);
        const actual = linea(d, cotizacion, idx);
        const c = cambiosDe(actual, nuevos);
        return { titulo: `Editar línea: ${actual.descripcion}`, sujeto: sujetoOrden(d.orden), filas: c.filas, args: { ordenId, cotizacion, idx, descripcionActual: actual.descripcion, ...c.datos } };
      },
      ejecutar: async ({ ordenId, cotizacion, idx, ...datos }) => {
        const r = await taller.pedir('PATCH', `/ordenes/${id(ordenId)}/cotizacion/${cotizacion || 'real'}/items/${id(idx)}`, { body: datos });
        return { texto: `Línea actualizada. Total: ${pesos(totalDe(r, cotizacion))}.`, orden: r.orden };
      },
    },
    mover_linea: {
      descripcion: 'Pasar una línea entre la cotización real y el borrador. "cotizacion" es donde está ahora.',
      esquema: objeto({ ordenId: ORDEN, cotizacion: SLOT, idx: N('idx de la línea') }, ['ordenId', 'cotizacion', 'idx']),
      preparar: async (a) => {
        const d = await verOrden(a.ordenId);
        const actual = linea(d, a.cotizacion, a.idx);
        return {
          titulo: a.cotizacion === 'borrador' ? 'Pasar del borrador a la cotización' : 'Pasar de la cotización al borrador', sujeto: sujetoOrden(d.orden),
          filas: [fila('descripcion', actual.descripcion), fila('precio', actual.precio)], args: { ...a, descripcionActual: actual.descripcion },
        };
      },
      ejecutar: async ({ ordenId, cotizacion, idx, descripcionActual }) => {
        const r = await taller.pedir('POST', `/ordenes/${id(ordenId)}/cotizacion/${cotizacion}/items/${id(idx)}/mover`, { body: { descripcionActual } });
        return { texto: `Línea movida. Total de la cotización: ${pesos(totalDe(r))}.`, orden: r.orden };
      },
    },
    crear_gasto: {
      descripcion: 'Registrar un gasto. Si es para un vehículo, envía ordenId.',
      esquema: objeto({ ...GASTO, ordenId: S('Orden relacionada, si es para un vehículo') }, ['concepto', 'monto']),
      preparar: async (a) => ({
        titulo: 'Registrar gasto', sujeto: a.ordenId ? sujetoOrden((await verOrden(a.ordenId)).orden) : null,
        filas: filasDe({ concepto: a.concepto, monto: a.monto, fecha: ahora(reloj()).fecha, categoria: 'Repuestos', metodoPago: 'Efectivo', ...a }, ['ordenId']),
      }),
      ejecutar: async (a, { forzar }) => { const g = await taller.pedir('POST', '/gastos', { body: { ...a, ...(forzar ? { forzar: true } : {}) } }); return { texto: `Gasto registrado: ${pesos(g.monto)}.` }; },
    },
    editar_gasto: {
      descripcion: 'Corregir un gasto o marcarlo como verificado. Los datos actuales salen de ver_gastos.',
      esquema: objeto({ gastoId: S('id del gasto'), ...GASTO }, ['gastoId']),
      preparar: async ({ gastoId, ...nuevos }) => {
        const { gastos } = await taller.pedir('GET', '/gastos', { query: { periodo: 'personalizado', limite: 1000 } });
        const actual = gastos.find((g) => String(g.id) === String(gastoId));
        if (!actual) throw new ErrorTaller(404, `No encontré el gasto ${gastoId}.`);
        const c = cambiosDe({ ...actual, facturaIva: actual.facturaIva === 'Sí' }, nuevos);
        return { titulo: 'Editar gasto', sujeto: { placa: actual.placa || '', texto: `${actual.concepto} · ${pesos(actual.monto)}` }, filas: c.filas, args: { gastoId, ...c.datos } };
      },
      ejecutar: async ({ gastoId, ...datos }) => { await taller.pedir('PATCH', `/gastos/${id(gastoId)}`, { body: datos }); return { texto: 'Gasto actualizado.' }; },
    },
    crear_tarea: {
      descripcion: 'Anotar una tarea pendiente para David.',
      esquema: objeto({ texto: S('La tarea') }, ['texto']),
      preparar: async (a) => ({ titulo: 'Anotar tarea', filas: [fila('Tarea', a.texto)] }),
      ejecutar: async (a) => { await taller.pedir('POST', '/tareas', { body: a }); return { texto: 'Tarea anotada.' }; },
    },
    editar_tarea: {
      descripcion: 'Marcar una tarea como hecha o cambiar su texto.',
      esquema: objeto({ tareaId: S('id de la tarea'), texto: S('Texto nuevo'), completada: B('true = hecha') }, ['tareaId']),
      preparar: async (a) => {
        const { tareas } = await taller.pedir('GET', '/tareas', { query: { todas: true } });
        const t = tareas.find((x) => String(x.id) === String(a.tareaId));
        if (!t) throw new ErrorTaller(404, `No encontré la tarea ${a.tareaId}.`);
        const c = cambiosDe({ text: t.text, completed: Boolean(t.completed) }, { text: a.texto, completed: a.completada });
        return { titulo: a.completada ? 'Marcar tarea como hecha' : 'Editar tarea', sujeto: { placa: '', texto: t.text }, filas: c.filas };
      },
      ejecutar: async ({ tareaId, ...datos }) => { await taller.pedir('PATCH', `/tareas/${id(tareaId)}`, { body: datos }); return { texto: 'Tarea actualizada.' }; },
    },
    aprobar_en_corte: {
      descripcion: 'Marcar vehículos como OK en un corte de flota.',
      esquema: objeto({ cliente: FLOTA, ciclo: CICLO, ids: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'ids que devuelve ver_facturacion' } }, ['cliente', 'ciclo', 'ids']),
      preparar: async (a) => {
        const { nombre, ciclo } = await cicloDe(a.cliente, a.ciclo);
        const filas = a.ids.map((x) => [...ciclo.ordenes, ...ciclo.manuales].find((o) => String(o.id) === String(x)) || (() => { throw new ErrorTaller(404, `El id ${x} no está en ese corte.`); })());
        return { titulo: `Dar OK en el corte ${a.ciclo}`, sujeto: { placa: '', texto: nombre }, filas: filas.map((o) => ({ campo: o.placa, valor: pesos(o.total) })) };
      },
      ejecutar: async (a) => { const r = await taller.pedir('POST', `/facturacion/${id(a.cliente)}/${id(a.ciclo)}/aprobar`, { body: { ids: a.ids } }); return { texto: `Aprobado en el corte: ${pesos(r.totalAprobado)} de ${pesos(r.total)}.` }; },
    },
    marcar_facturada: {
      descripcion: 'Registrar que ya se envió la factura de un corte de flota (calcula el vencimiento).',
      esquema: objeto({ cliente: FLOTA, ciclo: CICLO, fechaEnvio: S('YYYY-MM-DD, por defecto hoy') }, ['cliente', 'ciclo']),
      preparar: async (a) => { const { nombre, ciclo } = await cicloDe(a.cliente, a.ciclo); return { titulo: `Marcar como facturado el corte ${a.ciclo}`, sujeto: { placa: '', texto: nombre }, filas: [fila('Total aprobado', pesos(ciclo.totalAprobado)), fila('Enviada', a.fechaEnvio || 'hoy')] }; },
      ejecutar: async (a) => { const r = await taller.pedir('POST', `/facturacion/${id(a.cliente)}/${id(a.ciclo)}/facturada`, { body: { fechaEnvio: a.fechaEnvio } }); return { texto: `Facturado. Vence el ${r.fechaVencimiento}.` }; },
    },
    marcar_pagada: {
      descripcion: 'Registrar que pagaron un corte de flota.',
      esquema: objeto({ cliente: FLOTA, ciclo: CICLO, fechaPago: S('YYYY-MM-DD, por defecto hoy') }, ['cliente', 'ciclo']),
      preparar: async (a) => { const { nombre, ciclo } = await cicloDe(a.cliente, a.ciclo); return { titulo: `Marcar como pagado el corte ${a.ciclo}`, sujeto: { placa: '', texto: nombre }, filas: [fila('Total aprobado', pesos(ciclo.totalAprobado)), fila('Pagado', a.fechaPago || 'hoy')] }; },
      ejecutar: async (a, { forzar }) => { await taller.pedir('POST', `/facturacion/${id(a.cliente)}/${id(a.ciclo)}/pagada`, { body: { fechaPago: a.fechaPago, ...(forzar ? { forzar: true } : {}) } }); return { texto: 'Corte marcado como pagado.' }; },
    },
    crear_cita: {
      local: true, descripcion: 'Agendar una cita. Revisa antes las horas libres con ver_citas.',
      esquema: objeto({
        servicio: S('Servicio', { enum: Object.keys(config.servicios) }), fecha: S('YYYY-MM-DD'), hora: S('HH:MM, 24 horas'), cliente: S('Nombre'),
        telefono: S('Celular'), vehiculo: S('Marca, modelo y año'), placa: S('Placa'), notas: S('Notas'),
      }, ['servicio', 'fecha', 'hora', 'cliente', 'telefono']),
      preparar: async (a) => {
        const aviso = problemaTurno(a.fecha, a.hora, a.placa);
        return { titulo: 'Agendar cita', sujeto: sujetoCita(a), filas: [fila('Cuándo', cuando(a.fecha, a.hora)), fila('Servicio', config.servicios[a.servicio].nombre), ...filasDe({ telefono: a.telefono, notas: a.notas })], ...(aviso ? { aviso } : {}) };
      },
      ejecutar: async (a, { forzar }) => { const c = agenda.reservar(a, { origen: 'MANUAL', forzar }); return { texto: `Cita guardada: ${cuando(c.fecha, c.hora)}` }; },
    },
    reprogramar_cita: {
      local: true, descripcion: 'Cambiar la fecha u hora de una cita que ya existe.',
      esquema: objeto({ citaId: S('citaId que devuelve ver_citas'), fecha: S('YYYY-MM-DD'), hora: S('HH:MM, 24 horas') }, ['citaId', 'fecha', 'hora']),
      preparar: async (a) => {
        const c = cita(a.citaId);
        const aviso = problemaTurno(a.fecha, a.hora, c.placa);
        return { titulo: 'Reprogramar cita', sujeto: sujetoCita(c), filas: [fila('Cuándo', cuando(a.fecha, a.hora), cuando(c.fecha, c.hora))], ...(aviso ? { aviso } : {}) };
      },
      ejecutar: async (a, { forzar }) => { const { cita: c } = moverCita(Number(a.citaId), { fecha: a.fecha, hora: a.hora }, { forzar }); return { texto: `Cita movida para el ${cuando(c.fecha, c.hora)}` }; },
    },
    estado_cita: {
      local: true, descripcion: 'Marcar una cita como confirmada, llegó, no asistió o cancelada.',
      esquema: objeto({ citaId: S('citaId que devuelve ver_citas'), estado: S('Nuevo estado', { enum: ESTADOS_CITA }) }, ['citaId', 'estado']),
      preparar: async (a) => {
        const c = cita(a.citaId);
        const nombre = (e) => ({ AGENDADA: 'Agendada', CONFIRMADA: 'Confirmada', LLEGO: 'Llegó', NO_ASISTIO: 'No asistió', CANCELADA: 'Cancelada' })[e];
        return { titulo: a.estado === 'CANCELADA' ? 'Cancelar cita' : 'Cambiar estado de la cita', sujeto: sujetoCita(c), filas: [fila('Cuándo', cuando(c.fecha, c.hora)), fila('Estado', nombre(a.estado), nombre(c.estado))] };
      },
      ejecutar: async (a) => { agenda.cambiarEstado(Number(a.citaId), a.estado); return { texto: 'Estado de la cita actualizado.' }; },
    },
    // No se ejecuta nada: David abre WhatsApp con el texto listo y lo envía él.
    mensaje_cliente: {
      local: true, whatsapp: true,
      descripcion: 'Dejar listo un mensaje de WhatsApp para un cliente. David lo lee, abre WhatsApp y lo envía él. Indica ordenId o citaId para tomar su celular; "telefono" solo si David lo dictó.',
      esquema: objeto({ ordenId: S('Id de la orden del cliente'), citaId: S('citaId del cliente'), telefono: S('Solo si David dictó el número'), texto: S('El mensaje completo, listo para enviar') }, ['texto']),
      preparar: async (a) => {
        let sujeto, telefono;
        if (a.ordenId) {
          const { orden } = await verOrden(a.ordenId);
          sujeto = sujetoOrden(orden);
          telefono = celularDe(orden.telefono);
        } else if (a.citaId) {
          const c = cita(a.citaId);
          sujeto = sujetoCita(c);
          telefono = celularDe(c.telefono);
        } else telefono = celularDe(a.telefono);
        if (!telefono) throw new ErrorTaller(400, 'No hay un celular válido para ese cliente. Pídeselo a David.');
        return { titulo: 'Mensaje de WhatsApp', sujeto: sujeto || { placa: '', texto: 'Número dictado' }, filas: [], telefono, args: { ...a, telefono } };
      },
    },
  };

  const disponible = (h) => h.local || taller.activo;
  return {
    consultas: Object.fromEntries(Object.entries(consultas).filter(([, h]) => disponible(h))),
    cambios: Object.fromEntries(Object.entries(cambios).filter(([, h]) => disponible(h))),
  };
}

// Revisa lo que mandó la IA contra el esquema: quita lo que no existe y dice qué falta o no sirve.
function revisarArgs(esquema, args) {
  const errores = [];
  const revisar = (e, v, donde) => {
    if (e.type === 'object') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return errores.push(`${donde || 'los datos'} debe ser un objeto`), {};
      const limpio = {};
      for (const [k, campo] of Object.entries(e.properties)) {
        const valor = v[k];
        const vacio = valor === undefined || valor === null || (typeof valor === 'string' && !valor.trim());
        if (vacio) { if (e.required.includes(k)) errores.push(`falta "${k}"`); continue; }
        limpio[k] = revisar(campo, valor, k);
      }
      return limpio;
    }
    if (e.type === 'array') {
      if (!Array.isArray(v)) return errores.push(`"${donde}" debe ser una lista`), [];
      if (e.minItems && v.length < e.minItems) errores.push(`"${donde}" está vacía`);
      return v.map((x) => revisar(e.items, x, donde));
    }
    if (e.type === 'number') {
      const n = typeof v === 'number' ? v : Number(v);
      if (!Number.isFinite(n) || n < 0) errores.push(`"${donde}" debe ser un número`);
      return n;
    }
    if (e.type === 'boolean') return v === true || v === 'true';
    const s = String(v).trim();
    if (e.enum && !e.enum.includes(s)) errores.push(`"${donde}" debe ser uno de: ${e.enum.join(', ')}`);
    return s;
  };
  const limpio = revisar(esquema, args, '');
  return { args: limpio, errores };
}

module.exports = { crearHerramientas, revisarArgs, celularDe, enlaceWhatsApp, pesos, DOCUMENTOS, ErrorParcial };
