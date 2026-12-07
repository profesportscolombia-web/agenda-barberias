// Llamadas al servidor (Apps Script de Julián). Usa URL_SERVIDOR de config.js y las funciones de comun.js.
// Siempre devuelve una promesa con el JSON del servidor. Si algo falla de red, la promesa se rechaza.

function pedir_(url, opciones, ms) {
  var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  var timer = ctl ? setTimeout(function () { ctl.abort(); }, ms || 25000) : null;
  if (ctl) opciones.signal = ctl.signal;
  return fetch(url, opciones)
    .then(function (r) { return r.json(); })
    .then(function (d) { if (timer) clearTimeout(timer); return d; },
      function (e) { if (timer) clearTimeout(timer); throw e; });
}

// POST (para todo lo que lleva claves o escribe datos). text/plain evita problemas de CORS con Google.
function llamarServidor(cuerpo, ms) {
  if (!servidorListo(URL_SERVIDOR)) return Promise.reject(new Error('sin_servidor'));
  return pedir_(URL_SERVIDOR, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(cuerpo) }, ms);
}

// GET (solo consultas públicas: nunca lleva claves en la dirección).
function consultarServidor(params, ms) {
  if (!servidorListo(URL_SERVIDOR)) return Promise.reject(new Error('sin_servidor'));
  var q = Object.keys(params).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
  return pedir_(URL_SERVIDOR + '?' + q, { method: 'GET' }, ms);
}

function textoSinServidor() {
  return 'El servicio todavía no está conectado (falta pegar la dirección en config.js).';
}

// Copia texto al portapapeles; si el navegador no deja, selecciona el campo.
function copiarTexto(texto, campo) {
  function respaldo() { if (campo) { campo.focus(); campo.select(); try { document.execCommand('copy'); } catch (e) { /* nada */ } } }
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(texto).catch(respaldo);
  respaldo(); return Promise.resolve();
}

function descargarArchivo(nombre, tipo, contenido) {
  var blob = new Blob([contenido], { type: tipo });
  var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre;
  document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
