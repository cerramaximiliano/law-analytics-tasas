'use strict';
/**
 * IPC anterior a diciembre de 2016, empalmado con las series oficiales que republica datos.gob.ar. El IPC nacional
 * del INDEC (serie `ipc`, base dic-2016 = 100) empieza en 12/2016 y la API del INDEC no trae nada anterior; los criterios
 * de movilidad por IPC mensual del hub (law-analytics-server, `services/previsionalService.js`) necesitan los meses de antes.
 *
 * Tramos (variación mensual de cada serie; el nivel se arma hacia atrás desde 12/2016 = 100):
 *   hasta 12/2013        IPC-GBA base abril 2008 (INDEC)                       97.2_ING_2008_M_17
 *   1/2014 a 10/2015     IPC Nacional Urbano (INDEC)                           124.3_NGI_OCTU_0_20
 *   11/2015 a 4/2016     IPC de la Ciudad de Buenos Aires (sin dato del INDEC) 193.1_NIVEL_GENERAL_JULI_0_13
 *   5/2016 a 12/2016     IPC-GBA base diciembre 2016 (INDEC)                   103.1_I2N_2016_M_19
 *
 * Contrastado con un cálculo de BlueCorp del 2/12/2026 («IPC Precios al Consumidor o Costo de Vida», de 8/2007 a 12/2016):
 * coincide en todos los meses salvo 1/2014 (BlueCorp 1,10 %; IPC-NU 3,65 %), 11/2015 (1,29 % contra 1,95 %) y el redondeo a
 * un decimal de 12/2015 a 4/2016.
 *
 * Son series cerradas: se cargan una vez. `sincronizar` no consulta la fuente si la serie ya está completa.
 */
const SERIE = 'ipcEmpalmeHistorico';
const FUENTE = 'Empalme de series oficiales (datos.gob.ar): IPC-GBA 2008, IPC-NU, IPC CABA 11/2015-4/2016 e IPC-GBA 2016';
const TRAMOS = [
	{ clave: 'gba2008', id: '97.2_ING_2008_M_17', desde: '1993-02', hasta: '2013-12' },
	{ clave: 'ipcnu', id: '124.3_NGI_OCTU_0_20', desde: '2014-01', hasta: '2015-10' },
	{ clave: 'caba', id: '193.1_NIVEL_GENERAL_JULI_0_13', desde: '2015-11', hasta: '2016-04' },
	{ clave: 'gba2016', id: '103.1_I2N_2016_M_19', desde: '2016-05', hasta: '2016-12' },
];
const PRIMERO = '1993-01';
const ANCLA = '2016-12';

const mes = (p, d) => { const [a, m] = p.split('-').map(Number); const t = a * 12 + m - 1 + d; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const r6 = (x) => Math.round(x * 1e6) / 1e6;

/**
 * @param {Object<string, Object<string, number>>} series niveles por clave de tramo y período
 * @param {number} nivelAncla nivel de 12/2016 (100 en la serie `ipc`)
 * @returns {Array<{periodo, valor, tramo}>} de 1/1993 a 11/2016, en orden
 */
function empalmar(series, nivelAncla = 100) {
	const out = [];
	let nivel = nivelAncla;
	for (let p = ANCLA; p > PRIMERO; p = mes(p, -1)) {
		const t = TRAMOS.find((x) => p >= x.desde && p <= x.hasta);
		const s = series[t.clave] || {};
		const a = s[mes(p, -1)];
		const b = s[p];
		if (!(a > 0 && b > 0)) throw new Error(`falta ${t.id} ${a > 0 ? p : mes(p, -1)}`);
		nivel /= b / a;
		out.push({ periodo: mes(p, -1), valor: r6(nivel), tramo: t.clave });
	}
	return out.reverse();
}

async function sincronizar(opciones = {}) {
	const IndicesMensuales = require('../../../models/indicesMensuales');
	const logger = require('../../../utils/logger');
	const esperados = 12 * (2016 - 1993) + 11; // 1/1993 a 11/2016
	const hay = await IndicesMensuales.countDocuments({ serie: SERIE });
	if (hay >= esperados) return { status: 'success', message: 'completa', nuevos: 0 };
	const { leerDatosGob } = require('../tasas/indicesMensualesService');
	const series = {};
	for (const t of TRAMOS) series[t.clave] = Object.fromEntries((await leerDatosGob(t.id, `${mes(t.desde, -1)}-01`)).map((d) => [d.periodo, d.valor]));
	const ancla = await IndicesMensuales.findOne({ serie: 'ipc', periodo: ANCLA }).select('valor').lean();
	if (!ancla) return { status: 'error', message: `falta ipc ${ANCLA}` };
	const filas = empalmar(series, ancla.valor);
	if (!opciones.dryRun) {
		const ahora = new Date();
		await IndicesMensuales.bulkWrite(
			filas.map((x) => ({ updateOne: { filter: { serie: SERIE, periodo: x.periodo }, update: { $setOnInsert: { valor: x.valor, tipo: 'nivel', fuente: `${FUENTE} (${TRAMOS.find((t) => t.clave === x.tramo).id})`, provisorio: false, publicadoEn: ahora } }, upsert: true } })),
			{ ordered: false }
		);
		logger.info(`${SERIE}: cargados ${filas.length - hay} meses (${filas[0].periodo} a ${filas[filas.length - 1].periodo})`);
	}
	return { status: 'success', nuevos: filas.length - hay, desde: filas[0].periodo, hasta: filas[filas.length - 1].periodo, dryRun: !!opciones.dryRun };
}

module.exports = { SERIE, FUENTE, TRAMOS, empalmar, sincronizar };
