const assert = require('assert');
const path = require('path');
const { parsearOficial, comparar } = require('../../../services/feriados/feriadosOficialesService');
const cal = require('../../../services/feriados/feriados-calendario');

// JSON oficial de argentina.gob.ar guardado tal cual (09/12/2026).
const oficial2026 = require(path.join(__dirname, '../../fixtures/feriados/holidays-2026-es.json'));

describe('feriadosOficiales - calendario oficial vs. maestra', () => {
	const oficiales = parsearOficial(oficial2026, 2026);

	it('parsea el JSON oficial y descarta el 1/1 del año siguiente', () => {
		assert.ok(oficiales.length >= 30);
		assert.ok(oficiales.every((o) => o.fecha.startsWith('2026-')));
		assert.deepStrictEqual(
			oficiales.filter((o) => o.tipo === 'turistico').map((o) => o.fecha),
			['2026-03-23', '2026-07-10', '2026-12-07']
		);
	});

	it('contra lo que genera la regla anual, detecta puentes y el feriado extraordinario; ignora los especiales regionales', () => {
		const maestra = cal.entradasDelAnio(2026, { feriaJulio: ['2026-07-20', '2026-07-31'] }).map((e) => ({ ...e, habilitado: true }));
		const r = comparar(oficiales, maestra);
		assert.deepStrictEqual(r.agregar.map((a) => [a.fecha, a.tipo]), [
			['2026-03-23', 'puente_turistico'],
			['2026-07-10', 'puente_turistico'],
			['2026-11-09', 'feriado_nacional'],
			['2026-12-07', 'puente_turistico'],
		]);
		assert.ok(!r.agregar.some((a) => ['2026-11-10', '2026-11-11'].includes(a.fecha))); // solo CABA/Córdoba y PBA
		// Los traslados estimados coinciden con el decreto: se confirman.
		assert.deepStrictEqual(r.confirmar.map((c) => c.fecha).sort(), ['2026-06-15', '2026-08-17', '2026-10-12', '2026-11-23']);
		assert.deepStrictEqual(r.soloEnMaestra, []);
	});

	it('un traslado mal estimado queda en "solo en la maestra" y el oficial en "agregar"', () => {
		const maestra = [{ fecha: '2026-11-20', tipo: 'feriado_trasladable', descripcion: 'Soberanía', verificado: false, habilitado: true }];
		const r = comparar(oficiales, maestra);
		assert.ok(r.agregar.some((a) => a.fecha === '2026-11-23'));
		assert.deepStrictEqual(r.soloEnMaestra.map((s) => s.fecha), ['2026-11-20']);
	});

	it('no carga los días no laborables religiosos ni pisa lo deshabilitado a mano', () => {
		const maestra = [{ fecha: '2026-12-07', tipo: 'puente_turistico', habilitado: false, verificado: true, descripcion: 'x' }];
		const r = comparar(oficiales, maestra);
		assert.ok(!r.agregar.some((a) => a.fecha === '2026-03-20')); // Ramadán (no laborable)
		assert.ok(!r.agregar.some((a) => a.fecha === '2026-12-07'));
		assert.deepStrictEqual(r.deshabilitados.map((d) => d.fecha), ['2026-12-07']);
	});
});
