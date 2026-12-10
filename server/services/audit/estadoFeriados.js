/**
 * Estado de la tarea `feriados-oficiales` para el reporte diario de tasas y datos previsionales
 * (utils/verificadorTasas.js). La tarea corre los lunes y deja su última corrida en el documento
 * `oficiales` de `feriados-tareas` (services/feriados/feriadosOficialesService.js).
 *
 * Niveles: 'alerta' (la última corrida falló o no corre hace más de 8 días), 'aviso' (hay días para
 * revisar a mano, o todavía no hay corridas), 'ok'.
 */

const mongoose = require('mongoose');
const moment = require('moment-timezone');

const TZ = 'America/Argentina/Buenos_Aires';
const DIAS_SIN_CORRER = 8;

/** @param {object} o — { doc: documento de la última corrida (o null), ahora } */
function armarEstadoFeriados({ doc, ahora = new Date() }) {
	if (!doc || !doc.actualizado) {
		return { nivel: 'aviso', titular: 'feriados: sin corridas registradas del control contra el calendario oficial', problemas: [], avisos: ['sin corridas registradas'], corrida: null };
	}
	const dias = Math.floor((ahora - new Date(doc.actualizado)) / 864e5);
	const corrida = {
		fecha: moment(doc.actualizado).tz(TZ).format('YYYY-MM-DD HH:mm'),
		dias,
		ok: doc.ok !== false,
		error: doc.error || null,
		anios: doc.anios || {},
		agregados: doc.agregados || [],
		confirmados: doc.confirmados || [],
		pendientes: doc.pendientes || [],
	};
	const problemas = [];
	const avisos = [];
	if (!corrida.ok) problemas.push(`feriados: falló el control contra el calendario oficial (${corrida.error})`);
	if (dias > DIAS_SIN_CORRER) problemas.push(`feriados: el control contra el calendario oficial no corre hace ${dias} días`);
	if (corrida.ok && corrida.pendientes.length) avisos.push(`feriados: ${corrida.pendientes.length} días para revisar en el calendario judicial`);
	const nivel = problemas.length ? 'alerta' : avisos.length ? 'aviso' : 'ok';
	const titular = problemas[0] || avisos[0] || 'feriados al día con el calendario oficial';
	return { nivel, titular, problemas, avisos, corrida };
}

async function obtenerEstadoFeriados({ ahora = new Date() } = {}) {
	const doc = await mongoose.connection.db.collection('feriados-tareas').findOne({ _id: 'oficiales' });
	return armarEstadoFeriados({ doc, ahora });
}

const COLOR = { alerta: '#d9534f', aviso: '#b8860b', ok: '#5cb85c' };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const ADMIN_URL = 'https://dashboard.lawanalytics.app/admin/causas/plazos?tab=feriados';

function aniosTexto(anios) {
	return Object.entries(anios)
		.map(([y, v]) => (typeof v === 'string' ? `${y}: ${v}` : `${y}: ${v.oficiales} oficiales, coincide${v.agregar || v.soloEnMaestra ? ' con diferencias' : ''}`))
		.join(' · ') || '—';
}

function filas(e) {
	const c = e.corrida;
	if (!c) return [['Última corrida', 'ninguna (corre los lunes 9:20)']];
	const f = [
		['Última corrida', `${c.fecha} (hace ${c.dias} ${c.dias === 1 ? 'día' : 'días'}) · ${c.ok ? 'se procesó bien' : `ERROR: ${c.error}`}`],
	];
	if (c.ok) {
		f.push(['Años revisados', aniosTexto(c.anios)]);
		f.push(['Agregados en esa corrida', c.agregados.length ? c.agregados.join('; ') : 'ninguno']);
		if (c.confirmados.length) f.push(['Confirmados en esa corrida', c.confirmados.join('; ')]);
		f.push(['Para revisar a mano', c.pendientes.length ? c.pendientes.join('; ') : 'nada']);
	}
	return f;
}

function htmlEstadoFeriados(e) {
	if (!e || e.nivel === 'error') return `<h3>Feriados judiciales</h3><p style="color:${COLOR.alerta}">No se pudo leer el estado: ${esc(e ? e.mensaje : 'sin datos')}</p>`;
	const lista = [...e.problemas, ...e.avisos];
	return `
          <h3>Feriados judiciales (control contra el calendario oficial)</h3>
          <p style="color:${COLOR[e.nivel]}; font-weight:bold">${esc(e.nivel === 'ok' ? `Al día: ${e.titular}` : lista.join(' · '))}</p>
          <table border="1" cellpadding="5" cellspacing="0" style="border-collapse: collapse; width: 100%;">
            ${filas(e).map(([k, v]) => `<tr><td style="padding: 8px; width: 30%;"><strong>${esc(k)}</strong></td><td style="padding: 8px;">${esc(v)}</td></tr>`).join('\n            ')}
          </table>
          <p style="font-size: 12px; color: #666;">Compara la maestra de días inhábiles con argentina.gob.ar todos los lunes a las 9:20 y agrega los feriados nacionales y puentes que falten. <a href="${ADMIN_URL}">Abrir el calendario en la admin</a>.</p>`;
}

function textoEstadoFeriados(e) {
	if (!e || e.nivel === 'error') return `FERIADOS JUDICIALES: no se pudo leer el estado (${e ? e.mensaje : 'sin datos'})`;
	return ['FERIADOS JUDICIALES', `Estado: ${e.nivel.toUpperCase()} · ${[...e.problemas, ...e.avisos].join(' · ') || e.titular}`, ...filas(e).map(([k, v]) => `- ${k}: ${v}`)].join('\n        ');
}

module.exports = { armarEstadoFeriados, obtenerEstadoFeriados, htmlEstadoFeriados, textoEstadoFeriados };
