/**
 * Control del calendario judicial contra el calendario OFICIAL de feriados
 * nacionales (argentina.gob.ar publica un JSON por año).
 *
 * Por qué: las reglas de feriados-calendario.js no pueden prever los días que
 * se fijan por decreto o resolución durante el año (puentes turísticos,
 * feriados extraordinarios, traslados distintos a la regla general). El
 * 7/12/2026 (puente, Res. JGM 164/2025) faltaba en la maestra y corría plazos.
 *
 * Qué hace (semanal, año actual y siguiente):
 *   - Agrega a la maestra los inamovibles, trasladables y turísticos oficiales
 *     que falten (verificado: true, fuente = calendario oficial).
 *   - Confirma (verificado: true) los días estimados que coinciden con el
 *     oficial (traslados calculados por la regla general).
 *   - Deja para revisar lo que necesita una decisión humana: días de la
 *     maestra que el oficial no tiene (traslado mal estimado) y días oficiales
 *     deshabilitados a mano.
 * No manda correo propio: cada corrida (bien o con error) queda en el documento
 * `oficiales` de `feriados-tareas`, y el reporte diario de tasas y datos
 * previsionales lo muestra (services/audit/estadoFeriados.js).
 * No se cargan ni se avisan: los feriados "especiales" (regionales, p.ej. solo
 * en CABA o en PBA: la maestra es nacional) ni los "días no laborables"
 * religiosos (Ramadán, Pascua judía…), que son optativos y no suspenden términos. Ferias y asuetos judiciales no están
 * en el oficial (los fija la CSJN), así que no se comparan.
 *
 * Mismo interruptor que las otras tareas: FERIADOS_TAREAS=false la apaga.
 * FERIADOS_OFICIALES_APLICAR=false la deja solo avisando (no escribe).
 */

'use strict';

const axios = require('axios');
const mongoose = require('mongoose');
const logger = require('../../utils/logger');
const cal = require('./feriados-calendario');

const URL_OFICIAL = (anio) => `https://www.argentina.gob.ar/sites/default/files/holidays-${anio}-es.json`;
const FUENTE = 'Calendario oficial de feriados (argentina.gob.ar)';
const COLECCION_ESTADO = 'feriados-tareas';
const ESTADO_ID = 'oficiales';

/** Tipo del oficial → tipo de la maestra. Lo que no está acá no se carga solo. */
const MAPA_TIPOS = { inamovible: 'feriado_nacional', trasladable: 'feriado_trasladable', turistico: 'puente_turistico' };
/** Tipos de la maestra que deberían figurar en el oficial. */
const TIPOS_COMPARABLES = ['feriado_nacional', 'feriado_trasladable', 'puente_turistico'];

const activo = () => process.env.FERIADOS_TAREAS !== 'false';
const aplica = () => process.env.FERIADOS_OFICIALES_APLICAR !== 'false';

const RE_DAY = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (day, n) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * JSON oficial (schema.org ItemList) → [{ fecha, tipo, nombre }] del año pedido.
 * Los eventos con endDate se expanden día por día.
 */
function parsearOficial(json, anio) {
  const items = (json && json.mainEntity && json.mainEntity.itemListElement) || [];
  const out = [];
  for (const el of items) {
    const it = (el && el.item) || {};
    const desde = String(it.startDate || '').slice(0, 10);
    if (!RE_DAY.test(desde)) continue;
    const fin = String(it.endDate || '').slice(0, 10);
    const hasta = RE_DAY.test(fin) ? fin : desde;
    const tipo = String((it.additionalProperty && it.additionalProperty.value) || '').toLowerCase();
    const nombre = String(it.name || '').replace(/\s+/g, ' ').trim();
    for (let d = desde, i = 0; d <= hasta && i < 31; d = addDays(d, 1), i++) {
      if (d.startsWith(`${anio}-`)) out.push({ fecha: d, tipo, nombre });
    }
  }
  return out;
}

/**
 * Compara el oficial con los docs de la maestra (ámbito nacional) del mismo año.
 * @returns {{ agregar, confirmar, soloEnMaestra, deshabilitados }}
 */
function comparar(oficiales, maestra) {
  const porFecha = new Map(maestra.map((d) => [d.fecha, d]));
  const fechasOficiales = new Set(oficiales.map((o) => o.fecha));
  const agregar = [];
  const confirmar = [];
  const deshabilitados = [];
  const vistos = new Set();

  for (const o of oficiales) {
    const m = porFecha.get(o.fecha);
    if (!MAPA_TIPOS[o.tipo]) continue; // especiales (regionales) y no laborables: fuera de la maestra nacional
    if (vistos.has(o.fecha)) continue;
    vistos.add(o.fecha);
    if (!m) agregar.push({ fecha: o.fecha, tipo: MAPA_TIPOS[o.tipo], descripcion: o.nombre });
    else if (m.habilitado === false) deshabilitados.push({ fecha: o.fecha, oficial: o.nombre, maestra: m.descripcion || '' });
    else if (m.verificado === false && !/^feria_/.test(m.tipo)) confirmar.push({ _id: m._id, fecha: o.fecha, descripcion: m.descripcion || o.nombre });
  }

  const soloEnMaestra = maestra
    .filter((d) => d.habilitado !== false && TIPOS_COMPARABLES.includes(d.tipo) && !fechasOficiales.has(d.fecha))
    .map((d) => ({ fecha: d.fecha, tipo: d.tipo, descripcion: d.descripcion || '' }));

  return { agregar, confirmar, soloEnMaestra, deshabilitados };
}

let conexionPropia = null;
async function db() {
  if (!process.env.FERIADOS_URLDB) return mongoose.connection.db;
  if (!conexionPropia) conexionPropia = await mongoose.createConnection(process.env.FERIADOS_URLDB).asPromise();
  return conexionPropia.db;
}

async function bajarOficial(anio, http = axios) {
  try {
    const r = await http.get(URL_OFICIAL(anio), { timeout: 20000, headers: { 'User-Agent': 'LawAnalytics-feriados/1.0' } });
    return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  } catch (e) {
    if (e.response && e.response.status === 404) return null; // el año todavía no está publicado
    throw e;
  }
}

async function registrar(database, estado) {
  await database.collection(COLECCION_ESTADO).updateOne({ _id: ESTADO_ID }, { $set: { ...estado, actualizado: new Date() } }, { upsert: true });
}

/**
 * Revisa el año actual y el siguiente contra el oficial y aplica lo seguro.
 * Registra la corrida (también si falla) para el reporte diario.
 * @param {Object} [opts] — { anios, aplicar, http, hoy, registrar: false = simulacro sin dejar registro }
 */
async function revisarCalendarioOficial({ anios = null, aplicar = aplica(), http = axios, hoy = new Date(), registrar: registrarCorrida = true } = {}) {
  if (!activo()) return { omitido: 'FERIADOS_TAREAS=false' };
  const database = await db();
  try {
    const resumen = await revisar(database, { anios, aplicar, http, hoy });
    logger.info(
      `feriados-oficiales: ${JSON.stringify(resumen.anios)} — ${resumen.agregados.length} agregados, ${resumen.confirmados.length} confirmados, ${resumen.pendientes.length} para revisar`
    );
    if (registrarCorrida) await registrar(database, { ok: true, error: null, aplicar, ...resumen });
    return resumen;
  } catch (e) {
    logger.error(`feriados-oficiales: error — ${e.message}`);
    if (registrarCorrida) await registrar(database, { ok: false, error: e.message, aplicar }).catch(() => {});
    throw e;
  }
}

async function revisar(database, { anios, aplicar, http, hoy }) {
  const col = database.collection(cal.COLECCION);
  const y = hoy.getFullYear();
  const resumen = { anios: {}, agregados: [], confirmados: [], pendientes: [] };

  for (const anio of anios || [y, y + 1]) {
    const json = await bajarOficial(anio, http);
    if (!json) {
      resumen.anios[anio] = 'sin publicar';
      continue;
    }
    const oficiales = parsearOficial(json, anio);
    if (!oficiales.length) throw new Error(`el calendario oficial ${anio} vino vacío o cambió de formato`);
    const maestra = await col
      .find({ ambito: 'nacional', fecha: { $gte: `${anio}-01-01`, $lte: `${anio}-12-31` } })
      .project({ fecha: 1, tipo: 1, descripcion: 1, verificado: 1, habilitado: 1 })
      .toArray();
    const r = comparar(oficiales, maestra);
    resumen.anios[anio] = { oficiales: oficiales.length };
    for (const [k, v] of Object.entries(r)) resumen.anios[anio][k] = v.length;

    if (aplicar) {
      const now = new Date();
      for (const a of r.agregar) {
        const res = await col.updateOne(
          { _id: `${a.fecha}|nacional` },
          {
            $setOnInsert: {
              fecha: a.fecha,
              ambito: 'nacional',
              tipo: a.tipo,
              descripcion: a.descripcion,
              fuente: FUENTE,
              verificado: true,
              habilitado: true,
              notas: `Agregado automáticamente desde el calendario oficial (${now.toISOString().slice(0, 10)}).`,
              createdAt: now,
              updatedAt: now,
            },
          },
          { upsert: true }
        );
        if (res.upsertedCount) resumen.agregados.push(`${a.fecha}  ${a.tipo}  ${a.descripcion}`);
      }
      if (r.confirmar.length) {
        await col.updateMany(
          { _id: { $in: r.confirmar.map((c) => c._id) }, verificado: false },
          { $set: { verificado: true, verificadoPor: 'feriados-oficiales', verificadoAt: now, updatedAt: now } }
        );
        resumen.confirmados.push(...r.confirmar.map((c) => `${c.fecha}  ${c.descripcion}`));
      }
    } else {
      resumen.pendientes.push(...r.agregar.map((a) => `falta en la maestra: ${a.fecha}  ${a.tipo}  ${a.descripcion}`));
    }
    resumen.pendientes.push(
      ...r.soloEnMaestra.map((m) => `en la maestra pero no en el oficial (¿traslado mal estimado?): ${m.fecha}  ${m.tipo}  ${m.descripcion}`),
      ...r.deshabilitados.map((d) => `oficial pero deshabilitado en la maestra: ${d.fecha}  ${d.oficial}`)
    );
  }
  return resumen;
}

module.exports = { revisarCalendarioOficial, parsearOficial, comparar, URL_OFICIAL, MAPA_TIPOS, COLECCION_ESTADO, ESTADO_ID };
