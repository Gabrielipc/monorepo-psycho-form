# Batería Factorial de Aptitudes (BFA)

Batería de aptitudes intelectuales de J. Manzione para adolescentes desde 14 años y adultos con bachillerato. Tiene 13 pruebas cronometradas que dan 18 factores: 10 directos (VOC1, VOC2, CV, FV, R1, R2, S1, S2, N1, N2) y 8 compuestos (VOCT, RT, ST, NT, EIV, EIC, EIG, AE). Cada factor se convierte en un percentil con las Normas Nacionales de Nicaragua (1992).

## Fuentes

| Material | Qué se tomó |
| :--- | :--- |
| Cuadernillo «BFA Batería Factorial de Aptitudes» (PDF escaneado, 45 páginas impresas) | Instrucciones, ítems, figuras y tiempos |
| «Manual BFA» (J. Manzione) | Tiempos de cada prueba, fórmulas de EIV, EIC, EIG y AE, instrucciones generales |
| «Corrección Manual» | Composición de cada factor, corrección A − E en S2 y N1, regla de Fluidez Verbal |
| «Plantillas BFA espacial y vocabulario corregida» (DOC) | Clave de los 300 ítems con clave |
| «Normas Nac del BFA» (XLSX) | Percentiles de los 18 factores, Nicaragua 1992 |

### Cómo se leyó la clave

La plantilla es una hoja perforada. Cada línea muestra las letras que **quedan**, y la respuesta correcta es la letra que falta. Por ejemplo, en Sumas `3 B` significa que la clave es `A`, y se comprueba con 23 + 46 + 57 + 38 = 164 (Verdadero). En Desplazamiento faltan varias letras, y todas son correctas. Los ejemplos aparecen sin perforar y no se califican.

La lectura se cotejó con lo que se puede calcular. Sumas, Multiplicaciones, Operaciones y Problemas se recalcularon completos, y las series de Razonamiento se resolvieron. Todo coincide, salvo los casos de la tabla siguiente.

### Desviaciones de la plantilla y dudas

| Ítem | Plantilla | `claves.csv` | Motivo |
| :--- | :--- | :--- | :--- |
| NS-25 | B (Falso) | **A** (Verdadero) | 361 + 648 + 876 + 453 = 2,338, igual a lo impreso. Con A − E, conservar la plantilla le quitaría 2 puntos de N1 a quien responde bien. |
| NP-73 | C (+17) | C | Se mantiene. Sin año cero, del año 59 a. C. más 75 años se llega al 17 d. C., que es la fecha histórica de la muerte de Tito Livio. |
| VOC2-45 | E (demostrar) | E | Se mantiene. Se esperaría «aprender», probablemente por traducción del francés *apprendre*. |
| R1-21, R2-31, R2-34 | — | sin cambio | Hay erratas en el cuadernillo (en R1-21 se imprime 64 donde la serie da 44), y la clave oficial las asume. Se transcriben tal cual porque los baremos se obtuvieron con este cuadernillo. |

El detalle de las erratas transcritas está en [`items/NOTAS.md`](items/NOTAS.md).

## Cómo se representa

| Elemento | Valor |
| :--- | :--- |
| Test | `BFA` |
| Estrategia | `BFA_1992` (`psycho-form/.../scoring/service/strategy/Bfa1992ScoringStrategy.java`) |
| Subtests | 13, en el orden y con el tiempo del manual. Ver [`subtests.json`](subtests.json) |
| Ítems | `<SUB>-<nn>` con el número del cuadernillo, sin los ejemplos. En total 281 |
| Regla | Una `CLAVE_ITEM` por subtest, con parámetros `factor`, `modo` y `unidad` (FV además `letra`) |
| Escalas | Las 18, sin subtest |
| Baremos | 18 (`NIC92-<factor>`), sin criterios de edad ni sexo |

| Subtest | Ítems | Tiempo | Respuesta | Imágenes | Factor |
| :--- | :--- | :--- | :--- | :--- | :--- |
| VOC1 Vocabulario A | 3–37 | 5 min | 1 de 5 | — | VOC1 |
| VOC2 Vocabulario B | 43–77 | 6 min | 1 de 5 | — | VOC2 |
| FI Figuras idénticas | 3–27 | 3 min | 1 de 5 | modelo + 5 opciones | S1 |
| DES Desplazamiento | 30–49 | 5 min | varias de 5 | modelo + 5 opciones | S2 |
| LC Ladrillos y cubos | 51–65 | 3 min 30 s | 1 de 5 | montón | S1 |
| R1 Razonamiento A | 3–22 | 10 min | 1 de 4 | — | R1 |
| R2 Razonamiento B | 26–55 | 12 min | 1 de 4 | — | R2 |
| CV Comprensión verbal | 2–31 | 15 min | 1 de 3 | — | CV |
| NS Sumas | 3–27 | 4 min | Verdadero/Falso | — | N1 |
| NM Multiplicaciones | 30–54 | 4 min | Verdadero/Falso | — | N1 |
| NO Operaciones | 57–66 | 6 min | 1 de 4 | ejercicio | N2 |
| NP Problemas | 69–78 | 6 min | 1 de 4 | ejercicio en 75–78 | N2 |
| FV Fluidez verbal | FV-01 | 5 min | texto libre | — | FV |

## Calificación (`BFA_1992`)

| Factor | Cálculo |
| :--- | :--- |
| VOC1, VOC2, CV, R1, R2 | Aciertos |
| S1 | Aciertos de FI + aciertos de LC |
| S2 | A − E en DES, **por letra**: cada letra marcada que está en la clave es un acierto y cada letra marcada que no está es un error. Si da negativo, 0. Máximo 44 |
| N1 | A − E sobre NS y NM juntas. Si da negativo, 0. Un ítem en blanco no es error |
| N2 | Aciertos de NO + aciertos de NP |
| FV | Lo asigna un revisor en «Revisión manual»: 1 punto por palabra válida que empiece por la letra, descontando nombres propios y extranjerismos. La plataforma deja en la calificación un conteo orientativo de palabras distintas con esa letra |
| VOCT, RT, ST, NT | Sumas de sus partes |
| EIV, EIC, EIG, AE | 2CV + VOCT + FV; 2RT + ST + NT; EIV + EIC; 2RT + CV + VOCT |

El total del intento es EIG. Mientras FV no se revisa, vale 0 y queda pendiente. Al resolverse la revisión, se recalculan FV, EIV y EIG. Si una versión se arma con menos subtests (aplicación parcial), solo se emiten los compuestos que tienen todos sus componentes.

La clave de FV-01 vale 999 porque el backend no admite un puntaje de revisión mayor que el de la clave.

S2 se cuenta por letra porque la plantilla tiene 44 letras correctas en 20 ítems y el baremo de S2 llega a 34, cifra imposible si se contara por ítem.

## Baremos

`baremos.py` convierte el XLSX exportado a texto en `baremos.csv`. Los percentiles son los de la tabla (1 a 99). Se aplican estos ajustes, documentados en el script:

- **Extremos.** El rango del percentil más bajo se extiende hasta 0 y el del más alto hasta el máximo teórico (VOC1 35, CV 30, S2 44, EIC 254, AE 200…). FV, EIV y EIG no tienen máximo y llegan hasta 999.
- **Huecos impresos.** Un puntaje que la tabla no asigna a ningún percentil se queda con el percentil inferior, porque todavía no llega al mínimo del siguiente: RT 26 → 97; ST 50 → 90; EIV 47 → 1 y 101 → 80; EIC 122 → 90 y 129 → 95; EIG 237–238 → 95 y 257 → 97; AE 30 → 1 y 96–104 → 97.
- **Celdas `-`.** Ningún puntaje corresponde a ese percentil.

La tabla no trae criterios de edad ni sexo, así que los baremos se aplican a todos. La hoja de respuestas menciona «notas de rendimiento en función de la edad», pero no se entregaron esas tablas.

## Archivos

| Archivo | Para qué sirve |
| :--- | :--- |
| `subtests.json` | Subtests, tiempos, tipos, parámetros de la regla y los 18 factores |
| `claves.csv` | Clave (`subtest,numero,clave`). En DES es un conjunto (`"A,E"`) |
| `items/<SUB>.csv` | Ítems transcritos (`numero,enunciado,A..E`) |
| `items/NOTAS.md` | Erratas del cuadernillo y decisiones de transcripción |
| `instrucciones/<SUB>.md` | Instrucciones de cada prueba adaptadas a pantalla. En FV, `{letra}` |
| `recortes.json`, `recortar.py` | Coordenadas y script que generan las 299 imágenes a partir del cuadernillo |
| `baremos.py`, `baremos.csv` | Normas de Nicaragua 1992 |
| `cargar.py` | Crea la versión por la API. Con `--aprobar` la aprueba y con `--publicar` además la publica |
| `simular.py` | Aplica tres protocolos ficticios a una versión publicada y compara los 18 factores y sus percentiles con un cálculo independiente en Python |

Las imágenes no se versionan, igual que en el demo anterior: se generan a partir del PDF.

## Uso

```sh
# 1. Páginas del cuadernillo (PyMuPDF solo para este paso; cuadernillo-01 es la página impresa 01)
python3 -c "import fitz,sys; d=fitz.open(sys.argv[1]); [open(f'{sys.argv[2]}/cuadernillo-{i-1:02d}.png','wb').write(d.extract_image(p.get_images()[0][0])['image']) for i,p in enumerate(d) if i>=2]" BFA.pdf /tmp/bfa-paginas

# 2. Recortes (Pillow)
python3 docs/instrumentos/bfa/recortar.py /tmp/bfa-paginas /tmp/bfa-recortes

# 3. Validación sin API y carga
python3 docs/instrumentos/bfa/cargar.py --solo-validar --imagenes /tmp/bfa-recortes
export BFA_API_USER=<usuario con permisos de test, calificación y baremos>
export BFA_API_PASSWORD=<contraseña>
python3 docs/instrumentos/bfa/cargar.py --version 1992-NIC --letra-fv P --imagenes /tmp/bfa-recortes --publicar

# 4. Verificación
python3 docs/instrumentos/bfa/simular.py --version-id <id> --participante <uuid>
```

`--letra-fv` es obligatoria. Los materiales no dicen qué letra dicta el examinador, así que se elige al cargar, queda en el enunciado de FV-01 y en la regla, y la usa el conteo orientativo. `cargar.py` y `simular.py` usan solo la biblioteca estándar de Python 3.10+.

## Verificación hecha

- `Bfa1992ScoringStrategyTest`: 9 pruebas unitarias puras (batería en miniatura con los 18 factores, N1 conjunto con piso 0, DES por letra, blancos y omisiones, FV pendiente y resuelto, aplicación parcial, validaciones).
- Carga completa en una base local aislada: 13 subtests, 281 ítems, 299 imágenes, aprobada y publicada sin errores.
- `simular.py` con los protocolos alto, medio y bajo, con FV resuelto por revisión manual: los 18 factores y los 18 percentiles coinciden con el cálculo independiente en los tres.

### Casos resueltos (protocolos de `simular.py`)

| Factor | Alto | Medio | Bajo |
| :--- | ---: | ---: | ---: |
| VOC1 / VOC2 / VOCT | 32 / 32 / 64 | 18 / 18 / 36 | 7 / 7 / 14 |
| CV / FV | 27 / 58 | 16 / 38 | 6 / 15 |
| R1 / R2 / RT | 17 / 27 / 44 | 10 / 16 / 26 | 4 / 6 / 10 |
| S1 / S2 / ST | 34 / 24 / 58 | 21 / 13 / 34 | 8 / 0 / 8 |
| N1 / N2 / NT | 42 / 14 / 56 | 14 / 12 / 26 | 0 / 4 / 4 |
| EIV / EIC / EIG / AE | 176 / 202 / 378 / 179 | 106 / 112 / 218 / 104 | 41 / 32 / 73 / 40 |

## Pendiente

- **Segundo cotejo.** La guía pide que una segunda persona coteje los ítems transcritos y la lectura de la plantilla.
- **Letra de FV.** Falta confirmar qué letra usa el protocolo oficial.
- **Normas por edad.** Faltan las tablas de rendimiento por edad que menciona la hoja de respuestas.
