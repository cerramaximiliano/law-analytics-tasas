'use strict';
/**
 * Coeficientes de movilidad de índices de período cerrado que usa el haber reajustado del hub (law-analytics-server,
 * `services/previsionalService.js`): fallos y fórmulas que BlueCorp aplica con valores propios (Giménez, Palavecino,
 * Trosarelli, Algarbe, Soroet, Tobler, ley 27.609 con IPC punta a punta, promedio SIJP, dólar mayorista sin bajas…).
 * No tienen fuente que consultar: se leyeron mes a mes de liquidaciones y de cálculos propios en BlueCorp y están
 * versionados en `server/data/previsional/coeficientes-movilidad.json`.
 *
 * Se guardan en `indicesmensuales`, una serie por criterio (`coefMovilidad.<criterio>`, tipo `coeficiente`), para que el
 * hub los lea de la base. La carga es idempotente: agrega lo que falta y no pisa lo guardado; si un valor del archivo
 * difiere del de la base, lo informa. Para corregir o agregar un coeficiente se edita el archivo (y, si ya estaba
 * guardado, se corrige a mano el documento: una diferencia no se resuelve sola).
 */
const PREFIJO = 'coefMovilidad.';
const FUENTE = 'Leído de BlueCorp (liquidaciones y cálculos propios); law-analytics-tasas server/data/previsional/coeficientes-movilidad.json';

const tablasDelArchivo = () => require('../../../data/previsional/coeficientes-movilidad.json').tablas;

/**
 * @param {Object<string, Object<string, number>>} tablas  criterio → período → coeficiente
 * @param {Object<string, Object<string, number>>} guardado serie (con prefijo) → período → valor
 */
function planificar(tablas, guardado) {
	const plan = { nuevos: [], diferencias: [] };
	for (const [criterio, tabla] of Object.entries(tablas)) {
		const serie = PREFIJO + criterio;
		const g = guardado[serie] || {};
		for (const [periodo, valor] of Object.entries(tabla)) {
			if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo) || !(valor > 0)) throw new Error(`${criterio} ${periodo}: valor inválido`);
			if (g[periodo] === undefined || g[periodo] === null) plan.nuevos.push({ serie, periodo, valor });
			else if (Math.abs(g[periodo] - valor) > 1e-9) plan.diferencias.push({ serie, periodo, guardado: g[periodo], archivo: valor });
		}
	}
	return plan;
}

async function sincronizar(opciones = {}) {
	const IndicesMensuales = require('../../../models/indicesMensuales');
	const logger = require('../../../utils/logger');
	const tablas = opciones.tablas || tablasDelArchivo();
	const docs = await IndicesMensuales.find({ serie: { $in: Object.keys(tablas).map((k) => PREFIJO + k) } }).select('serie periodo valor').lean();
	const guardado = {};
	for (const d of docs) (guardado[d.serie] = guardado[d.serie] || {})[d.periodo] = d.valor;
	const plan = planificar(tablas, guardado);
	for (const x of plan.diferencias) logger.warn(`${x.serie} ${x.periodo}: en la base hay ${x.guardado} y en el archivo ${x.archivo}; no se modifica`);
	if (!opciones.dryRun && plan.nuevos.length) {
		const ahora = new Date();
		await IndicesMensuales.bulkWrite(
			plan.nuevos.map((x) => ({ updateOne: { filter: { serie: x.serie, periodo: x.periodo }, update: { $setOnInsert: { valor: x.valor, tipo: 'coeficiente', fuente: FUENTE, provisorio: false, publicadoEn: ahora } }, upsert: true } })),
			{ ordered: false }
		);
		logger.info(`coeficientes de movilidad: ${plan.nuevos.length} valores nuevos en ${new Set(plan.nuevos.map((x) => x.serie)).size} serie(s)`);
	}
	return { status: 'success', series: Object.keys(tablas).length, nuevos: plan.nuevos.length, diferencias: plan.diferencias, dryRun: !!opciones.dryRun };
}

module.exports = { PREFIJO, FUENTE, planificar, sincronizar, tablasDelArchivo };
