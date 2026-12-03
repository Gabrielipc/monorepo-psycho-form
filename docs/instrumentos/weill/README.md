# Test de inteligencia de Weill

Prueba no verbal de Pierre Gilles Weill. El evaluado ve una figura con un espacio vacío y 8 piezas numeradas, y elige la que completa la figura. El resultado es el puntaje directo: un punto por acierto, de 0 a 60.

## Fuente

Forma A del PDF usado en el demo (`psycho-form/supabase/demo/`). La clave de corrección de los 60 reactivos sale de `psycho-form/supabase/demo/items.csv` y `items.csv` de esta carpeta se generó a partir de él (mismos números, archivos y claves).

## Cómo se representa

| Elemento | Valor |
| :--- | :--- |
| Test | `WEILL` |
| Estrategia | `CLAVE_SIMPLE` |
| Subtest | `A` («Forma A»), sin límite de tiempo |
| Ítems | `WEILL-A-01` … `WEILL-A-60`, `TEXTO_E_IMAGEN`, `OPCION_UNICA` |
| Imagen | Una por ítem (rol `ENUNCIADO`) con la figura y las 8 piezas |
| Opciones | `1` … `8`, numeradas de izquierda a derecha: 1–4 en la fila superior y 5–8 en la inferior |
| Clave | `correctOptionId` con 1 punto, columna `correcta` de `items.csv` |
| Regla | Una `CLAVE_ITEM` en el subtest |
| Escala | `A` («Forma A»), 0–60 |

## Por qué no se cargan baremos

Las tablas históricas de `psycho-form/supabase/demo/baremos.csv` son puntos de corte de la fuente, no rangos: hay percentiles coincidentes y inversiones en las edades de 7 y 9 años, así que no forman rangos válidos de puntaje. Como en el demo, el resultado es el puntaje directo de la escala `A`.

## Imágenes

Las 60 imágenes (`weill-01.png` … `weill-60.png`) salen del ZIP de recortes del demo. No están versionadas: pasa el directorio con `--imagenes`.

## Archivos

| Archivo | Para qué sirve |
| :--- | :--- |
| `items.csv` | `numero,archivo,correcta` de los 60 reactivos. |
| `cargar.py` | Crea el test (o lo reutiliza) y una versión nueva en borrador por la API. Con `--aprobar` la aprueba y con `--publicar` además la publica. |

## Uso

Con Supabase local y el backend corriendo:

```sh
export WEILL_API_USER=<usuario con permisos de test>
export WEILL_API_PASSWORD=<contraseña>

python3 docs/instrumentos/weill/cargar.py --solo-validar                      # revisa el CSV
python3 docs/instrumentos/weill/cargar.py --solo-validar --imagenes /ruta/weill  # y los 60 PNG
python3 docs/instrumentos/weill/cargar.py --version A-1 --imagenes /ruta/weill --publicar
```

Solo usa la biblioteca estándar de Python 3.10 o posterior.
