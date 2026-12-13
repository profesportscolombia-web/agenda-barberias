/**
 * AGENDA PARA BARBERÍAS - SERVICIO ADMINISTRADO POR EL PROVEEDOR (Julián) - versión 6
 * (v6: varios barberos por barbería; cada barbero tiene su propio vencimiento y paga aparte; las citas y los bloqueos guardan el barbero. v4: «Bloqueos». v5: horario y servicios propios de cada barbería, autorregistro con prueba de 7 días,
 *  aviso por correo al proveedor y código de recuperación de clave.)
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

var VERSION = 6;
var TZ = 'America/Bogota';
var INICIO = 8 * 60;                  // horario de siempre (8:00 a. m. a 8:00 p. m.): lo usa toda barbería que no guardó el suyo
var FIN = 20 * 60;
var MIN_GLOBAL = 5 * 60;              // lo más temprano que una barbería puede abrir (5:00 a. m.)
var MAX_GLOBAL = 23 * 60;             // lo más tarde que puede cerrar (11:00 p. m.)
var PASO = 30;
var NOMBRES_DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
var DURACIONES_SERVICIO = [0, 30, 60, 90];   // 0 = «el cliente elige la duración»
var MAX_SERVICIOS = 12;
var PRECIO_MAX = 9999999;
var DIAS_PRUEBA = 21;                  // prueba gratis del autorregistro
var MAX_REGISTROS_DIA = 10;           // autorregistros permitidos por día, en total
var MAX_BARBERIAS_POR_WHATSAPP = 2;   // autorregistros permitidos por número de WhatsApp
var BASE_WEB = 'https://profesportscolombia-web.github.io/agenda-barberias/';   // para los enlaces del correo (se puede cambiar en Propiedades del script: BASE_WEB)
var DURACIONES = [30, 60, 90];
var SERVICIOS = ['Corte', 'Barba', 'Uñas'];
var RECORDATORIOS = [5, 10, 15, 30];
var MAX_DIAS_CLIENTE = 60;
var MAX_CITAS_POR_TELEFONO = 3;
var MAX_INTENTOS_CLAVE = 10;          // claves malas permitidas cada 10 minutos
var LARGO_MIN_CLAVE = 8;
var MAX_LOGO = 45000;                 // caracteres; una celda de Google Sheets aguanta 50.000
var COLUMNAS = ['id', 'fecha', 'inicio', 'duracion', 'servicio', 'nombre', 'telefono', 'origen', 'recordar', 'recordarCliente', 'creada', 'barbero'];
var MAX_BARBEROS = 10;               // barberos por barbería (el número de cada uno va de 1 a 99)
var COL_BARB = ['id', 'nombre', 'hoja', 'sal', 'clave_hash', 'activa', 'alta', 'vence', 'notas', 'origen', 'admin', 'whatsapp', 'correo', 'recuperacion'];
var CLAVES_CONFIG = ['nombre', 'logo', 'principal', 'acento', 'fondo', 'whatsapp', 'recordarDefecto', 'horario', 'servicios', 'barberos', 'vencimientos'];
var SIN_LIMITE = '9999-12-31';        // vencimiento de un barbero de una barbería sin fecha de vencimiento
var PRECIOS_BARBERO = { mes: 12450, semestre: 64900, anio: 119900 };   // por barbero (Julián cobra a mano)
var COL_BLOQ = ['id', 'tipo', 'fecha', 'dias', 'inicio', 'fin', 'motivo', 'creada', 'barbero'];   // barbero: 0 o vacío = toda la barbería
var TIPOS_BLOQ = ['dia', 'rango', 'semanal'];
var MAX_BLOQUEOS = 300;               // bloqueos guardados por barbería
var MAX_DIAS_BLOQUEO = 730;           // un bloqueo de una fecha puede ir hasta 2 años adelante
var LIM_GLOBAL = { min: MIN_GLOBAL, max: MAX_GLOBAL };
var MSG_BLOQUEADO = 'Ese horario no está disponible';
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
    if (accion === 'registrar') return conCandado_(function () { return registrar_(p); });   // autorregistro: no lleva id de barbería

    // Todo lo demás pertenece a una barbería.
    var r = barberia_(p);
    if (r.error) return r.error;
    var b = r.b;

    if (accion === 'config_publica') return configPublica_(b);
    if (accion === 'libres') return libres_(b, p);
    if (accion === 'reservar') return conCandado_(function () { return reservar_(b, p); });
    if (accion === 'recuperar_clave') return conCandado_(function () { return recuperarClave_(b, p); });
    if (accion === 'recuperacion_opciones') return recuperacionOpciones_(b);
    if (accion === 'recuperar_correo_enviar') return conCandado_(function () { return recuperarCorreoEnviar_(b); });

    var acciones = ['listar', 'crear', 'editar', 'borrar', 'importar', 'config_leer', 'config_guardar', 'cambiar_clave',
      'bloqueos_listar', 'bloqueo_crear', 'bloqueo_borrar', 'recuperacion_crear', 'correo_guardar'];
    if (acciones.indexOf(accion) < 0) return { ok: false, error: 'Acción desconocida.' };

    var errClave = verificarClaveBarbero_(b, p.clave);
    if (errClave) return { ok: false, error: errClave, codigo: 'clave' };
    if (accion === 'listar') return listar_(b);
    if (accion === 'bloqueos_listar') return bloqueosListar_(b);
    if (accion === 'config_leer') return { ok: true, config: configConEstados_(b, leerConfig_(abrirHoja_(b))), plan: planBarberia_(b), correo: b.correo, conRecuperacion: !!b.recup };
    return conCandado_(function () {
      if (accion === 'crear') return crear_(b, p);
      if (accion === 'editar') return editar_(b, p);
      if (accion === 'borrar') return borrar_(b, p);
      if (accion === 'importar') return importar_(b, p);
      if (accion === 'bloqueo_crear') return bloqueoCrear_(b, p);
      if (accion === 'bloqueo_borrar') return bloqueoBorrar_(b, p);
      if (accion === 'config_guardar') return guardarConfig_(b, p);
      if (accion === 'recuperacion_crear') return recuperacionCrear_(b);
      if (accion === 'correo_guardar') return correoGuardar_(b, p);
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
  asegurarEncabezado_();
}

// Las barberías creadas antes de la versión 5 tienen solo 9 títulos de columna: se completan sin tocar los datos.
function asegurarEncabezado_() {
  var h = hojaBarberias_();
  var enc = h.getRange(1, 1, 1, COL_BARB.length).getValues()[0];
  if (String(enc[COL_BARB.length - 1] || '') !== COL_BARB[COL_BARB.length - 1]) h.getRange(1, 1, 1, COL_BARB.length).setValues([COL_BARB]);
  return h;
}

// Ejecútala UNA vez desde el editor cuando uses el correo (versión 5): Google pedirá el permiso de enviar correo.
// Envía un correo de prueba a tu propia cuenta (o a AVISO_CORREO si la guardaste en las Propiedades del script).
function autorizarCorreo() {
  var para = destinoAvisos_();
  MailApp.sendEmail(para, 'Agenda barberías: prueba de correo', 'Si lees esto, el permiso de correo quedó bien y recibirás aquí el aviso de cada barbería nueva. (Correo de prueba: no necesitas responder.)');
  return 'Correo de prueba enviado a ' + para;
}

function destinoAvisos_() {
  var extra = PropertiesService.getScriptProperties().getProperty('AVISO_CORREO');
  return extra ? extra : Session.getEffectiveUser().getEmail();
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
    notas: String(f[8] || ''),
    origen: String(f[9] || ''),
    admin: String(f[10] || ''),
    whatsapp: String(f[11] || '').replace(/[^\d]/g, ''),
    correo: String(f[12] || ''),
    recup: String(f[13] || '')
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
  r.setValues([[b.id, b.nombre, b.hoja, b.sal, b.hash, b.activa ? 'sí' : 'no', b.alta, b.vence, b.notas,
    b.origen || '', b.admin || '', b.whatsapp || '', b.correo || '', b.recup || '']]);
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
  var escribe = ['admin_crear', 'admin_estado', 'admin_vence', 'admin_notas', 'admin_reset', 'admin_barbero_vence'];
  if (escribe.indexOf(accion) < 0) return { ok: false, error: 'Acción desconocida.' };
  return conCandado_(function () {
    if (accion === 'admin_crear') return adminCrear_(p);
    var b = buscarBarberia_(String(p.id || '').trim().toLowerCase());
    if (!b) return { ok: false, error: 'No existe esa barbería.' };
    if (accion === 'admin_barbero_vence') return adminBarberoVence_(b, p);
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

// Julián fija el vencimiento de UN barbero de una barbería (AAAA-MM-DD, o vacío = pendiente de pago).
function adminBarberoVence_(b, p) {
  var v = String(p.vence == null ? '' : p.vence).trim();
  if (v !== '' && !fechaValida_(v)) return { ok: false, error: 'La fecha de vencimiento no es válida (año-mes-día).' };
  var ss = abrirHoja_(b), cfg = leerConfig_(ss), id = Number(p.barbero);
  if (!buscarBarbero_(cfg, id)) return { ok: false, error: 'Esa barbería no tiene ese barbero.' };
  var m = {};
  Object.keys(cfg.vencimientos || {}).forEach(function (k) { m[k] = cfg.vencimientos[k]; });
  cfg.barberos.forEach(function (x) { if (!tieneVence_(cfg, x.id)) m[String(x.id)] = venceBarbero_(b, cfg, x.id); });   // los que heredaban quedan con su fecha
  m[String(id)] = v;
  cfg.vencimientos = m;
  escribirConfig_(ss, cfg);
  // La barbería no puede vencer antes que su barbero que más dura (si la barbería tiene fecha).
  if (v !== '' && b.vence && b.vence < v) { b.vence = v; escribirFilaBarberia_(b); }
  return { ok: true, barberia: resumen_(b) };
}

function resumenBarberos_(b) {
  try {
    var cfg = leerConfig_(abrirHoja_(b)), c = configConEstados_(b, cfg), n = { prueba: 0, activo: 0, vencido: 0, pendiente: 0 };
    var lista = c.barberos.map(function (x) { n[x.estado]++; return { id: x.id, nombre: x.nombre, atiende: x.activo, vence: x.vence, estado: x.estado }; });
    return { barberos: lista, nBarberos: lista.length, nPrueba: n.prueba, nPagos: n.activo, nVencidos: n.vencido, nPendientes: n.pendiente,
      totalMes: n.activo * PRECIOS_BARBERO.mes, porCobrarMes: (n.vencido + n.pendiente) * PRECIOS_BARBERO.mes };
  } catch (e) { return { barberos: [], nBarberos: 0, nPrueba: 0, nPagos: 0, nVencidos: 0, nPendientes: 0, totalMes: 0, porCobrarMes: 0, errorHoja: true }; }
}

function resumen_(b) {
  var rb = resumenBarberos_(b);
  return { id: b.id, nombre: b.nombre, estado: estadoBarberia_(b), activa: b.activa, alta: b.alta, vence: b.vence, notas: b.notas,
    origen: b.origen, admin: b.admin, whatsapp: b.whatsapp, correo: b.correo, conRecuperacion: !!b.recup,
    hojaUrl: 'https://docs.google.com/spreadsheets/d/' + b.hoja,
    barberos: rb.barberos, nBarberos: rb.nBarberos, nPrueba: rb.nPrueba, nPagos: rb.nPagos, nVencidos: rb.nVencidos, nPendientes: rb.nPendientes,
    totalMes: rb.totalMes, porCobrarMes: rb.porCobrarMes };
}

function adminListar_() {
  return { ok: true, barberias: leerBarberias_().map(resumen_) };
}

function adminCrear_(p) {
  var nombre = limpiarTexto_(p.nombre, 40);
  if (!nombre) return { ok: false, error: 'Escribe el nombre de la barbería.' };
  var vence = String(p.vence == null ? '' : p.vence).trim();
  if (vence !== '' && !fechaValida_(vence)) return { ok: false, error: 'La fecha de vencimiento no es válida (año-mes-día).' };
  var r = crearBarberiaNueva_(nombre, vence, limpiarTexto_(p.notas, 300), null);
  return { ok: true, id: r.b.id, nombre: nombre, claveInicial: r.clave, vence: vence, hojaUrl: 'https://docs.google.com/spreadsheets/d/' + r.b.hoja };
}

// Crea la hoja de la barbería y su fila en «Barberias». Lo usan admin_crear y el autorregistro.
// extra (solo autorregistro): { clave, origen, admin, whatsapp, correo }. Si trae clave, esa clave se usa (no se genera una).
// Devuelve { b, clave, codigoRecuperacion } (codigoRecuperacion solo con autorregistro).
function crearBarberiaNueva_(nombre, vence, notas, extra) {
  asegurarEncabezado_();
  var existentes = leerBarberias_().map(function (x) { return x.id; });
  var id;
  do { id = aleatorio_(6, 'abcdefghjkmnpqrstuvwxyz23456789'); } while (existentes.indexOf(id) >= 0);

  var ss = SpreadsheetApp.create('Agenda barbería - ' + nombre + ' (' + id + ')');
  prepararHojasBarberia_(ss, nombre, extra ? extra.whatsapp : '');

  var clave = extra && extra.clave ? extra.clave : nuevaClave_();
  var sal = nuevaSal_();
  var h = hojaBarberias_();
  var b = { fila: h.getLastRow() + 1, id: id, nombre: nombre, hoja: ss.getId(), sal: sal, hash: hash_(sal, clave), activa: true,
    alta: ahoraBogota_().fecha, vence: vence, notas: notas, origen: '', admin: '', whatsapp: '', correo: '', recup: '' };
  var codigo = '';
  if (extra) {
    b.origen = extra.origen || ''; b.admin = extra.admin || ''; b.whatsapp = extra.whatsapp || ''; b.correo = extra.correo || '';
    codigo = nuevoCodigoRecuperacion_();
    b.recup = hashRecuperacion_(codigo);
  }
  escribirFilaBarberia_(b);
  return { b: b, clave: clave, codigoRecuperacion: codigo };
}

function prepararHojasBarberia_(ss, nombre, whatsapp) {
  var primera = ss.getSheets()[0];
  primera.setName('Citas');
  primera.getRange(1, 1, 1, COLUMNAS.length).setValues([COLUMNAS]);
  primera.getRange(2, 1, 2000, COLUMNAS.length).setNumberFormat('@');
  var cfg = ss.insertSheet('Config');
  cfg.getRange(1, 1, CLAVES_CONFIG.length, 2).setNumberFormat('@');
  var inicial = configPorDefecto_(nombre);
  if (whatsapp) inicial.whatsapp = whatsapp;
  escribirConfig_(ss, inicial);
  hojaBloqueos_(ss, true);
}

/* ===================== Configuración de cada barbería ===================== */

function configPorDefecto_(nombre) {
  return { nombre: nombre || 'Mi Barbería', logo: '', principal: '#9be15d', acento: '#ffd24d', fondo: '#1b1f1d', whatsapp: '', recordarDefecto: 15,
    horario: horarioPorDefecto_(), servicios: serviciosPorDefecto_(), barberos: barberosPorDefecto_(), vencimientos: {} };
}

/* ----- Horario de la barbería: 7 días (0 = domingo ... 6 = sábado). Cada día es null (no atiende) o {a, z, da, dz}:
   hora de apertura, de cierre y, si hay, descanso fijo (da a dz). Horas «HH:MM», cada 30 minutos, entre 5:00 a. m. y 11:00 p. m. ----- */

function horarioPorDefecto_() {
  var d = [];
  for (var i = 0; i < 7; i++) d.push({ a: aHHMM_(INICIO), z: aHHMM_(FIN), da: '', dz: '' });
  return d;
}

function textoHora12_(min) {
  var h = Math.floor(min / 60), suf = h >= 12 ? 'p. m.' : 'a. m.', h12 = h % 12;
  if (h12 === 0) h12 = 12;
  return h12 + ':' + dos_(min % 60) + ' ' + suf;
}

function horaSimple_(s) {
  if (typeof s !== 'string' || !/^\d{2}:\d{2}$/.test(s)) return -1;
  var m = aMin_(s);
  return (m % PASO === 0 && m >= MIN_GLOBAL && m <= MAX_GLOBAL && (s.substr(3, 2) === '00' || s.substr(3, 2) === '30')) ? m : -1;
}

// Devuelve {horario} (limpio) o {error}.
function normalizarHorario_(entrada) {
  var h = entrada;
  if (typeof h === 'string') { try { h = JSON.parse(h); } catch (e) { return { error: 'El horario no es válido.' }; } }
  if (!Array.isArray(h) || h.length !== 7) return { error: 'El horario debe tener los 7 días de la semana.' };
  var res = [], abiertos = 0;
  for (var i = 0; i < 7; i++) {
    var d = h[i], n = NOMBRES_DIAS[i];
    if (d === null || d === false || d === undefined) { res.push(null); continue; }
    if (typeof d !== 'object') return { error: 'El horario del ' + n + ' no es válido.' };
    var a = horaSimple_(String(d.a == null ? '' : d.a)), z = horaSimple_(String(d.z == null ? '' : d.z));
    if (a < 0 || z < 0) return { error: 'Las horas del ' + n + ' no son válidas: van cada 30 minutos, entre las 5:00 a. m. y las 11:00 p. m.' };
    if (a >= z) return { error: 'El ' + n + ' debe cerrar después de la hora de apertura.' };
    var da = String(d.da == null ? '' : d.da), dz = String(d.dz == null ? '' : d.dz);
    if (da !== '' || dz !== '') {
      var x = horaSimple_(da), y = horaSimple_(dz);
      if (x < 0 || y < 0) return { error: 'Las horas del descanso del ' + n + ' no son válidas.' };
      if (x >= y) return { error: 'El descanso del ' + n + ' debe terminar después de empezar.' };
      if (x < a || y > z) return { error: 'El descanso del ' + n + ' debe quedar dentro del horario de ese día.' };
    } else { da = ''; dz = ''; }
    res.push({ a: aHHMM_(a), z: aHHMM_(z), da: da, dz: dz });
    abiertos++;
  }
  if (!abiertos) return { error: 'La barbería debe atender al menos un día de la semana.' };
  return { horario: res };
}

// Horario de una fecha en minutos: null si ese día no atiende; si no, {a, z, da, dz} (da y dz son null si no hay descanso).
function horarioDia_(horario, fecha) {
  var d = (horario || horarioPorDefecto_())[diaSemana_(fecha)];
  if (!d) return null;
  return { a: aMin_(d.a), z: aMin_(d.z), da: d.da ? aMin_(d.da) : null, dz: d.dz ? aMin_(d.dz) : null };
}

// ¿Una cita (que ya existe) quedó fuera del horario actual (día cerrado, fuera de horas o en el descanso)?
function citaFueraDeHorario_(c, horario) {
  var di = horarioDia_(horario, c.fecha);
  if (!di) return true;
  var ini = aMin_(c.inicio);
  if (ini < di.a || ini + c.duracion > di.z) return true;
  return di.da !== null && seCruzan_(ini, c.duracion, di.da, di.dz - di.da);
}

/* ----- Servicios: lista de {nombre, duracion (0 = el cliente elige, 30, 60 o 90), precio (0 = no se muestra)} ----- */

function serviciosPorDefecto_() {
  return SERVICIOS.map(function (n) { return { nombre: n, duracion: 0, precio: 0 }; });
}

function normalizarServicios_(entrada) {
  var l = entrada;
  if (typeof l === 'string') { try { l = JSON.parse(l); } catch (e) { return { error: 'La lista de servicios no es válida.' }; } }
  if (!Array.isArray(l)) return { error: 'La lista de servicios no es válida.' };
  if (l.length < 1) return { error: 'Debe haber al menos un servicio.' };
  if (l.length > MAX_SERVICIOS) return { error: 'Máximo ' + MAX_SERVICIOS + ' servicios.' };
  var res = [], vistos = {};
  for (var i = 0; i < l.length; i++) {
    var s = l[i];
    if (!s || typeof s !== 'object') return { error: 'El servicio ' + (i + 1) + ' no es válido.' };
    var nombre = limpiarTexto_(s.nombre, 30);
    if (!nombre) return { error: 'El servicio ' + (i + 1) + ' necesita un nombre.' };
    var clave = nombre.toLowerCase();
    if (vistos[clave]) return { error: 'El servicio «' + nombre + '» está repetido.' };
    vistos[clave] = true;
    var dur = Number(s.duracion == null || s.duracion === '' ? 0 : s.duracion);
    if (DURACIONES_SERVICIO.indexOf(dur) < 0) return { error: 'La duración de «' + nombre + '» debe ser 30, 60 o 90 minutos.' };
    var precio = 0;
    if (s.precio !== undefined && s.precio !== null && String(s.precio).trim() !== '') {
      var ptxt = String(s.precio).replace(/[\s.$,]/g, '');
      if (!/^\d{1,7}$/.test(ptxt)) return { error: 'El precio de «' + nombre + '» no es válido (solo números).' };
      precio = parseInt(ptxt, 10);
      if (precio > PRECIO_MAX) return { error: 'El precio de «' + nombre + '» es muy alto.' };
    }
    res.push({ nombre: nombre, duracion: dur, precio: precio });
  }
  return { servicios: res };
}

function buscarServicio_(servicios, nombre) {
  for (var i = 0; i < servicios.length; i++) if (servicios[i].nombre === nombre) return servicios[i];
  return null;
}

/* ----- Barberos: lista de 1 a 10 {id (1 a 99), nombre, activo, horario (null = el de la barbería), servicios (null = todos; si no, lista de nombres)} ----- */

function barberosPorDefecto_() {
  return [{ id: 1, nombre: 'Barbero', activo: true, horario: null, servicios: null }];
}

function normalizarBarberos_(entrada) {
  var l = entrada;
  if (typeof l === 'string') { try { l = JSON.parse(l); } catch (e) { return { error: 'La lista de barberos no es válida.' }; } }
  if (!Array.isArray(l) || l.length < 1) return { error: 'Debe haber al menos un barbero.' };
  if (l.length > MAX_BARBEROS) return { error: 'Máximo ' + MAX_BARBEROS + ' barberos.' };
  var res = [], ids = {}, nombres = {}, activos = 0;
  for (var i = 0; i < l.length; i++) {
    var x = l[i];
    if (!x || typeof x !== 'object') return { error: 'El barbero ' + (i + 1) + ' no es válido.' };
    var id = Number(x.id);
    if (!(id >= 1 && id <= 99) || id !== Math.floor(id)) return { error: 'El barbero ' + (i + 1) + ' no tiene un número válido.' };
    if (ids[id]) return { error: 'Hay dos barberos con el mismo número.' };
    ids[id] = true;
    var nombre = limpiarTexto_(x.nombre, 30);
    if (!nombre) return { error: 'El barbero ' + (i + 1) + ' necesita un nombre.' };
    if (nombres[nombre.toLowerCase()]) return { error: 'El nombre «' + nombre + '» está repetido.' };
    nombres[nombre.toLowerCase()] = true;
    var activo = !(x.activo === false || x.activo === 'false' || x.activo === 'no');
    var horario = null;
    if (x.horario !== null && x.horario !== undefined && x.horario !== '') {
      var rh = normalizarHorario_(x.horario);
      if (rh.error) return { error: 'Horario de ' + nombre + ': ' + rh.error };
      horario = rh.horario;
    }
    var servicios = null;
    if (x.servicios !== null && x.servicios !== undefined) {
      if (!Array.isArray(x.servicios)) return { error: 'Los servicios de ' + nombre + ' no son válidos.' };
      servicios = [];
      x.servicios.forEach(function (sv) { var t = limpiarTexto_(sv, 30); if (t && servicios.indexOf(t) < 0) servicios.push(t); });
      if (!servicios.length) return { error: 'Elige al menos un servicio para ' + nombre + '.' };
    }
    if (activo) activos++;
    res.push({ id: id, nombre: nombre, activo: activo, horario: horario, servicios: servicios });
  }
  if (!activos) return { error: 'Debe haber al menos un barbero activo.' };
  return { barberos: res };
}

/* ----- Vencimiento de cada barbero (cada barbero paga por su app) -----
   cfg.vencimientos = { "id del barbero": "AAAA-MM-DD" o "" }. Lo escribe solo el servidor; el dueño de la barbería no lo puede cambiar.
   - Sin entrada: barbero de antes (o primero de la barbería): hereda el vencimiento de la barbería (sin fecha = sin límite).
   - "" (vacío): pendiente de pago, hasta que Julián le ponga fecha en admin.
   - Las entradas nunca se borran: quitar y volver a crear un barbero con el mismo número no da días gratis. */
function leerVencimientos_(texto) {
  var o = {};
  try { o = JSON.parse(String(texto || '{}')); } catch (e) { o = {}; }
  var res = {};
  if (!o || typeof o !== 'object' || Array.isArray(o)) return res;
  Object.keys(o).forEach(function (k) {
    if (!/^\d{1,2}$/.test(k)) return;
    var v = String(o[k] == null ? '' : o[k]).trim();
    if (v === '' || fechaValida_(v)) res[k] = v;
  });
  return res;
}
function tieneVence_(cfg, id) { return !!cfg.vencimientos && Object.prototype.hasOwnProperty.call(cfg.vencimientos, String(id)); }
function venceBarbero_(b, cfg, id) {
  if (tieneVence_(cfg, id)) return cfg.vencimientos[String(id)];
  return b.vence ? b.vence : SIN_LIMITE;
}
function finPrueba_(b) { return b.alta ? sumaDias_(b.alta, DIAS_PRUEBA) : ''; }
function enPrueba_(b) { var f = finPrueba_(b); return !!f && ahoraBogota_().fecha <= f; }
// 'prueba' | 'activo' | 'vencido' | 'pendiente'
function estadoBarbero_(b, cfg, x) {
  var v = venceBarbero_(b, cfg, x.id), hoy = ahoraBogota_().fecha;
  if (v === '') return 'pendiente';
  if (v < hoy) return 'vencido';
  var fp = finPrueba_(b);
  return (fp && v <= fp && hoy <= fp) ? 'prueba' : 'activo';
}
function barberoVigente_(b, cfg, x) { var e = estadoBarbero_(b, cfg, x); return e === 'prueba' || e === 'activo'; }
// Los que los clientes pueden ver y reservar: atienden y tienen el pago al día (o están en la prueba).
function barberosVisibles_(b, cfg) { return barberosActivos_(cfg).filter(function (x) { return barberoVigente_(b, cfg, x); }); }
function sinBarberos_() { return { ok: false, error: MSG_NO_DISPONIBLE, codigo: 'no_disponible' }; }
// Copia de la configuración con el vencimiento y el estado de cada barbero (para el dueño y para admin). No se guarda así.
function configConEstados_(b, cfg) {
  var c = {};
  Object.keys(cfg).forEach(function (k) { if (k !== 'vencimientos') c[k] = cfg[k]; });
  c.barberos = cfg.barberos.map(function (x) {
    var y = {}; Object.keys(x).forEach(function (k) { y[k] = x[k]; });
    y.vence = venceBarbero_(b, cfg, x.id); y.estado = estadoBarbero_(b, cfg, x);
    return y;
  });
  return c;
}
function planBarberia_(b) {
  return { enPrueba: enPrueba_(b), finPrueba: finPrueba_(b), diasPrueba: DIAS_PRUEBA, precioMes: PRECIOS_BARBERO.mes, precioSemestre: PRECIOS_BARBERO.semestre, precioAnio: PRECIOS_BARBERO.anio };
}
// Al guardar la configuración: decide el vencimiento de los barberos nuevos y congela el de los que se quitan. Devuelve los nuevos.
function asignarVencimientos_(b, antes, cfg) {
  var m = {}, nuevos = [];
  Object.keys(antes.vencimientos || {}).forEach(function (k) { m[k] = antes.vencimientos[k]; });
  var idsNuevos = {}, idsViejos = {};
  cfg.barberos.forEach(function (x) { idsNuevos[x.id] = true; });
  (antes.barberos || []).forEach(function (x) {
    idsViejos[x.id] = true;
    if (!idsNuevos[x.id] && !tieneVence_(antes, x.id)) m[String(x.id)] = venceBarbero_(b, antes, x.id);   // se quitó: queda guardado su vencimiento
  });
  var fp = finPrueba_(b);
  cfg.barberos.forEach(function (x) {
    var k = String(x.id);
    if (Object.prototype.hasOwnProperty.call(m, k) || idsViejos[x.id]) return;   // ya conocido (o de antes: hereda el de la barbería)
    var v = '';
    if (enPrueba_(b)) { v = fp; if (b.vence && b.vence < v) v = b.vence; }       // dentro de la prueba: gratis hasta que termine la prueba
    m[k] = v; nuevos.push(x);                                                   // después de la prueba: pendiente de pago
  });
  cfg.vencimientos = m;
  return nuevos;
}
function avisoBarberoNuevo_(b, cfg, nuevos) {
  var lineas = nuevos.map(function (x) {
    var e = estadoBarbero_(b, cfg, x), v = venceBarbero_(b, cfg, x.id);
    return '- ' + x.nombre + ' (número ' + x.id + '): ' + (e === 'pendiente' ? 'PENDIENTE DE PAGO (la prueba ya terminó)' : 'prueba gratis hasta ' + v);
  });
  avisarProveedor_('Barbero nuevo en ' + b.nombre,
    'La barbería ' + b.nombre + ' (código ' + b.id + ') agregó ' + (nuevos.length === 1 ? 'un barbero' : nuevos.length + ' barberos') + ':\n' + lineas.join('\n') +
    '\n\nPrecio por barbero: $' + PRECIOS_BARBERO.mes + ' al mes. Cuando te paguen, fija su vencimiento en admin.html (barbería > barberos).' +
    '\nWhatsApp registrado: ' + (b.whatsapp || '(no dejó)') + '\n\nPor seguridad este correo NO lleva claves.');
}

function buscarBarbero_(cfg, id) {
  var l = cfg.barberos || barberosPorDefecto_();
  for (var i = 0; i < l.length; i++) if (l[i].id === Number(id)) return l[i];
  return null;
}
function barberosActivos_(cfg) { return (cfg.barberos || barberosPorDefecto_()).filter(function (x) { return x.activo; }); }
// Las citas viejas (sin barbero) y las de un barbero que ya no está pertenecen al primer barbero de la lista.
function barberoDeCita_(c, cfg) {
  var l = cfg.barberos || barberosPorDefecto_();
  return buscarBarbero_(cfg, c.barbero) ? Number(c.barbero) : l[0].id;
}
function horarioDeBarbero_(cfg, barbero) { return (barbero && barbero.horario) ? barbero.horario : cfg.horario; }
function barberoHaceServicio_(barbero, nombre) { return !barbero || !barbero.servicios || barbero.servicios.indexOf(nombre) >= 0; }
// Cita sin barbero válido: se le pone el primer barbero activo.
function asignarBarbero_(c, cfg) {
  if (!buscarBarbero_(cfg, c.barbero)) c.barbero = barberosActivos_(cfg)[0].id;
  return c;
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
  if (o.horario !== undefined) {
    var rh = normalizarHorario_(o.horario);
    if (rh.error) return { error: rh.error };
    cfg.horario = rh.horario;
  }
  if (o.servicios !== undefined) {
    var rs = normalizarServicios_(o.servicios);
    if (rs.error) return { error: rs.error };
    cfg.servicios = rs.servicios;
  }
  if (o.barberos !== undefined) {
    var rb = normalizarBarberos_(o.barberos);
    if (rb.error) return { error: rb.error };
    cfg.barberos = rb.barberos;
  }
  if (o.barberos !== undefined || o.servicios !== undefined) {
    // Los servicios de cada barbero deben existir; los que ya no existen se quitan, y si no queda ninguno se avisa.
    var nombresSv = cfg.servicios.map(function (s) { return s.nombre; });
    for (var q = 0; q < cfg.barberos.length; q++) {
      var bq = cfg.barberos[q];
      if (!bq.servicios) continue;
      bq.servicios = bq.servicios.filter(function (n2) { return nombresSv.indexOf(n2) >= 0; });
      if (!bq.servicios.length) return { error: 'Elige al menos un servicio para ' + bq.nombre + '.' };
    }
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
    if (k === 'vencimientos') { cfg.vencimientos = leerVencimientos_(crudo[k]); return; }
    var parcial = {}; parcial[k] = crudo[k];
    var r = normalizarConfig_(parcial, cfg);
    if (r.cfg) cfg = r.cfg;
  });
  return cfg;
}

function escribirConfig_(ss, cfg) {
  var h = hojaConfig_(ss);
  var filas = CLAVES_CONFIG.map(function (k) {
    if (k === 'vencimientos') return [k, JSON.stringify(cfg.vencimientos || {})];
    if (k === 'horario' || k === 'servicios' || k === 'barberos') return [k, JSON.stringify(cfg[k] == null ? '' : cfg[k])];   // listas: se guardan como texto JSON
    return [k, String(cfg[k] == null ? '' : cfg[k])];
  });
  var r = h.getRange(1, 1, filas.length, 2);
  r.setNumberFormat('@');
  r.setValues(filas);
}

function configPublica_(b) {
  var c = leerConfig_(abrirHoja_(b));
  var visibles = barberosVisibles_(b, c);
  if (!visibles.length) return sinBarberos_();
  // Nunca claves, nunca el recordatorio interno, nunca datos de clientes ni vencimientos.
  return { ok: true, config: { nombre: c.nombre, logo: c.logo, principal: c.principal, acento: c.acento, fondo: c.fondo, whatsapp: c.whatsapp,
    horario: c.horario, servicios: c.servicios,
    barberos: visibles.map(function (x) { return { id: x.id, nombre: x.nombre, horario: x.horario, servicios: x.servicios }; }) } };
}

function guardarConfig_(b, p) {
  var ss = abrirHoja_(b);
  var antes = leerConfig_(ss);
  var r = normalizarConfig_(p.config || {}, antes);
  if (r.error) return { ok: false, error: r.error };
  // El vencimiento de cada barbero NO lo cambia el dueño: se ignora lo que mande y se conserva lo guardado (solo Julián lo cambia en admin).
  var nuevos = asignarVencimientos_(b, antes, r.cfg);
  escribirConfig_(ss, r.cfg);
  if (nuevos.length) avisoBarberoNuevo_(b, r.cfg, nuevos);
  // Las citas que quedaron fuera del horario nuevo NO se borran: solo se cuenta cuántas son para avisarle a la barbera.
  var hoy = ahoraBogota_().fecha;
  var fuera = leerCitas_(ss).filter(function (c) { return c.fecha >= hoy && citaFueraDeHorario_(c, horarioDeBarbero_(r.cfg, buscarBarbero_(r.cfg, barberoDeCita_(c, r.cfg)))); }).length;
  // Si cambió su WhatsApp, también cambia el «WhatsApp registrado» que ve el proveedor.
  if (r.cfg.whatsapp && r.cfg.whatsapp !== b.whatsapp) {
    var fila = buscarBarberia_(b.id);
    if (fila) { fila.whatsapp = r.cfg.whatsapp; escribirFilaBarberia_(fila); }
  }
  return { ok: true, config: configConEstados_(b, r.cfg), citasFuera: fuera, plan: planBarberia_(b),
    barberosNuevos: nuevos.map(function (x) { return { id: x.id, nombre: x.nombre, estado: estadoBarbero_(b, r.cfg, x) }; }) };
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

/* ===================== Autorregistro, correo y recuperación de clave ===================== */

function correoValido_(t) { return t.length <= 80 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(t); }

function nuevoCodigoRecuperacion_() {
  var c = aleatorio_(12, 'abcdefghjkmnpqrstuvwxyz23456789');
  return c.substr(0, 4) + '-' + c.substr(4, 4) + '-' + c.substr(8, 4);
}
function normalizarCodigo_(t) { return String(t == null ? '' : t).toLowerCase().replace(/[^a-z0-9]/g, ''); }
// El código de recuperación se guarda como «sal:huella». Tiene su propia sal: cambiar la clave no lo daña.
function hashRecuperacion_(codigo) {
  var sal = nuevaSal_();
  return sal + ':' + hash_(sal, 'rec:' + normalizarCodigo_(codigo));
}
function codigoRecuperacionCorrecto_(b, codigo) {
  var partes = String(b.recup || '').split(':');
  if (partes.length < 2 || !partes[0]) return false;
  return iguales_(hash_(partes[0], 'rec:' + normalizarCodigo_(codigo)), partes.slice(1).join(':'));
}

function avisarProveedor_(asunto, cuerpo) {
  try { MailApp.sendEmail(destinoAvisos_(), asunto, cuerpo); return true; } catch (err) { return false; }
}
function baseWeb_() {
  var extra = PropertiesService.getScriptProperties().getProperty('BASE_WEB');
  return extra ? extra : BASE_WEB;
}

// Público (solo POST): crea una barbería de prueba de 7 días. Nunca devuelve ni envía la clave.
function registrar_(p) {
  var MALO = 'No se pudo completar el registro.';
  if (String(p.sitio == null ? '' : p.sitio) !== '') return { ok: false, error: MALO };               // campo trampa para robots
  var x = Number(p.x), y = Number(p.y), resp = Number(p.respuesta);
  if (!(x >= 1 && x <= 9 && y >= 1 && y <= 9 && x === Math.floor(x) && y === Math.floor(y)) || resp !== x + y) {
    return { ok: false, error: 'La respuesta a la pregunta de seguridad no es correcta.' };
  }
  if (p.acepto !== true && p.acepto !== 'true') return { ok: false, error: 'Para registrarte debes aceptar las condiciones y el tratamiento de tus datos.' };
  var nombre = limpiarTexto_(p.nombre, 40);
  if (nombre.length < 2) return { ok: false, error: 'Escribe el nombre de tu barbería.' };
  var admin = limpiarTexto_(p.admin, 60);
  if (admin.length < 2) return { ok: false, error: 'Escribe el nombre de quien administra la barbería.' };
  var w = String(p.whatsapp == null ? '' : p.whatsapp).replace(/[^\d]/g, '');
  if (w.length === 10 && w.charAt(0) === '3') w = '57' + w;
  if (w.length < 8 || w.length > 15) return { ok: false, error: 'Escribe un número de WhatsApp válido.' };
  var correo = limpiarTexto_(p.correo, 80).toLowerCase();          // opcional
  if (correo !== '' && !correoValido_(correo)) return { ok: false, error: 'El correo no parece válido (puedes dejarlo vacío).' };
  var clave = String(p.clave == null ? '' : p.clave);
  if (clave.length < LARGO_MIN_CLAVE) return { ok: false, error: 'La clave debe tener al menos ' + LARGO_MIN_CLAVE + ' caracteres.' };
  if (clave.length > 80) return { ok: false, error: 'La clave es muy larga (máximo 80).' };

  var hoy = ahoraBogota_().fecha;
  var regs = leerBarberias_().filter(function (x2) { return x2.origen === 'autorregistro'; });
  if (regs.filter(function (x2) { return x2.alta === hoy; }).length >= MAX_REGISTROS_DIA) {
    return { ok: false, error: 'Hoy ya se recibieron muchos registros. Intenta mañana o escríbele al proveedor.' };
  }
  var delWa = regs.filter(function (x2) { return x2.whatsapp === w; });
  if (delWa.some(function (x2) { return x2.nombre.toLowerCase() === nombre.toLowerCase(); })) {
    return { ok: false, error: 'Esa barbería ya está registrada con ese WhatsApp. Si olvidaste tu clave, usa «Olvidé mi clave» en tu agenda.' };
  }
  if (delWa.length >= MAX_BARBERIAS_POR_WHATSAPP) {
    return { ok: false, error: 'Ese WhatsApp ya tiene ' + MAX_BARBERIAS_POR_WHATSAPP + ' barberías registradas. Escríbele al proveedor.' };
  }

  var vence = sumaDias_(hoy, DIAS_PRUEBA);
  var r = crearBarberiaNueva_(nombre, vence, 'autorregistro (prueba de ' + DIAS_PRUEBA + ' días)',
    { clave: clave, origen: 'autorregistro', admin: admin, whatsapp: w, correo: correo });
  var base = baseWeb_();
  avisarProveedor_('Barbería nueva (autorregistro): ' + nombre,
    'Se registró una barbería nueva por su cuenta.\n\n' +
    'Barbería: ' + nombre + '\nCódigo: ' + r.b.id + '\nQuien la administra: ' + admin + '\nWhatsApp: ' + w +
    '\nCorreo: ' + (correo || '(no dejó)') + '\nPrueba gratis hasta: ' + vence + ' (' + DIAS_PRUEBA + ' días)\n\n' +
    'Agenda del barbero: ' + base + 'barbero.html?b=' + r.b.id + '\nReservas de clientes: ' + base + 'clientes.html?b=' + r.b.id + '\n\n' +
    'Por seguridad este correo NO lleva la clave. También puedes verla en admin.html, sección «Registros nuevos».');
  return { ok: true, id: r.b.id, nombre: nombre, vence: vence, dias: DIAS_PRUEBA, codigoRecuperacion: r.codigoRecuperacion };
}

function enmascararCorreo_(c) {
  var i = c.indexOf('@');
  return i < 1 ? '' : c.charAt(0) + '***' + c.substr(i);
}

// Público: qué formas de recuperar la clave tiene esta barbería (el correo solo si registró uno).
function recuperacionOpciones_(b) {
  return { ok: true, nombre: b.nombre, correo: !!b.correo, correoParcial: enmascararCorreo_(b.correo), codigo: !!b.recup };
}

// Público: envía un código de 6 dígitos al correo registrado. La respuesta es igual exista o no el correo.
function recuperarCorreoEnviar_(b) {
  var cache = CacheService.getScriptCache();
  var llave = 'rce_' + b.id;
  var n = Number(cache.get(llave) || 0);
  if (n >= 3) return { ok: false, error: 'Ya se pidieron 3 códigos en la última hora. Espera un rato o usa otra forma de recuperar tu clave.' };
  cache.put(llave, String(n + 1), 3600);
  if (b.correo) {
    var codigo = aleatorio_(6, '0123456789');
    cache.put('rc_' + b.id, JSON.stringify({ h: hash_(b.sal, 'cod:' + codigo), v: new Date().getTime() + 15 * 60 * 1000 }), 900);
    avisoCorreo_(b.correo, 'Tu código para recuperar la clave de ' + b.nombre,
      'Tu código es: ' + codigo + '\n\nSirve una sola vez y vale 15 minutos. Escríbelo en la página de tu agenda, en «Olvidé mi clave».\n' +
      'Si no lo pediste tú, ignora este mensaje: tu clave no ha cambiado.');
  }
  return { ok: true, mensaje: 'Si la barbería tiene un correo registrado, te enviamos un código de 6 números. Revisa tu bandeja y la carpeta de spam. Vale 15 minutos.' };
}
function avisoCorreo_(para, asunto, cuerpo) {
  try { MailApp.sendEmail(para, asunto, cuerpo); return true; } catch (err) { return false; }
}

// Público: crea una clave nueva con el código enviado por correo (via 'correo') o con el código de recuperación de un solo uso (via 'codigo').
function recuperarClave_(b, p) {
  var llave = 'fr_' + b.id;
  if (intentosFallidos_(llave) >= MAX_INTENTOS_CLAVE) return { ok: false, error: 'Demasiados intentos con código incorrecto. Espera 10 minutos.' };
  var nueva = String(p.nueva == null ? '' : p.nueva);
  if (nueva.length < LARGO_MIN_CLAVE) return { ok: false, error: 'La clave nueva debe tener al menos ' + LARGO_MIN_CLAVE + ' caracteres.' };
  if (nueva.length > 80) return { ok: false, error: 'La clave nueva es muy larga (máximo 80).' };
  var via = String(p.via || 'codigo');
  var buena = false, cache = CacheService.getScriptCache();
  if (via === 'correo') {
    var crudo = cache.get('rc_' + b.id), reg = null;
    try { reg = crudo ? JSON.parse(crudo) : null; } catch (e) { reg = null; }
    var dig = String(p.codigo == null ? '' : p.codigo).replace(/[^\d]/g, '');
    if (reg && reg.v >= new Date().getTime() && dig.length === 6 && iguales_(hash_(b.sal, 'cod:' + dig), reg.h)) buena = true;
    if (!buena) { sumarFallo_(llave); return { ok: false, error: 'El código no es correcto o ya venció. Pide uno nuevo.' }; }
    cache.remove('rc_' + b.id);                      // un solo uso
  } else {
    if (!b.recup) return { ok: false, error: 'Esta barbería no tiene código de recuperación. Usa otra forma o escríbele al proveedor.' };
    if (!codigoRecuperacionCorrecto_(b, p.codigo)) { sumarFallo_(llave); return { ok: false, error: 'El código de recuperación no es correcto.' }; }
  }
  var fila = buscarBarberia_(b.id);
  fila.sal = nuevaSal_();
  fila.hash = hash_(fila.sal, nueva);
  var nuevoCodigo = '';
  if (via !== 'correo') { nuevoCodigo = nuevoCodigoRecuperacion_(); fila.recup = hashRecuperacion_(nuevoCodigo); }   // el código usado ya no sirve
  escribirFilaBarberia_(fila);
  limpiarFallos_(llave); limpiarFallos_('f_' + b.id);
  return { ok: true, codigoRecuperacion: nuevoCodigo };
}

// Barbero (con su clave): genera un código de recuperación nuevo (el anterior deja de servir).
function recuperacionCrear_(b) {
  var fila = buscarBarberia_(b.id);
  var codigo = nuevoCodigoRecuperacion_();
  fila.recup = hashRecuperacion_(codigo);
  escribirFilaBarberia_(fila);
  return { ok: true, codigoRecuperacion: codigo };
}

// Barbero (con su clave): guarda su correo de recuperación (vacío = quitarlo).
function correoGuardar_(b, p) {
  var correo = limpiarTexto_(p.correo, 80).toLowerCase();
  if (correo !== '' && !correoValido_(correo)) return { ok: false, error: 'El correo no parece válido.' };
  var fila = buscarBarberia_(b.id);
  fila.correo = correo;
  escribirFilaBarberia_(fila);
  return { ok: true, correo: correo };
}

/* ===================== Acciones sobre citas ===================== */

// Ocupación de UN barbero en una fecha, SIN nombres ni teléfonos: {ocupadas, diaBloqueado, cerrado}.
function ocupacionBarbero_(cfg, barbero, citas, bloqueos, fecha) {
  var di = horarioDia_(horarioDeBarbero_(cfg, barbero), fecha);
  // Un día en que no atiende: se responde igual que un día bloqueado (las páginas muestran «Ese día la barbería no atiende»).
  if (!di) return { ocupadas: [], diaBloqueado: true, cerrado: true };
  var ocupadas = citas.filter(function (c) { return c.fecha === fecha && barberoDeCita_(c, cfg) === barbero.id; })
    .map(function (c) { return { inicio: c.inicio, duracion: c.duracion }; });
  // Las franjas bloqueadas y el descanso fijo salen como ocupadas, sin motivo ni ningún otro dato.
  var bloq = intervalosBloqueo_(bloqueos, fecha, di, barbero.id);
  bloq.forEach(function (x) { ocupadas.push({ inicio: aHHMM_(x.inicio), duracion: x.fin - x.inicio }); });
  if (di.da !== null) ocupadas.push({ inicio: aHHMM_(di.da), duracion: di.dz - di.da });
  return { ocupadas: ocupadas, diaBloqueado: cubreTodo_(bloq, di), cerrado: false };
}

// Público: horas ocupadas de un día, SIN nombres ni teléfonos.
// Responde por barbero (porBarbero, solo los activos). Los campos ocupadas, diaBloqueado y cerrado de más arriba son los del
// barbero pedido (p.barbero) o, si no se pide ninguno, los del primer barbero activo (así las páginas viejas siguen funcionando).
function libres_(b, p) {
  var fecha = String(p.fecha || '');
  if (!fechaValida_(fecha)) return { ok: false, error: 'La fecha no es válida.' };
  var ss = abrirHoja_(b);
  var cfg = leerConfig_(ss);
  var citas = leerCitas_(ss), bloqueos = leerBloqueos_(ss);
  var activos = barberosVisibles_(b, cfg), por = {}, principal = activos[0];
  if (!activos.length) return sinBarberos_();
  var pedido = Number(p.barbero) || 0;
  activos.forEach(function (x) {
    por[String(x.id)] = ocupacionBarbero_(cfg, x, citas, bloqueos, fecha);
    if (pedido && x.id === pedido) principal = x;
  });
  var o = por[String(principal.id)];
  return { ok: true, fecha: fecha, ocupadas: o.ocupadas, diaBloqueado: o.diaBloqueado, cerrado: o.cerrado, porBarbero: por };
}

// Público: reserva del cliente. Todo se revisa de nuevo aquí.
function reservar_(b, p) {
  var ss = abrirHoja_(b);
  var ahora = ahoraBogota_();
  var c = armarCita_(p);
  var citas = leerCitas_(ss);
  var cfg = leerConfig_(ss);
  var bloqueos = leerBloqueos_(ss);
  // Con un solo barbero activo no se pregunta nada. Con varios: el que el cliente eligió o, si no eligió (0), el primero libre.
  var activos = barberosVisibles_(b, cfg), pedido = Number(p.barbero) || 0, candidatos;
  if (!activos.length) return sinBarberos_();
  if (pedido) {
    var pb = buscarBarbero_(cfg, pedido);
    if (!pb || !pb.activo || !barberoVigente_(b, cfg, pb)) return { ok: false, error: 'Ese barbero no está disponible. Elige otro.' };
    candidatos = [pb];
  } else candidatos = activos;
  var elegido = null, errores = [];
  for (var k = 0; k < candidatos.length && !elegido; k++) {
    c.barbero = candidatos[k].id;
    var e1 = validar_(c, citas, ahora, 'cliente', false, cfg);
    if (!e1 && cruzaBloqueo_(c, bloqueos, cfg)) e1 = MSG_BLOQUEADO;
    if (e1) errores.push(e1); else elegido = candidatos[k];
  }
  if (!elegido) {
    var igual = errores.every(function (x) { return x === errores[0]; });
    var ocupados = errores.every(function (x) { return x === MSG_BLOQUEADO || /se cruza/.test(x); });
    var texto = (igual && !(candidatos.length > 1 && ocupados)) ? errores[0] : 'Esa hora ya no está libre con ningún barbero. Actualiza y elige otra.';
    return texto === MSG_BLOQUEADO ? { ok: false, error: MSG_BLOQUEADO, codigo: 'bloqueado' } : { ok: false, error: texto };
  }
  c.barbero = elegido.id;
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
  return { ok: true, id: c.id, cita: { fecha: c.fecha, inicio: c.inicio, duracion: c.duracion, servicio: c.servicio, barbero: elegido.id, barberoNombre: elegido.nombre } };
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
  var cfg = leerConfig_(ss);
  asignarBarbero_(c, cfg);      // sin barbero (o con uno que no existe): el primer barbero activo
  var err = validar_(c, leerCitas_(ss), ahora, 'barbero', false, cfg);
  if (err) return { ok: false, error: err };
  c.id = nuevoId_();
  c.origen = 'barbero';
  c.recordarCliente = 0;
  c.creada = formato_(new Date(), "yyyy-MM-dd'T'HH:mm:ss");
  agregarFila_(ss, c);
  return conAvisoBloqueo_({ ok: true, id: c.id }, c, ss, cfg);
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
  var cfg = leerConfig_(ss);
  if (!buscarBarbero_(cfg, c.barbero)) c.barbero = barberoDeCita_(vieja, cfg);     // sin barbero en lo enviado: se queda con el de la cita
  var igualBarbero = barberoDeCita_(vieja, cfg) === c.barbero;
  // Una cita vieja que quedó fuera del horario o con un servicio que ya no existe se puede seguir editando
  // (por ejemplo para corregir el nombre) mientras no se cambie ese dato.
  var igualSitio = igualBarbero && vieja.fecha === c.fecha && vieja.inicio === c.inicio && vieja.duracion === c.duracion;
  var err = validar_(c, citas, ahora, 'barbero', c.fecha === vieja.fecha, cfg, { omitirHorario: igualSitio, omitirServicio: vieja.servicio === c.servicio });
  if (err) return { ok: false, error: err };
  c.origen = vieja.origen;
  c.recordarCliente = vieja.recordarCliente;
  c.creada = vieja.creada;
  escribirFila_(ss, vieja.fila, c);
  return conAvisoBloqueo_({ ok: true, id: id }, c, ss, cfg);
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
  var cfg = leerConfig_(ss);
  var buenas = 0, rechazadas = [];
  for (var i = 0; i < lista.length; i++) {
    var c = armarCita_(lista[i] || {});
    asignarBarbero_(c, cfg);
    var err = validar_(c, citas, ahora, 'barbero', false, cfg);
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

/* ===================== Bloqueos: cuándo NO trabaja la barbera ===================== */
// Pestaña «Bloqueos» de la hoja de cada barbería. Tres tipos:
//   dia      -> un día completo (fecha)
//   rango    -> unas horas de un día (fecha, inicio, fin; franjas de 30 min entre 8:00 a. m. y 8:00 p. m.)
//   semanal  -> días de la semana que se repiten (dias; 0 = domingo ... 6 = sábado), con horas fijas (inicio y fin) o todo el día
// Las barberías creadas antes de esta función no tienen la pestaña: se leen como «sin bloqueos»
// y la pestaña se crea sola la primera vez que la barbera bloquea algo.

function aHHMM_(min) { return dos_(Math.floor(min / 60)) + ':' + dos_(min % 60); }

function diaSemana_(iso) {
  var p = iso.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
}

function hojaBloqueos_(ss, crear) {
  var h = ss.getSheetByName('Bloqueos');
  if (!h && crear) {
    h = ss.insertSheet('Bloqueos');
    h.getRange(1, 1, 1, COL_BLOQ.length).setValues([COL_BLOQ]);
    h.getRange(2, 1, 500, COL_BLOQ.length).setNumberFormat('@');
  }
  return h;
}

// Los días de la semana se guardan como texto «|1|3|» para que la hoja nunca lo confunda con un número.
function textoDias_(dias) { return dias.length ? '|' + dias.join('|') + '|' : ''; }
function diasDeTexto_(v) {
  var m = String(v == null ? '' : v).match(/[0-6]/g) || [];
  var res = [];
  m.forEach(function (x) { x = Number(x); if (res.indexOf(x) < 0) res.push(x); });
  return res.sort();
}

// lim = {min, max}: los límites dentro de los que se aceptan horas (por defecto, el horario de siempre 8:00 a. m. a 8:00 p. m.).
function horasBloqueoValidas_(ini, fin, lim) {
  if (!/^\d{2}:\d{2}$/.test(String(ini)) || !/^\d{2}:\d{2}$/.test(String(fin))) return false;
  lim = lim || { min: INICIO, max: FIN };
  var a = aMin_(ini), z = aMin_(fin);
  return a % PASO === 0 && z % PASO === 0 && a >= lim.min && z <= lim.max && a < z;
}

// Límites del horario de la barbería: desde la apertura más temprana hasta el cierre más tarde entre los días que atiende.
function limitesHorario_(horario) {
  var min = null, max = null;
  (horario || horarioPorDefecto_()).forEach(function (d) {
    if (!d) return;
    var a = aMin_(d.a), z = aMin_(d.z);
    if (min === null || a < min) min = a;
    if (max === null || z > max) max = z;
  });
  return { min: min === null ? INICIO : min, max: max === null ? FIN : max };
}

// Límites para bloquear: del horario de la barbería y de los horarios propios de sus barberos.
function limitesTodos_(cfg) {
  var l = limitesHorario_(cfg.horario);
  (cfg.barberos || []).forEach(function (x) {
    if (!x.horario) return;
    var m = limitesHorario_(x.horario);
    if (m.min < l.min) l.min = m.min;
    if (m.max > l.max) l.max = m.max;
  });
  return l;
}

// Si una hoja vieja no tiene el título de la última columna nueva, se lo pone (sin tocar los datos).
function asegurarEncabezadoCol_(h, columnas) {
  var n = columnas.length;
  var v = h.getRange(1, n, 1, 1).getValues()[0][0];
  if (String(v || '') !== columnas[n - 1]) h.getRange(1, n, 1, 1).setValues([[columnas[n - 1]]]);
}

function leerBloqueos_(ss) {
  var h = hojaBloqueos_(ss, false);
  if (!h) return [];
  var n = h.getLastRow();
  if (n < 2) return [];
  var filas = h.getRange(2, 1, n - 1, COL_BLOQ.length).getValues();
  var res = [];
  for (var i = 0; i < filas.length; i++) {
    var f = filas[i];
    if (!f[0]) continue;
    var b = {
      fila: i + 2, id: String(f[0]), tipo: String(f[1]), fecha: textoFecha_(f[2]), dias: diasDeTexto_(f[3]),
      inicio: textoHora_(f[4]), fin: textoHora_(f[5]), motivo: String(f[6] == null ? '' : f[6]), creada: String(f[7] == null ? '' : f[7]),
      barbero: Number(f[8]) || 0      // 0 = toda la barbería
    };
    // Las filas dañadas (editadas a mano) se ignoran para no romper la agenda.
    if (TIPOS_BLOQ.indexOf(b.tipo) < 0) continue;
    if (b.tipo !== 'semanal' && !fechaValida_(b.fecha)) continue;
    if (b.tipo === 'semanal' && !b.dias.length) continue;
    // Al leer se usan los límites más amplios: si la barbera cambia su horario, sus bloqueos viejos no se pierden.
    if (b.tipo === 'rango' && !horasBloqueoValidas_(b.inicio, b.fin, LIM_GLOBAL)) continue;
    if (b.tipo === 'semanal' && (b.inicio !== '' || b.fin !== '') && !horasBloqueoValidas_(b.inicio, b.fin, LIM_GLOBAL)) continue;
    res.push(b);
  }
  return res;
}

// Franjas bloqueadas de una fecha: [{inicio, fin}] en minutos desde medianoche.
// di = horario de ese día ({a, z, ...}); «todo el día» significa desde su apertura hasta su cierre (por defecto 8:00 a. m. a 8:00 p. m.).
// barberoId: solo cuentan los bloqueos de toda la barbería y los de ese barbero (sin barberoId cuentan todos).
function intervalosBloqueo_(bloqs, fecha, di, barberoId) {
  var dow = diaSemana_(fecha), res = [];
  var a = di ? di.a : INICIO, z = di ? di.z : FIN;
  bloqs.forEach(function (b) {
    var aplica = b.tipo === 'semanal' ? b.dias.indexOf(dow) >= 0 : b.fecha === fecha;
    if (!aplica) return;
    if (barberoId !== undefined && b.barbero && b.barbero !== barberoId) return;
    var todo = b.tipo === 'dia' || (b.tipo === 'semanal' && b.inicio === '');
    res.push({ inicio: todo ? a : aMin_(b.inicio), fin: todo ? z : aMin_(b.fin) });
  });
  return res;
}

// ¿Las franjas bloqueadas cubren todo el horario de ese día?
function cubreTodo_(ints, di) {
  var a = di ? di.a : INICIO, z = di ? di.z : FIN;
  var orden = ints.slice().sort(function (x, y) { return x.inicio - y.inicio; });
  var corte = a;
  for (var i = 0; i < orden.length; i++) {
    if (orden[i].inicio > corte) return false;
    if (orden[i].fin > corte) corte = orden[i].fin;
  }
  return corte >= z;
}

function cruzaBloqueo_(c, bloqs, cfg) {
  if (!fechaValida_(c.fecha) || !/^\d{2}:\d{2}$/.test(c.inicio)) return false;
  var ini = aMin_(c.inicio), id = barberoDeCita_(c, cfg);
  var horario = horarioDeBarbero_(cfg, buscarBarbero_(cfg, id));
  return intervalosBloqueo_(bloqs, c.fecha, horarioDia_(horario, c.fecha), id).some(function (x) { return seCruzan_(ini, c.duracion, x.inicio, x.fin - x.inicio); });
}

// La barbera manda: puede crear una cita dentro de un bloqueo, pero se le avisa.
function conAvisoBloqueo_(resp, c, ss, cfg) {
  if (cruzaBloqueo_(c, leerBloqueos_(ss), cfg)) {
    resp.enBloqueo = true;
    resp.aviso = 'Ojo: esa cita quedó dentro de un horario que habías bloqueado. Se guardó de todos modos.';
  }
  return resp;
}

function publicoBloqueo_(b) {
  return { id: b.id, tipo: b.tipo, fecha: b.fecha, dias: b.dias, inicio: b.inicio, fin: b.fin, motivo: b.motivo, barbero: b.barbero || 0 };
}

// Barbero: sus bloqueos (los de una fecha pasada ya no se muestran).
function bloqueosListar_(b) {
  var hoy = ahoraBogota_().fecha;
  var lista = leerBloqueos_(abrirHoja_(b)).filter(function (x) { return x.tipo === 'semanal' || x.fecha >= hoy; });
  lista.sort(function (a, c) {
    var ka = (a.tipo === 'semanal' ? '9999-99-99' : a.fecha) + (a.inicio || '00:00'), kc = (c.tipo === 'semanal' ? '9999-99-99' : c.fecha) + (c.inicio || '00:00');
    return ka < kc ? -1 : ka > kc ? 1 : 0;
  });
  return { ok: true, bloqueos: lista.map(publicoBloqueo_) };
}

// Revisa lo que manda la barbera. Devuelve {bq} o {error}.
function armarBloqueo_(d, ahora, lim, cfg) {
  var tipo = String(d.tipo || '');
  if (TIPOS_BLOQ.indexOf(tipo) < 0) return { error: 'Elige qué quieres bloquear.' };
  var bq = { id: '', tipo: tipo, fecha: '', dias: [], inicio: '', fin: '', motivo: limpiarTexto_(d.motivo, 40), creada: '', barbero: 0 };
  var bar = Number(d.barbero) || 0;     // 0 = toda la barbería
  if (bar) {
    if (!buscarBarbero_(cfg, bar)) return { error: 'Ese barbero no existe.' };
    bq.barbero = bar;
  }
  if (tipo !== 'semanal') {
    var fecha = String(d.fecha || '');
    if (!fechaValida_(fecha)) return { error: 'La fecha no es válida.' };
    if (fecha < ahora.fecha) return { error: 'No se pueden bloquear fechas pasadas.' };
    if (fecha > sumaDias_(ahora.fecha, MAX_DIAS_BLOQUEO)) return { error: 'Solo se puede bloquear hasta dentro de 2 años.' };
    bq.fecha = fecha;
  } else {
    if (!Array.isArray(d.dias) || !d.dias.length) return { error: 'Elige al menos un día de la semana.' };
    for (var i = 0; i < d.dias.length; i++) {
      if (!/^[0-6]$/.test(String(d.dias[i]))) return { error: 'Alguno de los días de la semana no es válido.' };
      var n = Number(d.dias[i]);
      if (bq.dias.indexOf(n) < 0) bq.dias.push(n);
    }
    bq.dias.sort();
  }
  var conHoras = tipo === 'rango' || (tipo === 'semanal' && (String(d.inicio || '') !== '' || String(d.fin || '') !== ''));
  if (conHoras) {
    var ini = String(d.inicio || ''), fin = String(d.fin || '');
    if (!horasBloqueoValidas_(ini, fin, lim)) {
      return { error: 'Las horas no son válidas: van cada 30 minutos, entre las ' + textoHora12_(lim.min) + ' y las ' + textoHora12_(lim.max) + ', y la hora final debe ser después de la inicial.' };
    }
    bq.inicio = ini; bq.fin = fin;
  }
  return { bq: bq };
}

function bloqueoCrear_(b, p) {
  var ss = abrirHoja_(b);
  var ahora = ahoraBogota_();
  var cfg = leerConfig_(ss);
  var r = armarBloqueo_(p.bloqueo || {}, ahora, limitesTodos_(cfg), cfg);
  if (r.error) return { ok: false, error: r.error };
  var bq = r.bq;
  var existentes = leerBloqueos_(ss);
  if (existentes.length >= MAX_BLOQUEOS) return { ok: false, error: 'Ya tienes ' + MAX_BLOQUEOS + ' bloqueos guardados. Quita los que ya no uses.' };
  bq.id = 'b' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  bq.creada = formato_(new Date(), "yyyy-MM-dd'T'HH:mm:ss");
  var h = hojaBloqueos_(ss, true);
  var fila = h.getLastRow() + 1;
  var rango = h.getRange(fila, 1, 1, COL_BLOQ.length);
  rango.setNumberFormat('@');
  asegurarEncabezadoCol_(h, COL_BLOQ);
  rango.setValues([[bq.id, bq.tipo, bq.fecha, textoDias_(bq.dias), bq.inicio, bq.fin, bq.motivo, bq.creada, bq.barbero || '']]);
  // Las citas que ya estaban en ese horario NO se borran: solo se cuenta cuántas son.
  var afectadas = leerCitas_(ss).filter(function (c) {
    return c.fecha >= ahora.fecha && cruzaBloqueo_(c, [bq], cfg);
  }).length;
  return { ok: true, id: bq.id, bloqueo: publicoBloqueo_(bq), citasAfectadas: afectadas };
}

function bloqueoBorrar_(b, p) {
  var ss = abrirHoja_(b);
  var id = String(p.id || '');
  var lista = leerBloqueos_(ss);
  for (var i = 0; i < lista.length; i++) {
    if (lista[i].id === id) {
      hojaBloqueos_(ss, false).deleteRow(lista[i].fila);
      return { ok: true };
    }
  }
  return { ok: false, error: 'No se encontró el bloqueo (quizás ya se quitó). Actualiza la agenda.' };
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
    servicio: limpiarTexto_(d.servicio, 30),
    nombre: limpiarTexto_(d.nombre, 60),
    telefono: limpiarTelefono_(d.telefono),
    telefonoOriginal: String(d.telefono == null ? '' : d.telefono).trim(),
    recordar: RECORDATORIOS.indexOf(rec) >= 0 ? rec : 0,
    recordarCliente: 0,
    origen: '',
    creada: '',
    barbero: Number(d.barbero) || 0
  };
}

// modo: 'cliente' o 'barbero'. ahora: {fecha, min} en hora de Colombia.
// cfg = configuración de la barbería (horario y servicios). extra: { omitirHorario, omitirServicio } para editar citas viejas.
function validar_(c, citas, ahora, modo, permitirFechaPasada, cfg, extra) {
  cfg = cfg || configPorDefecto_('');
  extra = extra || {};
  var bar = buscarBarbero_(cfg, c.barbero);
  if (!bar) return 'El barbero no es válido.';
  if (modo === 'cliente' && !bar.activo) return 'Ese barbero no está disponible. Elige otro.';
  if (!c.nombre) return 'Escribe el nombre.';
  if (!fechaValida_(c.fecha)) return 'La fecha no es válida.';
  if (c.fecha < ahora.fecha && !permitirFechaPasada) return 'No se pueden crear citas en fechas pasadas.';
  if (modo === 'cliente' && c.fecha > sumaDias_(ahora.fecha, MAX_DIAS_CLIENTE)) return 'Solo se puede reservar hasta ' + MAX_DIAS_CLIENTE + ' días adelante.';
  if (DURACIONES.indexOf(c.duracion) < 0) return 'La duración no es válida.';
  if (!extra.omitirServicio) {
    var sv = buscarServicio_(cfg.servicios, c.servicio);
    if (!sv) return 'El servicio no es válido.';
    if (modo === 'cliente' && sv.duracion > 0 && c.duracion !== sv.duracion) return 'La duración de ese servicio es de ' + sv.duracion + ' minutos.';
    if (!barberoHaceServicio_(bar, c.servicio)) return bar.nombre + ' no hace ese servicio.';
  } else if (!c.servicio) return 'El servicio no es válido.';
  if (!/^\d{2}:\d{2}$/.test(c.inicio)) return 'La hora no es válida.';
  var ini = aMin_(c.inicio);
  if (ini % PASO !== 0 || ini < 0) return 'La hora de inicio debe ser cada 30 minutos.';
  if (ini + c.duracion > 24 * 60) return 'La hora no es válida.';
  if (!extra.omitirHorario) {
    var di = horarioDia_(horarioDeBarbero_(cfg, bar), c.fecha);
    if (!di) return 'Ese día la barbería no atiende.';
    if (ini < di.a) return 'La hora de inicio debe ser desde las ' + textoHora12_(di.a) + '.';
    if (ini + c.duracion > di.z) return 'La cita debe terminar a más tardar a las ' + textoHora12_(di.z) + '.';
    if (di.da !== null && seCruzan_(ini, c.duracion, di.da, di.dz - di.da)) return 'Esa hora cae en el descanso de la barbería.';
  }
  if (modo === 'cliente' && c.fecha === ahora.fecha && ini < ahora.min) return 'Esa hora ya pasó. Elige una hora más tarde.';
  if (modo === 'cliente' && !c.telefono) return 'Escribe tu número de celular (entre 7 y 15 números).';
  if (c.telefonoOriginal && !c.telefono) return 'El celular debe tener entre 7 y 15 números.';
  for (var i = 0; i < citas.length; i++) {
    var o = citas[i];
    if (o.id !== c.id && o.fecha === c.fecha && barberoDeCita_(o, cfg) === c.barbero && seCruzan_(ini, c.duracion, aMin_(o.inicio), o.duracion)) {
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
      creada: String(f[10] == null ? '' : f[10]),
      barbero: Number(f[11]) || 0      // vacío = cita de antes de los barberos
    };
    // Las filas dañadas (editadas a mano) se ignoran para no romper la agenda.
    if (!fechaValida_(c.fecha) || !/^\d{2}:\d{2}$/.test(c.inicio) || DURACIONES.indexOf(c.duracion) < 0) continue;
    res.push(c);
  }
  return res;
}

function filaDe_(c) {
  return [c.id, c.fecha, c.inicio, c.duracion, c.servicio, c.nombre, c.telefono, c.origen, c.recordar || '', c.recordarCliente || '', c.creada, c.barbero || ''];
}

function agregarFila_(ss, c) {
  var h = hojaCitas_(ss);
  asegurarEncabezadoCol_(h, COLUMNAS);
  var fila = h.getLastRow() + 1;
  h.getRange(fila, 1, 1, COLUMNAS.length).setNumberFormat('@');
  h.getRange(fila, 1, 1, COLUMNAS.length).setValues([filaDe_(c)]);
}

function escribirFila_(ss, fila, c) {
  var h = hojaCitas_(ss);
  asegurarEncabezadoCol_(h, COLUMNAS);
  h.getRange(fila, 1, 1, COLUMNAS.length).setNumberFormat('@');
  h.getRange(fila, 1, 1, COLUMNAS.length).setValues([filaDe_(c)]);
}
