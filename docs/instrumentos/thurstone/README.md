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

## Pendientes

- **Segundo cotejo.** La guía pide que dos personas cotejen el contenido contra la hoja oficial, y por ahora hay uno solo.
- **Pares sin marcar.** La hoja no dice qué hacer con un par sin marcar. Hoy un par sin respuesta no suma a ninguna área. Falta confirmarlo con quien administra el test.
- **Casilla `T` del perfil.** La hoja no la explica. El sistema calcula como total la suma de todos los círculos marcados, que va de 0 a 200.
- **Baremos.** El protocolo no trae baremos, así que el resultado es el perfil de puntaje directo, igual que en la hoja.
- **Protocolos inválidos.** La aplicación original anula la prueba si está incompleta o si todas las respuestas son iguales (todo `NIN`, todo `AMB`, etc.). La plataforma no tiene hoy una forma de marcar un resultado como anulado sin cambiar el núcleo de calificación, así que esta regla no está implementada y queda reportada para quien mantiene la arquitectura.
