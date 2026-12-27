// Conexión con la app que administra el taller (appagent), por su API /api/agent.
// Variables: TALLER_API_URL (dirección del servidor, sin /api/agent) y TALLER_API_KEY (la misma llave que
// AGENT_API_KEY en el servidor del taller). Sin ellas la secretaria funciona solo con la agenda de citas.

class ErrorTaller extends Error {
  constructor(estado, mensaje, { incierto = false } = {}) {
    super(mensaje);
    this.estado = estado; // código HTTP, o 0 si no hubo respuesta
    this.incierto = incierto; // no se sabe si el cambio alcanzó a guardarse
  }
}

// Las fotos vienen dentro del JSON como texto larguísimo: no le sirven a la IA y cuestan mucho.
function sinFotos(valor) {
  if (typeof valor === 'string') return valor.startsWith('data:') ? '(foto)' : valor.length > 3000 ? `${valor.slice(0, 3000)}…` : valor;
  if (Array.isArray(valor)) return valor.map(sinFotos);
  if (valor && typeof valor === 'object') return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, sinFotos(v)]));
  return valor;
}

function crearTaller({ url = process.env.TALLER_API_URL, llave = process.env.TALLER_API_KEY, http = fetch, espera = 30000 } = {}) {
  const base = String(url || '').trim().replace(/\/+$/, '').replace(/\/api\/agent$/, '');
  const clave = String(llave || '').trim();
  const activo = /^https?:\/\//.test(base) && Boolean(clave);

  async function llamar(metodo, ruta, { query, body } = {}) {
    if (!activo) throw new ErrorTaller(0, 'La app del taller no está conectada (faltan TALLER_API_URL y TALLER_API_KEY).');
    const direccion = new URL(`${base}/api/agent${ruta}`);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') direccion.searchParams.set(k, String(v));
    let r;
    try {
      r = await http(direccion, {
        method: metodo,
        headers: { Authorization: `Bearer ${clave}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(espera),
        redirect: 'error', // la llave nunca sale hacia otra dirección
      });
    } catch (err) {
      const lectura = metodo === 'GET';
      console.warn('Taller: sin respuesta en', metodo, ruta, err.message);
      throw new ErrorTaller(0, lectura ? 'La app del taller no respondió.' : 'La app del taller no respondió. Revisa allá si el cambio alcanzó a quedar antes de repetirlo.', { incierto: !lectura });
    }
    if (!r.ok) {
      const datos = await r.json().catch(() => ({}));
      if (r.status === 401) throw new ErrorTaller(401, 'La app del taller no aceptó la llave: TALLER_API_KEY debe ser igual a AGENT_API_KEY.');
      if (r.status === 503) throw new ErrorTaller(503, 'La API del taller está apagada: falta AGENT_API_KEY en su servidor.');
      throw new ErrorTaller(r.status, String(datos.error || `La app del taller respondió ${r.status}.`).slice(0, 500), { incierto: r.status >= 500 && metodo !== 'GET' });
    }
    return r;
  }

  return {
    activo,
    pedir: async (metodo, ruta, opciones) => sinFotos(await (await llamar(metodo, ruta, opciones)).json()),
    // PDF de cotización, cuenta de cobro o reporte.
    pdf: async (ordenId, tipo) => {
      const r = await llamar('GET', `/ordenes/${encodeURIComponent(ordenId)}/documento`, { query: { tipo, formato: 'pdf' } });
      return Buffer.from(await r.arrayBuffer());
    },
  };
}

module.exports = { crearTaller, ErrorTaller, sinFotos };
