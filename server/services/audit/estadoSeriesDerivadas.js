'use strict';
/**
 * Estado de las series que el servicio deriva o mantiene para el haber reajustado y el retroactivo previsional, para el
 * reporte diario de tasas (mismo correo que las tasas, los datos previsionales y los índices mensuales):
 *  - `movilidadLey27426`: derivada de IPC y RIPTE; avisa si falta derivar un trimestre que ya se puede calcular, si un mes
 *    de `datosprevisionales` quedó sin su coeficiente o si lo guardado difiere de la serie;
 *  - `iclBcra`, `dolarMayorista`, `dolarMayoristaPromedio`: avisa si no tienen el mes en curso;
 *  - `ipcEmpalmeHistorico` y los coeficientes de período cerrado (`coefMovilidad.*`): avisa si están incompletos.
 */
const moment = require('moment');

const VENTANA_HORAS = 24;
const TOLERANCIA = 0.00015;
const IPC_HISTORICO_MESES = 287; // 1/1993 a 11/2016
const DESDE_DATOS = '2021-03';
const num = (n) => Number(n).toLocaleString('es-AR', { maximumFractionDigits: 6 });
const mes = (p, d) => { const [a, m] = p.split('-').map(Number); const t = a * 12 + m - 1 + d; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const TRIMESTRE = new Set(['03', '06', '09', '12']);

/** Último trimestre de la ley 27.426 que ya se puede calcular: el índice de seis meses antes tiene que estar publicado. */
function ultimoTrimestreCalculable(ipcUltimo, ripteUltimo) {
	if (!ipcUltimo || !ripteUltimo) return null;
	let p = mes(ipcUltimo < ripteUltimo ? ipcUltimo : ripteUltimo, 6);
	while (!TRIMESTRE.has(p.slice(5))) p = mes(p, -1);
	return p;
}

/**
 * Función pura.
 * @param {object} d
 * @param {{serie: Array<{periodo, valor, novedadEn?}>, ipcUltimo: string, ripteUltimo: string, datos: Array<{periodo, valor?}>}} d.ley27426
 *        `datos`: los meses de `datosprevisionales` que existen (con el campo, si lo tienen)
 * @param {Array<{serie, descripcion, ultimo: {periodo, valor}|null}>} d.mensuales  ICL y dólar
 * @param {{cantidad: number}} d.ipcHistorico
 * @param {{enBase: number, enArchivo: number, series: number}} d.coeficientes
 */
function armarEstadoDerivadas(d, ahora = new Date()) {
	const filas = [];
	const desde = moment(ahora).subtract(VENTANA_HORAS, 'hours');
	// ── ley 27.426
	const L = d.ley27426 || { serie: [], datos: [] };
	const serie = [...(L.serie || [])].sort((a, b) => (a.periodo < b.periodo ? -1 : 1));
	const porPeriodo = new Map(serie.map((x) => [x.periodo, x.valor]));
	const ultimo = serie[serie.length - 1] || null;
	const esperado = ultimoTrimestreCalculable(L.ipcUltimo, L.ripteUltimo);
	const problemas = [];
	if (!ultimo) problemas.push('la serie no está cargada');
	else if (esperado && ultimo.periodo < esperado) problemas.push(`falta derivar ${esperado}`);
	const sinCampo = [];
	const distintos = [];
	for (const x of L.datos || []) {
		if (x.periodo < DESDE_DATOS || !TRIMESTRE.has(x.periodo.slice(5)) || !porPeriodo.has(x.periodo)) continue;
		if (!(x.valor > 0)) sinCampo.push(x.periodo);
		else if (Math.abs(x.valor - porPeriodo.get(x.periodo)) > TOLERANCIA) distintos.push(x.periodo);
	}
	if (sinCampo.length) problemas.push(`datosprevisionales sin el coeficiente de ${sinCampo.join(', ')}`);
	if (distintos.length) problemas.push(`datosprevisionales difiere de la serie en ${distintos.join(', ')}`);
	const nuevos = serie.filter((x) => x.novedadEn && moment(x.novedadEn).isSameOrAfter(desde));
	filas.push({
		serie: 'movilidadLey27426', descripcion: 'Ley 27.426, coeficiente trimestral (derivado de IPC y RIPTE)',
		ultimoPeriodo: ultimo ? ultimo.periodo : '—', valor: ultimo ? ultimo.valor : null,
		alerta: problemas.length > 0, estado: problemas.length ? problemas.join('; ') : 'Al día',
		novedad: nuevos.length && nuevos.length <= 4 ? nuevos.map((x) => `${x.periodo} nuevo: ${num(x.valor)}`).join('; ') : nuevos.length ? `${nuevos.length} trimestres cargados` : '',
	});
	// ── series mensuales del mes en curso (ICL y dólar): desde el día 3 tienen que traer el mes
	const m = moment(ahora);
	const mesEsperado = (m.date() >= 3 ? m : m.clone().subtract(1, 'month')).format('YYYY-MM');
	for (const s of d.mensuales || []) {
		const atrasada = !s.ultimo || s.ultimo.periodo < mesEsperado;
		filas.push({
			serie: s.serie, descripcion: s.descripcion, ultimoPeriodo: s.ultimo ? s.ultimo.periodo : '—', valor: s.ultimo ? s.ultimo.valor : null,
			alerta: atrasada, estado: atrasada ? `Atrasada: falta ${mesEsperado}` : 'Al día', novedad: '',
		});
	}
	// ── series cerradas
	const h = d.ipcHistorico || { cantidad: 0 };
	filas.push({
		serie: 'ipcEmpalmeHistorico', descripcion: 'IPC anterior a 12/2016 (empalme de series oficiales)', ultimoPeriodo: '2016-11', valor: null,
		alerta: h.cantidad < IPC_HISTORICO_MESES, estado: h.cantidad < IPC_HISTORICO_MESES ? `Incompleta: ${h.cantidad} de ${IPC_HISTORICO_MESES} meses` : `Completa (${h.cantidad} meses)`, novedad: '',
	});
	const c = d.coeficientes || { enBase: 0, enArchivo: 0, series: 0 };
	filas.push({
		serie: 'coefMovilidad', descripcion: `Coeficientes de movilidad de período cerrado (${c.series} series)`, ultimoPeriodo: '—', valor: null,
		alerta: c.enBase < c.enArchivo, estado: c.enBase < c.enArchivo ? `Faltan ${c.enArchivo - c.enBase} de ${c.enArchivo} valores` : `Completos (${c.enBase} valores)`, novedad: '',
	});
	const conAlerta = filas.filter((f) => f.alerta);
	const conNovedad = filas.filter((f) => f.novedad);
	const partes = [...conNovedad.map((f) => `${f.descripcion.split(',')[0]}: ${f.novedad}`), ...conAlerta.map((f) => `${f.descripcion.split(' (')[0]}: ${f.estado}`)];
	return { nivel: conAlerta.length ? 'alerta' : 'ok', titular: partes.join(' · '), filas, alertas: conAlerta.length, novedades: conNovedad.length };
}

async function obtenerEstadoSeriesDerivadas({ ahora = new Date() } = {}) {
	const IndicesMensuales = require('../../models/indicesMensuales');
	const DatosPrevisionales = require('../../models/datosprevisionales');
	const { SERIES_MENSUALES } = require('../scrapers/tasas/indicesMensualesService');
	const { PREFIJO, tablasDelArchivo } = require('../scrapers/previsional/coeficientesMovilidad');
	const ultimoDe = async (serie) => IndicesMensuales.findOne({ serie }).sort({ periodo: -1 }).select('periodo valor').lean();
	const [serie, ipc, ripte, docs] = await Promise.all([
		IndicesMensuales.find({ serie: 'movilidadLey27426' }).select('periodo valor novedadEn').lean(),
		ultimoDe('ipc'), ultimoDe('ripte'),
		DatosPrevisionales.find({ fecha: { $gte: new Date(`${DESDE_DATOS}-01T00:00:00.000Z`) } }).select('fecha movilidadLey27426').lean(),
	]);
	const mensuales = [];
	for (const s of ['iclBcra', 'dolarMayorista', 'dolarMayoristaPromedio']) mensuales.push({ serie: s, descripcion: (SERIES_MENSUALES[s] || {}).descripcion || s, ultimo: await ultimoDe(s) });
	const tablas = tablasDelArchivo();
	return armarEstadoDerivadas({
		ley27426: { serie, ipcUltimo: ipc && ipc.periodo, ripteUltimo: ripte && ripte.periodo, datos: docs.map((x) => ({ periodo: new Date(x.fecha).toISOString().slice(0, 7), valor: x.movilidadLey27426 })) },
		mensuales,
		ipcHistorico: { cantidad: await IndicesMensuales.countDocuments({ serie: 'ipcEmpalmeHistorico' }) },
		coeficientes: {
			series: Object.keys(tablas).length,
			enArchivo: Object.values(tablas).reduce((a, t) => a + Object.keys(t).length, 0),
			enBase: await IndicesMensuales.countDocuments({ serie: { $in: Object.keys(tablas).map((k) => PREFIJO + k) } }),
		},
	}, ahora);
}

function htmlEstadoDerivadas(e) {
	if (!e || !e.filas || !e.filas.length) return '';
	const celda = 'padding: 8px;';
	const filas = e.filas.map((f) => `
          <tr>
            <td style="${celda}">${f.descripcion}</td>
            <td style="${celda} text-align: center;">${f.ultimoPeriodo}</td>
            <td style="${celda} text-align: right;">${f.valor === null || f.valor === undefined ? '—' : num(f.valor)}</td>
            <td style="${celda} color: ${f.alerta ? 'red' : 'green'}; font-weight: ${f.alerta ? 'bold' : 'normal'};">${f.estado}</td>
            <td style="${celda}${f.novedad ? ' color: #b45309; font-weight: bold;' : ''}">${f.novedad || '—'}</td>
          </tr>`).join('');
	return `
        <h3>Series derivadas y del haber reajustado</h3>
        <table border="1" cellpadding="5" cellspacing="0" style="border-collapse: collapse; width: 100%;">
          <tr style="background-color: #f2f2f2;">
            <th style="text-align: left; ${celda}">Serie</th>
            <th style="${celda}">Último período</th>
            <th style="${celda}">Valor</th>
            <th style="text-align: left; ${celda}">Estado</th>
            <th style="text-align: left; ${celda}">Novedades (últimas ${VENTANA_HORAS} h)</th>
          </tr>${filas}
        </table>`;
}

function textoEstadoDerivadas(e) {
	if (!e || !e.filas || !e.filas.length) return '';
	return ['SERIES DERIVADAS Y DEL HABER REAJUSTADO', ...e.filas.map((f) => `- ${f.descripcion}: ${f.ultimoPeriodo}${f.valor === null || f.valor === undefined ? '' : ` = ${num(f.valor)}`} · ${f.alerta ? `ALERTA, ${f.estado}` : f.estado}${f.novedad ? ` · ${f.novedad}` : ''}`)].join('\n');
}

module.exports = { ultimoTrimestreCalculable, armarEstadoDerivadas, obtenerEstadoSeriesDerivadas, htmlEstadoDerivadas, textoEstadoDerivadas };
