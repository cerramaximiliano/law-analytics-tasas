/**
 * Claves seguras para campos Map de Mongoose.
 *
 * Mongoose rechaza las claves de Map que contienen "." o empiezan con "$"
 * ("Cast to Map failed"). Las materias de las carpetas traen puntos a menudo
 * ("Accidente De Trabajo (ley 9.688)", "Certif. Trabajo Art. 80 Lct") y una sola
 * hacía fallar el guardado de TODAS las analíticas de ese usuario.
 *
 * Se reemplazan por caracteres que se ven igual (U+2024 "․" y U+FF04 "＄"),
 * así la etiqueta que ve el usuario en el gráfico no cambia.
 */
const PUNTO_SEGURO = '\u2024';
const PESOS_SEGURO = '\uFF04';

function safeMapKey(key) {
    const texto = String(key == null ? '' : key).replace(/\./g, PUNTO_SEGURO);
    return texto.startsWith('$') ? PESOS_SEGURO + texto.slice(1) : texto;
}

module.exports = { safeMapKey, PUNTO_SEGURO, PESOS_SEGURO };
