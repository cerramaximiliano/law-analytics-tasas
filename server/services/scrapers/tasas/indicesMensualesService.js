'use strict';
/**
 * Series mensuales → colección IndicesMensuales (backlog la-ads ítem 7, D3 etapa 2).
 *
 * Fuentes:
 *  - BCRA API v4: inflación mensual (variable 27, IPC INDEC), fecha = último día del mes.
 *  - datos.gob.ar (apis.datos.gob.ar/series): RIPTE, IPC nivel, SMVM, haber mínimo.
 *  - Fuentes primarias que mandan sobre la republicación de datos.gob.ar (`oficial`): la página
 *    de la Secretaría de Trabajo para el RIPTE y el Catálogo API-INDEC para el IPC.
 *
 * Las series usables como tasa en un tramo (variacionMensual, indiceMensual) también tienen
 * TasasConfig, para que el hub las liste y elija la fórmula. Las de 'valor' (SMVM, haber
 * mínimo) son para topes y pisos (ART, previsional) y no se ofrecen como tasa.
 */

const axios = require('axios');
const https = require('https');
const moment = require('moment');
const IndicesMensuales = require('../../../models/indicesMensuales');
const logger = require('../../../utils/logger');
const { CATALOGO_TASAS } = require('../../../utils/tasasIndices');

const SERIES_MENSUALES = {
	inflacionMensual: {
		origen: 'bcra', id: '27', tipo: 'variacion', tipoIndice: 'variacionMensual',
		descripcion: 'Inflación mensual (IPC INDEC, vía BCRA)', fuente: 'BCRA API variable 27', desde: '1943-01-01',
	},
	ripte: {
		origen: 'datosgob', id: '158.1_REPTE_0_0_5', tipo: 'nivel', tipoIndice: 'indiceMensual',
		descripcion: 'RIPTE (Remuneración Imponible Promedio de los Trabajadores Estables)',
		fuente: 'datos.gob.ar 158.1_REPTE_0_0_5', desde: '1994-07-01', provisoriosUltimos: 2,
		// La serie de datos.gob.ar es una republicación: llega más tarde que la página de la
		// Secretaría de Trabajo y puede traer errores (el 23/11/2026 no tenía 9/2026 y repetía en
		// 8/2026 el valor de junio). Los meses que publica la página oficial mandan.
		oficial: 'ripteTrabajo',
	},
	ipc: {
		origen: 'datosgob', id: '148.3_INIVELNAL_DICI_M_26', tipo: 'nivel', tipoIndice: 'indiceMensual',
		descripcion: 'IPC nacional nivel general (INDEC, base dic-2016 = 100)',
		fuente: 'datos.gob.ar 148.3_INIVELNAL_DICI_M_26', desde: '2016-12-01',
		// El INDEC publica la serie en su propia API (beta desde 11/2026, con token): manda sobre
		// la republicación. Sin token o si la API falla, se sigue con datos.gob.ar.
		oficial: 'ipcIndec',
	},
	smvm: {
		origen: 'datosgob', id: '57.1_SMVMM_0_M_34', tipo: 'valor', tipoIndice: 'valorMensual',
		descripcion: 'Salario mínimo, vital y móvil mensual', fuente: 'datos.gob.ar 57.1_SMVMM_0_M_34', desde: '1988-01-01',
	},
	haberMinimo: {
		origen: 'datosgob', id: '58.1_MP_0_M_24', tipo: 'valor', tipoIndice: 'valorMensual',
		descripcion: 'Haber mínimo previsional', fuente: 'datos.gob.ar 58.1_MP_0_M_24', desde: '1994-01-01',
	},
	// Índice de salarios de INDEC (nivel general, base octubre 2016). Lo usa la movilidad «salarios INDEC semestral» del
	// haber reajustado: el índice del mes sobre el de seis meses antes reproduce los coeficientes de BlueCorp en 19 de 19
	// semestres de 7/2017 a 7/2026. No es una tasa: no lleva TasasConfig.
	salariosIndec: {
		origen: 'datosgob', id: '149.1_TL_INDIIOS_OCTU_0_21', tipo: 'nivel', tipoIndice: 'indiceMensual', sinConfig: true,
		descripcion: 'Índice de salarios, nivel general (INDEC, base oct-2016 = 100)',
		fuente: 'datos.gob.ar 149.1_TL_INDIIOS_OCTU_0_21', desde: '2016-10-01', provisoriosUltimos: 1,
	},
	// Dólar mayorista (Com. A 3500): el BCRA lo publica por día. BlueCorp arma su índice «Dólar Mayorista Com A 3500
	// BCRA» con el primer valor del mes hasta 2/2019 y desde 2025, y con el promedio del mes de 3/2019 a 12/2024
	// (contrastado mes a mes con un cálculo suyo del 02/12/2026). Se guardan las dos series. No son tasas: sin TasasConfig.
	dolarMayorista: {
		origen: 'bcra', id: '5', tipo: 'nivel', tipoIndice: 'indiceMensual', sinConfig: true, agregacion: 'primeroDelMes',
		descripcion: 'Dólar mayorista, Com. A 3500 (BCRA), primer valor del mes',
		fuente: 'BCRA API variable 5', desde: '2002-03-01',
	},
	// Índice para Contratos de Locación (ley 27.551), BCRA. BlueCorp arma con él sus índices «Ley 27551 BCRA Corregido»:
	// el aumento mensual de un mes es el ICL del día 1 de dos meses después sobre el del día 1 del mes siguiente, y el
	// trimestral, sobre el del día 1 del mes anterior (22 de 22 y 11 de 11 coeficientes de cálculos suyos del 2/12/2026).
	// No es una tasa: sin TasasConfig.
	iclBcra: {
		origen: 'bcra', id: '40', tipo: 'nivel', tipoIndice: 'indiceMensual', sinConfig: true, agregacion: 'primeroDelMes',
		descripcion: 'Índice para Contratos de Locación, ley 27.551 (BCRA), primer valor del mes',
		fuente: 'BCRA API variable 40', desde: '2020-07-01',
	},
	dolarMayoristaPromedio: {
		origen: 'bcra', id: '5', tipo: 'nivel', tipoIndice: 'indiceMensual', sinConfig: true, agregacion: 'promedioDelMes',
		descripcion: 'Dólar mayorista, Com. A 3500 (BCRA), promedio del mes',
		fuente: 'BCRA API variable 5', desde: '2002-03-01', provisoriosUltimos: 1,
	},
};

const httpsAgent = new https.Agent({ rejectUnauthorized: false });
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function conReintentos(fn, intentos = 3) {
	let ultimo;
	for (let i = 1; i <= intentos; i++) {
		try {
			return await fn();
		} catch (e) {
			ultimo = e;
			if (i < intentos) await esperar(2000 * i);
		}
	}
	throw ultimo;
}

/**
 * Series de 'valor' (monto vigente): completa los meses sin publicación repitiendo el último
 * valor, desde el primer período hasta el último publicado (puede ser futuro si ya se decretó).
 * @returns {Array<{periodo:string, valor:number, rellenoDesde?:string}>}
 */
function completarValoresVigentes(datos) {
	const orden = [...datos].sort((a, b) => (a.periodo < b.periodo ? -1 : 1));
	if (!orden.length) return [];
	const porPeriodo = new Map(orden.map((d) => [d.periodo, d]));
	const out = [];
	let vigente = orden[0];
	const ultimo = orden[orden.length - 1].periodo;
	for (let m = moment.utc(orden[0].periodo, 'YYYY-MM'); m.format('YYYY-MM') <= ultimo; m.add(1, 'month')) {
		const p = m.format('YYYY-MM');
		if (porPeriodo.has(p)) {
			vigente = porPeriodo.get(p);
			out.push({ periodo: p, valor: vigente.valor });
		} else {
			out.push({ periodo: p, valor: vigente.valor, rellenoDesde: vigente.periodo });
		}
	}
	return out;
}

/**
 * Serie diaria → promedio simple de los valores publicados en cada mes (6 decimales). Función pura.
 * @param {Array<{periodo:string, valor:number, fecha:string}>} diarios
 * @returns {Array<{periodo:string, valor:number}>}
 */
function promedioDelMes(diarios) {
	const porMes = new Map();
	for (const d of diarios) {
		if (!d || !d.fecha || !Number.isFinite(d.valor)) continue;
		const m = porMes.get(d.periodo) || { suma: 0, n: 0 };
		m.suma += d.valor;
		m.n += 1;
		porMes.set(d.periodo, m);
	}
	return [...porMes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([periodo, m]) => ({ periodo, valor: Math.round((m.suma / m.n) * 1e6) / 1e6 }));
}

/**
 * Variable del BCRA entre dos fechas, del dato más viejo al más nuevo. La API devuelve hasta 3.000 filas por pedido:
 * las series diarias largas se leen por páginas.
 * @returns {Array<{periodo:string, valor:number, fecha:string}>}
 */
async function leerBCRA(id, desde, hasta) {
	const LIMITE = 3000;
	const filas = [];
	for (let offset = 0; offset < 60000; offset += LIMITE) {
		const url = `https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/${id}?desde=${desde}&hasta=${hasta}&limit=${LIMITE}&offset=${offset}`;
		const resp = await conReintentos(() => axios.get(url, { headers: { Accept: 'application/json' }, httpsAgent, timeout: 30000 }));
		const r = resp.data.results || [];
		const detalle = r.length && r[0].detalle ? r[0].detalle : [];
		filas.push(...detalle);
		if (detalle.length < LIMITE) break;
	}
	return filas
		.map((d) => ({ periodo: d.fecha.slice(0, 7), valor: parseFloat(d.valor), fecha: d.fecha.slice(0, 10) }))
		.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
}

/**
 * Serie diaria → un valor por mes: el del primer día con publicación. Función pura.
 * @param {Array<{periodo:string, valor:number, fecha:string}>} diarios
 * @returns {Array<{periodo:string, valor:number}>}
 */
function primerValorDelMes(diarios) {
	const porMes = new Map();
	for (const d of diarios) {
		if (!d || !d.fecha || !Number.isFinite(d.valor)) continue;
		const previo = porMes.get(d.periodo);
		if (!previo || d.fecha < previo.fecha) porMes.set(d.periodo, d);
	}
	return [...porMes.values()].sort((a, b) => (a.periodo < b.periodo ? -1 : 1)).map((d) => ({ periodo: d.periodo, valor: d.valor }));
}

/** @returns {Array<{periodo:string, valor:number}>} */
async function leerDatosGob(id, desde) {
	const url = `https://apis.datos.gob.ar/series/api/series?ids=${id}&start_date=${desde}&limit=5000&format=json`;
	const resp = await conReintentos(() => axios.get(url, { timeout: 30000 }));
	if (resp.data && resp.data.errors) throw new Error(JSON.stringify(resp.data.errors).slice(0, 300));
	return (resp.data.data || [])
		.filter((d) => d[1] !== null && d[1] !== undefined)
		.map((d) => ({ periodo: String(d[0]).slice(0, 7), valor: Number(d[1]) }));
}

const RIPTE_OFICIAL_URL = 'https://www.argentina.gob.ar/trabajo/seguridadsocial/ripte';
const FUENTE_RIPTE_OFICIAL = 'Secretaría de Trabajo, argentina.gob.ar/trabajo/seguridadsocial/ripte';
const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };

/**
 * Tabla de la página oficial del RIPTE: filas "Setiembre/2026 | $ 2.022.244,09 | ...".
 * Función pura (se testea con el HTML guardado).
 * @returns {Array<{periodo:string, valor:number}>}
 */
function parsearTablaRipte(html) {
	const cheerio = require('cheerio');
	const $ = cheerio.load(html);
	const out = [];
	$('table tbody tr').each((_, tr) => {
		const celdas = $(tr).find('td').map((__, td) => $(td).text().replace(/\s+/g, ' ').trim()).get();
		if (celdas.length < 2) return;
		const m = /^([a-záéíóúñ]+)\s*\/\s*(\d{4})$/i.exec(celdas[0]);
		const mes = m && MESES[m[1].toLowerCase()];
		const valor = parseFloat(celdas[1].replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'));
		if (!mes || !Number.isFinite(valor) || valor <= 0) return;
		out.push({ periodo: `${m[2]}-${String(mes).padStart(2, '0')}`, valor });
	});
	return out.sort((a, b) => (a.periodo < b.periodo ? -1 : 1));
}

/** @returns {Array<{periodo:string, valor:number}>} últimos ~21 meses publicados por la Secretaría de Trabajo */
async function leerRipteOficial() {
	const resp = await conReintentos(() => axios.get(RIPTE_OFICIAL_URL, { timeout: 30000, headers: { 'User-Agent': 'Mozilla/5.0' }, responseType: 'text' }));
	const datos = parsearTablaRipte(resp.data);
	if (!datos.length) throw new Error('la página oficial del RIPTE no trae la tabla esperada');
	return datos;
}

const IPC_INDEC_URL = 'https://api.indec.gob.ar/v1/ipc_nacional';
const FUENTE_IPC_INDEC = 'INDEC, Catálogo API-INDEC (api.indec.gob.ar, ipc_nacional)';

/**
 * Filas del servicio `ipc_nacional` (nivel general, región Nacional, tipo Indice): período
 * "AAAAMM" y valor base dic-2016 = 100. Función pura. Descarta filas sin valor (el INDEC marca
 * con `valor_null` los datos no disponibles).
 * @returns {Array<{periodo:string, valor:number}>}
 */
function parsearIpcIndec(filas) {
	if (!Array.isArray(filas)) return [];
	return filas
		.filter((f) => f && /^\d{6}$/.test(String(f.periodo)) && f.valor !== null && f.valor !== undefined && Number.isFinite(Number(f.valor)) && Number(f.valor) > 0)
		.map((f) => ({ periodo: `${String(f.periodo).slice(0, 4)}-${String(f.periodo).slice(4)}`, valor: Number(f.valor) }))
		.sort((a, b) => (a.periodo < b.periodo ? -1 : 1));
}

/** @returns {Array<{periodo:string, valor:number}>} IPC nacional nivel general desde `desde` (YYYY-MM-DD) */
async function leerIpcIndec(desde) {
	const token = process.env.INDEC_API_KEY;
	if (!token) throw new Error('falta INDEC_API_KEY');
	const params = {
		nivel: 'eq.Nivel General', region: 'eq.Nacional', tipo_de_indicador: 'eq.Indice',
		periodo: `gte.${desde.slice(0, 7).replace('-', '')}`,
		select: 'periodo,valor', order: 'periodo.asc', limit: 1000, // la serie completa son ~120 filas
	};
	const resp = await conReintentos(() => axios.get(IPC_INDEC_URL, { params, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, timeout: 30000 }));
	const datos = parsearIpcIndec(resp.data);
	if (!datos.length) throw new Error('la API del INDEC no devolvió filas del IPC nivel general');
	return datos;
}

// Fuentes primarias por clave de `oficial`: lector (recibe `desde`) y etiqueta de fuente.
const FUENTES_OFICIALES = {
	ripteTrabajo: { leer: async (desde) => (await leerRipteOficial()).filter((d) => d.periodo >= desde.slice(0, 7)), fuente: FUENTE_RIPTE_OFICIAL },
	ipcIndec: { leer: leerIpcIndec, fuente: FUENTE_IPC_INDEC },
};

/**
 * Superpone lo que publica la fuente oficial primaria sobre la serie republicada: los meses de
 * la fuente oficial reemplazan o agregan. Devuelve además las diferencias, para el log.
 */
function superponerOficial(republicada, oficial, fuenteOficial) {
	const porPeriodo = new Map(republicada.map((d) => [d.periodo, { ...d }]));
	const diferencias = [];
	for (const o of oficial) {
		const previo = porPeriodo.get(o.periodo);
		if (!previo) diferencias.push({ periodo: o.periodo, republicada: null, oficial: o.valor });
		else if (Math.abs(previo.valor - o.valor) > 0.005) diferencias.push({ periodo: o.periodo, republicada: previo.valor, oficial: o.valor });
		porPeriodo.set(o.periodo, { periodo: o.periodo, valor: o.valor, fuente: fuenteOficial });
	}
	return { datos: [...porPeriodo.values()].sort((a, b) => (a.periodo < b.periodo ? -1 : 1)), diferencias };
}

/**
 * Compara lo leído con lo que ya estaba guardado: meses nuevos y meses que la fuente corrigió.
 * Función pura. Si no había nada guardado es la carga inicial y no hay novedades que avisar.
 * `previos` debe cubrir desde el primer período leído.
 * @param {Array<{periodo, valor, fuente?, rellenoDesde?}>} leidos  en orden cronológico
 * @param {Map<string, number>} previos  período → valor guardado
 * @param {'nivel'|'variacion'|'valor'} tipo
 */
function detectarNovedades(leidos, previos, tipo, fuenteDefault) {
	if (!previos || !previos.size) return [];
	const out = [];
	// "Nuevo" es un mes posterior al último guardado. Un mes viejo que se completa en una
	// relectura (un hueco del histórico) se guarda sin avisar.
	const ultimoGuardado = [...previos.keys()].sort().pop();
	leidos.forEach((d, i) => {
		if (d.rellenoDesde) return;
		const fuente = d.fuente || fuenteDefault;
		if (!previos.has(d.periodo)) {
			if (d.periodo < ultimoGuardado) return;
			const ant = i > 0 ? leidos[i - 1].valor : undefined;
			const variacion = tipo === 'nivel' && ant > 0 ? (d.valor / ant - 1) * 100 : undefined;
			out.push({ tipo: 'nuevo', periodo: d.periodo, valor: d.valor, variacion, fuente });
		} else if (Math.abs(previos.get(d.periodo) - d.valor) > 1e-6) {
			out.push({ tipo: 'revisado', periodo: d.periodo, valor: d.valor, anterior: previos.get(d.periodo), fuente });
		}
	});
	return out;
}

/**
 * Trae y guarda una serie mensual. Por defecto relee los últimos 12 meses (las fuentes
 * corrigen valores provisorios); con `completa: true` relee desde el inicio de la serie, que es
 * la única forma de recoger una revisión de la fuente sobre un mes más viejo.
 */
async function actualizarSerieMensual(serie, opciones = {}) {
	const cfg = SERIES_MENSUALES[serie];
	if (!cfg) return { status: 'error', message: `Serie mensual desconocida: ${serie}` };
	const hoy = moment.utc().startOf('day');
	const desde = opciones.desde || (opciones.completa ? cfg.desde : hoy.clone().subtract(12, 'months').startOf('month').format('YYYY-MM-DD'));
	try {
		let datos = cfg.origen === 'bcra'
			? await leerBCRA(cfg.id, desde, hoy.format('YYYY-MM-DD'))
			: await leerDatosGob(cfg.id, desde);
		// de una serie diaria se guarda un valor por mes; `desde` es siempre un primero de mes, así que no queda un mes a medias
		if (cfg.agregacion === 'primeroDelMes') datos = primerValorDelMes(datos);
		if (cfg.agregacion === 'promedioDelMes') datos = promedioDelMes(datos);
		let validos = datos.filter((d) => /^\d{4}-\d{2}$/.test(d.periodo) && Number.isFinite(d.valor)).sort((a, b) => (a.periodo < b.periodo ? -1 : 1));
		const oficial = cfg.oficial && FUENTES_OFICIALES[cfg.oficial];
		if (oficial) {
			try {
				const r = superponerOficial(validos, await oficial.leer(desde), oficial.fuente);
				validos = r.datos;
				for (const x of r.diferencias) logger.warn(`${serie} ${x.periodo}: la fuente oficial da ${x.oficial} y datos.gob.ar ${x.republicada === null ? 'no lo tiene' : x.republicada}; se guarda el oficial`);
			} catch (e) {
				logger.warn(`${serie}: no se pudo leer la fuente oficial (${e.message}); se sigue con datos.gob.ar`);
			}
		}
		if (cfg.tipo === 'valor') validos = completarValoresVigentes(validos);
		if (!validos.length) return { status: 'warning', message: `${serie}: sin datos desde ${desde}` };

		const previos = new Map((await IndicesMensuales.find({ serie, periodo: { $gte: validos[0].periodo } }).select('periodo valor').lean()).map((d) => [d.periodo, d.valor]));
		const novedades = detectarNovedades(validos, previos, cfg.tipo, cfg.fuente);
		const porNovedad = new Map(novedades.map((n) => [n.periodo, n]));
		const ahora = new Date();
		const provisorios = new Set(cfg.provisoriosUltimos ? validos.slice(-cfg.provisoriosUltimos).map((d) => d.periodo) : []);
		if (!opciones.dryRun) {
			await IndicesMensuales.bulkWrite(
				validos.map((d) => ({
					updateOne: {
						filter: { serie, periodo: d.periodo },
						update: {
							$set: { valor: d.valor, tipo: cfg.tipo, fuente: d.fuente || cfg.fuente, provisorio: provisorios.has(d.periodo), publicadoEn: ahora, ...(d.rellenoDesde ? { rellenoDesde: d.rellenoDesde } : {}), ...(porNovedad.has(d.periodo) ? { novedadEn: ahora, novedadTipo: porNovedad.get(d.periodo).tipo, ...(porNovedad.get(d.periodo).tipo === 'revisado' ? { valorAnterior: porNovedad.get(d.periodo).anterior } : {}) } : {}) },
							...(d.rellenoDesde ? {} : { $unset: { rellenoDesde: '' } }),
						},
						upsert: true,
					},
				})),
				{ ordered: false }
			);
			await sincronizarConfig(serie);
		}
		logger.info(`${serie}: ${validos.length} meses (${validos[0].periodo} → ${validos[validos.length - 1].periodo})`);
		return { status: 'success', message: `${serie}: ${validos.length} meses`, data: { meses: validos.length, primero: validos[0].periodo, ultimo: validos[validos.length - 1].periodo, novedades } };
	} catch (error) {
		logger.error(`Error al actualizar serie mensual ${serie}: ${error.message}`);
		return { status: 'error', message: error.message };
	}
}

/** TasasConfig de las series usables como tasa: la arma verificarFechasFaltantes con el catálogo. */
async function sincronizarConfig(serie) {
	const cfg = SERIES_MENSUALES[serie];
	if (cfg.tipoIndice === 'valorMensual' || cfg.sinConfig) return;
	const { verificarFechasFaltantes } = require('../../../controllers/tasasConfigController');
	await verificarFechasFaltantes(serie);
}

/**
 * Actualiza todas las series. Para las que tienen calendario de publicación en el catálogo
 * (IPC, RIPTE, inflación) renueva la tarea de seguimiento del admin, también cuando la fuente
 * falló (así la tarea queda vencida a la vista). Los meses nuevos o corregidos quedan marcados en
 * el documento (`novedadEn`) y los informa el reporte diario de tasas, sin correo aparte.
 */
async function actualizarTodas(opciones = {}) {
	const resultados = {};
	for (const serie of Object.keys(SERIES_MENSUALES)) {
		const r = await actualizarSerieMensual(serie, opciones);
		resultados[serie] = r;
		const cat = CATALOGO_TASAS[serie];
		if (opciones.dryRun || !cat || !cat.publicacion) continue;
		try {
			const ultimo = await IndicesMensuales.findOne({ serie }).sort({ periodo: -1 }).select('periodo').lean();
			if (!ultimo) continue;
			const novedades = (r.data && r.data.novedades) || [];
			if (!opciones.sinSeguimiento) {
				const { seguirSerieMensual } = require('../../seguimiento/seguimientoIndices');
				await seguirSerieMensual({ serie, descripcion: cat.descripcion, fuente: cat.fuente, regla: cat.publicacion, ultimoPeriodo: ultimo.periodo, novedades, aiSession: opciones.aiSession });
			}
		} catch (e) {
			logger.error(`${serie}: no se pudo registrar el seguimiento: ${e.message}`);
		}
	}
	// IPC anterior a 12/2016: series oficiales cerradas, se cargan una vez
	try {
		const historico = require('../previsional/ipcHistorico');
		resultados[historico.SERIE] = await historico.sincronizar({ dryRun: opciones.dryRun });
	} catch (e) {
		logger.error(`ipcEmpalmeHistorico: no se pudo cargar: ${e.message}`);
	}
	// coeficientes de movilidad de período cerrado: del archivo versionado a la base (solo lo que falte)
	try {
		resultados.coeficientesMovilidad = await require('../previsional/coeficientesMovilidad').sincronizar({ dryRun: opciones.dryRun });
	} catch (e) {
		logger.error(`coeficientes de movilidad: no se pudieron cargar: ${e.message}`);
	}
	// series derivadas de las recién actualizadas (no tienen fuente propia ni seguimiento)
	try {
		const { SERIE, sincronizar } = require('../previsional/movilidadLey27426');
		resultados[SERIE] = await sincronizar({ dryRun: opciones.dryRun });
	} catch (e) {
		logger.error(`movilidadLey27426: no se pudo derivar la serie: ${e.message}`);
	}
	return resultados;
}

module.exports = { SERIES_MENSUALES, actualizarSerieMensual, actualizarTodas, leerBCRA, primerValorDelMes, promedioDelMes, leerDatosGob, completarValoresVigentes, parsearTablaRipte, leerRipteOficial, parsearIpcIndec, leerIpcIndec, superponerOficial, detectarNovedades };
