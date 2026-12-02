# Notas de transcripción — Ítems BFA

## VOC1
- **Ítem 37 (`CONCEDER`)**: en la página 03 del cuadernillo aparece impreso erróneamente con el número `31.` (`31. CONCEDER`). Por su posición consecutiva tras `36. REMINISCENCIA` y según `subtests.json` (`items: [3, 37]`) y `claves.csv`, corresponde al ítem **37**; se transcribe como `37` en `VOC1.csv`.
- **Ítems 8 (`PEDAGOGIA`), 19 (`SORDIDO`), 20 (`GENERO`) y 29 (`DUBITACION`)**: los enunciados en mayúsculas están impresos sin tilde en el cuadernillo; se transcriben literalmente.
- **Ítem 10 (`BRUJO`)**: en el cuadernillo está impreso sin espacio tras el punto (`10.BRUJO`).
- **Ítem 23 (`HOSCO`)**: la opción `C` aparece impresa con mayúscula inicial (`Impetuoso`); se transcribe literalmente.

## VOC2
- **Ítems 44 (`C.infaliblemente`), 51 (`A.ensañamiento`, `B.arrebatamiento`) y 62 (`D.fogosidad`)**: en el cuadernillo falta el espacio después del punto de la letra de opción.
- **Ítem 45 (`aprender`, `enseñar`, `profesar`, `instruir`, `demostrar`)**: la clave oficial (`claves.csv`) indica `E` (`demostrar`), aunque en español `aprender` parece ser la palabra distinta frente a los sinónimos de enseñar. Probable vestigio de traducción del francés *apprendre* (que significa tanto «aprender» como «enseñar»). Se mantiene la transcripción literal y no se modifica `claves.csv`.


## Numérico
- **NS — Ítem 25 (`361 + 648 + 876 + 453 = 2,338`)**: la suma exacta es `2,338`, igual al resultado impreso, así que la respuesta correcta es Verdadero (`A`). La plantilla oficial marca `B` (Falso). Por ser un error aritmético comprobable, `claves.csv` usa `A`; ver «Desviaciones de la plantilla» en el README.
- **NM — Ítems 40–44**: los multiplicandos de 4 cifras (`3486`, `4128`, `5749`, `2976`, `9489`) están impresos sin coma de miles, a diferencia de los productos y los multiplicandos de 5 y 6 cifras; se transcribe el formato impreso literalmente.
- **NO — Ítems 58–64 y NP — Ítem 77**: el cuadernillo alterna punto (`.`) y coma (`,`) como separador decimal incluso dentro del mismo ítem (p. ej. NO-58, NO-60, NO-63, NO-64 y NP-77); se conserva el separador decimal impreso en cada número y opción (en NO-61 y NO-62 se omite el espacio tipográfico tras la coma decimal en `5, 73`, `6, 09`, etc.).
- **NP — Ítem 69**: falta el signo de apertura de interrogación (`Cuántas bolas tienen entre los dos?`); se transcribe literalmente.
- **NP — Ítem 71**: escrito `¿Cuántos deben devolverme?` con mayúscula inicial tras coma y omitiendo el sustantivo; se transcribe literalmente.
- **NP — Ítem 72**: escrito `¿Cuál es su año nacimiento?` omitiendo «de»; se transcribe literalmente.
- **NP — Ítem 73**: aritméticamente `−59 + 75 = + 16` (opción `B`), pero `claves.csv` indica `C` (`+ 17`), que corresponde al cómputo histórico sin año cero (59 a. C. + 75 años = 17 d. C.). Se mantiene la transcripción literal y no se modifica `claves.csv`.
- **NP — Ítem 75**: faltan ambos signos de interrogación (`Cuánto debemos sumar al numerador de la fracción 5/24 para hacerla igual a 2/3`); se transcribe literalmente.
- **NP — Ítem 78**: faltan los signos de interrogación y `Por` aparece con mayúscula inicial tras salto de línea; se transcribe literalmente.


## R1
- **Ítem 8 (`21 - ☐ - 15 - 12 - 9 - 8`)**: el último término impreso en la página 20 es `8.` (en lugar de `6` para mantener la resta constante de `3`); la casilla sigue correspondiendo a `18` (opción `C`, coincidente con `claves.csv`). Se transcribe el número tal cual (`8`).
- **Ítem 17 (`☐ - 21 - 28 - 74 - 81 - 243`)**: los términos extremos siguen `×3, +7` (`7 × 3 = 21`, `21 + 7 = 28`; `74 + 7 = 81`, `81 × 3 = 243`), pero el salto intermedio `28 → 74` no sigue `×3` (`84`). La clave `D` (`7`) coincide con el inicio de la serie.
- **Ítem 21 (`7 - 16 - 5 - 35 - ☐ - 33 - 231 - 240`)**: la regla `+9, -11, ×7` aplicada al resto de la serie da `35 + 9 = 44` (`44 - 11 = 33`), pero ninguna opción impresa contiene `44` (las opciones impresas son `A=245`, `B=49`, `C=64`, `D=22`) y la clave oficial (`claves.csv`) indica `C` (`64`, probable errata tipográfica de `44`). Se transcribe `64` literalmente y no se modifica `claves.csv`.

## R2
- **Ítem 28**: el enunciado imprime `con` en lugar de `como` (`VINO es a VIÑA con VIRUTA es a ☐`) y la opción `C` imprime `ARPITERO` (precedido de `C –ARPITERO`, probable errata de `CARPINTERO`); se transcriben literalmente.
- **Ítem 29 (`lenguado — 1235678; 752163 ☐`)**: la palabra `lenguado` tiene 8 letras y el código impreso omite el dígito `4` (correspondiente a la `g`), por lo que la correspondencia `1=l, 2=e, 3=n, 5=u, 6=a, 7=d, 8=o` sigue produciendo `duelan` (opción `D`, clave oficial). Se transcribe literalmente.
- **Ítem 31 (`a — m — c — o — r — q — g ☐`)**: la página 22 imprime una sola casilla en blanco aunque las opciones tienen pares de letras, imprime `r` en la quinta posición (donde por alternancia `a, c, e, g, i` correspondería `e`) y la opción clave `C` imprime `s — l` (con `l` minúscula en lugar de `i`). Se transcribe literalmente y no se modifica `claves.csv`.
- **Ítem 32**: la página 22 imprime erróneamente `132.` como número de ítem y `esa` unido sin espacio (`POCO es a MUCHO como BREVE esa ☐`). Por su posición consecutiva entre el 31 y el 33 y según `subtests.json` y `claves.csv`, corresponde al ítem **32**; se transcribe como `32` en `R2.csv` manteniendo `esa` literal.
- **Ítem 34 (`BACAB — FEGEF — JIKIJ ☐`)**: el patrón exacto genera `NMOMN`, mientras que las opciones impresas son `A=NMOMM`, `B=MONOM`, `C=ONPNO`, `D=NOMON` y la clave oficial es `A` (`NMOMM`, probable errata en la última letra). Se transcribe literalmente y no se modifica `claves.csv`.
- **Ítem 35**: imprime `cajistas` en lugar de `cajitas`; se transcribe literalmente.
- **Ítems 42 y 45**: no imprimen casilla en blanco al final del enunciado; se transcriben literalmente. Además, el ítem 45 imprime `Sostener` con mayúscula inicial tras salto de línea.
- **Ítem 47 (`P2S1 — SP; S31E5N2E4 — ☐`)**: imprime `S31E5N2E4` (con `1` en lugar de `I1` para `INSEE`, clave `B`); se transcribe literalmente.
- **Ítem 48 (`HOY es a AYER como CRUCERO es a ☐`)**: la clave oficial (`claves.csv`) indica `D` (`BUQUE DE CARGA`). Se mantiene sin cambios.
- **Ítem 51 (`ABC, KOT, AJT ☐`)**: la clave oficial (`claves.csv`) indica `D` (`OQP`), sin una regla aritmética o alfabética unívoca evidente a partir de los tres grupos dados. Se mantiene sin cambios.

## CV
- **Tildes, puntuación y ortografía del cuadernillo**: numerosos enunciados en mayúsculas omiten tildes (p. ej. `TECNICA`, `ESPIRITU`, `DEMAS`, `DIAS`, `ESTETICO`, `PODRIA`, `POSESION`, `VERGUENZA`) y varios ítems presentan erratas tipográficas o de puntuación impresas que se transcriben literalmente:
  - Ítem 2, opción `A`: `Si no dejamos invadir` (omite `nos`).
  - Ítem 6, opción `A`: `decimos:“Esto` (sin espacio tras los dos puntos).
  - Ítem 9, opción `C`: `llegarla` (errata por `llegaría`).
  - Ítem 10, opción `A`: `medio` (errata por `miedo`).
  - Ítem 15, opción `B`: `tu mismo` (sin tilde).
  - Ítem 16, opción `A`: `intima` (sin tilde).
  - Ítem 19, opción `B`: `Bellas` con mayúscula inicial.
  - Ítem 22: opción `A` sin paréntesis de apertura antes de `Ed. y J. Goncourt)`; opción `B` imprime `cunado` (errata por `cuando`).
  - Ítem 23: enunciado imprime `(F. HERBEL)` (por Hebbel).
  - Ítem 26: opción `A` imprime `son los pensamientos lo que, el oro` (omite `a` y coloca coma tras `que`); opción `C` imprime `(R. de Montesquieu).`.
  - Ítem 28, opción `A`: `de la gente de mucho el saber` (probable omisión de sustantivo como `mundo`).
  - Ítems 29 (`C`), 30 (`C`) y 31 (`B`): imprimen `(La Rochefoucault)` y `(La Reocherfoucault)`.
  - Ítem 31, opción `C`: `sugrafio` (errata por `sufragio`).
