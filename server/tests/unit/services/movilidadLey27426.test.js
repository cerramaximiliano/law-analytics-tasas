const assert = require('assert');
const { formula, calcularSerie, calibrar, planificar } = require('../../../services/scrapers/previsional/movilidadLey27426');

describe('serie derivada de la ley 27.426 (70 % IPC + 30 % RIPTE, seis meses de atraso)', () => {
	// niveles inventados: IPC +10 % y RIPTE +20 % por trimestre desde 6/2017
	const niveles = (base, paso, hasta) => { const o = {}; let v = base; for (let a = 2017, m = 6; `${a}-${String(m).padStart(2, '0')}` <= hasta; m += 3) { if (m > 12) { m -= 12; a++; } o[`${a}-${String(m).padStart(2, '0')}`] = v; v *= paso; } return o; };
	const ipc = niveles(100, 1.1, '2026-09');
	const ripte = niveles(1000, 1.2, '2026-09');

	it('la fórmula toma el trimestre cerrado seis meses antes', () => {
		assert.strictEqual(formula(ipc, ripte, '2018-03'), 1.13); // 0,7 × 10 % + 0,3 × 20 %
		assert.strictEqual(formula(ipc, ripte, '2017-12'), null); // falta 3/2017
	});

	it('calcula todos los trimestres seguidos, también los que todavía no llegaron', () => {
		const s = calcularSerie(ipc, ripte);
		assert.strictEqual(s[0].periodo, '2018-03');
		assert.strictEqual(s[s.length - 1].periodo, '2027-03'); // con índices hasta 9/2026
		assert.ok(s.every((x) => x.valor === 1.13));
		assert.deepStrictEqual(calcularSerie({ ...ipc, '2020-06': undefined }, ripte).pop().periodo, '2020-09');
	});

	it('calibra contra los ocho aumentos reales de 2018-2019', () => {
		const s = calcularSerie(ipc, ripte);
		const reales = Object.fromEntries(s.map((x) => [x.periodo, 1.13]));
		assert.strictEqual(calibrar(s, reales).length, 8);
		assert.ok(calibrar(s, reales).every((x) => x.ok));
		assert.strictEqual(calibrar(s, { ...reales, '2019-06': 1.1074 }).find((x) => x.periodo === '2019-06').ok, false);
		assert.strictEqual(calibrar(s, {}).every((x) => !x.ok), true);
	});

	it('solo escribe lo que falta; lo que difiere se informa y no se pisa', () => {
		const s = calcularSerie(ipc, ripte).filter((x) => x.periodo >= '2020-12' && x.periodo <= '2021-12');
		const plan = planificar(
			s,
			{ '2020-12': 1.13, '2021-03': 1.2 },
			{ '2020-12': { id: 'a' }, '2021-03': { id: 'b' }, '2021-06': { id: 'c', valor: 1.13 }, '2021-09': { id: 'd', valor: 1.5 } },
		);
		assert.deepStrictEqual(plan.indices.map((x) => x.periodo), ['2021-06', '2021-09', '2021-12']);
		// 2020 no se toca en datosprevisionales; 12/2021 no tiene documento
		assert.deepStrictEqual(plan.datos.map((x) => [x.periodo, x.id]), [['2021-03', 'b']]);
		assert.deepStrictEqual(plan.diferencias.map((x) => [x.destino, x.periodo]), [['indicesmensuales', '2021-03'], ['datosprevisionales', '2021-09']]);
	});
});
