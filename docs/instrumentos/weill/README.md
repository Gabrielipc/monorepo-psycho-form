# Prueba No Verbal de Weill, Forma A

Test de inteligencia no verbal de Pierre Gilles Weill. Cada ítem es un dibujo al que le falta una parte, marcada con un recuadro vacío. El evaluado elige, entre ocho figuras, la que completa el espacio. Son 60 ítems, cada acierto vale 1 punto, y el puntaje directo (0 a 60) se interpreta con un baremo por edad o grupo.

## Fuente

| Material | Contenido |
| :--- | :--- |
| `TABLA DE CALIFICACIONES DE WEILL` (PDF) | Clave por página, baremos por edad (7 a 16) y grupo (AN, AD, UN), equivalencia percentil → CI de Wechsler (1955) y clasificación por CI. |
| Cuadernillo, páginas 2 a 6 | 12 ítems por página, por filas, con 8 figuras numeradas: 1 a 4 en la fila superior y 5 a 8 en la inferior. |

La tabla no indica manual, editorial, edición ni tiempo de aplicación. No se encontró un manual ni una norma oficial de informe de Weill, así que el resultado se construye solo con la tabla.

**Las imágenes no están en el repositorio.** Son material protegido del test. `Cargar` las lee de una carpeta local con `--imagenes`:

```text
W-NN.png       dibujo del ítem NN (W-01 es el primero de la página 2)
W-NN-opK.png   figura K del ítem NN
```

## Cómo se representa

| Elemento | Valor |
| :--- | :--- |
| Test | `WEILL` (si ya existe, por ejemplo el de `supabase/demo`, se le agrega una versión) |
| Estrategia | `CLAVE_SIMPLE`, sin código nuevo |
| Subtest | `A` (Forma A), sin límite de tiempo |
| Ítems | `W-01` … `W-60`, `TEXTO_E_IMAGEN` + `OPCION_UNICA`, con el dibujo como imagen de enunciado |
| Opciones | `1` … `8`, con su texto (el número) y su imagen. El texto alternativo es «Figura K», sin describir el dibujo, para no revelar la respuesta. |
| Regla y claves | Una regla `CLAVE_ITEM` en el subtest y una clave por ítem con puntaje 1 |
| Escala | `CI` (Inteligencia no verbal), ligada al subtest, 0 a 60 |
| Baremos | De la escala `CI`: `EDAD-7` … `EDAD-16` (edad exacta) y `UN` (17 años o más) |

**¿Por qué una escala?** `ScoringResultWriter` solo resuelve baremos por escala. Un baremo total, sin escala, no llegaría al resultado. Con `CLAVE_SIMPLE`, la escala ligada al subtest recibe la suma de aciertos, igual al total.

**Clave.** «2-8-7-4-5-6-8-4-4-7-3-2 por página»: el ítem `n` tiene la clave `KEY_PER_PAGE[(n − 1) mod 12]`. Se cotejó contra las cinco hojas de control (W-01 a W-60, una casilla marcada por ítem), con coincidencia total. Ninguna clave es 1, lo que usan los protocolos de prueba.

## Cómo se lee el resultado

La tabla define cuatro pasos y la plataforma los reproduce así:

1. **Puntaje directo:** aciertos, de 0 a 60 (`CLAVE_SIMPLE`).
2. **Percentil:** el baremo de la edad del participante al aplicar elige el rango (`BaremoResolver`).
3. **CI equivalente:** va como texto en la interpretación del rango, por ejemplo «Percentil 50. CI equivalente 100 (Wechsler, 1955).»
4. **Clasificación:** es la categoría del rango, por ejemplo «Normal medio».

El CI se guarda como texto y no como `puntaje_transformado` numérico. No se calcula a partir del puntaje: solo puede tomar los 12 valores de la tabla (75, 81, 87 … 119), y un número daría una precisión falsa.

**Extremos.** Los baremos llegan hasta P90 y bajan hasta P5, así que nadie puede clasificarse por encima de «normal alta» ni ubicarse con precisión por debajo de P5:

| Rango | Percentil | Categoría | Interpretación |
| :--- | :--- | :--- | :--- |
| Superior | 90 | Inteligencia normal alta o superior | Percentil 90 o superior. CI equivalente 119 o superior. La tabla no discrimina por encima de P90. |
| Inferior | vacío | Inferior a P5 | Inferior al percentil 5. CI equivalente inferior a 75. Requiere evaluación individual. |

### De puntos de corte a rangos

Cada celda de la tabla es el **puntaje mínimo** para alcanzar el percentil de la fila. El rango de un percentil va desde su corte hasta el corte del percentil superior menos 1. P90 llega hasta 60, y debajo del corte de P5 queda el rango «Inferior a P5», desde 0. `Cargar` verifica que cada baremo cubra de 0 a 60 sin huecos ni solapes. Para ver todos los rangos (después de compilar, ver [Uso](#uso)):

```sh
java -cp /tmp/weill Cargar --mostrar-baremos
```

### Correcciones a la tabla fuente

`baremos-fuente.csv` es la transcripción literal. Las correcciones están en `CORRECTIONS` de `src/WeillCatalogo.java`, y cada una exige el valor original:

| Grupo | Fuente | Se carga | Motivo |
| :--- | :--- | :--- | :--- |
| 7 años | P25 = 29 | P25 = 19 | 29 es mayor que P30 (21) e igual a P70. 19 queda entre P30 (21) y P20 (17). Probable error de tipeo. |
| 9 años | P75 = 36, P70 = 37 | P75 = 37, P70 = 36 | Valores invertidos. Se intercambian, que es el cambio mínimo que deja la columna decreciente. |

**Pendiente:** cotejar ambas correcciones con el manual o con otra copia de la tabla.

### Grupos normativos

La plataforma elige el baremo por edad, sexo y carrera, y no registra escolaridad, así que no distingue analfabetos, adultos ni universitarios. Se decidió:

| Grupo de la tabla | Se carga | Criterio |
| :--- | :--- | :--- |
| 7 a 16 años | Sí | Edad exacta en años, al momento de aplicar |
| UN (universitarios) | Sí | 17 años o más |
| AD (adultos) | No | Se valida con los demás, pero no se carga. No se puede elegir sin un dato de escolaridad. |
| AN (analfabetos) | No | Igual que AD. |

Consecuencias:
- Un participante **menor de 7 años** no tiene baremo: el resultado muestra solo el puntaje directo.
- **Todo participante de 17 años o más** se compara con universitarios, aunque no lo sea. En una plataforma universitaria es lo esperado.
- **El baremo UN es muy exigente:** P5 empieza en 35 y P90 en 57. Un universitario con 34 aciertos queda «Inferior a P5».

Para usar AD o AN haría falta un cambio de núcleo: un dato de escolaridad en el participante o en la asignación, y un criterio nuevo en `baremo` y `BaremoResolver`. Lo decide quien mantiene la arquitectura (ver `AGENTS.md`).

## Archivos

| Archivo | Para qué sirve |
| :--- | :--- |
| `baremos-fuente.csv` | Transcripción literal de los baremos: percentil × grupo. |
| `src/WeillCatalogo.java` | Datos del test sin API: clave, tabla de Wechsler, clasificación, correcciones, grupos que se cargan, derivación y validación de rangos, y validación de imágenes. |
| `src/Json.java` | Lectura y escritura de JSON con la biblioteca estándar. |
| `src/ApiClient.java` | Cliente HTTP de la API (`java.net.http`): login, sobre `{success, data, error}` y subida multipart de imágenes. |
| `src/Cargar.java` | Valida baremos e imágenes, y crea el test (o lo reutiliza) con una versión nueva en borrador. Con `--aprobar` la aprueba y con `--publicar` además la publica. |
| `src/Simular.java` | Aplica protocolos ficticios a una versión publicada, la califica y compara puntaje, percentil y categoría con el cálculo a mano. Termina con código 1 si alguno difiere. |

## Uso

Solo hace falta el JDK 21 del backend; no usa Maven ni dependencias. Desde la raíz del repositorio, compila una vez (las clases van fuera del repositorio):

```sh
javac -d /tmp/weill docs/instrumentos/weill/src/*.java
```

Con Supabase local y el backend corriendo:

```sh
export WEILL_API_USER=<usuario con permisos de test, calificación, baremos y sesiones>
export WEILL_API_PASSWORD=<contraseña>
IMAGENES=/ruta/a/weill-template/items

java -cp /tmp/weill Cargar --solo-validar --imagenes "$IMAGENES"   # sin API
java -cp /tmp/weill Cargar --version 1 --imagenes "$IMAGENES" --publicar
java -cp /tmp/weill Simular --version-id <id> --participante <uuid> --edad <edad>
```

`--help` muestra todas las opciones. Por defecto la tabla es `docs/instrumentos/weill/baremos-fuente.csv`, relativa a la raíz del repositorio. Desde otra carpeta, pásala con `--baremos`.

La carga sube 540 imágenes (60 dibujos y 480 figuras). Cada subida lleva `Idempotency-Key` y se reintenta una vez. Si la carga se corta, la versión queda en borrador incompleta: elimínala o desactívala y vuelve a cargar con otro `--version`.

Las clases usan solo la biblioteca estándar de Java 21.

## Casos resueltos a mano

Ninguna clave es 1, así que responder 1 siempre es un error.

| Protocolo | Respuestas | Puntaje | 9 años | 20 años (UN) |
| :--- | :--- | :--- | :--- | :--- |
| perfecto | La clave en los 60 ítems | 60 | P90, normal alta o superior | P90, normal alta o superior |
| alto | La clave en W-01 a W-52, 1 en el resto | 52 | P90, normal alta o superior | P50, normal medio |
| medio | La clave en W-01 a W-36, 1 en el resto | 36 | P70, normal medio (valor corregido) | P5, límite inferior |
| bajo | Siempre 1 | 0 | Inferior a P5 | Inferior a P5 |

## Checklist de validación (guía, sección 8)

- [x] **Fuente.** La tabla de calificaciones de Weill (PDF) y el cuadernillo, páginas 2 a 6. No hay manual.
- [ ] **Clave.** Cotejada por una persona contra las hojas de control. Falta el segundo cotejo.
- [x] **Casos resueltos a mano.** `Simular` aplicó los 4 protocolos a la versión publicada por `Cargar` en Supabase local (2026-12-02, participantes de 20 años, baremo UN): puntaje, escala, percentil y categoría coinciden en los 4. Con una edad equivocada a propósito (`--edad 9`), informa la diferencia y termina con código 1. Falta repetirlo con un participante de 7 a 16 años, porque el seed solo tiene participantes de 20 a 23.
- [x] **Omisiones.** La tabla no las trata. `CLAVE_SIMPLE` no cuenta como error un ítem sin respuesta.
- [x] **Corrección por azar, ítems invertidos y discontinuación.** La tabla no define ninguno.
- [x] **Escalas.** Una sola (`CI`), con los 60 ítems.
- [ ] **Baremos.** Rangos completos de 0 a 60. Las inversiones de la fuente están documentadas. **AD y AN no se cargan.** Falta cotejar las correcciones.
- [x] **Puntaje transformado.** Queda vacío. El CI equivalente va como texto en la interpretación.
- [x] **Perfil.** Se usa la edad en años registrada en la asignación. La tabla dice «edad cronológica en años».

## Pendientes

| Tema | Estado |
| :--- | :--- |
| Tiempo límite | La tabla no lo indica. Se carga sin límite. |
| Correcciones de la tabla | Se aplicaron las de 7 y 9 años. Falta confirmarlas con otra fuente. |
| Grupos AD y AN | Sin soporte: requieren un dato de escolaridad (cambio de núcleo). |
| Demo existente | `psycho-form/supabase/demo` carga otra versión de `WEILL` por SQL, con una imagen por ítem y rangos de un solo punto. Esta carga no la modifica. |
