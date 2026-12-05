'use strict';
/**
 * Serie DERIVADA de la fórmula de movilidad de la ley 27.426 (art. 1): lo que habría dado cada trimestre si la ley
 * hubiera seguido vigente. La usan tres criterios del retroactivo previsional del hub (law-analytics-server,
 * `services/previsionalService.js`): la continuidad de la ley 27.426, el mayor entre la ley y el aumento general, y la
 * ley 27.426 con 3 meses de atraso.
 *
 *   aumento de marzo / junio / septiembre / diciembre =
 *     70 % de la variación del IPC + 30 % de la variación del RIPTE del trimestre cerrado seis meses antes
 *
 * No es una fuente: se calcula con las series oficiales que este servicio mantiene en `indicesmensuales` (`ipc` del INDEC
 * y `ripte` de la Secretaría de Trabajo). Se guarda en dos lugares:
 *  - `indicesmensuales`, serie `movilidadLey27426`: un valor por trimestre desde 3/2018, hasta el último que se puede
 *    calcular con los índices publicados (llega unos meses más allá de hoy: el criterio con 3 meses de atraso lo necesita);
 *  - `datosprevisionales.movilidadLey27426`: desde 3/2021, en los meses que ya tienen documento (2020 se cargó a mano y no
 *    se toca).
 * Corre después de cada actualización de las series mensuales (`indicesMensualesService.actualizarTodas`). Antes de escribir
 * calibra contra los ocho aumentos reales de 2018-2019; si no los reproduce, no escribe. Un valor ya guardado no se pisa:
 * si el recalculado difiere (la fuente revisó un índice), se informa y queda a decisión de una persona.
 */
const SERIE = 'movilidadLey27426';
const FUENTE = 'Derivada: 70 % IPC (INDEC) + 30 % RIPTE (Secretaría de Trabajo), ley 27.426 art. 1';
const DESDE = '2018-03';
const DESDE_DATOS = '2021-03';
const CALIBRA_HASTA = '2019-12';
const TOLERANCIA = 0.00015;

const mes = (p, d) => { const [a, m] = p.split('-').map(Number); const t = a * 12 + m - 1 + d; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const r4 = (x) => Math.round(x * 1e4) / 1e4;

/** Aumento que la fórmula da en `periodo` (YYYY-MM); null si falta algún índice. */
function formula(ipc, ripte, periodo) {
	const fin = mes(periodo, -6);
	const ini = mes(periodo, -9);
	if (![ipc[ini], ipc[fin], ripte[ini], ripte[fin]].every((v) => v > 0)) return null;
	return r4(1 + 0.7 * (ipc[fin] / ipc[ini] - 1) + 0.3 * (ripte[fin] / ripte[ini] - 1));
}

/** Todos los trimestres seguidos que se pueden calcular desde 3/2018. */
function calcularSerie(ipc, ripte) {
	const out = [];
	for (let p = DESDE; ; p = mes(p, 3)) {
		const valor = formula(ipc, ripte, p);
		if (valor === null) break;
		out.push({ periodo: p, valor });
	}
	return out;
}

/** Compara lo calculado para 2018-2019 con los aumentos que efectivamente se pagaron (`movilidadGeneral`). */
function calibrar(serie, reales) {
	const out = [];
	for (let p = DESDE; p <= CALIBRA_HASTA; p = mes(p, 3)) {
		const c = serie.find((x) => x.periodo === p);
		const real = reales[p];
		out.push({ periodo: p, calculado: c ? c.valor : null, real: real === undefined ? null : real, ok: !!c && real > 0 && Math.abs(c.valor - real) <= TOLERANCIA });
	}
	return out;
}

/**
 * Qué hay que escribir: los trimestres que faltan en cada destino, y los que difieren de lo guardado (no se escriben).
 * @param {Array<{periodo, valor}>} serie
 * @param {Object<string, number>} enIndices  valores ya guardados en `indicesmensuales`
 * @param {Object<string, {id, valor}>} enDatos documentos de `datosprevisionales` por período (valor: el campo, si está)
 */
function planificar(serie, enIndices, enDatos) {
	const plan = { indices: [], datos: [], diferencias: [] };
	for (const { periodo, valor } of serie) {
		const a = enIndices[periodo];
		if (a === undefined || a === null) plan.indices.push({ periodo, valor });
		else if (Math.abs(a - valor) > TOLERANCIA) plan.diferencias.push({ destino: 'indicesmensuales', periodo, guardado: a, calculado: valor });
		const d = enDatos[periodo];
		if (periodo < DESDE_DATOS || !d) continue;
		if (d.valor === undefined || d.valor === null) plan.datos.push({ periodo, valor, id: d.id });
		else if (Math.abs(d.valor - valor) > TOLERANCIA) plan.diferencias.push({ destino: 'datosprevisionales', periodo, guardado: d.valor, calculado: valor });
	}
	return plan;
}

async function sincronizar(opciones = {}) {
	const IndicesMensuales = require('../../../models/indicesMensuales');
	const DatosPrevisionales = require('../../../models/datosprevisionales');
	const logger = require('../../../utils/logger');
	const leer = async (serie) => Object.fromEntries((await IndicesMensuales.find({ serie }).select('periodo valor').lean()).map((x) => [x.periodo, x.valor]));
	const [ipc, ripte, guardados] = await Promise.all([leer('ipc'), leer('ripte'), leer(SERIE)]);
	const docs = await DatosPrevisionales.find({ fecha: { $gte: new Date(`${DESDE}-01T00:00:00.000Z`) } }).select('fecha movilidadGeneral movilidadLey27426').lean();
	const periodoDe = (f) => new Date(f).toISOString().slice(0, 7);
	const serie = calcularSerie(ipc, ripte);
	const calibracion = calibrar(serie, Object.fromEntries(docs.map((d) => [periodoDe(d.fecha), d.movilidadGeneral])));
	if (!calibracion.every((x) => x.ok)) {
		const mal = calibracion.filter((x) => !x.ok).map((x) => `${x.periodo}: calculado ${x.calculado}, real ${x.real}`).join('; ');
		logger.error(`${SERIE}: la fórmula no reproduce los aumentos reales de 2018-2019 (${mal}); no se escribe nada`);
		return { status: 'error', message: `calibración fallida: ${mal}`, calibracion };
	}
	const plan = planificar(serie, guardados, Object.fromEntries(docs.map((d) => [periodoDe(d.fecha), { id: d._id, valor: d.movilidadLey27426 }])));
	for (const x of plan.diferencias) logger.warn(`${SERIE} ${x.periodo}: en ${x.destino} hay ${x.guardado} y la fórmula da ahora ${x.calculado}; no se modifica`);
	if (!opciones.dryRun) {
		const ahora = new Date();
		if (plan.indices.length) {
			await IndicesMensuales.bulkWrite(
				plan.indices.map((x) => ({ updateOne: { filter: { serie: SERIE, periodo: x.periodo }, update: { $setOnInsert: { valor: x.valor, tipo: 'coeficiente', fuente: FUENTE, norma: 'Ley 27.426, art. 1', provisorio: false, publicadoEn: ahora, novedadEn: ahora, novedadTipo: 'nuevo' } }, upsert: true } })),
				{ ordered: false }
			);
		}
		for (const x of plan.datos) await DatosPrevisionales.updateOne({ _id: x.id, movilidadLey27426: { $in: [null, undefined] } }, { $set: { movilidadLey27426: x.valor } });
		if (plan.indices.length || plan.datos.length) logger.info(`${SERIE}: ${plan.indices.length} trimestre(s) nuevos en indicesmensuales (${plan.indices.map((x) => x.periodo).join(', ') || '—'}) y ${plan.datos.length} en datosprevisionales (${plan.datos.map((x) => x.periodo).join(', ') || '—'})`);
	}
	return { status: 'success', ultimo: serie.length ? serie[serie.length - 1].periodo : null, plan: { indices: plan.indices, datos: plan.datos.map(({ periodo, valor }) => ({ periodo, valor })), diferencias: plan.diferencias }, calibracion, dryRun: !!opciones.dryRun };
}

module.exports = { SERIE, FUENTE, formula, calcularSerie, calibrar, planificar, sincronizar };
