// Páginas de la Secretaria: el chat (con voz), lo que falta por aprobar y el historial.
// El navegador usa public/secretaria.js para la voz y para no recargar; sin él, todo funciona con formularios.

const { pagina, esc, icono } = require('./vistas');
const { enlaceWhatsApp, DOCUMENTOS } = require('./secretaria-herramientas');

const EJEMPLOS = ['¿Qué hay pendiente hoy?', '¿Qué carros hay en el taller?', '¿Qué citas hay mañana?', '¿Cómo va el mes?'];

// Texto de la IA: escapado, con **negrita** y listas con guion.
const conFormato = (texto) => esc(texto).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^[-*] /gm, '• ').replace(/\n/g, '<br>');

// Lo mismo, pero para leerlo en voz alta: sin símbolos, placas letra por letra y plata sin puntos.
const paraVoz = (texto) =>
  String(texto)
    .replace(/\*\*/g, '')
    .replace(/^[-*•] /gm, '')
    .replace(/\$\s?(\d+(?:\.\d{3})*)/g, (_, n) => `${n.replace(/\./g, '')} pesos`)
    .replace(/\b([A-Z]{3})[ -]?(\d{3})\b/g, (_, l, n) => `${[...l].join(' ')} ${[...n].join(' ')}`)
    .replace(/#(\d+)/g, 'número $1')
    .replace(/\n+/g, '. ')
    .replace(/([.:,;?!])\. /g, '$1 ');

const ESTADO = {
  pendiente: ['Por aprobar', 'pendiente'], ejecutando: ['Guardando…', 'pendiente'], hecha: ['Hecho', 'bien'],
  fallo: ['No se pudo', 'mal'], rechazada: ['Rechazada', ''], retirada: ['Retirada', ''],
};

function tarjeta(p, { volver = '' } = {}) {
  const { titulo, sujeto, filas = [], aviso } = p.tarjeta;
  const abierta = p.estado === 'pendiente' || p.estado === 'fallo';
  const whatsapp = p.accion === 'mensaje_cliente';
  const [nombre, tono] = ESTADO[p.estado] || [p.estado, ''];
  const accion = (que, texto, clase) => `<button class="boton ${clase}" type="submit" formaction="/secretaria/propuestas/${p.id}/${que}">${texto}</button>`;
  const cuerpo = whatsapp
    ? abierta
      ? `<label class="oculto" for="texto-${p.id}">Mensaje para el cliente</label>
    <textarea id="texto-${p.id}" name="texto" rows="6" data-mensaje>${esc(p.args.texto)}</textarea>
    <p class="suave prop-nota">Para ${esc(p.args.telefono.replace(/^57(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3'))}. Puedes corregirlo antes de abrir WhatsApp.</p>`
      : `<p class="prop-mensaje">${esc(p.args.texto)}</p>`
    : `<dl class="prop-datos">${filas.map((f) => `<div><dt>${esc(f.campo)}</dt><dd>${f.antes === undefined ? '' : `<s>${esc(f.antes)}</s> <span aria-hidden="true">→</span> `}<b>${esc(f.valor)}</b></dd></div>`).join('')}</dl>`;
  const botones = whatsapp
    ? `<a class="boton" data-whatsapp="${esc(p.args.telefono)}" href="${esc(enlaceWhatsApp(p.args.telefono, p.args.texto || ''))}" target="_blank" rel="noopener">Abrir WhatsApp</a>
      ${accion('enviado', 'Ya lo envié', 'secundario')}
      ${accion('rechazar', 'Descartar', 'secundario')}`
    : `${p.estado === 'fallo' && p.forzable ? accion('forzar', 'Hacerlo de todos modos', '') : accion('aprobar', p.estado === 'fallo' ? 'Intentar de nuevo' : 'Aprobar', '')}
      <a class="boton secundario" href="/secretaria?corregir=${p.id}#final" data-corregir="${p.id}">Corregir</a>
      ${accion('rechazar', 'Rechazar', 'secundario')}`;
  return `<form class="propuesta ${tono}" id="p${p.id}" method="post" action="/secretaria/propuestas/${p.id}/${whatsapp ? 'texto' : 'aprobar'}" data-propuesta>
  <div class="prop-cabeza"><b>${esc(titulo)}</b><span class="chip ${tono}">${whatsapp && p.estado === 'pendiente' ? 'Por enviar' : nombre}</span></div>
  ${sujeto ? `<p class="prop-sujeto">${sujeto.placa ? `<span class="placa">${esc(sujeto.placa)}</span> ` : ''}${esc(sujeto.texto)}</p>` : ''}
  ${cuerpo}
  ${aviso && abierta && !p.resultado ? `<p class="alerta ojo">${esc(aviso)}</p>` : ''}
  ${p.resultado ? `<p class="${p.estado === 'fallo' ? 'alerta mal' : 'suave prop-nota'}">${esc(p.resultado)}</p>` : ''}
  ${abierta ? `<div class="botones">${botones}</div>` : ''}
  ${volver ? `<input type="hidden" name="volver" value="${volver}">` : ''}
</form>`;
}

function mensaje(m) {
  const documentos = (m.adjuntos || []).map((a) => `<a class="boton secundario" href="/secretaria/documento/${encodeURIComponent(a.ordenId)}/${a.tipo}?placa=${encodeURIComponent(a.placa)}">${icono('bajar')} ${DOCUMENTOS[a.tipo]} ${esc(a.placa)}</a>`);
  return `<div class="sec-turno" data-id="${m.id}">
  <p class="burbuja ${m.rol === 'david' ? 'david' : m.rol === 'error' ? 'error' : 'cliente'}">${m.rol === 'secretaria' ? conFormato(m.texto) : esc(m.texto)}</p>
  ${documentos.length ? `<div class="botones">${documentos.join('')}</div>` : ''}
  ${m.propuestas.map((p) => tarjeta(p)).join('')}
</div>`;
}

const pestanas = (activa, pendientes) => `<nav class="pestanas" aria-label="Secciones de la secretaria">
  ${[['/secretaria', 'Chat', 'chat'], ['/secretaria/aprobar', 'Por aprobar', 'aprobar'], ['/secretaria/historial', 'Historial', 'historial']]
    .map(([href, nombre, clave]) => `<a href="${href}"${activa === clave ? ' aria-current="page" class="activa"' : ''}>${nombre}${clave === 'aprobar' ? ` <span class="cuenta" id="cuenta"${pendientes ? '' : ' hidden'}>${pendientes}</span>` : ''}</a>`)
    .join('')}
</nav>`;

// Texto con el que empieza una corrección: la secretaria sabe el número de cada propuesta pendiente.
const correccion = (id) => `Corrige la propuesta ${id}: `;

function chat({ mensajes, estado, pendientes, error, corregir }) {
  const faltan = [
    ...(estado.iaActiva ? [] : ['la IA (OPENROUTER_API_KEY y OPENROUTER_MODEL)']),
    ...(estado.tallerActivo ? [] : ['la app del taller (TALLER_API_URL y TALLER_API_KEY)']),
  ];
  return pagina(
    'Secretaria',
    `<section class="cabeza">
  <h1>Secretaria</h1>
  ${pestanas('chat', pendientes)}
</section>
${faltan.length ? `<p class="alerta ojo">Falta conectar ${faltan.join(' y ')} en las variables de Railway.${estado.iaActiva ? ' Mientras tanto solo ve la agenda de citas.' : ''}</p>` : ''}
<section class="sec-chat" id="chat" aria-live="polite" data-trabajando="${estado.trabajando ? 1 : 0}">
  ${mensajes.length ? '' : `<div class="sec-vacio" id="vacio"><p><b>¿Qué necesitas?</b></p><p class="suave">Toca el micrófono y habla, o escribe. Puedo buscar cualquier vehículo, dejar cambios listos para que los apruebes y redactar mensajes a los clientes.</p></div>`}
  ${mensajes.map(mensaje).join('')}
</section>
<div class="sec-pie" id="final">
  <p class="sec-estado" id="estado" role="status">${estado.trabajando ? `${esc(estado.paso)}… <a href="/secretaria#final">Actualizar</a>` : ''}</p>
  ${error ? `<p class="alerta mal">${esc(error)}</p>` : ''}
  <form method="post" action="/secretaria/mensaje" class="sec-ejemplos" id="ejemplos"${mensajes.length ? ' hidden' : ''}>${EJEMPLOS.map((e) => `<button class="chip-boton" type="submit" name="texto" value="${esc(e)}">${esc(e)}</button>`).join('')}</form>
  <form method="post" action="/secretaria/mensaje" class="sec-enviar" id="enviar">
    <label class="oculto" for="texto">Mensaje para la secretaria</label>
    <textarea id="texto" name="texto" rows="1" maxlength="4000" placeholder="Escribe o dicta" required${corregir ? ' autofocus' : ''}>${corregir ? correccion(corregir) : ''}</textarea>
    <button class="boton secundario" type="submit" id="boton-enviar">Enviar</button>
    <button class="sec-mic" type="button" id="mic" aria-pressed="false" hidden>${icono('microfono')}<span class="oculto">Hablar</span></button>
  </form>
  <div class="sec-opciones">
    <label class="radio" id="opcion-voz" hidden><input type="checkbox" id="leer" checked> Leer las respuestas en voz alta</label>
    <form method="post" action="/secretaria/nueva"><button class="enlace suave" type="submit">Empezar otra charla</button></form>
  </div>
</div>`,
    { activo: 'secretaria', guion: '/secretaria.js' }
  );
}

const porAprobar = ({ lista }) =>
  pagina(
    'Por aprobar',
    `<section class="cabeza"><h1>Por aprobar</h1>${pestanas('aprobar', lista.length)}</section>
<section class="sec-lista">
  ${lista.length ? lista.map((p) => tarjeta(p, { volver: 'aprobar' })).join('') : '<p class="vacio">No hay nada pendiente. Lo que la secretaria deje listo aparece aquí.</p>'}
</section>`,
    { activo: 'secretaria', guion: '/secretaria.js' }
  );

const dolares = (n) => `US$${n.toFixed(2).replace('.', ',')}`;
const fechaDe = (utc) => new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(`${utc.replace(' ', 'T')}Z`));

const historial = ({ lista, gasto, pendientes }) =>
  pagina(
    'Historial de la secretaria',
    `<section class="cabeza"><div><h1>Historial</h1><p class="sub">Gasto de IA de la secretaria: ${dolares(gasto.hoy)} hoy, ${dolares(gasto.mes)} este mes.</p></div>${pestanas('historial', pendientes)}</section>
<section class="sec-lista">
  ${lista.length ? lista.map((p) => `<div><p class="suave sec-fecha">${esc(fechaDe(p.resuelto))}</p>${tarjeta(p)}</div>`).join('') : '<p class="vacio">Todavía no hay nada. Aquí queda todo lo que apruebes, rechaces o envíes.</p>'}
</section>`,
    { activo: 'secretaria' }
  );

module.exports = { chat, mensaje, tarjeta, porAprobar, historial, paraVoz };
