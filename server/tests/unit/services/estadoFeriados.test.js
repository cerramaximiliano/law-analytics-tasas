const assert = require('assert');
const { armarEstadoFeriados, textoEstadoFeriados, htmlEstadoFeriados } = require('../../../services/audit/estadoFeriados');
const { asuntoReporte } = require('../../../utils/verificadorTasas');

const ahora = new Date('2026-12-10T12:00:00Z');
const corrida = (extra = {}) => ({
	actualizado: new Date('2026-12-07T12:20:00Z'),
	ok: true,
	anios: { 2026: { oficiales: 34, agregar: 0, soloEnMaestra: 0 }, 2027: 'sin publicar' },
	agregados: ['2026-12-07  puente_turistico  Día no laborable con fines turísticos'],
	confirmados: [],
	pendientes: [],
	...extra,
});
const previsionalOk = { nivel: 'ok', titular: 'datos previsionales al día hasta 2026-12' };

describe('estadoFeriados - sección del reporte diario', () => {
	it('corrida reciente sin pendientes: ok, con lo agregado en el detalle', () => {
		const e = armarEstadoFeriados({ doc: corrida(), ahora });
		assert.strictEqual(e.nivel, 'ok');
		assert.match(textoEstadoFeriados(e), /se procesó bien/);
		assert.match(textoEstadoFeriados(e), /2026-12-07/);
		assert.match(htmlEstadoFeriados(e), /Feriados judiciales/);
	});

	it('la última corrida falló: alerta con el error', () => {
		const e = armarEstadoFeriados({ doc: { actualizado: new Date('2026-12-07T12:20:00Z'), ok: false, error: 'timeout of 20000ms exceeded' }, ahora });
		assert.strictEqual(e.nivel, 'alerta');
		assert.match(e.titular, /falló/);
		assert.match(textoEstadoFeriados(e), /ERROR: timeout/);
	});

	it('no corre hace más de 8 días: alerta', () => {
		const e = armarEstadoFeriados({ doc: corrida({ actualizado: new Date('2026-11-30T12:20:00Z') }), ahora });
		assert.strictEqual(e.nivel, 'alerta');
		assert.match(e.titular, /no corre hace 9 días/);
	});

	it('días para revisar o sin corridas: aviso', () => {
		assert.strictEqual(armarEstadoFeriados({ doc: corrida({ pendientes: ['en la maestra pero no en el oficial: 2026-11-20'] }), ahora }).nivel, 'aviso');
		assert.strictEqual(armarEstadoFeriados({ doc: null, ahora }).nivel, 'aviso');
	});

	it('el asunto suma el nivel de feriados y lo nombra solo si no está al día', () => {
		const ok = asuntoReporte({ previsional: previsionalOk, indices: { feriados: armarEstadoFeriados({ doc: corrida(), ahora }) }, fechaActual: ahora });
		assert.match(ok, /^\[OK\]/);
		assert.doesNotMatch(ok, /feriados/);
		const mal = asuntoReporte({ previsional: previsionalOk, indices: { feriados: armarEstadoFeriados({ doc: { actualizado: ahora, ok: false, error: 'x' }, ahora }) }, fechaActual: ahora });
		assert.match(mal, /^\[ALERTA\].*feriados: falló/);
	});
});
