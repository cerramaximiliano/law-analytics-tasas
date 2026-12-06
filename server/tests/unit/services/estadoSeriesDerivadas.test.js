const assert = require('assert');
const { ultimoTrimestreCalculable, armarEstadoDerivadas, htmlEstadoDerivadas, textoEstadoDerivadas } = require('../../../services/audit/estadoSeriesDerivadas');
const { asuntoReporte } = require('../../../utils/verificadorTasas');

describe('series derivadas en el reporte diario', () => {
	const ahora = new Date('2027-03-10T15:00:00Z');
	const base = () => ({
		ley27426: {
			serie: [{ periodo: '2026-12', valor: 1.071 }, { periodo: '2027-03', valor: 1.0574 }],
			ipcUltimo: '2026-10', ripteUltimo: '2026-09',
			datos: [{ periodo: '2026-12', valor: 1.071 }, { periodo: '2027-01' }, { periodo: '2027-03', valor: 1.0574 }],
		},
		mensuales: [{ serie: 'iclBcra', descripcion: 'ICL', ultimo: { periodo: '2027-03', valor: 40.1 } }, { serie: 'dolarMayorista', descripcion: 'Dólar', ultimo: { periodo: '2027-03', valor: 1500 } }],
		ipcHistorico: { cantidad: 287 },
		coeficientes: { series: 26, enArchivo: 536, enBase: 536 },
	});

	it('el último trimestre calculable sale del índice de seis meses antes', () => {
		assert.strictEqual(ultimoTrimestreCalculable('2026-10', '2026-09'), '2027-03');
		assert.strictEqual(ultimoTrimestreCalculable('2026-12', '2026-12'), '2027-06');
		assert.strictEqual(ultimoTrimestreCalculable('2026-11', '2026-11'), '2027-03');
		assert.strictEqual(ultimoTrimestreCalculable(null, '2026-09'), null);
	});

	it('todo al día: sin alertas y no entra al asunto', () => {
		const e = armarEstadoDerivadas(base(), ahora);
		assert.strictEqual(e.nivel, 'ok');
		assert.strictEqual(e.alertas, 0);
		assert.ok(e.filas.every((f) => !f.alerta), JSON.stringify(e.filas.filter((f) => f.alerta)));
		assert.ok(asuntoReporte({ previsional: { nivel: 'ok', titular: 'previsional al día' }, indices: { derivadas: e }, fechaActual: ahora }).startsWith('[OK]'));
	});

	it('avisa si un mes de datosprevisionales quedó sin el coeficiente de la ley 27.426', () => {
		const d = base();
		d.ley27426.datos = [{ periodo: '2026-12', valor: 1.071 }, { periodo: '2027-03' }];
		const e = armarEstadoDerivadas(d, ahora);
		const f = e.filas.find((x) => x.serie === 'movilidadLey27426');
		assert.ok(f.alerta && /datosprevisionales sin el coeficiente de 2027-03/.test(f.estado));
		const asunto = asuntoReporte({ previsional: { nivel: 'ok', titular: 'previsional al día' }, indices: { derivadas: e }, fechaActual: ahora });
		assert.ok(asunto.startsWith('[ALERTA]') && asunto.includes('2027-03'), asunto);
		assert.ok(htmlEstadoDerivadas(e).includes('datosprevisionales sin el coeficiente de 2027-03') && textoEstadoDerivadas(e).includes('ALERTA'));
	});

	it('avisa si falta derivar un trimestre, si difiere de lo guardado y si la serie no existe', () => {
		const d = base();
		d.ley27426.ipcUltimo = '2026-12'; d.ley27426.ripteUltimo = '2026-12';
		d.ley27426.datos[0].valor = 1.08;
		const f = armarEstadoDerivadas(d, ahora).filas[0];
		assert.ok(/falta derivar 2027-06/.test(f.estado) && /difiere de la serie en 2026-12/.test(f.estado));
		const sin = base(); sin.ley27426.serie = [];
		assert.ok(/no está cargada/.test(armarEstadoDerivadas(sin, ahora).filas[0].estado));
	});

	it('un trimestre recién derivado va como novedad, sin alerta', () => {
		const d = base();
		d.ley27426.serie[1].novedadEn = new Date('2027-03-10T10:00:00Z');
		const e = armarEstadoDerivadas(d, ahora);
		assert.strictEqual(e.alertas, 0);
		assert.strictEqual(e.novedades, 1);
		assert.ok(/2027-03 nuevo/.test(e.titular));
	});

	it('ICL y dólar: atrasados si no traen el mes en curso; los dos primeros días vale el mes anterior', () => {
		const d = base();
		d.mensuales[0].ultimo = { periodo: '2027-02', valor: 39 };
		assert.ok(/Atrasada: falta 2027-03/.test(armarEstadoDerivadas(d, ahora).filas.find((x) => x.serie === 'iclBcra').estado));
		assert.strictEqual(armarEstadoDerivadas(d, new Date('2027-03-02T15:00:00Z')).filas.find((x) => x.serie === 'iclBcra').alerta, false);
	});

	it('series cerradas incompletas', () => {
		const d = base();
		d.ipcHistorico.cantidad = 100; d.coeficientes.enBase = 500;
		const e = armarEstadoDerivadas(d, ahora);
		assert.ok(/Incompleta: 100 de 287/.test(e.filas.find((x) => x.serie === 'ipcEmpalmeHistorico').estado));
		assert.ok(/Faltan 36 de 536/.test(e.filas.find((x) => x.serie === 'coefMovilidad').estado));
		assert.strictEqual(e.alertas, 2);
	});
});
