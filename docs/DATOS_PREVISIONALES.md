# Datos previsionales (`datosprevisionales`)

Colección de Atlas con **un documento por mes** (`fecha` = día 1, UTC) con los valores oficiales que usan los cálculos
previsionales del hub (retroactivo, haber de caja, haber mínimo con el piso del 82 % del SMVM). Este repo la mantiene al
día leyendo las normas de **InfoLeg**; el hub solo la lee (`law-analytics-server/models/DatosPrevisionales.js`, mismo
esquema que `server/models/datosprevisionales.js`).

Regla de la casa: **cada valor tiene norma**. Nada se extrapola ni se carga sin la resolución o el decreto que lo fija.

| Pieza | Archivo |
|---|---|
| Sincronizador (lectura de InfoLeg, propuesta, escritura, revertir, tarea programada) | `server/services/scrapers/previsional/datosPrevisionalesService.js` |
| Script manual (prueba / aplicar / forzar / revertir) | `scripts/sincronizarDatosPrevisionales.js` |
| Estado para el reporte diario de tasas | `server/services/audit/estadoDatosPrevisionales.js` |
| Reporte por correo (tasas + datos previsionales) | `server/utils/verificadorTasas.js` |
| Auditoría de cobertura de fin de mes | `server/services/audit/auditDatosPrevisionalesService.js` |
| Programación de las tareas | `server/config/cronConfig.js`, `server/services/tasks/taskService.js` |
| Datos del haber de caja (índices, rentas, PBU de altas) | `server/data/previsional/haber-caja.json`, `scripts/haberCaja/` |
| Tests | `server/tests/unit/services/datosPrevisionales.test.js`, `estadoDatosPrevisionales.test.js` (fixtures en `server/tests/fixtures/previsional/`) |

---

## 1. De dónde salen los datos

| Fuente | Cómo se encuentra en InfoLeg | Qué aporta |
|---|---|---|
| **Resoluciones mensuales de ANSES** (movilidad, DNU 274/2024 desde 4/2024) | Vínculos ("normas que modifican o complementan") de la **ley 24.241** (id 639) y del **DNU 274/2024** (id 397577). Ninguna de las dos listas está completa sola (p. ej. la Res. 66/2025 solo figura en la de la ley 24.241). | % de movilidad, haber mínimo y máximo, base imponible mínima y máxima, PBU, PUAM. El mes sale del texto ("vigente a partir del mes de X"), no de la fecha de publicación. |
| **Decretos de bono previsional** | Vínculos de la ley 24.241 + búsqueda por texto, tipo Decreto, año por año ("ingreso previsional", "subsidio extraordinario", "bono extraordinario previsional", "ayuda económica previsional"). Los que no aparecen ni así van fijos (Dec. 309/2020). | Monto máximo del bono (el que cobra quien percibe hasta el haber mínimo), escalones y decreto. Los subsidios de la AUH se ignoran. |
| **Salario mínimo, vital y móvil** (otro tipo de norma) | Búsqueda por dependencia del **Consejo Nacional del Empleo, la Productividad y el SMVM**: 3333 (nombre actual) y 18 (nombre viejo, usado aún en 2022). Se mira 30 meses hacia atrás. | Tramos "a partir del 1° de <mes>": una resolución suele fijar varios meses hacia adelante (la Res. 4/2026 fija 9/2026 → 4/2027). Ver reglas abajo. |

Reglas del SMVM (verificadas el 17/10/2026 contra la serie `57.1_SMVMM_0_M_34` de datos.gob.ar: **225 de 225 meses
iguales**, 2008-08 → 2027-04, 37 resoluciones sin errores de lectura):

- Se lee solo la parte resolutiva (desde "RESUELVE"): los considerandos citan propuestas con otros montos (Res. 3-E/2017).
- Redacciones aceptadas: "1° de agosto de 2013, en PESOS", "1° de Enero del año 2014", "1° octubre de 2020",
  "1° abril de 2021 en PESOS", "de PESOS … ($ 1840)", "Resolución 3-E/2017".
- Hasta 2011 el primer tramo no lleva fecha ("Fíjase … un SALARIO MINIMO, VITAL Y MOVIL … en PESOS … para los
  trabajadores mensualizados"): rige desde el "mes de <mes>" que nombre la resolución (Res. 2/2010 → 8/2010) o, si no
  nombra ninguno, desde el mes siguiente a la publicación (Res. 2/2011, BO 30/8/2011 → 9/2011, como la serie).
- **Una resolución que fija el SMVM reemplaza todos los tramos anteriores desde su primer mes** (la 11/2021 deja sin
  efecto los 11/2021 y 02/2022 de la 5/2021). Una **modificatoria o rectificatoria** (sumario con "MODIFICACION" o
  "RECTIF") solo pisa los meses que nombra: la Res. 1/2019 sustituye el tramo de 3/2019 de la 3/2018 (12.500 en vez de
  11.900) y deja el de 6/2019; la 5/2021 corrige el 6/2021 de la 4/2021 (25.272, no 25.572).
- Un tramo de más de 3 meses antes de la publicación se descarta como errata (la Res. 4/2021 dice "1° abril de 2020").
- Clasificación: "PRESIDENTE" no excluye (el sumario de la Res. 1/2019 dice "del entonces Presidente"); "CONVOCA",
  "DESIGNACI" e "INTEGRACION" sí.

Ojo: `IndicesMensuales.smvm` (la copia de la serie que usa el hub) tuvo meses mal rellenados con el tramo anterior en la
carga inicial; por eso se lee la resolución. La serie publicada en datos.gob.ar sí coincide con InfoLeg y sirve de control.

## 2. Qué se guarda en cada mes

Campos que escribe la sincronización (`CAMPOS` en el servicio):

- De la resolución de ANSES: `movilidadGeneral`, `haberMinimoJubilacion`, `haberMaximoJubilacion`, `maximoImponible`,
  `baseImponibleMinima`, `pbu`, `puam`, `norma`, `links`, `fuentes`.
- Derivados (reglas verificadas contra lo cargado a mano 2018–2026):
  - `haberMinimoPension = haberMinimoJubilacion`; `haberMaximoPension = haberMaximoJubilacion`.
  - `movilidadGeneral = 1 + %/100` (4 decimales). Si la resolución no trae el % (abril 2024), sale del cociente de
    haberes mínimos con el mes anterior.
  - `topePC` = `topePC` del mes anterior × `movilidadGeneral`, a centavos.
- Del bono: `bono`, `bonoNorma`, `bonoEscalones`.
  Cada escalón (`hasta`, `monto`, `norma`) lleva además **a quién alcanza** según el texto del decreto
  (`server/services/scrapers/previsional/bonosAlcance.js`):

  | campo | valores | qué dice |
  |---|---|---|
  | `alcance` | `umbral_decreciente` · `umbral` · `escalonado` · `solo_minimo` · `todos` | cómo se paga según el haber. Lo usa el motor del hub (`bonoDelMes`); sin el campo vale `umbral_decreciente` |
  | `base` | `unico_beneficio` · `suma_prestaciones` · `cada_prestacion` | contra qué se mide el umbral cuando el titular tiene más de una prestación |
  | `universo` | `sipa` · `movilidad_art32` | desde el Dec. 532/2022 solo cobran las prestaciones con movilidad del art. 32 de la ley 24.241 |
  | `excluye`, `normaModificatoria`, `url` | | exclusiones expresas, norma que modificó el umbral (4/2024: Dec. 282/2024) y enlace a InfoLeg |

  `base`, `universo` y `excluye` son informativos: el motor todavía compara con el haber de la prestación liquidada. El
  sincronizador los lee del texto de cada decreto nuevo (`clasificarDecretoBono`) y **no hacen conflicto**: al comparar
  con lo guardado solo cuentan `hasta`, `monto` y `norma`.
- Del salario mínimo: `salarioMVM`, `normaSMVM` (si en un mes no hay resolución nueva, queda el último tramo vigente con
  la aclaración "(tramo de AAAA-MM, vigente)").
- **`suplemento82SMVM = máx(0; 0,82 × SMVM − haber mínimo)`**: lo que hay que sumar al haber mínimo de ANSES para llegar
  al 82 % del salario mínimo (ley 27.426, art. 2). **No es el 82 % del SMVM.** El haber mínimo garantizado es
  `haberMinimoJubilacion + suplemento82SMVM`. Fue mayor a 0 en 35 meses (1/2018 → 5/2024; p. ej. 3/2024: 82 % de
  202.800 = 166.296 contra haber mínimo 134.445,30 → suplemento 31.850,70). Desde 6/2024 el haber mínimo de ANSES supera
  el 82 % y da 0; si se vuelve a invertir, se calcula solo.

Un mes nuevo se crea **solo si su resolución de ANSES ya salió** (sin `haberMinimoJubilacion` no se crea). Los campos
fijos de un mes nuevo están en `DEFAULTS_MES_NUEVO` (moneda pesos, ferroviarios en 0, etc.).

Los campos del **haber de caja** (`indicesRemuneraciones`, `rentasAutonomos`, `pbuAltas`, `factorSuplementoAltas`,
`pcPctPorAnio`, `papPctPorAnio`, `normas`) no vienen de InfoLeg: los arma `scripts/haberCaja/armarDatosHaberCaja.js`
desde la investigación del 12/10/2026 (`la-ads/analysis/2026-10-12-haber-caja-investigacion.md`) y los aplica
`scripts/haberCaja/cargarDatosHaberCaja.js` (prueba, `--apply`, `--forzar`, `--campos`, `--revertir`), con la norma de
cada campo en `normas.<campo>`.

## 3. Cómo escribe: solo completar, auditado y revertible

Por cada mes del rango compara lo cargado con lo que dice la norma (`diffMes`), campo por campo:

| Estado | Qué es | Qué hace |
|---|---|---|
| `igual` | coincide (con tolerancia: 0,005 en montos, 1e-6 en movilidad) | nada |
| `nuevo` | el campo está vacío (un 0 cuenta como vacío, salvo en `bono` y `suplemento82SMVM`, donde 0 es un valor) | lo escribe con `aplicar` |
| `conflicto` | hay un valor cargado y distinto | **no lo pisa** salvo con `forzar`; queda en el informe y en el log |

Casos de desfase entre normas:

- El bono sale días después que la resolución de ANSES: el mes nace con `bono` 0 sin norma y una corrida posterior lo
  completa cuando aparece el decreto.
- El salario mínimo sale después: el mes nace con `salarioMVM` 0 ("sin dato"); cuando aparece la resolución del Consejo
  se completa y `suplemento82SMVM` se recalcula. Si sale antes (lo habitual, porque fija varios meses), el mes nace con
  todo.

Cada escritura queda en **`datosprevisionales-sincronizaciones`** con su `corrida` (`datosprev-AAAAMMDD-HHmmss`), el
valor anterior y el nuevo. `revertir(corrida)` borra los meses creados y restaura los campos; exige la corrida (sin ella
tira error, para no tocar documentos sin corrida).

En la misma colección vive el documento **`_id: 'ultimo-aviso'`** (sin campo `corrida`), que reescribe cada corrida
del cron: errores de lectura vigentes (`errores`, `erroresNormas`), `resumen` (nuevos, campos nuevos, conflictos,
escritos), `ansesHasta` (último mes con resolución de ANSES leída), `smvmHasta` (último tramo de SMVM fijado),
`ultimaCorrida` y `actualizado`. Lo usan el aviso del cron y el reporte diario.

## 4. Tareas programadas

Zona horaria del cron: `America/Argentina/Buenos_Aires`.

| TaskID | Programación | Qué hace |
|---|---|---|
| `sync-datos-previsionales` | **todos los días 12:20 y 18:20** (`20 12,18 * * *`) | `runTareaSincronizacion`: sincroniza en modo "solo completar" desde 3 meses atrás (o desde el mes siguiente al último cargado si quedó un hueco mayor). Tarda ~15 s. Manda email a soporte@ solo si **escribió algo** o aparece un **error de lectura nuevo** (los ya avisados y los conflictos quedan en el log, para no repetir el correo en cada corrida). El asunto nombra el mes nuevo: `[datosprevisionales] mes nuevo 2026-11 · 19 campos escritos · …`, y el cuerpo trae el comando para revertir. |
| `audit-datos-previsionales` | días 28–31 a las 22:00; solo actúa el último día real del mes | Auditoría de cobertura del mes próximo (documento, movilidad, haber mínimo, SMVM); email solo si hay faltantes. |
| `verificacion-tasas-matutina` / `-diaria` | 9:00 y 23:00 | Reporte de tasas **con la sección de datos previsionales** (ver §5). Siempre se envía. |
| `verificacion-tasas-ciclica` | 7:55, 9:55, 11:55, 13:55, 15:55, 21:55 | Mismo reporte, solo si falla alguna tasa. Un problema previsional solo no lo dispara (aparece en el de las 9 y las 23). |

Hasta el 17/10/2026 la sincronización corría lunes y jueves 12:20 más los días 25–31 a las 18:20; se pasó a diaria porque
ANSES, el Consejo del Salario y los decretos de bono publican todos los meses pero sin día fijo (y el Boletín Oficial a
veces saca ediciones extraordinarias en fin de semana).

## 5. Reporte diario por correo (tasas + datos previsionales)

`verificadorTasas.js` arma el correo de verificación de tasas y le suma la sección **"Datos previsionales
(sincronización con InfoLeg)"** (`estadoDatosPrevisionales.js`):

- **Último mensual con datos**: mes, resolución, movilidad y haber mínimo (y si le falta SMVM o decreto del bono).
- **Mes en curso**: con datos o **SIN DATOS**.
- **Mensuales pendientes** a la fecha, cada uno con su estado: `atrasado` (mes anterior al corriente), `mes en curso sin
  datos`, `pendiente de publicación` (el mes próximo: es lo normal hasta que ANSES publica, suele ser la última semana).
- **Última corrida del cron** (fecha, hace cuántas horas, si escribió), **normas leídas** (ANSES hasta, SMVM fijado
  hasta) y **errores de lectura / conflictos**.

Asunto (cambió el 17/10/2026; antes era "[ÉXITO] Todas las Tasas Actualizadas" / "[ALERTA] Tasas Desactualizadas"):

```
[OK] Tasas y datos previsionales 2026-10-17 · tasas al día · datos previsionales al día hasta 2026-10
[AVISO] Tasas y datos previsionales … · tasas al día · 2026-11 sin salario mínimo ni decreto del bono
[ALERTA] Tasas y datos previsionales … · 2 tasas desactualizadas · mes en curso 2026-11 sin datos previsionales
```

| Nivel | Cuándo |
|---|---|
| `[ALERTA]` | tasas desactualizadas o con errores de scraping; mes en curso o anteriores sin datos previsionales; el cron no corre hace más de 36 h; normas de InfoLeg que no se pueden leer; no se pudo leer el estado |
| `[AVISO]` | al mes en curso le falta el salario mínimo o el decreto del bono; no hay registro de corridas del cron |
| `[OK]` | todo al día |

Un mes "tiene datos" si `movilidadGeneral > 0` y `haberMinimoJubilacion > 0`. Si leer el estado previsional falla, el
reporte de tasas sale igual con la sección en error.

## 6. Uso manual

```bash
# Prueba (no escribe): diff campo a campo
node scripts/sincronizarDatosPrevisionales.js --desde=2024-04 [--hasta=2026-10] [--solo-cambios] [--json]

# Escribir meses nuevos y campos vacíos
node scripts/sincronizarDatosPrevisionales.js --desde=2026-09 --apply

# Pisar conflictos (solo con la norma a la vista) o limitar campos
node scripts/sincronizarDatosPrevisionales.js --desde=2024-04 --apply --forzar
node scripts/sincronizarDatosPrevisionales.js --desde=2019-11 --apply --campos=bono,bonoNorma,bonoEscalones

# Deshacer una corrida
node scripts/sincronizarDatosPrevisionales.js --revertir=datosprev-20261012-163843
```

Tests: `npx mocha server/tests/unit/services/*.test.js` (parseo de resoluciones de ANSES, decretos de bono y
resoluciones del SMVM con HTML real de InfoLeg; propuesta y diff; aviso del cron; estado del reporte).

### Bonos anteriores a 11/2019 y alcance de los ya cargados

El sincronizador arranca en 11/2019. Los pagos únicos anteriores y la anotación de alcance de lo ya cargado van con un
script aparte, en seco por defecto:

```bash
node scripts/cargarBonos2002a2016.js                    # en seco: qué escribiría
node scripts/cargarBonos2002a2016.js --apply
node scripts/cargarBonos2002a2016.js --revertir --apply  # lo deshace
```

| mes | norma | importe | alcance |
|---|---|---|---|
| 12/2004 | Dec. 1670/2004 | $ 200 | todos, hasta el haber máximo |
| 12/2008 | Dec. 2300/2008 | $ 200 | todos, hasta el haber máximo |
| 12/2009 | Dec. 1879/2009 | $ 350 a $ 200 | siete escalones fijos hasta $ 1.500 |
| 12/2010 | Dec. 1856/2010 | $ 500 | haberes de hasta $ 1.500, sin decreciente |
| 12/2015 | Dec. 253/2015 | $ 400 | solo haber mínimo |
| 04/2016 | Dec. 591/2016 | $ 500 | solo haber mínimo |
| 12/2016 | Dec. 1252/2016 | $ 1.000 | mínimo, decreciente hasta $ 6.661,16 (art. 2) |

No se cargan como bono, porque integran el haber o son un piso, y ya están en otros campos: el suplemento por movilidad
del Dec. 1199/2004 (`movilidadDiferencial` 1,1 y `referenciaDiferencialMax` 1.000 en 9/2004), el piso de cobro del
Dec. 1275/2002 (`haberMinimoCobro` 200 de 8/2002 a 6/2003) y el subsidio de $ 40 del Dec. 1273/2005 (dentro del mínimo
de $ 390). Sin verificar: Dec. 1058/2017 (3/2018), que la búsqueda por número de InfoLeg no devolvió.

### Coeficientes derivados para el empalme de 2024 (IPC y RIPTE)

Dos criterios del retroactivo del hub necesitan coeficientes que no publica ninguna norma: se calculan con las series
oficiales de `indicesmensuales` (`ipc`, `ripte`) y se guardan en el mes en que rigen.

| campo | mes | fórmula | valor | criterio del hub |
|---|---|---|---|---|
| `movilidadAguirreIpcTrimestral` | 2024-03 | IPC 12/2023 ÷ IPC 9/2023 | 1,53288867 | `aguirre_ipc_trimestral` (CFSS Sala III, "Aguirre", 5/11/2026) |
| `movilidadAguirreIpcTrimestral` | 2024-06 | IPC 3/2024 ÷ IPC 12/2023 | 1,51621893 | ídem |
| `movilidadEmpalme27426Dnu` | 2024-07 | 1 + 70 % var. IPC + 30 % var. RIPTE de 12/2023 a 4/2024 | 1,66273376 | `empalme_27426_dnu_70_30_julio_2024` (Galletta con empalme) |

```bash
node scripts/cargarMovilidadDerivada2024.js              # en seco: series, coeficientes y calibración
node scripts/cargarMovilidadDerivada2024.js --apply
node scripts/cargarMovilidadDerivada2024.js --revertir   # con --apply quita los dos campos
```

Antes de escribir calibra contra los coeficientes que resultan de las liquidaciones de BlueCorp del 23/11/2026
(tolerancia 0,000001) y aborta si alguno difiere: una revisión del IPC o del RIPTE de esos meses se ve ahí. El cálculo
está en `server/services/scrapers/previsional/movilidadDerivada2024.js` (test:
`server/tests/unit/services/movilidadDerivada2024.test.js`). Corrido en seco el 23/11/2026: los tres calibran y los tres
documentos están sin el dato; **falta el `--apply`**. Sin estos campos el hub avisa y no aplica el aumento.

**Coeficientes de movilidad de período cerrado (`coefMovilidad.<criterio>`) — 5/12/2026.** Los coeficientes que el haber
reajustado del hub tenía como tablas en el código (26 criterios, 536 valores: Giménez, Palavecino, Trosarelli, Algarbe,
Soroet, Tobler, ley 27.609 punta a punta, promedio SIJP, salarios INDEC semestral, dólar mayorista sin bajas…) están en
`server/data/previsional/coeficientes-movilidad.json` y `server/services/scrapers/previsional/coeficientesMovilidad.js`
los lleva a `indicesmensuales`, una serie por criterio. Idempotente: agrega lo que falta, no pisa, informa diferencias.
Para sumar o corregir un coeficiente se edita el archivo.

**IPC anterior a 12/2016 (`ipcEmpalmeHistorico`) e índice de locación del BCRA (`iclBcra`) — 5/12/2026.** La API del
INDEC no publica el IPC nivel general anterior a 12/2016. `server/services/scrapers/previsional/ipcHistorico.js` lo
empalma con series oficiales de datos.gob.ar (IPC-GBA 2008, IPC-NU, IPC de la Ciudad para 11/2015 a 4/2016 e IPC-GBA
2016) y lo guarda una sola vez en `indicesmensuales` como niveles base dic-2016 = 100, de 1/1993 a 11/2016. `iclBcra`
(variable 40 del BCRA, primer valor del mes) entra al catálogo de series mensuales: con él se arman los índices «Ley
27.551 BCRA corregido» mensual y trimestral del haber reajustado. El dólar mayorista ya estaba (`dolarMayorista` y
`dolarMayoristaPromedio`).

**Ley 27.426 continua (`movilidadLey27426`) — automática desde el 5/12/2026.** La deriva
`server/services/scrapers/previsional/movilidadLey27426.js` después de cada actualización de las series mensuales
(tarea `indices-mensuales`): 70 % IPC + 30 % RIPTE del trimestre cerrado seis meses antes. La guarda en
`indicesmensuales` (serie `movilidadLey27426`, tipo `coeficiente`, un valor por trimestre desde 3/2018 hasta el último
calculable, que llega unos meses más allá de hoy) y en `datosprevisionales.movilidadLey27426` (desde 3/2021, en los meses
con documento). Calibra antes contra los aumentos reales de 2018-2019 y no pisa valores guardados: si la fuente revisa un
índice y el recalculado difiere, lo deja en el log como advertencia. `scripts/cargarMovilidadLey27426.js` queda para
cargas a mano o para revertir.

## 7. Verificación y estado

- **12/10/2026**: carga inicial con el sincronizador: corrida `datosprev-20261012-163843` (2024-04 → 2026-10, con
  `--forzar`, 206 cambios, 5 meses creados) y `datosprev-20261012-165910` (bonos desde 2019-11, `--campos`).
- **17/10/2026**, sin escribir:
  - Prueba de 2024-04 a 2026-10 (31 meses): lo que dice InfoLeg coincide con lo guardado (0 conflictos, 0 errores).
  - Simulación de mes nuevo (agosto, septiembre y octubre de 2026 tomados como ausentes): crearía los tres con la Res.
    ANSES 232, 257 y 284/2026 y los 19 campos de cada uno dan igual a lo cargado.
- Último mes cargado al 17/10/2026: **2026-10** (Res. ANSES 284/2026, movilidad 1,66 %, haber mínimo 435.748,51, bono
  70.000 por Dec. 1108/2026, SMVM 391.200 por Res. 4/2026). SMVM fijado hasta 2027-04.
- Primer mes que debería cargar el cron sin intervención: **2026-11**, cuando ANSES publique la resolución (última
  semana de octubre). Si cambia el formato del texto y no se puede leer, el mes no se carga y llega el aviso de error:
  nunca se escribe un valor mal leído.

- **17/10/2026, huecos del SMVM** (reportados por la sesión law-analytics-server-86 al reparar SMVM y pasiva para el
  retroactivo): la Res. 1/2019 quedaba afuera por el clasificador (la búsqueda sí la trae), la regex perdía las
  redacciones de 2010–2016, 2020 y 2021, y las resoluciones nuevas no reemplazaban los tramos futuros de las anteriores.
  Además `parsearMonto` leía "$ 50.124.26" (errata de la Res. ANSES 260/2022) como 5.012.426. El suplemento del 82 % ya no
  se propone antes de 2018-01 (ley 27.426, BO 28/12/2017; Atlas lo tiene en 0). Corregido con tests; prueba en seco
  desde 2008-08 de los campos del SMVM: solo difieren de Atlas `salarioMVM` de 2008-11, 2021-07 y 2021-08 y
  `suplemento82SMVM` de 2022-08 (1.712,34 → 1.712,04), los cuatro que corrige el hub en Atlas. La ventana del cron
  (3 meses) no toca nada de esto: 0 conflictos y 0 errores. Desplegado en el commit 217ca3e.
- **17/10/2026, cierre**: la sesión del hub ya había corregido esos 4 valores en Atlas (con OK del dueño) y completó
  `normaSMVM` y `fuentes.smvm` de 2008-08 a 2024-03 con los tramos de este lector. Prueba en seco de 2008-08 a 2026-10
  sobre `salarioMVM`, `suplemento82SMVM` y `normaSMVM`: **0 conflictos y 0 campos por completar**. Quedan los 16 errores
  de lectura de resoluciones viejas de ANSES descritos en §8, que no afectan al cron.

Despliegue: hub `/var/www/admin` → `git pull` + `pm2 restart law-analytics-tasas` (commits d29ac89 y bfb1c81 del
17/10/2026).

## 8. Pendientes conocidos

- Los retroactivos guardados en el front no se recalculan solos cuando entra un mes nuevo (no hay keepUpdated para
  `classType: previsional`): hoy se reabren y se guardan de nuevo desde Guardados.
- Si cambia el esquema de `datosprevisionales` en el hub, replicarlo en `server/models/datosprevisionales.js`.
- **16 resoluciones viejas de ANSES que el lector no entiende** (aparecen en el informe solo si se corre el script con
  `--desde` anterior a 4/2024; el cron las filtra porque son de antes de su ventana y no generan aviso). El lector de
  ANSES está hecho para la resolución mensual del DNU 274/2024 ("vigente a partir del mes de X", haber mínimo, máximo,
  bases, PBU y PUAM en una sola norma). Antes de 4/2024 la movilidad era trimestral (marzo, junio, septiembre y
  diciembre) y salía en una resolución aparte, solo con el porcentaje:
  - 15 resoluciones de **"valor de la movilidad"**, que dicen "correspondiente al mes de <mes> de <año>, es de X %":
    - ley 27.426 (citan la ley 27.160): Res. 32/2018 (3/2018, 5,71 %), 125/2018 (9/2018, 6,68 %), 243/2018 (12/2018,
      7,78 %) y 140/2019 (6/2019, 10,74 %);
    - ley 27.609: Res. 48/2021 (3/2021, 8,07 %), 105/2021 (6/2021, 12,12 %), 26/2022 (3/2022, 12,28 %), 128/2022
      (6/2022, 15,00 %), 180/2022 (9/2022, 15,53 %), 256/2022 (12/2022, 15,62 %), 27/2023 (3/2023, 17,04 %), 109/2023
      (6/2023, 20,92 %), 186/2023 (9/2023, 23,29 %), 216/2023 (12/2023, 20,87 %) y 38/2024 (3/2024, 27,18 %).
  - La **Res. 201/2022** (haber mínimo de 9/2022, $ 43.352,59): tiene la errata "ARTÍCULO 1°,-" (coma en vez de punto),
    y el corte de artículos no la reconoce; el haber mínimo queda sin leer.

  No hay datos perdidos: esos meses ya están en Atlas, y en una corrida histórica la movilidad se deriva del cociente de
  haberes mínimos de la resolución de haberes del mismo mes (da el mismo porcentaje; p. ej. 12/2022: 15,62 %). 

  **Pendiente (prioridad baja, decidido el 17/10/2026):** que el lector acepte "correspondiente al mes de" como fórmula de
  vigencia, lea el porcentaje de "es de … (X %)" o "es de X %" y tolere la coma en el encabezado del artículo. No cambia
  ningún cálculo: el motor del haber de caja y el retroactivo leen Atlas, no InfoLeg, y esos meses ya están cargados y
  verificados. Sirve para dos cosas: que la prueba en seco del historial completo (el control que encontró los 4 valores
  mal cargados del SMVM) salga sin errores conocidos, y que una recarga desde cero de `datosprevisionales` no deje sin
  leer el haber mínimo de 9/2022 (Res. 201/2022), el único hueco real.
