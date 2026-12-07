/**
 * AGENDA PARA BARBERÍAS - SERVICIO ADMINISTRADO POR EL PROVEEDOR (Julián) - versión 3
 *
 * Un solo proyecto de Apps Script, pegado en la hoja «Administración» de Julián.
 *
 *  - Pestaña «Barberias» (en esta hoja): una fila por barbería: id corto, nombre, id de su
 *    hoja, sal y hash de su clave, activa, fecha de alta, vence y notas.
 *  - Cada barbería tiene SU PROPIA hoja de cálculo (pestañas «Citas» y «Config»), creada en el
 *    Drive de Julián. Los datos de una barbería nunca se mezclan con los de otra.
 *  - Las claves NO se guardan: solo su "huella" (hash SHA-256 con sal).
 *  - La clave de administrador de Julián tampoco: se guarda su huella en las Propiedades
 *    del script (ver función fijarClaveAdmin).
 *
 * Tres tipos de acciones:
 *   admin_*  -> solo Julián (claveAdmin)
 *   barbero  -> b (id) + clave de esa barbería
 *   público  -> solo b (id): config_publica, libres, reservar (sin nombres ni teléfonos de otros)
 *
 * Instrucciones paso a paso: INSTALAR-SERVIDOR.md
 */

var VERSION = 3;
var TZ = 'America/Bogota';
var INICIO = 8 * 60;
var FIN = 20 * 60;
var PASO = 30;
var DURACIONES = [30, 60, 90];
var SERVICIOS = ['Corte', 'Barba', 'Uñas'];
var RECORDATORIOS = [5, 10, 15, 30];
var MAX_DIAS_CLIENTE = 60;
var MAX_CITAS_POR_TELEFONO = 3;
var MAX_INTENTOS_CLAVE = 10;          // claves malas permitidas cada 10 minutos
var LARGO_MIN_CLAVE = 8;
var MAX_LOGO = 45000;                 // caracteres; una celda de Google Sheets aguanta 50.000
var COLUMNAS = ['id', 'fecha', 'inicio', 'duracion', 'servicio', 'nombre', 'telefono', 'origen', 'recordar', 'recordarCliente', 'creada'];
var COL_BARB = ['id', 'nombre', 'hoja', 'sal', 'clave_hash', 'activa', 'alta', 'vence', 'notas'];
var CLAVES_CONFIG = ['nombre', 'logo', 'principal', 'acento', 'fondo', 'whatsapp', 'recordarDefecto'];
var MSG_NO_DISPONIBLE = 'Servicio no disponible. Comuníquese con el proveedor.';
var PUBLICAS_GET = ['ping', 'config_publica', 'libres'];

/* ===================== Entrada web ===================== */

function doGet(e) {
  var p = (e && e.parameter) || {};
  // Por la dirección (GET) solo se permiten consultas públicas: así ninguna clave viaja en una URL.
  if (PUBLICAS_GET.indexOf(String(p.accion || '')) < 0) return respuesta_({ ok: false, error: 'Esa acción solo se permite por POST.' });
  return respuesta_(manejar_(p));
}

function doPost(e) {
  var p = {};
  try {
    p = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return respuesta_({ ok: false, error: 'Petición no válida.' });
  }
  if (!p || typeof p !== 'object') return respuesta_({ ok: false, error: 'Petición no válida.' });
  return respuesta_(manejar_(p));
}

function respuesta_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function manejar_(p) {
  try {
    var accion = String(p.accion || '');
    if (accion === 'ping') return { ok: true, version: VERSION };
    if (accion.indexOf('admin_') === 0) return admin_(accion, p);

    // Todo lo demás pertenece a una barbería.
    var r = barberia_(p);
    if (r.error) return r.error;
    var b = r.b;

    if (accion === 'config_publica') return configPublica_(b);
    if (accion === 'libres') return libres_(b, p);
    if (accion === 'reservar') return conCandado_(function () { return reservar_(b, p); });

    var acciones = ['listar', 'crear', 'editar', 'borrar', 'importar', 'config_leer', 'config_guardar', 'cambiar_clave'];
    if (acciones.indexOf(accion) < 0) return { ok: false, error: 'Acción desconocida.' };

    var errClave = verificarClaveBarbero_(b, p.clave);
    if (errClave) return { ok: false, error: errClave, codigo: 'clave' };
    if (accion === 'listar') return listar_(b);
    if (accion === 'config_leer') return { ok: true, config: leerConfig_(abrirHoja_(b)) };
    return conCandado_(function () {
      if (accion === 'crear') return crear_(b, p);
      if (accion === 'editar') return editar_(b, p);
      if (accion === 'borrar') return borrar_(b, p);
      if (accion === 'importar') return importar_(b, p);
      if (accion === 'config_guardar') return guardarConfig_(b, p);
      return cambiarClave_(b, p);
    });
  } catch (err) {
    return { ok: false, error: 'Error interno. Intenta de nuevo.' };
  }
}

function conCandado_(fn) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return { ok: false, error: 'El sistema está ocupado. Intenta de nuevo en unos segundos.' };
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/* ===================== Barberías (administración) ===================== */

// Hoja «Administración»: la del proyecto si está ligado a ella; si no, la guardada por prepararAdmin.
function libroAdmin_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) return ss;
  var id = PropertiesService.getScriptProperties().getProperty('ID_HOJA_ADMIN');
  if (!id) throw new Error('Falta ejecutar prepararAdmin con el id de la hoja «Administración».');
  return SpreadsheetApp.openById(id);
}

function hojaBarberias_() {
  var ss = libroAdmin_();
  var h = ss.getSheetByName('Barberias');
  if (!h) {
    h = ss.insertSheet('Barberias');
    h.getRange(1, 1, 1, COL_BARB.length).setValues([COL_BARB]);
  }
  return h;
}

// Ejecútala una vez desde el editor (botón Ejecutar) para crear la pestaña y dar permisos.
// Si el proyecto no quedó ligado a la hoja, cambia PEGAR_ID_HOJA_ADMIN por el id de la hoja
// (la parte larga de su dirección, entre /d/ y /edit). El id no es secreto.
function prepararAdmin() {
  var ID_HOJA_ADMIN = 'PEGAR_ID_HOJA_ADMIN';
  if (!SpreadsheetApp.getActiveSpreadsheet() && ID_HOJA_ADMIN !== 'PEGAR_ID_HOJA_ADMIN') {
    SpreadsheetApp.openById(ID_HOJA_ADMIN); // comprueba que existe
    PropertiesService.getScriptProperties().setProperty('ID_HOJA_ADMIN', ID_HOJA_ADMIN);
  }
  hojaBarberias_();
}

function filaBarberia_(f, numFila) {
  return {
    fila: numFila,
    id: String(f[0] || '').trim(),
    nombre: String(f[1] || ''),
    hoja: String(f[2] || '').trim(),
    sal: String(f[3] || ''),
    hash: String(f[4] || ''),
    activa: esSi_(f[5]),
    alta: textoFecha_(f[6]),
    vence: textoFecha_(f[7]),
    notas: String(f[8] || '')
  };
}

function leerBarberias_() {
  var h = hojaBarberias_();
  var n = h.getLastRow();
  if (n < 2) return [];
  var filas = h.getRange(2, 1, n - 1, COL_BARB.length).getValues();
  var res = [];
  for (var i = 0; i < filas.length; i++) {
    if (!filas[i][0]) continue;
    var b = filaBarberia_(filas[i], i + 2);
    if (!/^[a-z0-9]{6}$/.test(b.id)) continue;     // filas dañadas se ignoran
    res.push(b);
  }
  return res;
}

function buscarBarberia_(id) {
  var todas = leerBarberias_();
  for (var i = 0; i < todas.length; i++) if (todas[i].id === id) return todas[i];
  return null;
}

function esSi_(v) {
  var t = String(v == null ? '' : v).trim().toLowerCase();
  return t === 'sí' || t === 'si' || t === 'true' || t === 'verdadero';
}

function estadoBarberia_(b) {
  if (!b.activa) return 'suspendida';
  if (b.vence && b.vence < ahoraBogota_().fecha) return 'vencida';
  return 'activa';
}

function escribirCelda_(h, fila, col, valor) {
  var r = h.getRange(fila, col, 1, 1);
  r.setNumberFormat('@');
  r.setValues([[valor]]);
}

function escribirFilaBarberia_(b) {
  var h = hojaBarberias_();
  var r = h.getRange(b.fila, 1, 1, COL_BARB.length);
  r.setNumberFormat('@');
  r.setValues([[b.id, b.nombre, b.hoja, b.sal, b.hash, b.activa ? 'sí' : 'no', b.alta, b.vence, b.notas]]);
}

// Devuelve {b} si todo está bien, o {error:{...}} listo para responder.
function barberia_(p) {
  var id = String(p.b || '').trim().toLowerCase();
  if (!/^[a-z0-9]{6}$/.test(id)) return { error: { ok: false, error: 'Barbería no encontrada. Revisa el enlace.', codigo: 'no_existe' } };
  var b = buscarBarberia_(id);
  if (!b) return { error: { ok: false, error: 'Barbería no encontrada. Revisa el enlace.', codigo: 'no_existe' } };
  if (estadoBarberia_(b) !== 'activa') return { error: { ok: false, error: MSG_NO_DISPONIBLE, codigo: 'no_disponible' } };
  return { b: b };
}

function abrirHoja_(b) {
  return SpreadsheetApp.openById(b.hoja);
}

/* ===================== Claves ===================== */

function hex_(bytes) {
  var s = '';
  for (var i = 0; i < bytes.length; i++) {
    var x = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    s += (x < 16 ? '0' : '') + x.toString(16);
  }
  return s;
}

function hash_(sal, clave) {
  return 'sha256:' + hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sal + ':' + String(clave), Utilities.Charset.UTF_8));
}

function iguales_(a, b) {          // comparación sin atajos
  a = String(a); b = String(b);
  var dif = a.length === b.length ? 0 : 1;
  var n = Math.max(a.length, b.length);
  for (var i = 0; i < n; i++) dif |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return dif === 0;
}

function aleatorio_(largo, alfabeto) {
  var s = '';
  while (s.length < largo) {
    var u = Utilities.getUuid().replace(/-/g, '');
    u = u.substr(0, 12) + u.substr(20, 12);     // se saltan los dígitos fijos de la versión
    for (var i = 0; i + 1 < u.length && s.length < largo; i += 2) {
      s += alfabeto.charAt(parseInt(u.substr(i, 2), 16) % alfabeto.length);
    }
  }
  return s;
}

function nuevaClave_() { return aleatorio_(10, 'abcdefghjkmnpqrstuvwxyz23456789'); }
function nuevaSal_() { return aleatorio_(16, 'abcdefghijklmnopqrstuvwxyz0123456789'); }

function intentosFallidos_(llave) { return Number(CacheService.getScriptCache().get(llave) || 0); }
function sumarFallo_(llave) { CacheService.getScriptCache().put(llave, String(intentosFallidos_(llave) + 1), 600); }
function limpiarFallos_(llave) { CacheService.getScriptCache().remove(llave); }

function verificarClaveBarbero_(b, clave) {
  var llave = 'f_' + b.id;
  if (intentosFallidos_(llave) >= MAX_INTENTOS_CLAVE) return 'Demasiados intentos con clave incorrecta. Espera 10 minutos.';
  var c = String(clave == null ? '' : clave);
  if (!b.hash || !b.sal || !iguales_(hash_(b.sal, c), b.hash)) {
    sumarFallo_(llave);
    return 'La clave no es correcta.';
  }
  limpiarFallos_(llave);
  return '';
}

function verificarAdmin_(clave) {
  var props = PropertiesService.getScriptProperties();
  var sal = props.getProperty('ADMIN_SAL'), hash = props.getProperty('ADMIN_HASH');
  if (!sal || !hash) return 'Aún no se ha fijado la clave de administrador (ejecuta fijarClaveAdmin en el editor).';
  var llave = 'f_admin';
  if (intentosFallidos_(llave) >= MAX_INTENTOS_CLAVE) return 'Demasiados intentos con clave incorrecta. Espera 10 minutos.';
  if (!iguales_(hash_(sal, String(clave == null ? '' : clave)), hash)) {
    sumarFallo_(llave);
    return 'La clave de administrador no es correcta.';
  }
  limpiarFallos_(llave);
  return '';
}

/**
 * PASO ÚNICO de Julián: fijar la clave de administrador.
 *  1) Cambia el texto ESCRIBE_AQUI_TU_CLAVE (en la línea marcada abajo) por tu clave (mínimo 10 caracteres).
 *  2) Pulsa Ejecutar con esta función seleccionada.
 *  3) VUELVE A BORRAR tu clave de esa línea y deja otra vez ESCRIBE_AQUI_TU_CLAVE.
 * Solo se guarda su huella (no se puede leer la clave original).
 */
function fijarClaveAdmin() {
  var CLAVE = 'ESCRIBE_AQUI_TU_CLAVE';        // <-- AQUÍ escribes tu clave, ejecutas, y luego la borras
  if (CLAVE === 'ESCRIBE_AQUI_TU_CLAVE' || CLAVE.length < 10) {
    throw new Error('Escribe tu clave (mínimo 10 caracteres) en la línea marcada y vuelve a ejecutar.');
  }
  var sal = nuevaSal_();
  var props = PropertiesService.getScriptProperties();
  props.setProperty('ADMIN_SAL', sal);
  props.setProperty('ADMIN_HASH', hash_(sal, CLAVE));
  return 'Clave de administrador guardada. Ahora borra tu clave de la línea y vuelve a escribir ESCRIBE_AQUI_TU_CLAVE.';
}

/* ===================== Acciones de administrador ===================== */

function admin_(accion, p) {
  var err = verificarAdmin_(p.claveAdmin);
  if (err) return { ok: false, error: err, codigo: 'clave' };
  if (accion === 'admin_ping') return { ok: true, version: VERSION };
  if (accion === 'admin_listar') return adminListar_();
  var escribe = ['admin_crear', 'admin_estado', 'admin_vence', 'admin_notas', 'admin_reset'];
  if (escribe.indexOf(accion) < 0) return { ok: false, error: 'Acción desconocida.' };
  return conCandado_(function () {
    if (accion === 'admin_crear') return adminCrear_(p);
    var b = buscarBarberia_(String(p.id || '').trim().toLowerCase());
    if (!b) return { ok: false, error: 'No existe esa barbería.' };
    if (accion === 'admin_estado') {
      b.activa = p.activa === true || esSi_(p.activa);
    } else if (accion === 'admin_vence') {
      var v = String(p.vence == null ? '' : p.vence).trim();
      if (v !== '' && !fechaValida_(v)) return { ok: false, error: 'La fecha de vencimiento no es válida (año-mes-día).' };
      b.vence = v;
    } else if (accion === 'admin_notas') {
      b.notas = limpiarTexto_(p.notas, 300);
    } else {
      var clave = nuevaClave_();
      b.sal = nuevaSal_();
      b.hash = hash_(b.sal, clave);
      limpiarFallos_('f_' + b.id);
      escribirFilaBarberia_(b);
      return { ok: true, id: b.id, claveNueva: clave };
    }
    escribirFilaBarberia_(b);
    return { ok: true, barberia: resumen_(b) };
  });
}

function resumen_(b) {
  return { id: b.id, nombre: b.nombre, estado: estadoBarberia_(b), activa: b.activa, alta: b.alta, vence: b.vence, notas: b.notas,
    hojaUrl: 'https://docs.google.com/spreadsheets/d/' + b.hoja };
}

function adminListar_() {
  return { ok: true, barberias: leerBarberias_().map(resumen_) };
}

function adminCrear_(p) {
  var nombre = limpiarTexto_(p.nombre, 40);
  if (!nombre) return { ok: false, error: 'Escribe el nombre de la barbería.' };
  var vence = String(p.vence == null ? '' : p.vence).trim();
  if (vence !== '' && !fechaValida_(vence)) return { ok: false, error: 'La fecha de vencimiento no es válida (año-mes-día).' };
  var existentes = leerBarberias_().map(function (x) { return x.id; });
  var id;
  do { id = aleatorio_(6, 'abcdefghjkmnpqrstuvwxyz23456789'); } while (existentes.indexOf(id) >= 0);

  var ss = SpreadsheetApp.create('Agenda barbería - ' + nombre + ' (' + id + ')');
  prepararHojasBarberia_(ss, nombre);

  var clave = nuevaClave_();
  var sal = nuevaSal_();
  var h = hojaBarberias_();
  var b = { fila: h.getLastRow() + 1, id: id, nombre: nombre, hoja: ss.getId(), sal: sal, hash: hash_(sal, clave), activa: true,
    alta: ahoraBogota_().fecha, vence: vence, notas: limpiarTexto_(p.notas, 300) };
  escribirFilaBarberia_(b);
  return { ok: true, id: id, nombre: nombre, claveInicial: clave, vence: vence, hojaUrl: 'https://docs.google.com/spreadsheets/d/' + b.hoja };
}

function prepararHojasBarberia_(ss, nombre) {
  var primera = ss.getSheets()[0];
  primera.setName('Citas');
  primera.getRange(1, 1, 1, COLUMNAS.length).setValues([COLUMNAS]);
  primera.getRange(2, 1, 2000, COLUMNAS.length).setNumberFormat('@');
  var cfg = ss.insertSheet('Config');
  cfg.getRange(1, 1, CLAVES_CONFIG.length, 2).setNumberFormat('@');
  escribirConfig_(ss, configPorDefecto_(nombre));
}

/* ===================== Configuración de cada barbería ===================== */

function configPorDefecto_(nombre) {
  return { nombre: nombre || 'Mi Barbería', logo: '', principal: '#9be15d', acento: '#ffd24d', fondo: '#1b1f1d', whatsapp: '', recordarDefecto: 15 };
}

function hexValido_(h) { return typeof h === 'string' && /^#[0-9a-fA-F]{6}$/.test(h); }

// Junta lo recibido con lo que ya había y revisa todo. Devuelve {cfg, error}.
function normalizarConfig_(entrada, base) {
  var cfg = {}, k;
  for (k in base) cfg[k] = base[k];
  var o = entrada || {};
  if (o.nombre !== undefined) {
    var n = limpiarTexto_(o.nombre, 40);
    if (!n) return { error: 'El nombre de la barbería no puede quedar vacío.' };
    cfg.nombre = n;
  }
  if (o.logo !== undefined) {
    var logo = String(o.logo == null ? '' : o.logo);
    if (logo !== '') {
      if (logo.length > MAX_LOGO) return { error: 'El logo es muy pesado. Elige una imagen más sencilla o más pequeña.' };
      if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+\/=]+$/.test(logo)) return { error: 'El logo debe ser una imagen PNG o JPG.' };
    }
    cfg.logo = logo;
  }
  var cols = ['principal', 'acento', 'fondo'];
  for (var i = 0; i < cols.length; i++) {
    if (o[cols[i]] !== undefined) {
      if (!hexValido_(o[cols[i]])) return { error: 'El color ' + cols[i] + ' no es válido.' };
      cfg[cols[i]] = String(o[cols[i]]).toLowerCase();
    }
  }
  if (o.whatsapp !== undefined) {
    var w = String(o.whatsapp == null ? '' : o.whatsapp).replace(/[^\d]/g, '');
    if (w === '') cfg.whatsapp = '';
    else {
      if (w.length === 10 && w.charAt(0) === '3') w = '57' + w;
      if (w.length < 8 || w.length > 15) return { error: 'El número de WhatsApp no parece válido.' };
      cfg.whatsapp = w;
    }
  }
  if (o.recordarDefecto !== undefined) {
    var r = Number(o.recordarDefecto);
    if (RECORDATORIOS.indexOf(r) < 0) return { error: 'El recordatorio no es válido.' };
    cfg.recordarDefecto = r;
  }
  return { cfg: cfg };
}

function hojaConfig_(ss) {
  var h = ss.getSheetByName('Config');
  if (!h) {
    h = ss.insertSheet('Config');
    h.getRange(1, 1, CLAVES_CONFIG.length, 2).setNumberFormat('@');
  }
  return h;
}

function leerConfig_(ss) {
  var h = hojaConfig_(ss);
  var n = h.getLastRow();
  var crudo = {};
  if (n >= 1) {
    var v = h.getRange(1, 1, n, 2).getValues();
    for (var i = 0; i < v.length; i++) {
      var k = String(v[i][0]);
      if (CLAVES_CONFIG.indexOf(k) >= 0) crudo[k] = v[i][1] == null ? '' : String(v[i][1]);
    }
  }
  var base = configPorDefecto_('Mi Barbería');
  // Se aplica campo por campo: un valor dañado en una celda no daña los demás.
  var cfg = base;
  CLAVES_CONFIG.forEach(function (k) {
    if (crudo[k] === undefined) return;
    var parcial = {}; parcial[k] = crudo[k];
    var r = normalizarConfig_(parcial, cfg);
    if (r.cfg) cfg = r.cfg;
  });
  return cfg;
}

function escribirConfig_(ss, cfg) {
  var h = hojaConfig_(ss);
  var filas = CLAVES_CONFIG.map(function (k) { return [k, String(cfg[k] == null ? '' : cfg[k])]; });
  var r = h.getRange(1, 1, filas.length, 2);
  r.setNumberFormat('@');
  r.setValues(filas);
}

function configPublica_(b) {
  var c = leerConfig_(abrirHoja_(b));
  // Nunca claves, nunca el recordatorio interno, nunca datos de clientes.
  return { ok: true, config: { nombre: c.nombre, logo: c.logo, principal: c.principal, acento: c.acento, fondo: c.fondo, whatsapp: c.whatsapp } };
}

function guardarConfig_(b, p) {
  var ss = abrirHoja_(b);
  var r = normalizarConfig_(p.config || {}, leerConfig_(ss));
  if (r.error) return { ok: false, error: r.error };
  escribirConfig_(ss, r.cfg);
  return { ok: true, config: r.cfg };
}

function cambiarClave_(b, p) {
  var nueva = String(p.nueva == null ? '' : p.nueva);
  if (nueva.length < LARGO_MIN_CLAVE) return { ok: false, error: 'La clave nueva debe tener al menos ' + LARGO_MIN_CLAVE + ' caracteres.' };
  if (nueva.length > 80) return { ok: false, error: 'La clave nueva es muy larga (máximo 80).' };
  var fila = buscarBarberia_(b.id);
  if (!fila) return { ok: false, error: 'No existe esa barbería.' };
  fila.sal = nuevaSal_();
  fila.hash = hash_(fila.sal, nueva);
  escribirFilaBarberia_(fila);
  return { ok: true };
}

/* ===================== Acciones sobre citas ===================== */

// Público: horas ocupadas de un día, SIN nombres ni teléfonos.
function libres_(b, p) {
  var fecha = String(p.fecha || '');
  if (!fechaValida_(fecha)) return { ok: false, error: 'La fecha no es válida.' };
  var ocupadas = leerCitas_(abrirHoja_(b)).filter(function (c) { return c.fecha === fecha; })
    .map(function (c) { return { inicio: c.inicio, duracion: c.duracion }; });
  return { ok: true, fecha: fecha, ocupadas: ocupadas };
}

// Público: reserva del cliente. Todo se revisa de nuevo aquí.
function reservar_(b, p) {
  var ss = abrirHoja_(b);
  var ahora = ahoraBogota_();
  var c = armarCita_(p);
  var citas = leerCitas_(ss);
  var err = validar_(c, citas, ahora, 'cliente', false);
  if (err) return { ok: false, error: err };
  var futuras = citas.filter(function (o) {
    return o.origen === 'cliente' && o.telefono === c.telefono && (o.fecha > ahora.fecha || (o.fecha === ahora.fecha && aMin_(o.inicio) >= ahora.min));
  }).length;
  if (futuras >= MAX_CITAS_POR_TELEFONO) {
    return { ok: false, error: 'Este celular ya tiene ' + MAX_CITAS_POR_TELEFONO + ' citas reservadas. Escríbenos por WhatsApp para más.' };
  }
  c.id = nuevoId_();
  c.origen = 'cliente';
  c.recordar = 0;
  c.recordarCliente = RECORDATORIOS.indexOf(Number(p.recordar)) >= 0 ? Number(p.recordar) : 0;
  c.creada = formato_(new Date(), "yyyy-MM-dd'T'HH:mm:ss");
  agregarFila_(ss, c);
  return { ok: true, id: c.id, cita: { fecha: c.fecha, inicio: c.inicio, duracion: c.duracion, servicio: c.servicio } };
}

// Barbero: todas las citas de SU barbería, con nombre y teléfono.
function listar_(b) {
  var citas = leerCitas_(abrirHoja_(b)).sort(function (a, c) { return (a.fecha + a.inicio) < (c.fecha + c.inicio) ? -1 : 1; });
  return { ok: true, citas: citas };
}

function crear_(b, p) {
  var ss = abrirHoja_(b);
  var ahora = ahoraBogota_();
  var c = armarCita_(p.cita || {});
  var err = validar_(c, leerCitas_(ss), ahora, 'barbero', false);
  if (err) return { ok: false, error: err };
  c.id = nuevoId_();
  c.origen = 'barbero';
  c.recordarCliente = 0;
  c.creada = formato_(new Date(), "yyyy-MM-dd'T'HH:mm:ss");
  agregarFila_(ss, c);
  return { ok: true, id: c.id };
}

function editar_(b, p) {
  var ss = abrirHoja_(b);
  var ahora = ahoraBogota_();
  var datos = p.cita || {};
  var id = String(datos.id || '');
  var citas = leerCitas_(ss);
  var vieja = null;
  for (var i = 0; i < citas.length; i++) if (citas[i].id === id) vieja = citas[i];
  if (!vieja) return { ok: false, error: 'No se encontró la cita (quizás ya se borró). Actualiza la agenda.' };
  var c = armarCita_(datos);
  c.id = id;
  var err = validar_(c, citas, ahora, 'barbero', c.fecha === vieja.fecha);
  if (err) return { ok: false, error: err };
  c.origen = vieja.origen;
  c.recordarCliente = vieja.recordarCliente;
  c.creada = vieja.creada;
  escribirFila_(ss, vieja.fila, c);
  return { ok: true, id: id };
}

function borrar_(b, p) {
  var ss = abrirHoja_(b);
  var id = String(p.id || '');
  var citas = leerCitas_(ss);
  for (var i = 0; i < citas.length; i++) {
    if (citas[i].id === id) {
      hojaCitas_(ss).deleteRow(citas[i].fila);
      return { ok: true };
    }
  }
  return { ok: false, error: 'No se encontró la cita (quizás ya se borró). Actualiza la agenda.' };
}

// Barbero: sube citas de una copia de seguridad (máximo 200 por vez).
function importar_(b, p) {
  var ss = abrirHoja_(b);
  var ahora = ahoraBogota_();
  var lista = Array.isArray(p.citas) ? p.citas.slice(0, 200) : [];
  var citas = leerCitas_(ss);
  var buenas = 0, rechazadas = [];
  for (var i = 0; i < lista.length; i++) {
    var c = armarCita_(lista[i] || {});
    var err = validar_(c, citas, ahora, 'barbero', false);
    if (err) { rechazadas.push({ numero: i + 1, error: err }); continue; }
    c.id = nuevoId_();
    c.origen = 'barbero';
    c.recordarCliente = 0;
    c.creada = formato_(new Date(), "yyyy-MM-dd'T'HH:mm:ss");
    agregarFila_(ss, c);
    c.fila = 0;
    citas.push(c);
    buenas++;
  }
  return { ok: true, importadas: buenas, rechazadas: rechazadas };
}

/* ===================== Reglas (se revisan SIEMPRE aquí) ===================== */

function aMin_(hhmm) { var p = String(hhmm).split(':'); return parseInt(p[0], 10) * 60 + parseInt(p[1], 10); }
function dos_(n) { return (n < 10 ? '0' : '') + n; }
function seCruzan_(iniA, durA, iniB, durB) { return iniA < iniB + durB && iniB < iniA + durA; }

function fechaValida_(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  var p = iso.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
}

function sumaDias_(iso, n) {
  var p = iso.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return d.getUTCFullYear() + '-' + dos_(d.getUTCMonth() + 1) + '-' + dos_(d.getUTCDate());
}

// Quita símbolos con los que empieza una fórmula en la hoja y limita el largo.
function limpiarTexto_(t, max) {
  return String(t == null ? '' : t).replace(/[\r\n\t]+/g, ' ').replace(/^[=+\-@\s]+/, '').trim().slice(0, max);
}

function limpiarTelefono_(t) {
  var d = String(t == null ? '' : t).replace(/[^\d]/g, '');
  return (d.length >= 7 && d.length <= 15) ? d : '';
}

function armarCita_(d) {
  var rec = Number(d.recordar);
  return {
    id: '',
    fecha: String(d.fecha || ''),
    inicio: String(d.inicio || ''),
    duracion: Number(d.duracion),
    servicio: String(d.servicio || ''),
    nombre: limpiarTexto_(d.nombre, 60),
    telefono: limpiarTelefono_(d.telefono),
    telefonoOriginal: String(d.telefono == null ? '' : d.telefono).trim(),
    recordar: RECORDATORIOS.indexOf(rec) >= 0 ? rec : 0,
    recordarCliente: 0,
    origen: '',
    creada: ''
  };
}

// modo: 'cliente' o 'barbero'. ahora: {fecha, min} en hora de Colombia.
function validar_(c, citas, ahora, modo, permitirFechaPasada) {
  if (!c.nombre) return 'Escribe el nombre.';
  if (!fechaValida_(c.fecha)) return 'La fecha no es válida.';
  if (c.fecha < ahora.fecha && !permitirFechaPasada) return 'No se pueden crear citas en fechas pasadas.';
  if (modo === 'cliente' && c.fecha > sumaDias_(ahora.fecha, MAX_DIAS_CLIENTE)) return 'Solo se puede reservar hasta ' + MAX_DIAS_CLIENTE + ' días adelante.';
  if (DURACIONES.indexOf(c.duracion) < 0) return 'La duración no es válida.';
  if (SERVICIOS.indexOf(c.servicio) < 0) return 'El servicio no es válido.';
  if (!/^\d{2}:\d{2}$/.test(c.inicio)) return 'La hora no es válida.';
  var ini = aMin_(c.inicio);
  if (ini % PASO !== 0 || ini < INICIO) return 'La hora de inicio debe ser cada 30 minutos y desde las 8:00 a. m.';
  if (ini + c.duracion > FIN) return 'La cita debe terminar a más tardar a las 8:00 p. m.';
  if (modo === 'cliente' && c.fecha === ahora.fecha && ini < ahora.min) return 'Esa hora ya pasó. Elige una hora más tarde.';
  if (modo === 'cliente' && !c.telefono) return 'Escribe tu número de celular (entre 7 y 15 números).';
  if (c.telefonoOriginal && !c.telefono) return 'El celular debe tener entre 7 y 15 números.';
  for (var i = 0; i < citas.length; i++) {
    var o = citas[i];
    if (o.id !== c.id && o.fecha === c.fecha && seCruzan_(ini, c.duracion, aMin_(o.inicio), o.duracion)) {
      return 'Esa hora se cruza con otra cita. Actualiza y elige otra.';
    }
  }
  return '';
}

/* ===================== Hoja de cada barbería ===================== */

function formato_(fecha, patron) { return Utilities.formatDate(fecha, TZ, patron); }

function ahoraBogota_() {
  var s = formato_(new Date(), 'yyyy-MM-dd HH:mm').split(' ');
  return { fecha: s[0], min: aMin_(s[1]) };
}

function nuevoId_() { return 'c' + Utilities.getUuid().replace(/-/g, '').slice(0, 12); }

function hojaCitas_(ss) {
  var h = ss.getSheetByName('Citas');
  if (!h) {
    h = ss.insertSheet('Citas');
    h.getRange(1, 1, 1, COLUMNAS.length).setValues([COLUMNAS]);
    h.getRange(2, 1, 2000, COLUMNAS.length).setNumberFormat('@');
  }
  return h;
}

function textoFecha_(v) {
  if (v instanceof Date) return formato_(v, 'yyyy-MM-dd');
  return String(v == null ? '' : v).trim();
}
function textoHora_(v) {
  if (v instanceof Date) return formato_(v, 'HH:mm');
  var t = String(v == null ? '' : v).trim();
  var m = /^(\d{1,2}):(\d{2})/.exec(t);
  return m ? dos_(parseInt(m[1], 10)) + ':' + m[2] : t;
}

function leerCitas_(ss) {
  var h = hojaCitas_(ss);
  var n = h.getLastRow();
  if (n < 2) return [];
  var filas = h.getRange(2, 1, n - 1, COLUMNAS.length).getValues();
  var res = [];
  for (var i = 0; i < filas.length; i++) {
    var f = filas[i];
    if (!f[0]) continue;
    var c = {
      fila: i + 2,
      id: String(f[0]),
      fecha: textoFecha_(f[1]),
      inicio: textoHora_(f[2]),
      duracion: Number(f[3]),
      servicio: String(f[4]),
      nombre: String(f[5]),
      telefono: String(f[6] == null ? '' : f[6]),
      origen: String(f[7]) === 'cliente' ? 'cliente' : 'barbero',
      recordar: Number(f[8]) || 0,
      recordarCliente: Number(f[9]) || 0,
      creada: String(f[10] == null ? '' : f[10])
    };
    // Las filas dañadas (editadas a mano) se ignoran para no romper la agenda.
    if (!fechaValida_(c.fecha) || !/^\d{2}:\d{2}$/.test(c.inicio) || DURACIONES.indexOf(c.duracion) < 0) continue;
    res.push(c);
  }
  return res;
}

function filaDe_(c) {
  return [c.id, c.fecha, c.inicio, c.duracion, c.servicio, c.nombre, c.telefono, c.origen, c.recordar || '', c.recordarCliente || '', c.creada];
}

function agregarFila_(ss, c) {
  var h = hojaCitas_(ss);
  var fila = h.getLastRow() + 1;
  h.getRange(fila, 1, 1, COLUMNAS.length).setNumberFormat('@');
  h.getRange(fila, 1, 1, COLUMNAS.length).setValues([filaDe_(c)]);
}

function escribirFila_(ss, fila, c) {
  var h = hojaCitas_(ss);
  h.getRange(fila, 1, 1, COLUMNAS.length).setNumberFormat('@');
  h.getRange(fila, 1, 1, COLUMNAS.length).setValues([filaDe_(c)]);
}
