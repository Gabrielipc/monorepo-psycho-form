# Hallazgos: brechas del frontend para crear tests sin SQL

Estado al 2026-11-28, después de la rama `feat/scoring-strategies` (arquitectura de estrategias de calificación, endpoints de dimensiones y matriz, criterios normativos de baremos).

Este documento reúne lo que el backend ya soporta pero el frontend (`bfa-digital`) todavía no expone, junto con las validaciones del frontend que contradicen al backend. Mientras estos puntos sigan abiertos, algunas configuraciones de un test solo se pueden hacer con llamadas directas a la API o con SQL. El objetivo es que un test completo se cree desde la interfaz.

Cada hallazgo indica severidad, evidencia, impacto y qué hay que implementar. Las severidades son:

| Severidad | Significado |
| :--- | :--- |
| **Alta** | Impide crear o publicar un test válido desde la UI, o lo publica con resultados incorrectos. |
| **Media** | El test se puede crear, pero sin una capacidad que el backend ya soporta (escalas, normas). |
| **Baja** | Problema de claridad o de ergonomía. |

---

## F1. Validación de claves desactualizada que bloquea tipos de respuesta válidos. Severidad: alta

**Evidencia:** `bfa-digital/src/features/instruments/document/schema.ts`, constante `UNSUPPORTED_SCORING_KEY_MESSAGE` y el bloque que la emite con `severity: "error"`. El comentario dice que la calificación "solo puntúa si la clave tiene una única opción correcta" y que "ignora el texto/valor esperado".

**Realidad del backend:** `ClaveCorrectnessEvaluator` (usado por la estrategia `CLAVE_SIMPLE`) califica:
- `OPCION_MULTIPLE` por conjunto exacto: filas de `clave_respuesta_opcion`, o códigos separados por coma en `texto_esperado`, o la opción singular.
- `NUMERICA` con `valor_numerico_esperado` ± `tolerancia_numerica`.
- `TEXTO_ABIERTO` con `texto_esperado` normalizado (sin acentos, mayúsculas, espacios colapsados).

**Impacto:** la UI marca como error de publicación claves que el backend califica bien:
- claves `NUMERICA` con valor esperado;
- claves `TEXTO_ABIERTO` con texto esperado;
- claves `OPCION_MULTIPLE` definidas por códigos (`"A,C"`).

Solo se aceptan las claves con una única opción correcta o con revisión manual. En la práctica no se puede publicar desde la interfaz un test con ítems numéricos, de texto o de selección múltiple real.

**A implementar:**
- Eliminar `UNSUPPORTED_SCORING_KEY_*` y alinear las reglas con `ClaveSimpleScoringStrategy.validateConfiguration`:
  - NUMERICA requiere valor esperado.
  - TEXTO_ABIERTO requiere texto esperado.
  - OPCION_MULTIPLE requiere conjunto, códigos u opción correcta.
  - OPCION_UNICA y VERDADERO_FALSO requieren opción correcta.
  - En todos los casos, salvo que el ítem esté marcado para revisión manual.
- Actualizar los tests de `document/__tests__`.

## F2. Falta validar en la UI que cada ítem tenga clave. Severidad: alta

**Realidad del backend:** al **aprobar** y al publicar una versión `CLAVE_SIMPLE`, el backend responde 409 si:
- algún ítem activo no tiene clave;
- la clave no es coherente con el tipo de respuesta;
- la clave apunta a opciones inexistentes o inactivas.

El mensaje lista subtest e ítem.

**Impacto:** el usuario descubre el problema recién al pulsar **aprobar** (o publicar). El diálogo muestra el texto del error, pero no lleva al ítem afectado.

**A implementar:**
- En `schema.ts`, un problema `MISSING_ANSWER_KEY` (severidad error, nodo del ítem) cuando la estrategia de la versión sea `CLAVE_SIMPLE`.
- Mostrar la lista de problemas del 409 en `PublishDialog` separada por `;`. El backend la envía con el formato `La version no se puede aprobar: p1; p2` (o `publicar`).
- Agregar en la lista de versiones la acción "Volver a borrador" para versiones `APROBADO` (`POST /test-versions/{id}/return-to-draft`). Sin ella, una versión aprobada con un error solo se corrige clonándola.

## F3. No hay UI para dimensiones de resultado (escalas). Severidad: media

**Backend disponible:**

| Método | Ruta |
| :--- | :--- |
| GET | `/test-versions/{id}/dimensions` |
| POST | `/test-versions/{id}/dimensions` |
| PATCH | `/dimensions/{id}` |
| DELETE | `/dimensions/{id}` |

- Body de alta: `{code, name, description?, subtestId?, order, minScore?, maxScore?, active?}`.
- Lectura: `codigoDimension`, `nombreDimension`, `subtestId`, `ordenPresentacion`, `puntajeMinimo`, `puntajeMaximo`, `activa`.
- El DELETE responde 409 si la dimensión está referenciada; en ese caso hay que desactivarla con `active=false`.

**Impacto:** sin dimensiones, el resultado solo tiene puntaje total: no hay puntajes por escala ni baremos por escala. Con `CLAVE_SIMPLE`, una dimensión asociada a un subtest recibe automáticamente la suma de sus ítems, aunque no haya matriz.

**A implementar:**
- Un panel "Escalas" en el builder de la versión: lista, alta y edición, y asociación opcional a un subtest.
- Ofrecer "crear una escala por subtest" como acción rápida.

## F4. No hay UI para la matriz opción-dimensión. Severidad: media

**Backend disponible:** `GET` y `PUT /scoring-rules/{id}/option-scores`.
- El PUT reemplaza el conjunto completo con `{rows:[{optionId, dimensionId, score, weight?, active?}]}`.
- La lectura devuelve `opcionId`, `dimensionResultadoId`, `puntaje`, `peso`, `activa`.

**Impacto:**
- No se pueden configurar tests donde cada opción aporta a varias escalas (inventarios, intereses, personalidad).
- `adapters.ts` omite las reglas `OPCION_DIMENSION` al reutilizar subtests, con el mensaje "sin endpoints disponibles para copiarla". Ese mensaje ya no es cierto.

**A implementar:**
- Un editor de matriz por regla, con una grilla de opciones del ítem × escalas.
- Copiar la matriz al reutilizar un subtest (en `adapters.ts`, el plan de copia de reglas `OPCION_DIMENSION`).

## F5. El editor de baremos no expone dimensión ni criterios normativos. Severidad: media

**Evidencia:** `baremos/BaremoEditor.tsx` solo edita código, nombre, grupo normativo y descripción. `adapters.ts` documenta que solo se copian baremos totales (`dimensionId === null`).

**Backend disponible:**
- `POST /baremos` y `PATCH /baremos/{id}` aceptan `dimensionId`, `minAge`, `maxAge`, `sexId`, `careerId`, `validFrom` y `validTo` (rama `feat/scoring-strategies`).
- Al calificar, `BaremoResolver` elige el baremo más específico que aplica al perfil del participante: edad, sexo y carrera registrados en la asignación, más la fecha de aplicación.

**Impacto:** desde la UI no se pueden cargar normas por edad o por sexo, ni baremos por escala. Si se cargan varios baremos totales sin criterios, gana el aprobado más reciente.

**A implementar:**
- Campos de escala (select de dimensiones de la versión), edad mínima y máxima, sexo y carrera (catálogos), y vigencia desde/hasta.
- Para quitar criterios, enviar `clearNormativeCriteria: true`. En PATCH, un `null` conserva el valor actual.
- Copiar baremos por dimensión al reutilizar subtests o versiones.

## F6. Selector de estrategia por subtest engañoso. Severidad: baja

**Evidencia:** `builder/SubtestPanel.tsx` ofrece una estrategia por subtest ("Heredar de la versión").

**Realidad del backend:** la estrategia que califica es la de la **versión** (`version_test.estrategia_calificacion_id`). La del subtest solo llega a la estrategia como dato informativo (`SubtestSnapshot.strategyCode`); ninguna implementación actual la usa.

**A implementar:** quitar el selector o rotularlo como informativo hasta que exista una estrategia que lo interprete.

## F7. El selector de estrategias no distingue las que tienen implementación. Severidad: baja

**Backend disponible:**
- `GET /scoring/strategies` incluye el campo `implemented`.
- Aprobar (y publicar) una versión cuya estrategia no tiene implementación responde 409.

**Impacto:** el usuario puede elegir `LIKERT_ESCALA`, `MATRIZ_DIMENSIONAL` u otras sin implementación, y solo lo descubre al aprobar.

**A implementar:**
- Agregar `implemented` a `ScoringStrategyWireSchema` (el esquema es `.loose()`, así que hoy el campo se descarta sin error).
- Deshabilitar o marcar las estrategias no implementadas, y validarlo en `schema.ts`.

## F8. No hay edición de `parametros` de la regla ni de `valor_ordinal` de las opciones. Severidad: baja (media cuando exista una estrategia que los use)

**Evidencia:**
- `adapters.ts` crea siempre la regla `CLAVE_ITEM` con `parametersJson: "{}"`.
- `OptionList.tsx` no edita `ordinalValue`, aunque el tipo lo transporta.

**Impacto:** las estrategias específicas de un test leen su configuración de `regla_calificacion.parametros` (por ejemplo, el factor de corrección por azar o los ítems invertidos). Las de tipo Likert leen `opcion_item.valor_ordinal`. Sin UI, esos valores solo se cargan por API.

**A implementar:**
- Un editor JSON validado (objeto) por regla, idealmente con un formulario por estrategia a partir de un esquema que la estrategia publique.
- Campo numérico "valor ordinal" en cada opción.

## F9. La calificación se dispara a mano. Severidad: baja

**Evidencia:** `results/grading/GradingPage.tsx` llama a `POST /attempts/{id}/score`. Nada califica automáticamente al terminar el intento.

**Impacto:** hay intentos completados sin resultado hasta que alguien pulsa calificar. No compromete la creación del test, pero sí la operación diaria.

**A decidir (Orquestador):** calificar automáticamente al finalizar el intento (backend) o calificar en lote desde la UI. Queda fuera de esta rama.

## F10. Rúbricas sin soporte. Severidad: informativa

`rubrica_evaluacion`, `criterio_rubrica` y `nivel_criterio_rubrica` existen en el esquema, pero no hay endpoints, UI ni estrategia que las use. Para usarlas hace falta una estrategia `RUBRICA_MANUAL` y una UI de revisión por criterios.

---

## Estado de implementación (rama `feat/frontend-creacion-tests`, 2026-11-28)

| Hallazgo | Estado | Notas |
| :--- | :--- | :--- |
| F1 | Resuelto | Reglas de clave alineadas con `ClaveSimpleScoringStrategy`. Los códigos de una clave múltiple se validan contra las opciones activas; las opciones inactivas en la base no cuentan. |
| F2 | Resuelto | `MISSING_ANSWER_KEY` con `CLAVE_SIMPLE`, lista de problemas del 409 en `PublishDialog` y acción "Volver a borrador". |
| F3 | Resuelto | Nodo "Escalas" en el builder (`scoring-config/DimensionsPanel.tsx`). Edita la API directamente; requiere subtests guardados. No se puede eliminar una escala que use un baremo del borrador. |
| F4 | Resuelto | Editor de matriz por regla en el panel del subtest (`scoring-config/OptionScoreMatrix.tsx`). Una regla ligada a un ítem solo muestra ese ítem. El clonado de versiones copia escalas, reglas `OPCION_DIMENSION` y matriz. «Reutilizar subtest» las copia al guardar la versión (`scoring-config/copyScaleConfiguration.ts`): copia idempotente y reanudable, ítems y opciones mapeados por identidad del borrador (no por código de origen; los ids reales se resuelven tras guardar con los códigos que cada nodo tenía al enviarse, porque los snapshots de guardado solo traen el id del subtest), conflictos explícitos con escalas homónimas inactivas o asociadas a otro subtest (una homónima activa global o del propio subtest se reutiliza), sin copiar escalas inactivas del origen (sus filas y baremos se omiten con advertencia), baremos homónimos reutilizados solo si tienen los mismos criterios y rangos idénticos (si no, conflicto antes de escribir), omisiones por eliminación consolidadas solo tras un guardado exitoso, pendientes persistidos con el autoguardado y `PENDING_SCALE_COPY` que impide aprobar mientras falte completar la copia. |
| F5 | Resuelto | Escala, edad, sexo, carrera y vigencia en `BaremoEditor`, validados en `schema.ts`. El clonado de versiones y «Reutilizar subtest» copian los baremos por escala. |
| F6 | Resuelto | Selector por subtest rotulado como informativo. |
| F7 | Resuelto | Estrategias sin implementación deshabilitadas en el panel de versión y en los diálogos de creación, más el error `VERSION_STRATEGY_NOT_IMPLEMENTED`. |
| F8 | Resuelto | Editor JSON de `parametros` por regla (`scoring-config/RuleParametersEditor.tsx`). El valor ordinal ya era editable en `OptionList`. |
| F9, F10 | Fuera de alcance | Sin cambios. |

### Pendientes conocidos

- **Claves con conjunto persistido (`clave_respuesta_opcion`).** Ninguna API las escribe (solo el clonado del backend o SQL), pero la plantilla de lectura (`SubtestCloneTemplateDTO.AnswerKeyTemplate`) no expone el conjunto. Si existe una clave así, la UI la ve sin opción correcta y la marca inválida. Se resuelve exponiendo el conjunto en el contrato de lectura (backend) y respetándolo en `schema.ts` y al guardar.
- **PATCH de escalas.** No se puede quitar el subtest ni los límites de una escala, porque el backend conserva el valor cuando recibe null. La UI indica desactivarla y crear otra.
