const assert = require('assert');
const s = require('../../../services/scrapers/tasas/indicesMensualesService');

describe('indicesMensuales - índice de salarios INDEC y dólar mayorista', () => {
	it('las dos series existen, son de nivel y no generan TasasConfig', () => {
		for (const serie of ['salariosIndec', 'dolarMayorista', 'dolarMayoristaPromedio']) {
			assert.strictEqual(s.SERIES_MENSUALES[serie].tipo, 'nivel');
			assert.strictEqual(s.SERIES_MENSUALES[serie].sinConfig, true);
		}
		assert.strictEqual(s.SERIES_MENSUALES.salariosIndec.id, '149.1_TL_INDIIOS_OCTU_0_21');
		assert.strictEqual(s.SERIES_MENSUALES.dolarMayorista.id, '5');
		assert.strictEqual(s.SERIES_MENSUALES.dolarMayorista.agregacion, 'primeroDelMes');
	});

	it('de la serie diaria queda el primer valor publicado de cada mes, venga en el orden que venga', () => {
		// Valores del BCRA (variable 5) de febrero a abril de 2018
		const diarios = [
			{ periodo: '2018-04', fecha: '2018-04-03', valor: 20.1433 },
			{ periodo: '2018-02', fecha: '2018-02-28', valor: 20.115 },
			{ periodo: '2018-03', fecha: '2018-03-01', valor: 20.1405 },
			{ periodo: '2018-02', fecha: '2018-02-01', valor: 19.4492 },
			{ periodo: '2018-03', fecha: '2018-03-28', valor: 20.1433 },
			{ periodo: '2018-04', fecha: '2018-04-27', valor: 20.6898 },
		];
		assert.deepStrictEqual(s.primerValorDelMes(diarios), [
			{ periodo: '2018-02', valor: 19.4492 },
			{ periodo: '2018-03', valor: 20.1405 },
			{ periodo: '2018-04', valor: 20.1433 },
		]);
	});

	it('promedio del mes: promedio simple de los valores publicados', () => {
		const diarios = [
			{ periodo: '2020-06', fecha: '2020-06-01', valor: 68 },
			{ periodo: '2020-06', fecha: '2020-06-02', valor: 70 },
			{ periodo: '2020-07', fecha: '2020-07-01', valor: 71.5 },
		];
		assert.deepStrictEqual(s.promedioDelMes(diarios), [{ periodo: '2020-06', valor: 69 }, { periodo: '2020-07', valor: 71.5 }]);
	});

	it('ignora filas sin fecha o sin valor numérico', () => {
		assert.deepStrictEqual(s.primerValorDelMes([{ periodo: '2018-02', fecha: '2018-02-01', valor: NaN }, { periodo: '2018-02', valor: 3 }, null]), []);
	});
});
