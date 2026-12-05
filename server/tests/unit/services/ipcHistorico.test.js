const assert = require('assert');
const { empalmar, TRAMOS } = require('../../../services/scrapers/previsional/ipcHistorico');

describe('IPC anterior a 12/2016: empalme de series oficiales', () => {
	// cada serie sube un porcentaje fijo por mes en su tramo: 1 %, 2 %, 4 % y 3 %
	const pasos = { gba2008: 1.01, ipcnu: 1.02, caba: 1.04, gba2016: 1.03 };
	const mes = (p, d) => { const [a, m] = p.split('-').map(Number); const t = a * 12 + m - 1 + d; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
	const series = {};
	for (const t of TRAMOS) { series[t.clave] = {}; let v = 50; for (let p = mes(t.desde, -1); p <= t.hasta; p = mes(p, 1)) { series[t.clave][p] = v; v *= pasos[t.clave]; } }
	const filas = empalmar(series, 100);
	const nivel = Object.fromEntries(filas.map((x) => [x.periodo, x.valor]));

	it('va de 1/1993 a 11/2016 y termina empalmando con 12/2016 = 100', () => {
		assert.strictEqual(filas[0].periodo, '1993-01');
		assert.strictEqual(filas[filas.length - 1].periodo, '2016-11');
		assert.strictEqual(filas.length, 287);
		assert.ok(Math.abs(100 / nivel['2016-11'] - 1.03) < 1e-6);
	});

	it('cada tramo toma la variación de su serie', () => {
		const v = (p) => (p === '2016-12' ? 100 : nivel[p]) / nivel[mes(p, -1)];
		assert.ok(Math.abs(v('2013-12') - 1.01) < 1e-6);
		assert.ok(Math.abs(v('2014-01') - 1.02) < 1e-6);
		assert.ok(Math.abs(v('2015-10') - 1.02) < 1e-6);
		assert.ok(Math.abs(v('2015-11') - 1.04) < 1e-6);
		assert.ok(Math.abs(v('2016-04') - 1.04) < 1e-6);
		assert.ok(Math.abs(v('2016-05') - 1.03) < 1e-6);
	});

	it('sin un mes de una serie no empalma', () => {
		const rota = { ...series, ipcnu: { ...series.ipcnu, '2014-06': undefined } };
		assert.throws(() => empalmar(rota, 100), /falta 124\.3_NGI_OCTU_0_20 2014-06/);
	});
});
