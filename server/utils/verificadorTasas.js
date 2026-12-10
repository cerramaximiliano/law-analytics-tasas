const moment = require('moment');
const { sendEmail } = require('../services/aws_ses/aws_sesService');
const logger = require('./logger');
const TasasConfig = require('../models/tasasConfig');
const { CATALOGO_TASAS } = require('./tasasIndices');
const { mensualAlDia, periodoEsperado } = require('./calendarioPublicacion');
const { firmaProblema, erroresRelevantes, decidirEnvio, obtenerFirmaInformada, registrarFirmaInformada } = require('./politicaAlertas');
const { obtenerEstadoDatosPrevisionales, htmlEstado, textoEstado } = require('../services/audit/estadoDatosPrevisionales');
const { obtenerEstadoIndicesMensuales, htmlEstadoIndices, textoEstadoIndices } = require('../services/audit/estadoIndicesMensuales');
const { obtenerEstadoSeriesDerivadas, htmlEstadoDerivadas, textoEstadoDerivadas } = require('../services/audit/estadoSeriesDerivadas');
const { obtenerEstadoFeriados, htmlEstadoFeriados, textoEstadoFeriados } = require('../services/audit/estadoFeriados');

/**
 * Asunto del reporte: cubre tasas y datos previsionales. [ALERTA] si hay tasas desactualizadas, errores de scraping o
 * un problema en los datos previsionales (mes en curso sin datos, cron parado, normas que no se leen); [AVISO] si
 * solo falta algo menor del mes en curso (salario mínimo, decreto del bono); [OK] si todo está al día.
 * `resuelto` marca el correo que cierra una alerta anterior ("tasas nuevamente al día").
 * El control semanal de feriados (indices.feriados) suma al nivel y solo se nombra si no está al día.
 */
function asuntoReporte({ desactualizadas = 0, conErrores = 0, previsional, indices, fechaActual, resuelto = false }) {
    const nivelPrev = previsional ? previsional.nivel : 'error';
    // Series derivadas (ley 27.426, ICL, dólar, IPC histórico, coeficientes): una que falla también es alerta
    const derivadas = indices && indices.derivadas;
    const feriados = indices && indices.feriados;
    const nivelFer = feriados ? feriados.nivel : 'ok';
    const alerta = desactualizadas || conErrores || nivelPrev === 'alerta' || nivelPrev === 'error' || (derivadas && derivadas.alertas) || nivelFer === 'alerta' || nivelFer === 'error';
    const prefijo = alerta ? '[ALERTA]' : nivelPrev === 'aviso' || nivelFer === 'aviso' ? '[AVISO]' : '[OK]';
    const partes = [desactualizadas ? `${desactualizadas} tasas desactualizadas` : resuelto ? 'tasas nuevamente al día' : 'tasas al día'];
    if (conErrores) partes.push(`${conErrores} con errores de scraping`);
    partes.push(previsional && previsional.titular ? previsional.titular : 'estado previsional no disponible');
    // Índices mensuales: solo si llegó o se corrigió un mes en las últimas 24 h (el atraso ya cuenta como tasa desactualizada)
    if (indices && indices.novedades && indices.titular) partes.push(indices.titular);
    if (derivadas && (derivadas.alertas || derivadas.novedades) && derivadas.titular) partes.push(derivadas.titular);
    if (feriados && nivelFer !== 'ok') partes.push(feriados.titular || 'feriados: estado no disponible');
    return `${prefijo} Tasas y datos previsionales ${moment(fechaActual).format('YYYY-MM-DD')} · ${partes.join(' · ')}`;
}
/**
 * Verifica que todas las tasas estén actualizadas para la fecha actual y reporta errores de scraping
 * 
 * @param {Object} options - Opciones de configuración
 * @param {Boolean} options.soloTasasActivas - Si es true, solo verifica tasas con activa=true
 * @param {Boolean} options.enviarEmail - Si es true, envía email con resultados
 * @param {Boolean} options.notificarExito - Si es true, envía email incluso cuando todo está actualizado
 * @param {Boolean} options.notificarErrores - Si es true, incluye errores de scraping en el reporte
 * @param {String} options.emailDestinatario - Email del destinatario para las alertas
 * @returns {Object} - Resultados de la verificación
 */
async function verificarTasasActualizadas(options = {}) {
    try {
        const {
            soloTasasActivas = true,
            enviarEmail = false,
            notificarExito = false,
            notificarErrores = true,
            emailDestinatario = null
        } = options;

        logger.info('Iniciando verificación de tasas actualizadas');

        // Configuramos moment para usar la zona horaria local de Argentina 
        // o la del servidor donde se está ejecutando la aplicación
        moment.locale('es');

        // Fecha actual al inicio del día en la zona horaria local
        const fechaActual = moment().startOf('day').toDate();

        // Mostramos la fecha actual para verificar en los logs
        logger.info(`Fecha de verificación: ${moment(fechaActual).format('YYYY-MM-DD')} (local)`);

        // Consultar todas las configuraciones de tasas según el filtro
        // Se excluyen siempre las tasas discontinuadas para no generar falsas alertas
        const filtro = soloTasasActivas
            ? { activa: true, discontinuada: { $ne: true } }
            : { discontinuada: { $ne: true } };
        const tasasConfig = await TasasConfig.find(filtro);
        //console.log(tasasConfig)
        if (!tasasConfig || tasasConfig.length === 0) {
            logger.warn('No se encontraron configuraciones de tasas para verificar');
            return {
                status: 'warning',
                message: 'No se encontraron configuraciones de tasas',
                fechaVerificacion: new Date(),
                resultado: []
            };
        }

        logger.info(`Se encontraron ${tasasConfig.length} configuraciones de tasas para verificar`);

        // Resultados de la verificación
        const resultado = [];
        const tasasDesactualizadas = [];

        // Verificar cada tasa
        for (const config of tasasConfig) {
            // Convertir la fecha de la tasa a inicio del día en zona horaria local
            const fechaUltima = moment(config.fechaUltima).utc(0);
            // Diferencia en días entre la fecha actual y la última actualización
            const diasDesde = moment(fechaActual).diff(moment(fechaUltima), 'days');

            // Una tasa está actualizada si:
            // 1. Su fecha de última actualización es hoy (mismo día), O
            // 2. Su fecha de última actualización es futura (días negativos)
            // 3. Está dentro del atraso normal de publicación de su fuente
            // Las series mensuales con calendario de publicación (IPC, RIPTE, inflación) se miden
            // por período: están al día si ya tienen el mes que la fuente debería haber publicado.
            const regla = CATALOGO_TASAS[config.tipoTasa] && CATALOGO_TASAS[config.tipoTasa].publicacion;
            const estaActualizada = regla && config.ultimoPeriodo
                ? mensualAlDia(regla, config.ultimoPeriodo, fechaActual)
                : moment(fechaUltima).isSameOrAfter(fechaActual, 'day') ||
                  diasDesde < 0 || // Fecha futura
                  diasDesde <= (config.atrasoPublicacionDias || 0); // atraso normal de la fuente (TasasConfig)

            // Guardar resultado con información adicional
            const estadoTasa = {
                tipoTasa: config.tipoTasa,
                descripcion: (config.descripcion || config.tipoTasa) + (regla && config.ultimoPeriodo ? ` — último mes ${config.ultimoPeriodo}, esperado ${periodoEsperado(regla, fechaActual)}` : ''),
                fechaUltima: fechaUltima,
                estaActualizada,
                diasDesdeUltimaActualizacion: diasDesde,
                esFechaFutura: diasDesde < 0,
                ultimaVerificacion: config.ultimaVerificacion,
                activa: config.activa,
                periodicidad: config.periodicidad || 'diaria',
                ultimoPeriodo: config.ultimoPeriodo,
                periodoEsperado: regla ? periodoEsperado(regla, fechaActual) : undefined
            };

            resultado.push(estadoTasa);

            // Si no está actualizada y está activa, agregar a la lista de desactualizadas
            if (!estaActualizada && config.activa) {
                tasasDesactualizadas.push(estadoTasa);
                logger.warn(`Tasa desactualizada: ${config.tipoTasa}, última actualización: ${moment(fechaUltima).format('YYYY-MM-DD')}, días desde última actualización: ${diasDesde}`);
            } else if (diasDesde < 0) {
                // Loguear información sobre tasas con fechas futuras
                logger.info(`Tasa con fecha futura: ${config.tipoTasa}, fecha: ${moment(fechaUltima).format('YYYY-MM-DD')}, días en el futuro: ${Math.abs(diasDesde)}`);
            } else if (moment(fechaUltima).isSame(fechaActual, 'day')) {
                // Loguear información sobre tasas actualizadas hoy
                logger.info(`Tasa actualizada: ${config.tipoTasa}, fecha: ${moment(fechaUltima).format('YYYY-MM-DD')}`);
            }
        }

        // Actualizar la fecha de verificación en todas las tasas
        await TasasConfig.updateMany({}, { ultimaVerificacion: new Date() });

        // Determinar estado general
        const todasActualizadas = tasasDesactualizadas.length === 0;
        const status = todasActualizadas ? 'success' : 'warning';
        const message = todasActualizadas
            ? 'Todas las tasas están actualizadas'
            : `Hay ${tasasDesactualizadas.length} tasas desactualizadas`;

        // Obtener errores de scraping si se solicita
        let tasasConErrores = [];
        if (notificarErrores) {
            tasasConErrores = await TasasConfig.obtenerTasasConErrores();
            logger.info(`Se encontraron ${tasasConErrores.length} tasas con errores de scraping no resueltos`);
        }

        // Estado de los datos previsionales (va en el mismo reporte; si falla, el reporte de tasas sale igual)
        let previsional;
        try {
            previsional = await obtenerEstadoDatosPrevisionales();
        } catch (e) {
            logger.error(`Error al leer el estado de datosprevisionales: ${e.message}`);
            previsional = { nivel: 'error', mensaje: e.message, titular: 'estado previsional no disponible' };
        }

        // Índices mensuales (IPC, RIPTE, inflación): último mes, próximo dato y novedades del día
        let indices = null;
        try {
            indices = await obtenerEstadoIndicesMensuales();
        } catch (e) {
            logger.error(`Error al leer el estado de los índices mensuales: ${e.message}`);
        }
        // Series derivadas y del haber reajustado: van en el mismo objeto para que lleguen al asunto y a los dos correos
        try {
            const derivadas = await obtenerEstadoSeriesDerivadas();
            indices = { ...(indices || {}), derivadas };
        } catch (e) {
            logger.error(`Error al leer el estado de las series derivadas: ${e.message}`);
        }
        // Control semanal de feriados contra el calendario oficial: mismo objeto, por la misma razón
        try {
            const feriados = await obtenerEstadoFeriados();
            indices = { ...(indices || {}), feriados };
        } catch (e) {
            logger.error(`Error al leer el estado de feriados-oficiales: ${e.message}`);
            indices = { ...(indices || {}), feriados: { nivel: 'error', mensaje: e.message, titular: 'feriados: estado no disponible' } };
        }

        // Tarea de seguimiento de las tasas diarias en el admin: se renueva si están todas al día
        await require('../services/seguimiento/seguimientoIndices').seguirTasasDiarias({ resultado });

        // Enviar email según la política de alertas: el reporte diario sale siempre; las demás corridas
        // avisan cuando el problema aparece, cambia o se resuelve (ver politicaAlertas.js).
        // Los errores de scraping se informan solo de las tasas que además quedaron desactualizadas.
        const erroresAInformar = erroresRelevantes(tasasConErrores, tasasDesactualizadas);
        if (enviarEmail && emailDestinatario) {
            const firma = firmaProblema(tasasDesactualizadas);
            const envio = decidirEnvio({ firma, firmaPrevia: obtenerFirmaInformada(), notificarExito });
            let enviado = false;
            if (envio === 'alerta') {
                enviado = await enviarEmailAlerta(emailDestinatario, tasasDesactualizadas, resultado, fechaActual, erroresAInformar, previsional, indices);
            } else if (envio === 'exito' || envio === 'resuelto') {
                enviado = await enviarEmailExito(emailDestinatario, resultado, fechaActual, previsional, indices, { resuelto: envio === 'resuelto' });
            } else {
                logger.info(firma ? `Sin correo: el problema ya fue informado (${firma})` : 'Sin correo: todo al día');
            }
            if (enviado) registrarFirmaInformada(firma);
        }

        // Registrar resultado en logs
        logger.info(`Verificación de tasas completada. Estado: ${status}. ${message}`);

        // Retornar resultado completo
        return {
            status,
            message,
            fechaVerificacion: new Date(),
            fechaActualVerificacion: fechaActual,
            todasActualizadas,
            totalTasas: resultado.length,
            tasasDesactualizadas: tasasDesactualizadas.length,
            tasasConErrores: tasasConErrores.length,
            hayErroresScraping: tasasConErrores.length > 0,
            previsional,
            indices,
            resultado
        };
    } catch (error) {
        logger.error(`Error al verificar tasas actualizadas: ${error.message}`);
        throw error;
    }
}

/**
 * Envía un email de alerta con las tasas desactualizadas
 * usando la función de envío de correos personalizada
 * 
 * @param {String} destinatario - Email del destinatario
 * @param {Array} tasasDesactualizadas - Lista de tasas desactualizadas
 * @param {Array} todasLasTasas - Lista completa de tasas
 * @param {Date} fechaActual - Fecha actual de la verificación
 * @param {Array} tasasConErrores - Lista de tasas con errores de scraping
 */
async function enviarEmailAlerta(destinatario, tasasDesactualizadas, todasLasTasas, fechaActual, tasasConErrores = [], previsional = null, indices = null) {
    try {
        // Crear tabla HTML con las tasas desactualizadas
        let tablaTasasDesactualizadas = `
        <table border="1" cellpadding="5" cellspacing="0" style="border-collapse: collapse; width: 100%;">
          <tr style="background-color: #f2f2f2;">
            <th style="text-align: left; padding: 8px;">Tipo de Tasa</th>
            <th style="text-align: left; padding: 8px;">Descripción</th>
            <th style="text-align: center; padding: 8px;">Última Actualización</th>
            <th style="text-align: center; padding: 8px;">Días sin actualizar</th>
          </tr>
      `;

        for (const tasa of tasasDesactualizadas) {
            tablaTasasDesactualizadas += `
          <tr>
            <td style="padding: 8px;">${tasa.tipoTasa}</td>
            <td style="padding: 8px;">${tasa.descripcion}</td>
            <td style="text-align: center; padding: 8px;">${moment(tasa.fechaUltima).format('YYYY-MM-DD')}</td>
            <td style="text-align: center; padding: 8px; ${tasa.diasDesdeUltimaActualizacion > 2 ? 'color: red; font-weight: bold;' : ''}">${tasa.diasDesdeUltimaActualizacion}</td>
          </tr>
        `;
        }

        tablaTasasDesactualizadas += '</table>';

        // Crear resumen de todas las tasas
        let resumenTasas = `
        <h3>Resumen de todas las tasas</h3>
        <table border="1" cellpadding="5" cellspacing="0" style="border-collapse: collapse; width: 100%;">
          <tr style="background-color: #f2f2f2;">
            <th style="text-align: left; padding: 8px;">Tipo de Tasa</th>
            <th style="text-align: center; padding: 8px;">Estado</th>
            <th style="text-align: center; padding: 8px;">Última Actualización</th>
            <th style="text-align: center; padding: 8px;">Días</th>
          </tr>
      `;

        for (const tasa of todasLasTasas) {
            let estadoTexto = tasa.estaActualizada ? 'Actualizada' : 'Desactualizada';
            let estadoColor = tasa.estaActualizada ? 'green' : 'red';

            // Para fechas futuras, mostrar un estado especial
            if (tasa.esFechaFutura) {
                estadoTexto = 'Fecha Futura';
                estadoColor = 'blue';
            }

            resumenTasas += `
          <tr>
            <td style="padding: 8px;">${tasa.tipoTasa}</td>
            <td style="text-align: center; padding: 8px; color: ${estadoColor}; font-weight: ${tasa.estaActualizada ? 'normal' : 'bold'}">${estadoTexto}</td>
            <td style="text-align: center; padding: 8px;">${moment(tasa.fechaUltima).format('YYYY-MM-DD')}</td>
            <td style="text-align: center; padding: 8px;">${tasa.esFechaFutura ? `+${Math.abs(tasa.diasDesdeUltimaActualizacion)}` : tasa.diasDesdeUltimaActualizacion}</td>
          </tr>
        `;
        }

        resumenTasas += '</table>';

        // Obtener las fechas faltantes para cada tasa
        const tasasConfigPromises = todasLasTasas.map(tasa => 
            TasasConfig.findOne({ tipoTasa: tasa.tipoTasa })
        );
        const tasasConfig = await Promise.all(tasasConfigPromises);
        
        // Crear tabla de fechas faltantes
        let tablaFechasFaltantes = `
        <h3>Fechas Faltantes por Tasa</h3>
        <table border="1" cellpadding="5" cellspacing="0" style="border-collapse: collapse; width: 100%;">
          <tr style="background-color: #f2f2f2;">
            <th style="text-align: left; padding: 8px;">Tipo de Tasa</th>
            <th style="text-align: left; padding: 8px;">Fechas Faltantes</th>
          </tr>
        `;

        for (let i = 0; i < todasLasTasas.length; i++) {
            const tasa = todasLasTasas[i];
            const config = tasasConfig[i];
            
            // Formatear las fechas faltantes
            let fechasFaltantesHtml = 'Ninguna';
            if (config && config.fechasFaltantes && config.fechasFaltantes.length > 0) {
                const fechasFormateadas = config.fechasFaltantes
                    .sort((a, b) => new Date(a) - new Date(b))
                    .map(fecha => moment(fecha).format('YYYY-MM-DD'))
                    .join(', ');
                fechasFaltantesHtml = fechasFormateadas;
            }
            
            tablaFechasFaltantes += `
            <tr>
              <td style="padding: 8px;">${tasa.tipoTasa}</td>
              <td style="padding: 8px; ${(config && config.fechasFaltantes && config.fechasFaltantes.length > 0) ? 'color: #d9534f;' : ''}">${fechasFaltantesHtml}</td>
            </tr>
            `;
        }
        
        tablaFechasFaltantes += '</table>';

        // Crear tabla de errores de scraping
        let tablaErroresScraping = '';
        if (tasasConErrores && tasasConErrores.length > 0) {
            tablaErroresScraping = `
            <h3>Errores de Scraping Detectados</h3>
            <table border="1" cellpadding="5" cellspacing="0" style="border-collapse: collapse; width: 100%;">
              <tr style="background-color: #f2f2f2;">
                <th style="text-align: left; padding: 8px;">Tipo de Tasa</th>
                <th style="text-align: left; padding: 8px;">Tarea</th>
                <th style="text-align: left; padding: 8px;">Error</th>
                <th style="text-align: center; padding: 8px;">Fecha</th>
                <th style="text-align: center; padding: 8px;">Intentos</th>
              </tr>
            `;

            for (const tasaConfig of tasasConErrores) {
                // Obtener solo errores no resueltos
                const erroresNoResueltos = tasaConfig.erroresScraping.filter(err => !err.resuelto);
                
                for (const error of erroresNoResueltos) {
                    tablaErroresScraping += `
                    <tr>
                      <td style="padding: 8px; vertical-align: top;">${tasaConfig.tipoTasa}</td>
                      <td style="padding: 8px; vertical-align: top;">${error.taskId}</td>
                      <td style="padding: 8px; vertical-align: top;">
                        <strong>${error.mensaje}</strong>
                        ${error.detalleError ? `<br><small>${error.detalleError}</small>` : ''}
                      </td>
                      <td style="text-align: center; padding: 8px; vertical-align: top;">${moment(error.fecha).format('YYYY-MM-DD HH:mm')}</td>
                      <td style="text-align: center; padding: 8px; vertical-align: top;">${error.intentos}</td>
                    </tr>
                    `;
                }
            }
            
            tablaErroresScraping += '</table>';
        }

        // Agregar alerta de errores de scraping
        const alertaErroresScraping = tasasConErrores && tasasConErrores.length > 0 ? 
            `<div style="background-color: #f8d7da; padding: 10px; border-left: 4px solid #dc3545; margin: 20px 0;">
               <p><strong>⚠️ ATENCIÓN:</strong> Se han detectado <strong>${tasasConErrores.length}</strong> ${tasasConErrores.length === 1 ? 'tasa' : 'tasas'} con errores de scraping. 
               Estos errores pueden estar impidiendo la actualización correcta de los datos.</p>
             </div>` : '';

        // Contenido del email
        const tituloEmail = tasasDesactualizadas.length > 0 ? 
            'Alerta de Tasas Desactualizadas' : 
            'Alerta de Errores de Scraping';
            
        const asunto = asuntoReporte({ desactualizadas: tasasDesactualizadas.length, conErrores: tasasConErrores.length, previsional, indices, fechaActual });
            
        const htmlBody = `
        <html>
        <head>
          <style>
            body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
            h2 { color: #d9534f; }
            h3 { color: #333; margin-top: 20px; }
            table { border-collapse: collapse; width: 100%; margin-bottom: 20px; }
            th { background-color: #f2f2f2; text-align: left; padding: 8px; }
            td { padding: 8px; border: 1px solid #ddd; }
            .note { background-color: #f8f9fa; padding: 10px; border-left: 4px solid #5bc0de; margin: 20px 0; }
          </style>
        </head>
        <body>
          <h2>${tituloEmail}</h2>
          
          ${tasasDesactualizadas.length > 0 ? 
            `<p>Se han detectado <strong>${tasasDesactualizadas.length}</strong> tasas que no están actualizadas a la fecha actual (${moment(fechaActual).format('YYYY-MM-DD')}).</p>
            
            <h3>Tasas Desactualizadas</h3>
            ${tablaTasasDesactualizadas}` : ''}
          
          ${alertaErroresScraping}
          
          ${resumenTasas}
          
          ${tablaFechasFaltantes}
          
          ${tablaErroresScraping}
          
          ${htmlEstadoIndices(indices)}${htmlEstadoDerivadas(indices && indices.derivadas)}
          ${htmlEstado(previsional)}
          ${indices && indices.feriados ? htmlEstadoFeriados(indices.feriados) : ''}
          
          <div class="note">
            <p><strong>Nota:</strong> Solo se consideran actualizadas las tasas con fecha de hoy (${moment(fechaActual).format('YYYY-MM-DD')}) o fechas futuras. Las tasas con fechas futuras se muestran con los días en positivo (+).</p>
          </div>
          
          <p>Este es un mensaje automático del sistema de verificación de tasas y datos previsionales.</p>
        </body>
        </html>
      `;

        // Versión texto plano del email para clientes que no soportan HTML
        let textBody = '';
        
        if (tasasDesactualizadas.length > 0) {
            textBody = `
        ALERTA DE TASAS DESACTUALIZADAS
        
        Se han detectado ${tasasDesactualizadas.length} tasas que no están actualizadas a la fecha actual (${moment(fechaActual).format('YYYY-MM-DD')}).
        `;
        } else {
            textBody = `
        ALERTA DE ERRORES DE SCRAPING
        `;
        }
        
        if (tasasConErrores && tasasConErrores.length > 0) {
            textBody += `
        ⚠️ ATENCIÓN: Se han detectado ${tasasConErrores.length} ${tasasConErrores.length === 1 ? 'tasa' : 'tasas'} con errores de scraping.
        Estos errores pueden estar impidiendo la actualización correcta de los datos.
        
        Resumen de errores:
        `;
            
            for (const tasaConfig of tasasConErrores) {
                const erroresNoResueltos = tasaConfig.erroresScraping.filter(err => !err.resuelto);
                
                for (const error of erroresNoResueltos) {
                    textBody += `
        - Tasa: ${tasaConfig.tipoTasa}, Tarea: ${error.taskId}
          Error: ${error.mensaje}
          Fecha: ${moment(error.fecha).format('YYYY-MM-DD HH:mm')}
        `;
                }
            }
        }
        
        textBody += `
        ${textoEstadoIndices(indices)}

${textoEstadoDerivadas(indices && indices.derivadas)}

        ${textoEstado(previsional)}

        ${indices && indices.feriados ? textoEstadoFeriados(indices.feriados) : ''}
        
        Nota: Solo se consideran actualizadas las tasas con fecha de hoy o fechas futuras.
        
        Este es un mensaje automático del sistema de verificación de tasas y datos previsionales.
      `;

        // Enviar email usando la función proporcionada
        await sendEmail(
            destinatario,
            asunto,
            htmlBody,
            textBody,
            [] // Sin adjuntos
        );

        logger.info(`Email de alerta enviado a ${destinatario}`);
        return true;
    } catch (error) {
        logger.error(`Error al enviar email de alerta: ${error.message}`);
        return false;
    }
}

/**
 * Envía un email de éxito cuando todas las tasas están actualizadas
 * 
 * @param {String} destinatario - Email del destinatario
 * @param {Array} tasas - Lista completa de tasas
 * @param {Date} fechaActual - Fecha actual de la verificación
 */
async function enviarEmailExito(destinatario, tasas, fechaActual, previsional = null, indices = null, { resuelto = false } = {}) {
    try {
        // Crear resumen de todas las tasas
        let tablaTasas = `
        <table border="1" cellpadding="5" cellspacing="0" style="border-collapse: collapse; width: 100%;">
          <tr style="background-color: #f2f2f2;">
            <th style="text-align: left; padding: 8px;">Tipo de Tasa</th>
            <th style="text-align: center; padding: 8px;">Estado</th>
            <th style="text-align: center; padding: 8px;">Última Actualización</th>
            <th style="text-align: center; padding: 8px;">Días</th>
          </tr>
      `;

        for (const tasa of tasas) {
            let estadoTexto = 'Actualizada';
            let estadoColor = 'green';

            // Para fechas futuras, mostrar un estado especial
            if (tasa.esFechaFutura) {
                estadoTexto = 'Fecha Futura';
                estadoColor = 'blue';
            }

            // Calcular el valor de días a mostrar (0 para actualizadas hoy, días positivos para futuras)
            const diasMostrar = tasa.esFechaFutura ? `+${Math.abs(tasa.diasDesdeUltimaActualizacion)}` : '0';

            tablaTasas += `
          <tr>
            <td style="padding: 8px;">${tasa.tipoTasa}</td>
            <td style="text-align: center; padding: 8px; color: ${estadoColor};">${estadoTexto}</td>
            <td style="text-align: center; padding: 8px;">${moment(tasa.fechaUltima).format('YYYY-MM-DD')}</td>
            <td style="text-align: center; padding: 8px;">${diasMostrar}</td>
          </tr>
        `;
        }

        tablaTasas += '</table>';

        // Obtener las fechas faltantes para cada tasa
        const tasasConfigPromises = tasas.map(tasa => 
            TasasConfig.findOne({ tipoTasa: tasa.tipoTasa })
        );
        const tasasConfig = await Promise.all(tasasConfigPromises);
        
        // Crear tabla de fechas faltantes
        let tablaFechasFaltantes = `
        <h3>Fechas Faltantes por Tasa</h3>
        <table border="1" cellpadding="5" cellspacing="0" style="border-collapse: collapse; width: 100%;">
          <tr style="background-color: #f2f2f2;">
            <th style="text-align: left; padding: 8px;">Tipo de Tasa</th>
            <th style="text-align: left; padding: 8px;">Fechas Faltantes</th>
          </tr>
        `;

        let hayFechasFaltantes = false;
        for (let i = 0; i < tasas.length; i++) {
            const tasa = tasas[i];
            const config = tasasConfig[i];
            
            // Formatear las fechas faltantes
            let fechasFaltantesHtml = 'Ninguna';
            if (config && config.fechasFaltantes && config.fechasFaltantes.length > 0) {
                hayFechasFaltantes = true;
                const fechasFormateadas = config.fechasFaltantes
                    .sort((a, b) => new Date(a) - new Date(b))
                    .map(fecha => moment(fecha).format('YYYY-MM-DD'))
                    .join(', ');
                fechasFaltantesHtml = fechasFormateadas;
            }
            
            tablaFechasFaltantes += `
            <tr>
              <td style="padding: 8px;">${tasa.tipoTasa}</td>
              <td style="padding: 8px; ${(config && config.fechasFaltantes && config.fechasFaltantes.length > 0) ? 'color: #d9534f;' : ''}">${fechasFaltantesHtml}</td>
            </tr>
            `;
        }
        
        tablaFechasFaltantes += '</table>';

        // Contenido del email
        const asunto = asuntoReporte({ previsional, indices, fechaActual, resuelto });
        const htmlBody = `
        <html>
        <head>
          <style>
            body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
            h2 { color: #5cb85c; }
            h3 { color: #333; margin-top: 20px; }
            table { border-collapse: collapse; width: 100%; margin-bottom: 20px; }
            th { background-color: #f2f2f2; text-align: left; padding: 8px; }
            td { padding: 8px; border: 1px solid #ddd; }
            .note { background-color: #f8f9fa; padding: 10px; border-left: 4px solid #5bc0de; margin: 20px 0; }
            .warning { background-color: #fff8e1; padding: 10px; border-left: 4px solid #ffc107; margin: 20px 0; }
          </style>
        </head>
        <body>
          <h2>Todas las Tasas Actualizadas</h2>
          <p>Verificación completada: <strong>Todas las tasas están actualizadas</strong> a la fecha actual (${moment(fechaActual).format('YYYY-MM-DD')}).</p>
          
          <h3>Resumen de Tasas</h3>
          ${tablaTasas}
          
          ${tablaFechasFaltantes}
          
          ${hayFechasFaltantes ? `
          <div class="warning">
            <p><strong>Advertencia:</strong> A pesar de que todas las tasas están actualizadas para la fecha actual, 
            existen fechas faltantes en el historial. Estas fechas deberían ser verificadas y completadas cuando sea posible.</p>
          </div>
          ` : ''}
          
          ${htmlEstadoIndices(indices)}${htmlEstadoDerivadas(indices && indices.derivadas)}
          ${htmlEstado(previsional)}
          ${indices && indices.feriados ? htmlEstadoFeriados(indices.feriados) : ''}
          
          <div class="note">
            <p><strong>Nota:</strong> Solo se consideran actualizadas las tasas con fecha de hoy (${moment(fechaActual).format('YYYY-MM-DD')}) o fechas futuras. Las tasas con fechas futuras se muestran con los días en positivo (+).</p>
          </div>
          
          <p>Este es un mensaje automático del sistema de verificación de tasas y datos previsionales.</p>
        </body>
        </html>
      `;

        // Versión texto plano del email para clientes que no soportan HTML
        const textBody = `
        ÉXITO: TODAS LAS TASAS ACTUALIZADAS
        
        Verificación completada: Todas las tasas están actualizadas a la fecha actual (${moment(fechaActual).format('YYYY-MM-DD')}).
        
        ${hayFechasFaltantes ? 'ADVERTENCIA: A pesar de que todas las tasas están actualizadas para la fecha actual, existen fechas faltantes en el historial.\n' : ''}
        ${textoEstadoIndices(indices)}

${textoEstadoDerivadas(indices && indices.derivadas)}

        ${textoEstado(previsional)}

        ${indices && indices.feriados ? textoEstadoFeriados(indices.feriados) : ''}
        
        Este es un mensaje automático del sistema de verificación de tasas y datos previsionales.
      `;

        // Enviar email usando la función proporcionada
        await sendEmail(
            destinatario,
            asunto,
            htmlBody,
            textBody,
            [] // Sin adjuntos
        );

        logger.info(`Email de éxito enviado a ${destinatario}`);
        return true;
    } catch (error) {
        logger.error(`Error al enviar email de éxito: ${error.message}`);
        return false;
    }
}

/**
 * Programa la verificación periódica de tasas actualizadas
 * @param {Object} cronManager - Instancia del administrador de tareas cron
 * @param {Object} options - Opciones de configuración
 */
function programarVerificacionTasas(cronManager, options = {}) {
    const {
        cronExpression = '0 9 * * *',  // Por defecto a las 9:00 AM
        taskId = 'verificacion-tasas-actualizadas',
        soloTasasActivas = true,
        enviarEmail = true,
        notificarExito = false,
        notificarErrores = true,
        emailDestinatario = 'soporte@lawanalytics.app'
    } = options;

    cronManager.scheduleTask(
        taskId,
        cronExpression,
        () => verificarTasasActualizadas({
            soloTasasActivas,
            enviarEmail,
            notificarExito,
            notificarErrores,
            emailDestinatario
        }),
        'Verificación de tasas actualizadas y errores de scraping'
    );

    logger.info(`Verificación de tasas programada con expresión cron: ${cronExpression}`);
}

module.exports = {
    asuntoReporte,
    verificarTasasActualizadas,
    programarVerificacionTasas
};