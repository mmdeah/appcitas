// Secretaria en el navegador: dictar, leer las respuestas en voz alta y actualizar el chat sin recargar.
(() => {
  const $ = (id) => document.getElementById(id);
  const JSON_ = { Accept: 'application/json' };
  const pedir = async (url, opciones = {}) => {
    const r = await fetch(url, { ...opciones, headers: JSON_ });
    if (r.redirected && r.url.includes('/login')) location.href = '/login'; // se venció la sesión
    return r.json();
  };
  const contar = (n) => {
    const c = $('cuenta');
    if (c) { c.textContent = n; c.hidden = !n; }
  };
  const elemento = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html;
    return t.content.firstElementChild;
  };

  // ---------- Tarjetas por aprobar (en el chat y en su página) ----------
  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-propuesta]');
    if (!form || !e.submitter) return;
    e.preventDefault();
    const datos = new URLSearchParams(new FormData(form));
    form.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const r = await pedir(e.submitter.formAction, { method: 'POST', body: datos });
      form.replaceWith(elemento(r.html));
      contar(r.pendientes);
      if (r.trabajando) vigilar();
    } catch {
      location.reload(); // sin conexión a mitad de camino: se muestra lo que de verdad quedó
    }
  });
  // WhatsApp se abre con el texto tal como quedó corregido, y se guarda por si el celular cierra la página.
  document.addEventListener('click', (e) => {
    const enlace = e.target.closest('[data-whatsapp]');
    if (!enlace) return;
    const form = enlace.closest('form');
    const texto = form.querySelector('[data-mensaje]').value;
    enlace.href = `https://wa.me/${enlace.dataset.whatsapp}?text=${encodeURIComponent(texto)}`;
    fetch(form.action, { method: 'POST', headers: JSON_, body: new URLSearchParams({ texto }), keepalive: true }).catch(() => {});
  });

  const chat = $('chat');
  if (!chat) return;
  const caja = $('texto');
  const mic = $('mic');
  const leer = $('leer');
  const estado = $('estado');
  const decir = (t) => { estado.textContent = t; };
  const alFinal = () => scrollTo(0, document.documentElement.scrollHeight);
  const ultimo = () => Number(chat.lastElementChild?.dataset.id) || 0;
  const ajustar = () => { caja.style.height = 'auto'; caja.style.height = `${Math.min(caja.scrollHeight + 2, 160)}px`; }; // +2 por los bordes

  // ---------- Voz de la secretaria ----------
  const puedeLeer = 'speechSynthesis' in window;
  if (puedeLeer) {
    $('opcion-voz').hidden = false;
    leer.checked = localStorage.getItem('secretaria-leer') !== 'no';
    leer.addEventListener('change', () => {
      localStorage.setItem('secretaria-leer', leer.checked ? 'si' : 'no');
      if (!leer.checked) speechSynthesis.cancel();
    });
    speechSynthesis.getVoices(); // en Android la lista llega después de pedirla una vez
  }
  function hablar(texto) {
    if (!puedeLeer || !leer.checked || !texto) return;
    const voces = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('es'));
    // Frase por frase: Chrome corta los textos largos.
    for (const frase of texto.match(/[^.?!]+[.?!]*\s*/g) || [texto]) {
      const f = new SpeechSynthesisUtterance(frase.trim());
      f.voice = ['es-co', 'es-us', 'es-mx', 'es-419'].map((l) => voces.find((v) => v.lang.toLowerCase().replace('_', '-') === l)).find(Boolean) || voces[0] || null;
      f.lang = f.voice?.lang || 'es-CO';
      speechSynthesis.speak(f);
    }
  }

  // ---------- Novedades: se pregunta cada segundo mientras la secretaria trabaja ----------
  let vigilando = false;
  async function vigilar() {
    if (vigilando) return;
    vigilando = true;
    let fallas = 0;
    for (;;) {
      try {
        const r = await pedir(`/secretaria/novedades?desde=${ultimo()}`);
        fallas = 0;
        for (const m of r.mensajes) {
          chat.append(elemento(m.html));
          hablar(m.hablar);
        }
        contar(r.pendientes);
        if (r.mensajes.length) { $('vacio')?.remove(); $('ejemplos').hidden = true; }
        decir(r.trabajando ? `${r.paso}…` : '');
        if (r.mensajes.length) alFinal();
        if (!r.trabajando) break;
      } catch {
        if (++fallas > 5) { decir('Sin conexión. Recarga la página para ver la respuesta.'); break; }
      }
      await new Promise((listo) => setTimeout(listo, 1000));
    }
    vigilando = false;
  }
  if (chat.dataset.trabajando === '1') vigilar();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) vigilar(); });

  async function enviar(texto, voz) {
    if (!texto.trim()) return;
    try {
      const r = await pedir('/secretaria/mensaje', { method: 'POST', body: new URLSearchParams({ texto, voz: voz ? '1' : '' }) });
      if (!r.ok) return decir(r.error);
      caja.value = '';
      dictado = false;
      ajustar();
      decir('Pensando…');
      vigilar();
    } catch {
      decir('No se pudo enviar. Revisa la conexión.');
    }
  }
  let dictado = false; // lo que hay en la caja se dictó
  $('enviar').addEventListener('submit', (e) => { e.preventDefault(); frenarEnvio(); enviar(caja.value, dictado); });
  $('ejemplos').addEventListener('submit', (e) => { e.preventDefault(); enviar(e.submitter.value, false); });
  caja.addEventListener('input', () => { frenarEnvio(); ajustar(); });
  caja.addEventListener('focus', () => frenarEnvio());
  caja.addEventListener('keydown', (e) => {
    // En el computador, Enter envía; en el celular hace una línea nueva.
    if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer: fine)').matches) { e.preventDefault(); $('enviar').requestSubmit(); }
  });

  // "Corregir" deja la frase empezada; David la termina escribiendo o dictando.
  document.addEventListener('click', (e) => {
    const enlace = e.target.closest('[data-corregir]');
    if (!enlace) return;
    e.preventDefault();
    caja.value = `Corrige la propuesta ${enlace.dataset.corregir}: `;
    ajustar();
    caja.focus();
    decir('Di o escribe qué hay que cambiar.');
  });

  // ---------- Dictado ----------
  const Reconocedor = window.SpeechRecognition || window.webkitSpeechRecognition;
  let envio = null; // cuenta regresiva antes de enviar lo dictado
  function frenarEnvio() {
    if (!envio) return;
    clearTimeout(envio);
    envio = null;
    decir('');
  }
  alFinal();
  if (!Reconocedor) {
    decir('Este navegador no permite dictar. Ábrela en Chrome para hablarle.');
    return;
  }
  mic.hidden = false;
  let escucha = null;
  const pintar = (activo) => { mic.classList.toggle('escuchando', activo); mic.setAttribute('aria-pressed', String(activo)); };
  mic.addEventListener('click', () => {
    if (puedeLeer) speechSynthesis.cancel();
    frenarEnvio();
    if (escucha) return escucha.stop();
    const antes = caja.value.trim(); // si ya había algo, se sigue dictando a continuación
    let oido = '';
    let falla = '';
    escucha = new Reconocedor();
    escucha.lang = 'es-CO';
    escucha.interimResults = true;
    escucha.onresult = (e) => {
      // El último resultado trae la frase completa (en Android los anteriores vienen repetidos).
      oido = e.results[e.results.length - 1][0].transcript.trim();
      caja.value = [antes, oido].filter(Boolean).join(' ');
      ajustar();
    };
    escucha.onerror = (e) => {
      falla = { 'not-allowed': 'Permite el micrófono para esta página y vuelve a tocar.', 'no-speech': 'No te escuché. Toca y habla otra vez.', network: 'El dictado necesita conexión a internet.', aborted: '' }[e.error] ?? 'No pude escuchar. Inténtalo otra vez.';
    };
    escucha.onend = () => {
      escucha = null;
      pintar(false);
      if (!oido) return decir(falla);
      dictado = true;
      decir('Lo envío en 2 segundos. Toca el micrófono para seguir hablando o el texto para corregir.');
      envio = setTimeout(() => { envio = null; enviar(caja.value, true); }, 2000);
    };
    try {
      escucha.start();
      pintar(true);
      decir('Te escucho…');
    } catch {
      escucha = null;
      decir('No pude abrir el micrófono.');
    }
  });
})();
