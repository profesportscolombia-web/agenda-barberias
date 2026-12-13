// App instalable (PWA) de «Filo»: se carga en barbero.html y clientes.html (después de comun.js).
// Hace cuatro cosas: (1) registra sw.js, (2) recuerda el código de la barbería, (3) muestra «Instalar app»
// y (4) avisa cuando no hay internet. No lleva datos ni claves.
(function () {
  var APP = /clientes\.html/.test(location.pathname) ? 'clientes' : 'barbero';
  var DEMO = (typeof esDemo === 'function') && esDemo(location.search);     // barbero.html?demo=1: ni «Instalar app» ni código recordado

  /* ---- 0. iPhone/iPad: sin manifest, Safari guarda en la pantalla de inicio la dirección EXACTA (con ?b= y &p=).
     Con manifest usaría su start_url fijo y la app de inicio (que no comparte datos con Safari) pediría el código.
     En Android el manifest se queda: Chrome exige start_url para instalar (web.dev, «install criteria») y la app
     instalada comparte datos con Chrome, así que recuerda la barbería (paso 2). ---- */
  if (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    var lm = document.querySelector('link[rel="manifest"]');
    if (lm && lm.parentNode) lm.parentNode.removeChild(lm);
  }

  /* ---- 1. Para que abra rápido y sin conexión ---- */
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () { /* sin SW: la página funciona igual */ }); });
  }

  /* ---- 2. Recordar el código de la barbería ----
     La app instalada abre la dirección desde la que se instaló (los manifest NO fijan start_url ni id: por norma, sin
     start_url se usa la dirección de la página, con su ?b=). El código recordado queda como respaldo. */
  var idGuardado = (typeof codigoRecordado === 'function') ? codigoRecordado(location.search, APP) : '';
  if (idGuardado && !idDeBarberia(location.search)) {
    try { history.replaceState(null, '', location.pathname + '?b=' + idGuardado); } catch (e) { /* nada */ }
  }

  // Si no hay código por ningún lado, la página llama a esta función para pedirlo.
  window.pedirCodigoBarberia = function () {
    var cargando = document.getElementById('cargando'); if (cargando) cargando.classList.add('oculto');
    var main = document.querySelector('main'); if (!main) return;
    var caja = document.createElement('div'); caja.className = 'caja'; caja.id = 'cajaCodigo';
    var h = document.createElement('h2');
    h.textContent = APP === 'clientes' ? 'Abre el enlace que te envió tu barbería' : 'Abre el enlace de tu agenda';
    var p = document.createElement('p'); p.className = 'nota'; p.style.marginTop = '0';
    p.textContent = APP === 'clientes'
      ? 'Esta app necesita el enlace que te mandó tu barbería por WhatsApp. Tócalo una vez y quedará guardado. Si no lo encuentras, pídeselo a tu barbería.'
      : 'Esta app necesita el enlace de tu agenda que te dio el proveedor. Ábrelo una vez y quedará guardado en este aparato.';
    var pq = document.createElement('p'); pq.className = 'nota';
    pq.textContent = 'Si lo que tienes es un código de 6 letras y números (está en el enlace, después de «b=»), escríbelo aquí:';
    var lb = document.createElement('label'); lb.setAttribute('for', 'codigoNuevo'); lb.textContent = 'Código de la barbería';
    var inp = document.createElement('input'); inp.id = 'codigoNuevo'; inp.maxLength = 6; inp.autocomplete = 'off'; inp.setAttribute('autocapitalize', 'none'); inp.placeholder = 'Ejemplo: b7k2q9';
    var er = document.createElement('div'); er.className = 'error'; er.setAttribute('role', 'alert');
    var bt = document.createElement('button'); bt.className = 'principal ancho'; bt.type = 'button'; bt.textContent = 'Continuar';
    function seguir() {
      var c = inp.value.trim().toLowerCase();
      if (!/^[a-z0-9]{6}$/.test(c)) { er.textContent = 'El código tiene 6 letras y números. Revísalo.'; return; }
      location.href = location.pathname + '?b=' + c;     // codigoRecordado lo guarda al abrir
    }
    bt.addEventListener('click', seguir);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') seguir(); });
    [h, p, pq, lb, inp, er, bt].forEach(function (x) { caja.appendChild(x); });
    main.insertBefore(caja, main.firstChild);
  };

  /* ---- 3. Botón «Instalar app» ---- */
  var enApp = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var eventoInstalar = null, barra = null;
  function sesionOculta() { try { return sessionStorage.getItem('filo.ocultarInstalar') === '1'; } catch (e) { return false; } }

  function crearBarra() {
    if (barra || enApp || DEMO || sesionOculta()) return barra;      // en la demostración no se ofrece instalar
    barra = document.createElement('div'); barra.id = 'barraInstalar';
    var fila = document.createElement('div'); fila.className = 'fila-instalar';
    var b = document.createElement('button'); b.type = 'button'; b.className = 'principal'; b.id = 'btnInstalar'; b.textContent = 'Instalar app';
    var x = document.createElement('button'); x.type = 'button'; x.id = 'btnOcultarInstalar'; x.textContent = 'Ahora no'; x.setAttribute('aria-label', 'Ocultar el aviso de instalar');
    var ayuda = document.createElement('p'); ayuda.className = 'nota oculto'; ayuda.id = 'ayudaInstalar'; ayuda.style.margin = '8px 0 0';
    ayuda.textContent = 'En iPhone: abre en Safari el enlace que te mandó tu barbería, toca el botón Compartir (el cuadro con una flecha hacia arriba) y luego «Agregar a pantalla de inicio». Hazlo desde ese enlace, no desde la página principal; así la app abre siempre tu barbería.';
    b.addEventListener('click', function () {
      if (eventoInstalar) {
        eventoInstalar.prompt();
        eventoInstalar.userChoice.then(function () { eventoInstalar = null; ocultarBarra(false); }, function () { /* nada */ });
      } else { ayuda.classList.toggle('oculto'); }
    });
    x.addEventListener('click', function () { ocultarBarra(true); });
    fila.appendChild(b); fila.appendChild(x); barra.appendChild(fila); barra.appendChild(ayuda);
    var cabecera = document.querySelector('header');
    if (cabecera && cabecera.parentNode) cabecera.parentNode.insertBefore(barra, cabecera.nextSibling); else document.body.insertBefore(barra, document.body.firstChild);
    return barra;
  }
  function ocultarBarra(recordar) {
    if (barra && barra.parentNode) barra.parentNode.removeChild(barra);
    barra = null;
    if (recordar) { try { sessionStorage.setItem('filo.ocultarInstalar', '1'); } catch (e) { /* nada */ } }
  }
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); eventoInstalar = e; crearBarra(); });
  window.addEventListener('appinstalled', function () { eventoInstalar = null; ocultarBarra(false); });
  if (esIOS && !enApp) document.addEventListener('DOMContentLoaded', crearBarra);

  /* ---- 4. Aviso de «sin conexión» ---- */
  var aviso = null;
  function revisarConexion() {
    var sin = navigator.onLine === false;
    if (sin && !aviso) {
      aviso = document.createElement('div'); aviso.id = 'avisoSinConexion'; aviso.className = 'aviso'; aviso.setAttribute('role', 'status');
      aviso.textContent = 'Sin conexión: tus citas se verán cuando vuelva el internet.';
      document.body.insertBefore(aviso, document.body.firstChild);
    } else if (!sin && aviso) { aviso.parentNode.removeChild(aviso); aviso = null; }
  }
  window.addEventListener('online', revisarConexion); window.addEventListener('offline', revisarConexion);
  document.addEventListener('DOMContentLoaded', revisarConexion);
})();
