const assert = require('assert');
const { planificar, tablasDelArchivo, PREFIJO } = require('../../../services/scrapers/previsional/coeficientesMovilidad');

describe('coeficientes de movilidad de período cerrado: del archivo a indicesmensuales', () => {
	it('el archivo trae las 26 tablas, con períodos y coeficientes válidos', () => {
		const t = tablasDelArchivo();
		assert.strictEqual(Object.keys(t).length, 26);
		assert.strictEqual(Object.values(t).reduce((a, x) => a + Object.keys(x).length, 0), 536);
		assert.strictEqual(t.versetti_13_enero_2003_2005['2004-01'], 1.13);
		assert.strictEqual(t.dolar_mayorista_bcra['2002-01'], 1.59999);
		assert.strictEqual(planificar(t, {}).nuevos.length, 536);
	});

	it('agrega lo que falta, no repite lo guardado e informa lo que difiere', () => {
		const tablas = { a: { '2021-03': 1.1, '2021-06': 1.2 }, b: { '2024-04': 1.3 } };
		const plan = planificar(tablas, { [`${PREFIJO}a`]: { '2021-03': 1.1 }, [`${PREFIJO}b`]: { '2024-04': 1.31 } });
		assert.deepStrictEqual(plan.nuevos, [{ serie: `${PREFIJO}a`, periodo: '2021-06', valor: 1.2 }]);
		assert.deepStrictEqual(plan.diferencias, [{ serie: `${PREFIJO}b`, periodo: '2024-04', guardado: 1.31, archivo: 1.3 }]);
	});

	it('rechaza un período o un coeficiente mal escrito', () => {
		assert.throws(() => planificar({ a: { '2021-13': 1.1 } }, {}), /valor inválido/);
		assert.throws(() => planificar({ a: { '2021-03': 0 } }, {}), /valor inválido/);
	});
});
