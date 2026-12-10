/**
 * Configuración de los cron jobs para el sistema de tasas
 * 
 * Organizado por tipo de tasa y operación para facilitar modificaciones
 */

const cronConfig = {
    // Configuración de horarios para tareas BNA - Tasa Activa
    bna: {
        tasaActiva: {
            scraping: '0 7,9,11,13,15,21 * * *',       // Scraping directo de BNA
            consejo: '0 22 * * *',                      // Scraping desde Consejo
            busquedaFechas: '5 7 * * *'                // Búsqueda de fechas faltantes
        },
        tasaPasiva: {
            scraping: '15 7,9,11,13,15,21 * * *',       // Sin uso: extracción del PDF del BNA no confiable (ver taskService)
            consejo: '5 22 * * *',                      // Scraping desde Consejo
            busquedaFechas: '10 7 * * *'               // Búsqueda de fechas faltantes
        }
    },

    // Configuración de horarios para tareas BCRA
    bcra: {
        tasaPasiva: {
            scraping: '15 7,9,11,13,15,21 * * *',       // Obtener último dato API BCRA
            busquedaFechas: '20 7 * * *'               // Búsqueda de fechas faltantes
        },
        cer: {
            scraping: '25 7,9,11,13,15,21 * * *',       // Obtener último dato API BCRA - CER
            busquedaFechas: '30 7 * * *'               // Búsqueda de fechas faltantes
        },
        icl: {
            scraping: '35 7,9,11,13,15,21 * * *',                   // Obtener último dato API BCRA - ICL
            busquedaFechas: '40 7 * * *'              // Búsqueda de fechas faltantes
        },
        tasaPasiva27802: {
            scraping: '40 7,9,11,13,15,21 * * *',       // Obtener último dato API BCRA - Tasa Pasiva Ley 27.802 art.55(a)
            busquedaFechas: '45 7 * * *'                // Búsqueda de fechas faltantes
        },
        uva: {
            scraping: '42 7,9,11,13,15,21 * * *',       // Obtener último dato API BCRA - UVA (31)
            busquedaFechas: '47 7 * * *'
        },
        uvi: {
            scraping: '44 7,9,11,13,15,21 * * *',       // Obtener último dato API BCRA - UVI (32)
            busquedaFechas: '49 7 * * *'
        },
        // TNA de días hábiles (BADLAR, TAMAR, TM20): una sola tarea que consulta los últimos
        // días, guarda TNA/365 y completa días sin publicación (bcraService.actualizarSerieTNA)
        seriesTNA: {
            scraping: '50 9,13,21 * * *'
        }
    },

    // Conciliación con CPACF de los últimos 20 días (2658, 2764, TNA activa BNA, pasiva BNA, activa BP):
    // corrige los días hábiles que quedaron con la publicación anterior (conciliacionCPACFService).
    conciliacionCPACF: {
        diaria: '30 8 * * *'
    },

    // Series mensuales (inflación BCRA, RIPTE, IPC, SMVM, haber mínimo) → IndicesMensuales.
    // Una vez por día alcanza: se publican una vez por mes y se releen los últimos 12 meses.
    // Los domingos, además, relectura completa desde el inicio de cada serie: recoge las
    // revisiones de la fuente sobre meses viejos (el 23/11/2026 el IPC tenía dos valores
    // desactualizados, 4/2019 y 5/2024, que la relectura de 12 meses no alcanzaba).
    indicesMensuales: {
        // Tres lecturas por día: a la mañana, después de la publicación del INDEC (16 h) y a la
        // noche. El correo sale solo cuando hay un mes nuevo o corregido.
        actualizacion: '10 10,17,21 * * *',
        relecturaCompleta: '40 10 * * 0'
    },

    // Configuración de horarios para tareas Colegio
    // Búsqueda de fechas faltantes
    colegio: {
        tasaActivaCNAT2658: {
            busquedaFechas: '47 7,18,21 * * *'
        },
        tasaActivaCNAT2764: {
            busquedaFechas: '49 7,18,21 * * *'
        },
        tasaActivaBNA: {
            busquedaFechas: '51 7,18,21 * * *'

        },
        tasaActivaTnaBNA: {
            busquedaFechas: '53 7,18,21 * * *'
        },
        tasaPasivaBNA: {
            busquedaFechas: '55 8,10,12 * * *'
        },
        // Banco Provincia (solo CPACF, sin scraper nativo)
        tasaPasivaBP: {
            busquedaFechas: '57 7,18,21 * * *',
            rectificacion:  '0 8 * * *'
        },
        tasaActivaBP: {
            busquedaFechas: '3 8,19,22 * * *',
            rectificacion:  '15 8 * * *'
        },
        tasaActivaBPDolares: {
            busquedaFechas: '59 7,18,21 * * *',
            rectificacion:  '5 8 * * *'
        },
        tasaPasivaBPDolares: {
            busquedaFechas: '1 8,19,22 * * *',
            rectificacion:  '10 8 * * *'
        }
    },

    // Relleno global de gaps vía CPACF (ejecuta todas las tasas con fechas faltantes)
    cpacfGapFiller: {
        diario: '0 3 * * *'  // 3:00 AM diario, fuera del horario de scraping normal
    },

    // Calendario de días inhábiles judiciales (plazos automáticos): control de
    // cobertura y días sin verificar (lunes) y carga del año siguiente (1/9).
    // FERIADOS_TAREAS=false las apaga (ver services/feriados/feriadosService.js).
    feriados: {
        control: '15 9 * * 1',
        generarAnio: '30 9 1 9 *',
        oficiales: '20 9 * * 1'
    },

    manager_files: {
        cleanup: '0 0 * * *'
    },
    // Configuración para verificación de actualizaciones
    verificacion: {
        // Verificación después del ciclo matutino
        matutina: '0 9 * * *',     // A las 9:00 AM, después de todas las tareas de la mañana

        // Verificación después de cada ciclo de actualización
        // Sin la corrida de las 7:55: las tasas del CPACF (Banco Provincia, pasiva BNA) se bajan desde
        // las 8:03 y esa corrida las daba por desactualizadas todos los días. La matutina cubre la mañana.
        ciclica: '55 9,11,13,15,21 * * *',  // 5 minutos después del último scraping del ciclo

        // Verificación diaria completa
        diaria: '0 23 * * *'      // A las 11:00 PM, control de cierre del día (avisa solo si hay novedades)
    },

    syncStats: {
        diaria: '0 4 * * *'
    },

    generateAnalysis: {
        generateAllUsersAnalysis:
            { diaria: '0 5 * * *' }
    },

    // Auditoría de cobertura de la colección `datosprevisionales`.
    // Se programa entre el 28 y el 31 a las 22:00; el servicio internamente
    // verifica si hoy es el último día real del mes (mañana = 1) y solo
    // ejecuta el reporte en ese caso.
    auditDatosPrevisionales: {
        ultimoDiaDelMes: '0 22 28-31 * *'
    },

    // Sincronización de `datosprevisionales` desde InfoLeg (resoluciones mensuales de ANSES,
    // decretos de bono y resoluciones del Consejo del Salario). Se publican todos los meses pero
    // sin día fijo: dos corridas diarias, también fines de semana (el Boletín Oficial a veces saca
    // ediciones extraordinarias). Cada corrida tarda ~15 s; solo completa (no pisa valores
    // cargados distintos) y avisa por email solo si escribió algo o aparece un error nuevo.
    datosPrevisionales: {
        sincronizacion: '20 12,18 * * *'
    },

    // Sincronización de valores UMA (Ley 27.423) desde la tabla pública del
    // CPACF. Tres corridas de lunes a viernes: el CPACF publica una vez por mes
    // sin día fijo (a veces a la tarde), así que se chequea seguido para agarrar
    // la resolución nueva el mismo día. Es idempotente: si no hay nada nuevo,
    // no escribe.
    uma: {
        cpacfPjn: '0 11,15,17 * * 1-5',
        cpacfCaba: '2 11,15,17 * * 1-5'
    },

    // Sincronización del valor del JUS de la Provincia de Buenos Aires (SCBA).
    // Mismo criterio que UMA: dos corridas de lunes a viernes, decaladas 5
    // minutos para no pegarle a las dos fuentes en el mismo minuto.
    jus: {
        scbaPba: '5 11,15 * * 1-5',
        cordoba: '7 11,15 * * 1-5',
        santaFe: '9 11,15 * * 1-5',
        chubut: '11 11,15 * * 1-5',
        salta: '13 11,15 * * 1-5',
        neuquen: '15 11,15 * * 1-5',
        rioNegro: '17 11,15 * * 1-5',
        mendoza: '19 11,15 * * 1-5'
    }
};

module.exports = cronConfig;