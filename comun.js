// ===== LÓGICA COMPARTIDA (barbero, clientes y admin). Funciones puras: se prueban con node. =====
// Este archivo NO lleva datos ni claves. La dirección del servidor está en config.js.
var INICIO = 8 * 60;     // 8:00 a. m. en minutos desde medianoche
var FIN = 20 * 60;       // 8:00 p. m.
var PASO = 30;
var DURACIONES = [30, 60, 90];
var SERVICIOS = ['Corte', 'Barba', 'Uñas'];
var RECORDATORIOS = [30, 15, 10, 5];
var MAX_DIAS_CLIENTE = 60;
var MAX_LOGO = 45000;      // caracteres del logo (límite de una celda de Sheets: 50.000)
var LADO_LOGO = 160;       // píxeles del lado más largo
var DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

var MIN_GLOBAL = 5 * 60;   // lo más temprano que una barbería puede abrir (5:00 a. m.)
var MAX_GLOBAL = 23 * 60;  // lo más tarde que puede cerrar (11:00 p. m.)
var MAX_SERVICIOS = 12;
var DURACIONES_SERVICIO = [0, 30, 60, 90];   // 0 = «el cliente elige la duración»
var PRECIO_MAX = 9999999;
var MAX_BARBEROS = 10;     // barberos por barbería

function dos(n) { return (n < 10 ? '0' : '') + n; }
function aMin(hhmm) { var p = String(hhmm).split(':'); return parseInt(p[0], 10) * 60 + parseInt(p[1], 10); }
function aHHMM(min) { return dos(Math.floor(min / 60)) + ':' + dos(min % 60); }
function hora12(min) {
  var h = Math.floor(min / 60), m = min % 60, suf = h >= 12 ? 'p. m.' : 'a. m.';
  var h12 = h % 12; if (h12 === 0) h12 = 12;
  return h12 + ':' + dos(m) + ' ' + suf;
}
function textoDuracion(d) { return d === 30 ? '30 minutos' : d === 60 ? '1 hora' : d === 90 ? '1 hora 30 minutos' : d + ' minutos'; }
function seCruzan(iniA, durA, iniB, durB) { return iniA < iniB + durB && iniB < iniA + durA; }
function hoyISO(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' + dos(d.getDate());
}
function fechaValida(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  var p = iso.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
}
function sumaDiasISO(iso, n) {
  var p = iso.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return d.getUTCFullYear() + '-' + dos(d.getUTCMonth() + 1) + '-' + dos(d.getUTCDate());
}
function fechaTexto(iso) {
  var p = iso.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return DIAS_SEMANA[d.getUTCDay()] + ' ' + p[2] + ' de ' + MESES[p[1] - 1] + ' de ' + p[0];
}
// Teléfono: solo dígitos (7 a 15). Devuelve '' si no sirve.
function limpiarTelefono(t) {
  var d = String(t == null ? '' : t).replace(/[^\d]/g, '');
  return (d.length >= 7 && d.length <= 15) ? d : '';
}
// WhatsApp: si son 10 dígitos (celular colombiano) se le antepone 57.
function normalizarWhatsapp(n) {
  var d = String(n == null ? '' : n).replace(/[^\d]/g, '');
  if (d.length === 10 && d.charAt(0) === '3') d = '57' + d;
  return (d.length >= 8 && d.length <= 15) ? d : '';
}
function enlaceWhatsapp(numero, texto) {
  var n = normalizarWhatsapp(numero);
  if (!n) return '';
  return 'https://wa.me/' + n + '?text=' + encodeURIComponent(texto || '');
}

// Horas de inicio libres para una fecha y duración.
// di = horario de ese día (resultado de horarioDia): sin él se usa el de siempre (8:00 a. m. a 8:00 p. m.); null = ese día no se atiende.
function horasLibres(citas, fecha, dur, excluirId, ahora, conservar, di) {
  var res = [];
  if (di === null) return res;
  var a = di ? di.a : INICIO, z = di ? di.z : FIN;
  for (var ini = a; ini + dur <= z; ini += PASO) {
    if (di && di.da != null && seCruzan(ini, dur, di.da, di.dz - di.da)) continue;
    if (ahora && fecha === ahora.fecha && ini < ahora.min && !(conservar != null && conservar === ini)) continue;
    var libre = true;
    for (var i = 0; i < citas.length; i++) {
      var c = citas[i];
      if (c.fecha !== fecha || (excluirId && c.id === excluirId)) continue;
      if (seCruzan(ini, dur, aMin(c.inicio), c.duracion)) { libre = false; break; }
    }
    if (libre) res.push(ini);
  }
  return res;
}

// Valida una cita completa. Devuelve texto de error o '' si está bien.
function validarCita(c, citas, hoy, op) {
  op = op || {};
  var nombre = c.nombre == null ? '' : String(c.nombre);
  if (!nombre.trim()) return 'Escribe el nombre del cliente.';
  if (nombre.length > 60) return 'El nombre es muy largo (máximo 60 letras).';
  if (!fechaValida(c.fecha)) return 'La fecha no es válida.';
  if (c.fecha < hoy) return 'No se pueden crear citas en fechas pasadas.';
  // op.barberos: la lista de barberos de la barbería (si no viene, hay uno solo). Los cruces se miran por barbero.
  var barbs = op.barberos || barberosPorDefecto();
  var bar = buscarBarberoPorId(barbs, c.barbero) || barbs[0];
  if (op.maxDias && c.fecha > sumaDiasISO(hoy, op.maxDias)) return 'Solo se puede reservar hasta ' + op.maxDias + ' días adelante.';
  if (DURACIONES.indexOf(c.duracion) < 0) return 'La duración no es válida.';
  // op.servicios y op.horario: los de la barbería (si no vienen, los de siempre). op.omitirServicio / op.omitirHorario: para editar citas viejas sin cambiar ese dato.
  if (!op.omitirServicio) {
    var sv = buscarServicio(op.servicios || serviciosPorDefecto(), c.servicio);
    if (!sv) return 'El servicio no es válido.';
    if (op.duracionFija && sv.duracion > 0 && c.duracion !== sv.duracion) return 'La duración de ese servicio es de ' + sv.duracion + ' minutos.';
    if (!barberoHaceServicio(bar, c.servicio)) return bar.nombre + ' no hace ese servicio.';
  } else if (!c.servicio) return 'El servicio no es válido.';
  if (typeof c.inicio !== 'string' || !/^\d{2}:\d{2}$/.test(c.inicio)) return 'La hora no es válida.';
  var ini = aMin(c.inicio);
  if (ini % PASO !== 0 || ini < 0) return 'La hora de inicio debe ser cada 30 minutos.';
  if (ini + c.duracion > 24 * 60) return 'La hora no es válida.';
  if (!op.omitirHorario) {
    var di = horarioDia(op.horario || horarioPorDefecto(), c.fecha);
    if (!di) return 'Ese día la barbería no atiende.';
    if (ini < di.a) return 'La hora de inicio debe ser desde las ' + hora12(di.a) + '.';
    if (ini + c.duracion > di.z) return 'La cita debe terminar a más tardar a las ' + hora12(di.z) + '.';
    if (di.da != null && seCruzan(ini, c.duracion, di.da, di.dz - di.da)) return 'Esa hora cae en el descanso de la barbería.';
  }
  if (op.ahora && c.fecha === op.ahora.fecha && ini < op.ahora.min) return 'Esa hora ya pasó. Elige una hora más tarde.';
  var tel = c.telefono == null ? '' : String(c.telefono).trim();
  if (tel === '' && op.exigirTelefono) return 'Escribe tu número de celular.';
  if (tel !== '' && !limpiarTelefono(tel)) return 'El celular debe tener entre 7 y 15 números.';
  if (c.recordar != null && c.recordar !== 0 && RECORDATORIOS.indexOf(c.recordar) < 0) return 'El recordatorio no es válido.';
  for (var i = 0; i < citas.length; i++) {
    var o = citas[i];
    if (o.id !== c.id && o.fecha === c.fecha && barberoDeCita(o, barbs) === bar.id && seCruzan(ini, c.duracion, aMin(o.inicio), o.duracion))
      return 'Esa hora se cruza con otra cita.';
  }
  return '';
}

function celdaCSV(v) {
  v = String(v);
  if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;   // evita fórmulas raras al abrir en Excel
  return '"' + v.replace(/"/g, '""') + '"';
}
function aCSV(citas, barberos) {
  var conBarbero = Array.isArray(barberos) && barberos.length > 1;
  var orden = citas.slice().sort(function (a, b) { return (a.fecha + a.inicio) < (b.fecha + b.inicio) ? -1 : 1; });
  var filas = ['Fecha,Hora de inicio,Hora de fin,Duración (minutos),Cliente,Celular,Servicio,Origen' + (conBarbero ? ',Barbero' : '')];
  orden.forEach(function (c) {
    var i = aMin(c.inicio);
    filas.push([c.fecha, hora12(i), hora12(i + c.duracion), c.duracion, c.nombre, c.telefono || '', c.servicio,
      c.origen === 'cliente' ? 'Reservada por el cliente' : 'Barbero'].concat(conBarbero ? [nombreBarbero(barberos, barberoDeCita(c, barberos))] : []).map(celdaCSV).join(','));
  });
  return filas.join('\r\n');
}

// Limpia una lista de citas (copia JSON o respuesta del servidor). Devuelve {ok, citas, error}
// op.flexible = true: acepta cualquier servicio y hora (las citas viejas pueden quedar fuera del horario o con un servicio que ya no existe).
function limpiarCitas(lista, op) {
  var limpias = [];
  // Los cruces se miran por barbero: si no nos dan la lista de barberos, se arma una con los números que traen las citas.
  var barbs = op && op.barberos;
  if (!barbs) {
    var vistos = [];
    lista.forEach(function (c) { var n = Number(c && c.barbero) || 0; if (n && vistos.indexOf(n) < 0) vistos.push(n); });
    barbs = vistos.length ? vistos.map(function (n) { return { id: n, nombre: 'Barbero ' + n, activo: true, horario: null, servicios: null }; }) : barberosPorDefecto();
  }
  var opVal = (op && op.flexible) ? { omitirServicio: true, omitirHorario: true, barberos: barbs } : { barberos: barbs };
  for (var i = 0; i < lista.length; i++) {
    var c = lista[i];
    if (!c || typeof c.nombre !== 'string' || typeof c.fecha !== 'string' || typeof c.inicio !== 'string')
      return { ok: false, error: 'La cita número ' + (i + 1) + ' está dañada.' };
    var rec = Number(c.recordar) || 0;
    var n = {
      id: String(c.id || ('r' + i + Date.now())), nombre: c.nombre.trim().slice(0, 60), fecha: c.fecha, inicio: c.inicio,
      duracion: Number(c.duracion), servicio: typeof c.servicio === 'string' ? c.servicio.slice(0, 30) : c.servicio,
      telefono: c.telefono ? String(c.telefono).slice(0, 20) : '',
      origen: c.origen === 'cliente' ? 'cliente' : 'barbero',
      barbero: Number(c.barbero) || 0,
      recordar: RECORDATORIOS.indexOf(rec) >= 0 ? rec : 0,
      recordarCliente: RECORDATORIOS.indexOf(Number(c.recordarCliente)) >= 0 ? Number(c.recordarCliente) : 0
    };
    var err = validarCita(n, limpias, '0000-00-00', opVal);
    if (err) return { ok: false, error: 'La cita número ' + (i + 1) + ': ' + err };
    limpias.push(n);
  }
  return { ok: true, citas: limpias };
}
// Revisa una copia JSON; devuelve {ok, citas, error}
function leerCopia(texto, op) {
  var d;
  try { d = JSON.parse(texto); } catch (e) { return { ok: false, error: 'El archivo no es una copia válida.' }; }
  if (!d || d.app !== 'agenda-barberia' || !Array.isArray(d.citas)) return { ok: false, error: 'Este archivo no es una copia de esta agenda.' };
  return limpiarCitas(d.citas, op);
}

/* ---------- Recordatorios ---------- */
function citasPorAvisar(citas, ahora, defecto, avisadas) {
  var res = [];
  for (var i = 0; i < citas.length; i++) {
    var c = citas[i];
    if (c.fecha !== ahora.fecha) continue;
    var N = c.recordar || defecto;
    if (!N) continue;
    var falta = aMin(c.inicio) - ahora.min;
    var clave = c.id + '|' + c.fecha + '|' + c.inicio + '|' + N;
    if (falta <= N && falta > 0 && !(avisadas && avisadas[clave])) res.push({ cita: c, minutos: N, clave: clave });
  }
  return res;
}

/* ---------- Calendario (.ics) ---------- */
// Hora de Colombia (UTC-5 fijo, sin horario de verano) a UTC.
function bogotaAUTC(fecha, minutos) {
  var p = fecha.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2], 0, minutos + 5 * 60, 0));
}
function fmtUTC(d) {
  return d.getUTCFullYear() + dos(d.getUTCMonth() + 1) + dos(d.getUTCDate()) + 'T' + dos(d.getUTCHours()) + dos(d.getUTCMinutes()) + dos(d.getUTCSeconds()) + 'Z';
}
function escICS(t) { return String(t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function bytesCar(code) { return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4; }
// Líneas de máximo 75 bytes; la continuación empieza con un espacio (norma RFC 5545).
function plegarICS(linea) {
  var partes = [], actual = '', bytes = 0, limite = 75;
  for (var ch of linea) {
    var b = bytesCar(ch.codePointAt(0));
    if (bytes + b > limite) { partes.push(actual); actual = ' '; bytes = 1; limite = 75; }
    actual += ch; bytes += b;
  }
  partes.push(actual);
  return partes.join('\r\n');
}
// c: {id, fecha, inicio, duracion, servicio}; minutosAntes: 30/15/10/5 (0 = sin alarma)
function icsCita(c, minutosAntes, op) {
  op = op || {};
  var ini = aMin(c.inicio);
  var inicio = bogotaAUTC(c.fecha, ini), fin = bogotaAUTC(c.fecha, ini + c.duracion);
  var resumen = op.resumen || c.servicio;
  var desc = op.descripcion || '';
  var L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Agenda Barberia//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:' + String(c.id).replace(/[^A-Za-z0-9_-]/g, '') + '-' + c.fecha.replace(/-/g, '') + c.inicio.replace(':', '') + '@agenda-barberia',
    'DTSTAMP:' + fmtUTC(op.ahora || new Date()),
    'DTSTART:' + fmtUTC(inicio),
    'DTEND:' + fmtUTC(fin),
    'SUMMARY:' + escICS(resumen),
    'DESCRIPTION:' + escICS(desc)];
  if (RECORDATORIOS.indexOf(minutosAntes) >= 0) {
    L.push('BEGIN:VALARM', 'TRIGGER:-PT' + minutosAntes + 'M', 'ACTION:DISPLAY', 'DESCRIPTION:' + escICS('En ' + minutosAntes + ' minutos: ' + resumen), 'END:VALARM');
  }
  L.push('END:VEVENT', 'END:VCALENDAR');
  return L.map(plegarICS).join('\r\n') + '\r\n';
}

/* ---------- Personalización (colores, logo, nombre) ---------- */
var COLORES_DEFECTO = { principal: '#9be15d', acento: '#ffd24d', fondo: '#1b1f1d' };
function hexValido(h) { return typeof h === 'string' && /^#[0-9a-fA-F]{6}$/.test(h); }
function hexARGB(h) { return [parseInt(h.substr(1, 2), 16), parseInt(h.substr(3, 2), 16), parseInt(h.substr(5, 2), 16)]; }
function rgbAHex(r) { return '#' + r.map(function (x) { x = Math.max(0, Math.min(255, Math.round(x))); return (x < 16 ? '0' : '') + x.toString(16); }).join(''); }
function luminancia(h) {
  var c = hexARGB(h).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function mezclar(a, b, t) {
  var x = hexARGB(a), y = hexARGB(b);
  return rgbAHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}
function hexConAlfa(h, a) { var x = hexARGB(h); return 'rgba(' + x[0] + ',' + x[1] + ',' + x[2] + ',' + a + ')'; }
function derivarTema(cfg) {
  var f = cfg.fondo, oscuro = luminancia(f) < 0.4;
  var texto = oscuro ? '#f2f2ee' : '#1a1a1a';
  return {
    '--fondo': f,
    '--panel': mezclar(f, oscuro ? '#ffffff' : '#000000', 0.07),
    '--cabecera': mezclar(f, oscuro ? '#000000' : '#ffffff', 0.35),
    '--borde': mezclar(f, texto, 0.22),
    '--texto': texto,
    '--suave': mezclar(f, texto, 0.65),
    '--principal': cfg.principal,
    '--acento': cfg.acento,
    '--sobrePrincipal': luminancia(cfg.principal) > 0.4 ? '#111111' : '#ffffff',
    '--coral': '#ff7a66'
  };
}
function configPorDefecto() {
  return { nombre: 'Mi Barbería', logo: '', principal: COLORES_DEFECTO.principal, acento: COLORES_DEFECTO.acento, fondo: COLORES_DEFECTO.fondo,
    whatsapp: '', recordarDefecto: 15, horario: horarioPorDefecto(), servicios: serviciosPorDefecto(), barberos: barberosPorDefecto() };
}
// Un logo sirve si es un data URL PNG/JPEG de máximo MAX_LOGO caracteres.
function logoValido(s) {
  return typeof s === 'string' && s.length <= MAX_LOGO && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+\/=]+$/.test(s);
}
// Deja solo valores válidos; lo que venga mal se reemplaza por el valor por defecto.
function limpiarConfig(o) {
  var d = configPorDefecto();
  if (!o || typeof o !== 'object') return d;
  if (typeof o.nombre === 'string' && o.nombre.trim()) d.nombre = o.nombre.trim().slice(0, 40);
  if (logoValido(o.logo)) d.logo = o.logo;
  ['principal', 'acento', 'fondo'].forEach(function (k) { if (hexValido(o[k])) d[k] = o[k].toLowerCase(); });
  if (typeof o.whatsapp === 'string' || typeof o.whatsapp === 'number') d.whatsapp = normalizarWhatsapp(o.whatsapp);
  if (RECORDATORIOS.indexOf(Number(o.recordarDefecto)) >= 0) d.recordarDefecto = Number(o.recordarDefecto);
  if (o.horario !== undefined && validarHorario(o.horario) === '') d.horario = limpiarHorario(o.horario);
  if (o.servicios !== undefined && validarServicios(o.servicios) === '') d.servicios = limpiarServicios(o.servicios);
  if (o.barberos !== undefined && validarBarberos(o.barberos) === '') d.barberos = limpiarBarberos(o.barberos);
  return d;
}

/* ---------- Horario y servicios de cada barbería ---------- */
// Horario: lista de 7 días (0 = domingo ... 6 = sábado). Cada día es null (no atiende) o {a, z, da, dz}: apertura, cierre y descanso (da a dz, '' si no hay).
function horarioPorDefecto() {
  var d = [];
  for (var i = 0; i < 7; i++) d.push({ a: aHHMM(INICIO), z: aHHMM(FIN), da: '', dz: '' });
  return d;
}
function horaSimple(s) {
  if (typeof s !== 'string' || !/^\d{2}:\d{2}$/.test(s)) return -1;
  var m = aMin(s);
  return (m % PASO === 0 && m >= MIN_GLOBAL && m <= MAX_GLOBAL) ? m : -1;
}
// Devuelve texto de error o '' si el horario está bien. El servidor vuelve a revisar todo.
function validarHorario(h) {
  if (!Array.isArray(h) || h.length !== 7) return 'El horario debe tener los 7 días de la semana.';
  var abiertos = 0;
  for (var i = 0; i < 7; i++) {
    var d = h[i], n = DIAS_SEMANA[i];
    if (d === null || d === undefined || d === false) continue;
    if (typeof d !== 'object') return 'El horario del ' + n + ' no es válido.';
    var a = horaSimple(String(d.a == null ? '' : d.a)), z = horaSimple(String(d.z == null ? '' : d.z));
    if (a < 0 || z < 0) return 'Las horas del ' + n + ' no son válidas: van cada 30 minutos, entre las 5:00 a. m. y las 11:00 p. m.';
    if (a >= z) return 'El ' + n + ' debe cerrar después de la hora de apertura.';
    var da = String(d.da == null ? '' : d.da), dz = String(d.dz == null ? '' : d.dz);
    if (da !== '' || dz !== '') {
      var x = horaSimple(da), y = horaSimple(dz);
      if (x < 0 || y < 0) return 'Las horas del descanso del ' + n + ' no son válidas.';
      if (x >= y) return 'El descanso del ' + n + ' debe terminar después de empezar.';
      if (x < a || y > z) return 'El descanso del ' + n + ' debe quedar dentro del horario de ese día.';
    }
    abiertos++;
  }
  return abiertos ? '' : 'La barbería debe atender al menos un día de la semana.';
}
function limpiarHorario(h) {
  if (validarHorario(h) !== '') return horarioPorDefecto();
  return h.map(function (d) {
    if (!d) return null;
    var con = d.da && d.dz;
    return { a: d.a, z: d.z, da: con ? d.da : '', dz: con ? d.dz : '' };
  });
}
// Horario de una fecha en minutos: null si ese día no se atiende; si no, {a, z, da, dz} (da y dz son null si no hay descanso).
function horarioDia(horario, fecha) {
  var d = (horario || horarioPorDefecto())[diaSemanaISO(fecha)];
  if (!d) return null;
  return { a: aMin(d.a), z: aMin(d.z), da: d.da ? aMin(d.da) : null, dz: d.dz ? aMin(d.dz) : null };
}
// Desde la apertura más temprana hasta el cierre más tarde de los días que se atiende.
function limitesHorario(horario) {
  var min = null, max = null;
  (horario || horarioPorDefecto()).forEach(function (d) {
    if (!d) return;
    var a = aMin(d.a), z = aMin(d.z);
    if (min === null || a < min) min = a;
    if (max === null || z > max) max = z;
  });
  return { min: min === null ? INICIO : min, max: max === null ? FIN : max };
}
// Límites de toda la barbería: el horario de la barbería y los horarios propios de sus barberos.
function limitesTodos(cfg) {
  var l = limitesHorario(cfg.horario);
  (cfg.barberos || []).forEach(function (x) {
    if (!x.horario) return;
    var m = limitesHorario(x.horario);
    if (m.min < l.min) l.min = m.min;
    if (m.max > l.max) l.max = m.max;
  });
  return l;
}
// ¿Una cita que ya existe quedó fuera del horario actual (día cerrado, fuera de horas o dentro del descanso)?
function citaFueraDeHorario(c, horario) {
  var di = horarioDia(horario, c.fecha);
  if (!di) return true;
  var ini = aMin(c.inicio);
  if (ini < di.a || ini + c.duracion > di.z) return true;
  return di.da != null && seCruzan(ini, c.duracion, di.da, di.dz - di.da);
}
function textoHorarioDia(d) {
  if (!d) return 'No atiende';
  return hora12(aMin(d.a)) + ' a ' + hora12(aMin(d.z)) + (d.da && d.dz ? ' (descanso ' + hora12(aMin(d.da)) + ' a ' + hora12(aMin(d.dz)) + ')' : '');
}
// Servicios: lista de {nombre, duracion (0 = el cliente elige; 30, 60 o 90), precio (0 = no se muestra)}.
function serviciosPorDefecto() { return SERVICIOS.map(function (n) { return { nombre: n, duracion: 0, precio: 0 }; }); }
function validarServicios(l) {
  if (!Array.isArray(l) || l.length < 1) return 'Debe haber al menos un servicio.';
  if (l.length > MAX_SERVICIOS) return 'Máximo ' + MAX_SERVICIOS + ' servicios.';
  var vistos = {};
  for (var i = 0; i < l.length; i++) {
    var s = l[i];
    if (!s || typeof s !== 'object') return 'El servicio ' + (i + 1) + ' no es válido.';
    var nombre = String(s.nombre == null ? '' : s.nombre).replace(/[\r\n\t]+/g, ' ').replace(/^[=+\-@\s]+/, '').trim().slice(0, 30);
    if (!nombre) return 'El servicio ' + (i + 1) + ' necesita un nombre.';
    if (vistos[nombre.toLowerCase()]) return 'El servicio «' + nombre + '» está repetido.';
    vistos[nombre.toLowerCase()] = true;
    var dur = Number(s.duracion == null || s.duracion === '' ? 0 : s.duracion);
    if (DURACIONES_SERVICIO.indexOf(dur) < 0) return 'La duración de «' + nombre + '» debe ser 30, 60 o 90 minutos.';
    if (s.precio !== undefined && s.precio !== null && String(s.precio).trim() !== '') {
      var ptxt = String(s.precio).replace(/[\s.$,]/g, '');
      if (!/^\d{1,7}$/.test(ptxt)) return 'El precio de «' + nombre + '» no es válido (solo números).';
    }
  }
  return '';
}
function limpiarServicios(l) {
  if (validarServicios(l) !== '') return serviciosPorDefecto();
  return l.map(function (s) {
    var nombre = String(s.nombre).replace(/[\r\n\t]+/g, ' ').replace(/^[=+\-@\s]+/, '').trim().slice(0, 30);
    var ptxt = (s.precio === undefined || s.precio === null) ? '' : String(s.precio).replace(/[\s.$,]/g, '');
    return { nombre: nombre, duracion: Number(s.duracion == null || s.duracion === '' ? 0 : s.duracion), precio: ptxt === '' ? 0 : parseInt(ptxt, 10) };
  });
}
function buscarServicio(servicios, nombre) {
  for (var i = 0; i < servicios.length; i++) if (servicios[i].nombre === nombre) return servicios[i];
  return null;
}
function textoPrecio(n) { return n > 0 ? '$' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.') : ''; }
// Enlace de WhatsApp para pedir ayuda al proveedor cuando se olvidó la clave. Devuelve '' si el número del proveedor no está puesto.
function enlaceRecuperacionWhatsapp(numeroProveedor, nombreBarberia, id, whatsappRegistrado) {
  var texto = 'Hola, olvidé la clave de mi barbería ' + nombreBarberia + ' (código ' + id + '). Mi WhatsApp registrado es ' + whatsappRegistrado + '.';
  return enlaceWhatsapp(numeroProveedor, texto);
}
// Enlace para que el proveedor mande la clave nueva a la barbería (lo envía él a mano).
function enlaceClaveNuevaWhatsapp(numeroBarberia, nombreBarberia, id, claveNueva, base) {
  var texto = 'Hola, esta es la clave nueva de tu agenda de ' + nombreBarberia + ': ' + claveNueva + '\nEntra aquí: ' + base + 'barbero.html?b=' + id + '\nCámbiala cuando entres (Configuración).';
  return enlaceWhatsapp(numeroBarberia, texto);
}
/* ---------- Barberos ---------- */
// Lista de 1 a 10: {id (1 a 99), nombre, activo, horario (null = el de la barbería), servicios (null = todos; si no, lista de nombres)}.
function barberosPorDefecto() { return [{ id: 1, nombre: 'Barbero', activo: true, horario: null, servicios: null }]; }
function limpiarNombreBarbero(t) { return String(t == null ? '' : t).replace(/[\r\n\t]+/g, ' ').replace(/^[=+\-@\s]+/, '').trim().slice(0, 30); }
function validarBarberos(l) {
  if (!Array.isArray(l) || l.length < 1) return 'Debe haber al menos un barbero.';
  if (l.length > MAX_BARBEROS) return 'Máximo ' + MAX_BARBEROS + ' barberos.';
  var ids = {}, nombres = {}, activos = 0;
  for (var i = 0; i < l.length; i++) {
    var x = l[i];
    if (!x || typeof x !== 'object') return 'El barbero ' + (i + 1) + ' no es válido.';
    var id = Number(x.id);
    if (!(id >= 1 && id <= 99) || id !== Math.floor(id)) return 'El barbero ' + (i + 1) + ' no tiene un número válido.';
    if (ids[id]) return 'Hay dos barberos con el mismo número.';
    ids[id] = true;
    var nombre = limpiarNombreBarbero(x.nombre);
    if (!nombre) return 'El barbero ' + (i + 1) + ' necesita un nombre.';
    if (nombres[nombre.toLowerCase()]) return 'El nombre «' + nombre + '» está repetido.';
    nombres[nombre.toLowerCase()] = true;
    if (x.horario !== null && x.horario !== undefined) { var eh = validarHorario(x.horario); if (eh) return 'Horario de ' + nombre + ': ' + eh; }
    if (x.servicios !== null && x.servicios !== undefined) {
      if (!Array.isArray(x.servicios) || !x.servicios.length) return 'Elige al menos un servicio para ' + nombre + '.';
    }
    if (x.activo !== false) activos++;
  }
  return activos ? '' : 'Debe haber al menos un barbero activo.';
}
function limpiarBarberos(l) {
  if (validarBarberos(l) !== '') return barberosPorDefecto();
  return l.map(function (x) {
    var y = { id: Number(x.id), nombre: limpiarNombreBarbero(x.nombre), activo: x.activo !== false,
      horario: (x.horario === null || x.horario === undefined) ? null : limpiarHorario(x.horario),
      servicios: Array.isArray(x.servicios) ? x.servicios.map(String) : null };
    // Solo para mostrar (los pone el servidor; el servidor no acepta que se cambien desde la agenda).
    if (typeof x.vence === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.vence)) y.vence = x.vence;
    if (ESTADOS_BARBERO.indexOf(x.estado) >= 0) y.estado = x.estado;
    return y;
  });
}
var ESTADOS_BARBERO = ['prueba', 'activo', 'vencido', 'pendiente'];
var VENCE_SIN_LIMITE = '9999-12-31';
function textoPesos(n) { return '$' + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
// Texto del estado de un barbero para el dueño y para Julián. x = {estado, vence}.
function textoEstadoBarbero(x) {
  if (!x || !x.estado) return '';
  if (x.estado === 'pendiente') return 'Pendiente de pago';
  var hasta = x.vence === VENCE_SIN_LIMITE ? 'sin fecha límite' : 'hasta el ' + fechaTexto(x.vence);
  if (x.estado === 'prueba') return 'Prueba gratis ' + hasta;
  if (x.estado === 'vencido') return 'Vencido el ' + fechaTexto(x.vence);
  return 'Activo ' + hasta;
}
// Mensaje de WhatsApp para pagar o renovar a UN barbero (cada barbero paga por su app).
function mensajePagoBarbero(nombreBarberia, codigo, x, plan) {
  var p = plan || {};
  var precios = (p.precioMes ? textoPesos(p.precioMes) + ' al mes' + (p.precioSemestre ? ', ' + textoPesos(p.precioSemestre) + ' el semestre o ' + textoPesos(p.precioAnio) + ' el año' : '') : '');
  return 'Hola, quiero ' + (x.estado === 'pendiente' ? 'activar' : 'renovar') + ' la app de mi barbero ' + x.nombre + ' en la barbería ' + nombreBarberia +
    ' (código ' + codigo + ').' + (precios ? ' Entiendo que cada barbero paga por su app (' + precios + '). ¿Cómo hago el pago?' : ' ¿Cómo hago el pago?');
}
function buscarBarberoPorId(barberos, id) {
  var l = barberos || barberosPorDefecto();
  for (var i = 0; i < l.length; i++) if (l[i].id === Number(id)) return l[i];
  return null;
}
function barberosActivos(barberos) { return (barberos || barberosPorDefecto()).filter(function (x) { return x.activo !== false; }); }
// Las citas viejas (sin barbero) y las de un barbero que ya no está pertenecen al primer barbero de la lista.
function barberoDeCita(c, barberos) {
  var l = barberos || barberosPorDefecto();
  return buscarBarberoPorId(l, c.barbero) ? Number(c.barbero) : l[0].id;
}
function nombreBarbero(barberos, id) { var b = buscarBarberoPorId(barberos, id); return b ? b.nombre : ''; }
function horarioDeBarbero(cfg, barbero) { return (barbero && barbero.horario) ? barbero.horario : cfg.horario; }
function barberoHaceServicio(barbero, nombre) { return !barbero || !barbero.servicios || barbero.servicios.indexOf(nombre) >= 0; }
// Barbero que viene en el enlace de los clientes: clientes.html?b=XXXXXX&p=2  (devuelve 0 si no hay)
function barberoDelEnlace(textoBusqueda) {
  var m = /[?&]p=(\d{1,2})(?:&|$)/.exec(String(textoBusqueda || ''));
  var n = m ? parseInt(m[1], 10) : 0;
  return n >= 1 ? n : 0;
}
// Horas libres para el cliente. porBarbero = lo que responde el servidor ({id: {ocupadas, diaBloqueado, cerrado}}).
// barberoId 0 = «el que esté libre». Devuelve [{min, barbero}] ordenado y sin repetir (barbero = el primero libre a esa hora)
// y, aparte, cuántos barberos atienden ese día (para el mensaje de «ese día no atiende»).
function libresClientes(cfg, porBarbero, fecha, dur, ahora, servicio, barberoId) {
  var elegibles = barberosActivos(cfg.barberos).filter(function (b) {
    return (!barberoId || b.id === barberoId) && barberoHaceServicio(b, servicio);
  });
  var mapa = {}, atienden = 0;
  elegibles.forEach(function (b) {
    var o = porBarbero && porBarbero[String(b.id)];
    if (!o) return;
    if (!o.cerrado && !o.diaBloqueado) atienden++;
    var citas = (o.ocupadas || []).map(function (x, i) { return { id: 'o' + i, fecha: fecha, inicio: x.inicio, duracion: x.duracion }; });
    var di = horarioDia(horarioDeBarbero(cfg, b), fecha);
    horasLibres(citas, fecha, dur, null, ahora, null, di).forEach(function (m) { if (mapa[m] === undefined) mapa[m] = b.id; });
  });
  var res = Object.keys(mapa).map(Number).sort(function (a, b) { return a - b; }).map(function (m) { return { min: m, barbero: mapa[m] }; });
  return { horas: res, atienden: atienden };
}
function correoValido(t) { t = String(t == null ? '' : t); return t.length <= 80 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(t); }

/* ---------- Bloqueos: días y horas en que la barbera NO trabaja ---------- */
// Tipos: 'dia' (un día completo), 'rango' (unas horas de un día) y 'semanal' (días de la semana que se repiten,
// 0 = domingo ... 6 = sábado; con horas fijas o todo el día). El servidor vuelve a revisar todo.
var TIPOS_BLOQUEO = ['dia', 'rango', 'semanal'];
var MAX_DIAS_BLOQUEO = 730;
var PLURAL_DIAS = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];
function diaSemanaISO(iso) {
  var p = iso.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
}
// lim = {min, max} en minutos (por defecto el horario de siempre: 8:00 a. m. a 8:00 p. m.)
function horasBloqueoValidas(ini, fin, lim) {
  if (!/^\d{2}:\d{2}$/.test(String(ini)) || !/^\d{2}:\d{2}$/.test(String(fin))) return false;
  lim = lim || { min: INICIO, max: FIN };
  var a = aMin(ini), z = aMin(fin);
  return a % PASO === 0 && z % PASO === 0 && a >= lim.min && z <= lim.max && a < z;
}
// Devuelve texto de error o '' si el bloqueo está bien.
function validarBloqueo(b, hoy, lim) {
  lim = lim || { min: INICIO, max: FIN };
  if (!b || TIPOS_BLOQUEO.indexOf(b.tipo) < 0) return 'Elige qué quieres bloquear.';
  if (b.tipo !== 'semanal') {
    if (!fechaValida(b.fecha)) return 'La fecha no es válida.';
    if (b.fecha < hoy) return 'No se pueden bloquear fechas pasadas.';
    if (b.fecha > sumaDiasISO(hoy, MAX_DIAS_BLOQUEO)) return 'Solo se puede bloquear hasta dentro de 2 años.';
  } else {
    if (!Array.isArray(b.dias) || !b.dias.length) return 'Elige al menos un día de la semana.';
    for (var i = 0; i < b.dias.length; i++) if (!/^[0-6]$/.test(String(b.dias[i]))) return 'Alguno de los días de la semana no es válido.';
  }
  var conHoras = b.tipo === 'rango' || (b.tipo === 'semanal' && ((b.inicio || '') !== '' || (b.fin || '') !== ''));
  if (conHoras && !horasBloqueoValidas(b.inicio || '', b.fin || '', lim)) return 'Las horas no son válidas: van cada 30 minutos, entre las ' + hora12(lim.min) + ' y las ' + hora12(lim.max) + ', y la hora final debe ser después de la inicial.';
  return '';       // el motivo se recorta a 40 letras en el servidor y en la pantalla (maxlength)
}
// Franjas bloqueadas de una fecha: [{inicio, fin, motivo}] en minutos desde medianoche.
// di = horario de ese día: «todo el día» va de su apertura a su cierre (por defecto 8:00 a. m. a 8:00 p. m.).
// barberoId: solo cuentan los bloqueos de toda la barbería y los de ese barbero (sin barberoId cuentan todos).
function intervalosBloqueo(bloqueos, fecha, di, barberoId) {
  var dow = diaSemanaISO(fecha), res = [];
  var ba = di ? di.a : INICIO, bz = di ? di.z : FIN;
  (bloqueos || []).forEach(function (b) {
    var aplica = b.tipo === 'semanal' ? (b.dias || []).indexOf(dow) >= 0 : b.fecha === fecha;
    if (!aplica) return;
    if (barberoId !== undefined && barberoId !== null && b.barbero && b.barbero !== barberoId) return;
    var todo = b.tipo === 'dia' || (b.tipo === 'semanal' && !b.inicio);
    res.push({ inicio: todo ? ba : aMin(b.inicio), fin: todo ? bz : aMin(b.fin), motivo: b.motivo || '' });
  });
  return res;
}
// La franja bloqueada que cruza con [ini, ini + dur), o null si no hay ninguna.
function cruzaBloqueo(intervalos, ini, dur) {   // (los intervalos ya vienen filtrados por barbero)
  for (var i = 0; i < intervalos.length; i++) {
    if (seCruzan(ini, dur, intervalos[i].inicio, intervalos[i].fin - intervalos[i].inicio)) return intervalos[i];
  }
  return null;
}
function diaCubierto(intervalos, di) {
  var a = di ? di.a : INICIO, z = di ? di.z : FIN;
  var orden = intervalos.slice().sort(function (x, y) { return x.inicio - y.inicio; }), corte = a;
  for (var i = 0; i < orden.length; i++) {
    if (orden[i].inicio > corte) return false;
    if (orden[i].fin > corte) corte = orden[i].fin;
  }
  return corte >= z;
}
function textoBloqueo(b, barberos) {
  var cuando;
  if (b.tipo === 'semanal') {
    var nombres = (b.dias || []).slice().sort(function (x, y) { return ((x + 6) % 7) - ((y + 6) % 7); }).map(function (d) { return PLURAL_DIAS[d]; });
    cuando = 'Todos los ' + (nombres.length > 1 ? nombres.slice(0, -1).join(', ') + ' y ' + nombres[nombres.length - 1] : nombres[0]);
  } else cuando = fechaTexto(b.fecha);
  var horas = (b.tipo === 'dia' || !b.inicio) ? 'todo el día' : hora12(aMin(b.inicio)) + ' a ' + hora12(aMin(b.fin));
  var de = (b.barbero && barberos && barberos.length > 1) ? ' · Solo ' + nombreBarbero(barberos, b.barbero) : '';
  return cuando + ' · ' + horas + (b.motivo ? ' (' + b.motivo + ')' : '') + de;
}
// Deja solo bloqueos con forma correcta (lo que llegue dañado se ignora).
function limpiarBloqueos(lista) {
  var res = [];
  (Array.isArray(lista) ? lista : []).forEach(function (b) {
    if (!b || typeof b.id !== 'string' || TIPOS_BLOQUEO.indexOf(b.tipo) < 0) return;
    var n = { id: b.id, tipo: b.tipo, barbero: Number(b.barbero) || 0, fecha: typeof b.fecha === 'string' ? b.fecha : '',
      dias: Array.isArray(b.dias) ? b.dias.map(Number).filter(function (d) { return d >= 0 && d <= 6; }) : [],
      inicio: typeof b.inicio === 'string' ? b.inicio : '', fin: typeof b.fin === 'string' ? b.fin : '',
      motivo: typeof b.motivo === 'string' ? b.motivo.slice(0, 40) : '' };
    if (n.tipo !== 'semanal' && !fechaValida(n.fecha)) return;
    if (n.tipo === 'semanal' && !n.dias.length) return;
    if ((n.tipo === 'rango' || n.inicio || n.fin) && !horasBloqueoValidas(n.inicio, n.fin, { min: MIN_GLOBAL, max: MAX_GLOBAL })) return;
    res.push(n);
  });
  return res;
}

/* ---------- Conexión con el servidor del proveedor ---------- */
// La dirección vive solo en config.js (variable URL_SERVIDOR).
var URL_SCRIPT = /^https:\/\/script\.google\.com\/(a\/macros\/[A-Za-z0-9.\-]+\/|macros\/)s\/[A-Za-z0-9_-]+\/exec$/;
function servidorListo(url) { return typeof url === 'string' && URL_SCRIPT.test(url.trim()); }
// El id de la barbería viaja en el enlace: ?b=abc123
function idDeBarberia(textoBusqueda) {
  var m = /[?&]b=([A-Za-z0-9]{6})(?:&|$)/.exec(String(textoBusqueda || ''));
  return m ? m[1].toLowerCase() : '';
}
// Modo demostración: barbero.html?demo=1 (con o sin ?b=). No usa el servidor ni toca el código recordado.
function esDemo(textoBusqueda) { return /[?&]demo=1(?:&|$)/.test(String(textoBusqueda || '')); }
// ¿Qué barbería abrir? Primero la del enlace (?b=); si no hay, la última que se abrió en este aparato.
// Así la app instalada (que abre sin ?b=) sigue funcionando. app = 'barbero' o 'clientes' (cada una guarda la suya).
// Devuelve '' si no hay ninguna (entonces la página pide el código). "almacen" es opcional (para pruebas).
function codigoRecordado(textoBusqueda, app, almacen) {
  var id = idDeBarberia(textoBusqueda), clave = 'filo.ultimo.' + app;
  if (esDemo(textoBusqueda)) return id;     // la demostración nunca lee ni pisa el código guardado de un barbero real
  try {
    if (almacen === undefined) almacen = (typeof localStorage !== 'undefined') ? localStorage : null;
    if (!almacen) return id;
    if (id) { almacen.setItem(clave, id); return id; }
    var g = String(almacen.getItem(clave) || '').toLowerCase();
    return /^[a-z0-9]{6}$/.test(g) ? g : '';
  } catch (e) { return id; }
}
// Enlaces para entregar (base = dirección de la carpeta donde están las páginas, termina en "/").
function enlacesBarberia(base, id) {
  return { barbero: base + 'barbero.html?b=' + id, clientes: base + 'clientes.html?b=' + id };
}
