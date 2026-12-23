const { expect } = require('chai');
const mongoose = require('mongoose');
const { safeMapKey } = require('../../../utils/mapKey');

describe('safeMapKey', () => {
    it('deja intactas las claves sin caracteres prohibidos', () => {
        expect(safeMapKey('Despido')).to.equal('Despido');
    });

    it('reemplaza puntos y el "$" inicial por caracteres equivalentes', () => {
        const clave = safeMapKey('Accidente De Trabajo (ley 9.688)');
        expect(clave).to.not.include('.');
        expect(clave).to.have.lengthOf('Accidente De Trabajo (ley 9.688)'.length);
        expect(safeMapKey('$monto').startsWith('$')).to.equal(false);
        expect(safeMapKey(null)).to.equal('');
    });

    it('la clave resultante es aceptada por un Map de Mongoose (la original no)', () => {
        const schema = new mongoose.Schema({ m: { type: Map, of: Number } });
        const Modelo = mongoose.models.MapKeyPrueba || mongoose.model('MapKeyPrueba', schema);
        const original = 'Certif. Trabajo Art. 80 Lct';

        const malo = new Modelo({ m: new Map([[original, 1]]) });
        expect(malo.validateSync()).to.not.equal(undefined);

        const bueno = new Modelo({ m: new Map([[safeMapKey(original), 1]]) });
        expect(bueno.validateSync()).to.equal(undefined);
    });
});
