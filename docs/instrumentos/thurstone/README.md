# Escala de Intereses de Thurstone

Inventario de intereses vocacionales por comparación de pares. Cada par enfrenta dos ocupaciones de una rejilla de 10 × 10 áreas y el evaluado marca la que le gustaría desempeñar, **ambas** o **ninguna**. Cada círculo marcado suma 1 punto al área de la ocupación. El resultado es un perfil de puntaje directo de 0 a 20 por área.

| Código | Área | Carreras afines |
| :--- | :--- | :--- |
| CF | Ciencias Físicas | Ingeniería, Física, Arquitectura |
| CB | Ciencias Biológicas | Medicina, Biología, Veterinaria |
| Cp | Computacional | Ing. de Sistemas, Estadística, Actuaría |
| C | Comercial | Administración, Comercio, Banca |
| E | Ejecutiva | Administración de Empresas, Gestión Pública |
| P | Persuasivo | Derecho, Marketing, Comunicación |
| L | Lingüística | Periodismo, Letras, Traducción |
| H | Humanitaria | Trabajo Social, Psicología, Educación |
| A | Artística | Bellas Artes, Diseño, Arquitectura |
| M | Musical | Música, Composición, Dirección de Orquesta |

Los códigos y los nombres de las áreas son los de la hoja. La columna de carreras afines no está en la hoja: viene de la aplicación anterior del test y se carga como descripción de cada escala.

## Fuente

Protocolo «Escala de Intereses de Thurstone» entregado para este proyecto, en PDF y DOCX con el mismo contenido. Tiene tres partes:

- **Instrucciones.** Rodear el 1 si se prefiere la primera ocupación, rodear el 2 si se prefiere la segunda, rodear los dos números si gustan ambas y tachar las dos ocupaciones si desagradan ambas.
- **Rejilla de 10 × 10 pares.** Las columnas (`CF 1` … `M 1`) dan el área de la opción 1 y las filas (`CF 2` … `M 2`) el área de la opción 2.
- **Perfil «Índice de intereses».** Va de 00 a 20 por área, con una casilla `T`.

El protocolo no indica manual, editorial ni edición, y no trae baremos ni puntajes transformados.

**Cotejo de `pares.csv` contra la rejilla.** Las áreas coinciden en los 100 pares. Los textos coinciden en 97. Los otros tres difieren solo en tildes que la hoja omite, y el CSV conserva la ortografía correcta:

| Par | CSV | Hoja |
| :--- | :--- | :--- |
| 16 | Árbitro de trabajo | Arbitro de trabajo |
| 46 | Oficial del ejército | Oficial del ejercito |
| 53 | Árbitro de trabajo | Arbitro de trabajo |

Las instrucciones que carga `cargar.py` son las de la hoja, con la forma de marcar adaptada a la pantalla: elegir una ocupación, **Ambas** o **Ninguna**. La hoja dice «la diferencia de salarios de prestigio», y se cargó como «de salarios o de prestigio».

## Cómo se representa

| Elemento | Valor |
| :--- | :--- |
| Test | `THURSTONE` |
| Estrategia | `MATRIZ_DIMENSIONAL` |
| Subtest | `INT`, sin límite de tiempo |
| Ítems | `P-001` … `P-100`, `OPCION_UNICA`, uno por par en el orden de la rejilla |
| Opciones | `A` (ocupación 1), `B` (ocupación 2), `AMB` (ambas), `NIN` (ninguna) |
| Escalas | Las 10 áreas, sin subtest, rango 0–20 |
| Regla | Una `OPCION_DIMENSION` en el subtest, con la matriz opción → escala |

Matriz de cada par: `A` suma 1 al área 1, `B` suma 1 al área 2 y `AMB` suma 1 a cada una. En los 10 pares diagonales (las dos ocupaciones de la misma área), `AMB` suma 2 a esa área. `NIN` no tiene filas en la matriz y no suma.

El par `n` tiene `área 1 = rejilla[(n − 1) mod 10]` y `área 2 = rejilla[(n − 1) div 10]`, con la rejilla en el orden de la tabla. `cargar.py` valida esa posición y que cada área aparezca 20 veces antes de llamar a la API.

## Archivos

| Archivo | Para qué sirve |
| :--- | :--- |
| `pares.csv` | Los 100 pares: `numero;area1;ocupacion1;area2;ocupacion2`. |
| `cargar.py` | Crea el test (o lo reutiliza) y una versión nueva en borrador por la API. Con `--aprobar` la aprueba y con `--publicar` además la publica. |
| `simular.py` | Aplica protocolos ficticios a una versión publicada, la califica y compara cada escala con el cálculo a mano. |

## Uso

Con Supabase local y el backend corriendo:

```sh
export THURSTONE_API_USER=<usuario con permisos de test, calificación y sesiones>
export THURSTONE_API_PASSWORD=<contraseña>

python docs/instrumentos/thurstone/cargar.py --solo-validar   # solo revisa el CSV
python docs/instrumentos/thurstone/cargar.py --version 1 --publicar
python docs/instrumentos/thurstone/simular.py --version-id <id> --participante <uuid de un participante>
```

Los scripts usan solo la biblioteca estándar de Python 3.10 o posterior.

## Casos resueltos a mano

En la rejilla, cada área aparece 10 veces como opción `A` y 10 veces como opción `B`, contando su par diagonal en ambos lados.

| Protocolo | Respuestas | Esperado |
| :--- | :--- | :--- |
| alto | Marca solo las ocupaciones de CF y A, y `AMB` si las dos lo son | CF 20, A 20, resto 0. Total 40 |
| medio | Siempre `A` | Cada área 10. Total 100 |
| bajo | Siempre `NIN` | Todas 0. Total 0 |
| máximo | Siempre `AMB` | Cada área 20. Total 200 |

## En la plataforma

- **Publicación.** Se publica desde el editor («Revisión y publicación» → «Verificar versión» → «Publicar versión») o con `cargar.py --publicar`. La verificación del editor no exige clave de respuesta para `MATRIZ_DIMENSIONAL`, y acepta opciones sin fila en la matriz, como `NIN`, que suman 0. Cada ítem debe tener al menos una opción activa con una fila utilizable.
- **Detalle del resultado.** Muestra el puntaje de cada respuesta, incluido 0, y omite correctas e incorrectas, porque esta estrategia no califica por aciertos.
- **Revisión manual.** `MATRIZ_DIMENSIONAL` no admite revisión manual. `POST /manual-review/answers/{id}/pending` responde 409 y no crea la revisión.

## Reglas de aplicación pendientes de confirmación

Los cuatro protocolos de «Casos resueltos a mano» validan el **cálculo**, no la **validez** del protocolo. Ninguna de estas reglas está implementada. Cada una se implementa solo cuando haya una fuente confirmada: el manual del test, o una indicación escrita de quien lo administra que cite su origen.

| Regla | Comportamiento actual | Evidencia que falta para decidir |
| :--- | :--- | :--- |
| **Anulación de protocolos uniformes** (todo `A`, todo `B`, todo `AMB` o todo `NIN`) | Se califica normalmente. Por ejemplo, todo `AMB` da 20 por área y 200 en total. | La aplicación anterior anulaba estos protocolos, pero la hoja entregada no lo dice. Falta la fuente de esa regla y su criterio exacto: ¿cuenta solo el 100 % de respuestas iguales o también un umbral (por ejemplo, 90 de 100)? ¿Se anula todo el protocolo o solo se marca para revisión? |
| **Anulación de protocolos incompletos** | Se califica con las respuestas dadas. | El número de pares sin marcar a partir del cual se anula, si existe, y si esa regla es del instrumento o de la aplicación anterior. |
| **Tratamiento de omisiones** (par sin marcar) | No suma a ninguna área, igual que `NIN`. | Si un par en blanco equivale a `NIN`, se corrige de alguna forma (prorrateo o imputación) o cuenta para la anulación por protocolo incompleto. La hoja solo describe las cuatro formas de marcar. |
| **Casilla `T` del perfil** | Se calcula como total la suma de todos los círculos marcados (0 a 200). | Qué representa `T` en el perfil «Índice de intereses»: total de marcas, número de pares respondidos u otro índice. La hoja no lo explica. |
| **Segundo cotejo del contenido** | Primer cotejo hecho: áreas 100/100 y textos 97/100. Las 3 diferencias son tildes. | Que una segunda persona coteje `pares.csv` contra la rejilla oficial y deje constancia del resultado, como pide la guía. |

**Otros límites conocidos:**

- **Baremos.** El protocolo no trae baremos, así que el resultado es el perfil de puntaje directo, igual que en la hoja.
- **Cambio necesario para anular.** Hoy la plataforma no puede marcar un resultado como anulado sin cambiar el núcleo de calificación. Si se confirma alguna regla de anulación, primero hay que decidir ese cambio de arquitectura.
