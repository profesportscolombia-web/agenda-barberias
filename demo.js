// Modo demostración de la agenda del barbero: barbero.html?demo=1 (también sirve con ?b=...&demo=1).
// Se carga en barbero.html después de comun.js y api.js. Si la dirección NO trae demo=1, no hace nada.
// Con demo=1 reemplaza llamarServidor y consultarServidor por un «servidor falso» que vive solo en la memoria de esta página:
//  - Nunca llama a internet ni a Google. Nada se guarda: al recargar vuelve a los datos de muestra.
//  - Todos los datos son inventados (barbería, barberos, clientes y celulares).
// Las respuestas tienen la misma forma que las del servidor real (apps-script/Codigo.gs).

var DEMO_NOMBRE = 'Barbería Demo Filo';
var DEMO_DIAS_PRUEBA = 21;
var DEMO_AVISO = 'En la demostración no hay clave, correo ni código de recuperación: se activan cuando creas tu barbería.';

function demoCopiar(x) { return JSON.parse(JSON.stringify(x)); }

// Citas de muestra: [día (0 a 3 entre los próximos días que la barbería abre), barbero, inicio, duración, servicio, nombre, la reservó el cliente]
var DEMO_CITAS = [
  [0, 1, '14:00', 30, 'Corte', 'Mateo (demo)', false],
  [0, 2, '15:00', 30, 'Barba', 'Santiago (demo)', true],
  [0, 1, '16:30', 60, 'Corte + barba', 'Samuel (demo)', false],
  [1, 1, '09:00', 60, 'Corte + barba', 'Nicolás (demo)', true],
  [1, 2, '10:00', 30, 'Corte', 'Tomás (demo)', false],
  [1, 1, '14:00', 30, 'Cejas', 'Felipe (demo)', false],
  [1, 2, '16:00', 30, 'Barba', 'Julio (demo)', true],
  [2, 1, '08:30', 30, 'Corte', 'Daniel (demo)', false],
  [2, 2, '11:00', 60, 'Corte + barba', 'Sebastián (demo)', false],
  [2, 1, '17:00', 30, 'Barba', 'Lucas (demo)', true],
  [3, 2, '09:30', 30, 'Corte', 'Martín (demo)', false],
  [3, 1, '15:00', 60, 'Corte + barba', 'David (demo)', false]
];

// hoy = fecha de hoy en texto (AAAA-MM-DD). Devuelve el servidor falso: { responder(cuerpo) }.
function crearServidorDemo(hoy) {
  var dia = { a: '08:00', z: '20:00', da: '12:00', dz: '13:00' };
  var venceTodos = sumaDiasISO(hoy, DEMO_DIAS_PRUEBA);
  var cfg = limpiarConfig({
    nombre: DEMO_NOMBRE, logo: '', principal: '#9be15d', acento: '#ffd24d', fondo: '#1b1f1d', whatsapp: '', recordarDefecto: 15,
    horario: [null, dia, dia, dia, dia, dia, dia],      // lunes a sábado de 8:00 a. m. a 8:00 p. m., descanso de 12:00 a 1:00 p. m.; domingo cerrado
    // (la agenda de Filo trabaja en franjas de 30 minutos: por eso las duraciones son de 30 o 60 minutos)
    servicios: [
      { nombre: 'Corte', duracion: 30, precio: 15000 }, { nombre: 'Barba', duracion: 30, precio: 10000 },
      { nombre: 'Corte + barba', duracion: 60, precio: 22000 }, { nombre: 'Cejas', duracion: 30, precio: 5000 }
    ],
    barberos: [{ id: 1, nombre: 'Andrés', activo: true, horario: null, servicios: null }, { id: 2, nombre: 'Camilo', activo: true, horario: null, servicios: null }]
  });
  var venceDe = { 1: venceTodos, 2: venceTodos };
  var citas = [], bloqueos = [], contador = 0;

  // Los próximos 4 días en que la barbería abre (empezando por hoy si abre).
  var fechas = [];
  for (var k = 0; fechas.length < 4 && k < 14; k++) { var f = sumaDiasISO(hoy, k); if (horarioDia(cfg.horario, f)) fechas.push(f); }
  DEMO_CITAS.forEach(function (x, i) {
    contador++;
    citas.push({
      id: 'demo' + contador, nombre: x[5], fecha: fechas[x[0]], inicio: x[2], duracion: x[3], servicio: x[4],
      telefono: '30000000' + (i < 9 ? '0' : '') + (i + 1),       // 300 000 0001, 300 000 0002...
      origen: x[6] ? 'cliente' : 'barbero', barbero: x[1], recordar: 0, recordarCliente: 0, creada: hoy + 'T08:00:00'
    });
  });

  function ok(extra) { var r = { ok: true }; Object.keys(extra || {}).forEach(function (k) { r[k] = extra[k]; }); return r; }
  function error(t) { return { ok: false, error: t }; }
  function conEstados() {
    var c = demoCopiar(cfg);
    c.barberos = c.barberos.map(function (b) { b.vence = venceDe[b.id] || venceTodos; b.estado = 'prueba'; return b; });
    return c;
  }
  function plan() { return { enPrueba: true, finPrueba: venceTodos, diasPrueba: DEMO_DIAS_PRUEBA, precioMes: 12450, precioSemestre: 64900, precioAnio: 119900 }; }
  function primerActivo() { var l = barberosActivos(cfg.barberos); return l.length ? l[0].id : cfg.barberos[0].id; }
  function horarioDeCita(c) { return horarioDeBarbero(cfg, buscarBarberoPorId(cfg.barberos, c.barbero)); }
  function avisoBloqueo(resp, c) {
    var di = horarioDia(horarioDeCita(c), c.fecha);
    if (cruzaBloqueo(intervalosBloqueo(bloqueos, c.fecha, di, c.barbero), aMin(c.inicio), c.duracion)) {
      resp.enBloqueo = true; resp.aviso = 'Ojo: esa cita quedó dentro de un horario que habías bloqueado. Se guardó de todos modos.';
    }
    return resp;
  }
  function armarCita(d, base) {
    base = base || {};
    var tel = d.telefono == null ? '' : String(d.telefono).trim();
    return {
      id: base.id || '', nombre: String(d.nombre == null ? '' : d.nombre).trim().slice(0, 60), fecha: String(d.fecha || ''), inicio: String(d.inicio || ''),
      duracion: Number(d.duracion), servicio: String(d.servicio == null ? '' : d.servicio).slice(0, 30), telefono: tel === '' ? '' : (limpiarTelefono(tel) || tel),
      origen: base.origen || 'barbero', barbero: Number(d.barbero) || base.barbero || primerActivo(),
      recordar: RECORDATORIOS.indexOf(Number(d.recordar)) >= 0 ? Number(d.recordar) : 0, recordarCliente: base.recordarCliente || 0, creada: base.creada || (hoy + 'T08:00:00')
    };
  }
  function validar(c, omitir) {
    var bar = buscarBarberoPorId(cfg.barberos, c.barbero);
    if (!bar) return 'El barbero no es válido.';
    var op = { servicios: cfg.servicios, barberos: cfg.barberos, horario: horarioDeBarbero(cfg, bar) };
    if (omitir) { op.omitirHorario = !!omitir.horario; op.omitirServicio = !!omitir.servicio; }
    return validarCita(c, citas, hoy, op);
  }

  function responder(p) {
    p = p || {};
    var a = String(p.accion || '');
    if (a === 'ping') return ok({ version: 'demo' });
    if (a === 'config_publica') {
      return ok({ config: { nombre: cfg.nombre, logo: cfg.logo, principal: cfg.principal, acento: cfg.acento, fondo: cfg.fondo, whatsapp: cfg.whatsapp, horario: cfg.horario, servicios: cfg.servicios,
        barberos: cfg.barberos.map(function (x) { return { id: x.id, nombre: x.nombre, horario: x.horario, servicios: x.servicios }; }) } });
    }
    if (a === 'config_leer') return ok({ config: conEstados(), plan: plan(), correo: '', conRecuperacion: false });
    if (a === 'listar') return ok({ citas: citas.slice().sort(function (x, y) { return (x.fecha + x.inicio) < (y.fecha + y.inicio) ? -1 : 1; }) });
    if (a === 'crear') {
      contador++;
      var c = armarCita(p.cita || {}, { id: 'demo' + contador });
      var e = validar(c); if (e) { contador--; return error(e); }
      citas.push(c);
      return avisoBloqueo(ok({ id: c.id }), c);
    }
    if (a === 'editar') {
      var datos = p.cita || {}, vieja = null;
      citas.forEach(function (x) { if (x.id === String(datos.id || '')) vieja = x; });
      if (!vieja) return error('No se encontró la cita (quizás ya se borró). Actualiza la agenda.');
      var n = armarCita(datos, vieja); n.id = vieja.id; if (!datos.barbero) n.barbero = vieja.barbero;
      var igualSitio = vieja.barbero === n.barbero && vieja.fecha === n.fecha && vieja.inicio === n.inicio && vieja.duracion === n.duracion;
      var e2 = validar(n, { horario: igualSitio, servicio: vieja.servicio === n.servicio }); if (e2) return error(e2);
      citas[citas.indexOf(vieja)] = n;
      return avisoBloqueo(ok({ id: n.id }), n);
    }
    if (a === 'borrar') {
      for (var i = 0; i < citas.length; i++) if (citas[i].id === String(p.id || '')) { citas.splice(i, 1); return ok(); }
      return error('No se encontró la cita (quizás ya se borró). Actualiza la agenda.');
    }
    if (a === 'importar') {
      var lista = Array.isArray(p.citas) ? p.citas.slice(0, 200) : [], buenas = 0, rechazadas = [];
      lista.forEach(function (x, j) {
        contador++;
        var c2 = armarCita(x || {}, { id: 'demo' + contador }), e3 = validar(c2);
        if (e3) { contador--; rechazadas.push({ numero: j + 1, error: e3 }); return; }
        citas.push(c2); buenas++;
      });
      return ok({ importadas: buenas, rechazadas: rechazadas });
    }
    if (a === 'bloqueos_listar') {
      var vigentes = bloqueos.filter(function (x) { return x.tipo === 'semanal' || x.fecha >= hoy; });
      vigentes.sort(function (x, y) {
        var kx = (x.tipo === 'semanal' ? '9999-99-99' : x.fecha) + (x.inicio || '00:00'), ky = (y.tipo === 'semanal' ? '9999-99-99' : y.fecha) + (y.inicio || '00:00');
        return kx < ky ? -1 : kx > ky ? 1 : 0;
      });
      return ok({ bloqueos: demoCopiar(vigentes) });
    }
    if (a === 'bloqueo_crear') {
      var d = p.bloqueo || {};
      var eb = validarBloqueo(d, hoy, limitesTodos(cfg)); if (eb) return error(eb);
      var bar = Number(d.barbero) || 0;
      if (bar && !buscarBarberoPorId(cfg.barberos, bar)) return error('Ese barbero no existe.');
      contador++;
      var bq = { id: 'bdemo' + contador, tipo: d.tipo, fecha: d.tipo === 'semanal' ? '' : String(d.fecha), dias: d.tipo === 'semanal' ? d.dias.map(Number).sort() : [],
        inicio: String(d.inicio || ''), fin: String(d.fin || ''), motivo: String(d.motivo == null ? '' : d.motivo).slice(0, 40), barbero: bar };
      if (bq.tipo === 'dia') { bq.inicio = ''; bq.fin = ''; }
      bloqueos.push(bq);
      var afectadas = citas.filter(function (c3) {
        return c3.fecha >= hoy && cruzaBloqueo(intervalosBloqueo([bq], c3.fecha, horarioDia(horarioDeCita(c3), c3.fecha), c3.barbero), aMin(c3.inicio), c3.duracion);
      }).length;
      return ok({ id: bq.id, bloqueo: demoCopiar(bq), citasAfectadas: afectadas });
    }
    if (a === 'bloqueo_borrar') {
      for (var m = 0; m < bloqueos.length; m++) if (bloqueos[m].id === String(p.id || '')) { bloqueos.splice(m, 1); return ok(); }
      return error('No se encontró el bloqueo (quizás ya se quitó). Actualiza la agenda.');
    }
    if (a === 'config_guardar') {
      var q = p.config || {};
      if (typeof q.nombre !== 'string' || !q.nombre.trim()) return error('Escribe el nombre de la barbería.');
      var e4 = validarHorario(q.horario) || validarServicios(q.servicios) || validarBarberos(q.barberos);
      if (e4) return error(e4);
      var antes = {}; cfg.barberos.forEach(function (x) { antes[x.id] = true; });
      var nuevo = limpiarConfig(q);
      var nuevos = nuevo.barberos.filter(function (x) { return !antes[x.id]; });
      nuevos.forEach(function (x) { venceDe[x.id] = venceTodos; });
      cfg = nuevo;
      var fuera = citas.filter(function (c4) { return c4.fecha >= hoy && citaFueraDeHorario(c4, horarioDeCita(c4)); }).length;
      return ok({ config: conEstados(), citasFuera: fuera, plan: plan(), barberosNuevos: nuevos.map(function (x) { return { id: x.id, nombre: x.nombre, estado: 'prueba' }; }) });
    }
    if (a === 'cambiar_clave' || a === 'correo_guardar' || a === 'recuperacion_crear' || a === 'recuperacion_opciones' || a === 'recuperar_correo_enviar' || a === 'recuperar_clave') return error(DEMO_AVISO);
    return error('Acción desconocida.');
  }
  return { responder: responder, hoy: hoy };
}

// Pantalla: franja de aviso arriba y se esconde lo que no tiene sentido en la demostración (clave, correo, enlace a clientes).
function prepararPantallaDemo(doc) {
  var franja = doc.createElement('div'); franja.id = 'franjaDemo'; franja.setAttribute('role', 'status');
  var t = doc.createElement('span'); t.textContent = 'Estás viendo una demostración. Lo que cambies no se guarda.';
  var a = doc.createElement('a'); a.id = 'crearDesdeDemo'; a.href = 'registro.html'; a.textContent = 'Crear mi barbería gratis (21 días)';
  franja.appendChild(t); franja.appendChild(a);
  doc.body.insertBefore(franja, doc.body.firstChild);
  var css = doc.createElement('style');
  css.textContent = '#franjaDemo{position:sticky;top:0;z-index:50;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;justify-content:center;padding:8px 12px;background:#ffd24d;color:#111;font-size:.95rem;text-align:center}' +
    '#franjaDemo a{background:#111;color:#fff;text-decoration:none;padding:7px 14px;border-radius:8px;font-weight:700}' +
    'body.demo .estadoPago button{display:none}';
  doc.head.appendChild(css);
  if (doc.body.classList) doc.body.classList.add('demo');
  function caja(id) { var el = doc.getElementById(id); while (el && !(el.classList && el.classList.contains('caja'))) el = el.parentNode; return el; }
  var cCorreo = caja('cCorreo'), cClave = caja('claveNueva'), cEnlace = caja('enlaceClientes');
  if (cCorreo) cCorreo.classList.add('oculto');
  if (cEnlace) cEnlace.classList.add('oculto');
  if (cClave) {
    var s = doc.getElementById('salir'); if (s) s.classList.add('oculto');
    var cuerpo = []; for (var i = 0; i < cClave.children.length; i++) cuerpo.push(cClave.children[i]);
    cuerpo.forEach(function (x) { x.classList.add('oculto'); });
    var h = doc.createElement('h2'); h.textContent = 'Clave, correo y enlace para clientes';
    var p = doc.createElement('p'); p.className = 'nota'; p.id = 'avisoDemoClave'; p.textContent = DEMO_AVISO + ' Tampoco hay enlace para tus clientes: lo recibes al crearla.';
    cClave.insertBefore(p, cClave.firstChild); cClave.insertBefore(h, p);
  }
}

(function () {
  var G = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (typeof location === 'undefined' || !esDemo(location.search)) return;
  G.FILO_DEMO = true;
  var servidor = crearServidorDemo(hoyISO(new Date()));
  function falso(cuerpo) { return Promise.resolve().then(function () { return demoCopiar(servidor.responder(cuerpo)); }); }
  G.llamarServidor = falso;
  G.consultarServidor = falso;
  if (typeof document !== 'undefined' && document.body) prepararPantallaDemo(document);
})();
