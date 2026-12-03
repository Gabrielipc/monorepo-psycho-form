# Instrumentos

Cargadores reproducibles de los tests por la API del backend, y un comando único que los carga todos desde una base limpia.

| Test | Estrategia | Carpeta | Materiales externos requeridos |
| :--- | :--- | :--- | :--- |
| Thurstone | `MATRIZ_DIMENSIONAL` | `thurstone/` | Ninguno |
| BFA | `BFA_1992` | `bfa/` | Directorio de recortes PNG (`--bfa-imagenes`) y letra de Fluidez Verbal (`--bfa-letra-fv`) |
| Weill | `CLAVE_SIMPLE` | `weill/` | Directorio con `weill-01.png` … `weill-60.png` (`--weill-imagenes`) |

## Comando unificado

`cargar_todos.py` ejecuta los cargadores en orden (Thurstone, BFA, Weill) por subprocess. Con Supabase local y el backend corriendo (`./dev.sh` o `make dev`), desde la raíz del repositorio:

```sh
make instrumentos ARGS="--reset --bfa-imagenes /ruta/bfa --bfa-letra-fv P --weill-imagenes /ruta/weill"
```

Fases:

1. **Prevalidación**, sin tocar nada: comprueba las opciones requeridas y ejecuta cada cargador con `--solo-validar`. Si algo falla, aborta antes de resetear. `--solo-validar` termina aquí.
2. **Reset** (solo con `--reset`): deja la base limpia.
3. **Espera al backend**: reintenta el login hasta `--espera` segundos (120 por defecto).
4. **Carga** de cada test en orden; se detiene en el primer fallo e informa qué quedó cargado.
5. **Resumen**. Si se cargó la BFA, recuerda la letra de Fluidez Verbal: el aplicador no puede leer la regla y hay que comunicársela en privado.

Opciones principales:

| Opción | Por defecto | Descripción |
| :--- | :--- | :--- |
| `--tests` | todos | Claves separadas por comas (`thurstone,bfa,weill`). Error si una no existe. |
| `--reset` / `--si` | no | Resetea la base local; `--si` omite la confirmación (sin TTY es obligatorio). |
| `--api` | `INSTRUMENTOS_API_URL` o `http://localhost:8080` | URL del backend. |
| `--estado` | `publicado` | `borrador`, `aprobado` o `publicado`. |
| `--espera` | 120 | Segundos de espera al backend. |
| `--thurstone-version`, `--bfa-version`, `--weill-version` | `1`, `1992-NIC`, `A-1` | Número de versión de cada test. |

Credenciales: `INSTRUMENTOS_API_USER` e `INSTRUMENTOS_API_PASSWORD`, por defecto `psicologa` / `Demo2026!` (los de `psycho-form/supabase/base/usuarios.sql`). Se pasan a cada cargador como `<PREFIJO>_API_USER`, `_API_PASSWORD` y `_API_URL`.

### Qué hace `--reset`

**Es destructivo.** Comprueba con `supabase status -o json` que `DB_URL` apunte a `localhost`, `127.0.0.1` o `::1` (si no, se niega), pide escribir «si» y ejecuta `supabase --workdir psycho-form db reset --local --sql-paths ./base/usuarios.sql`. La base queda con las migraciones, los usuarios del personal con sus roles y los catálogos académicos; sin participantes, tests ni sesiones. `base/usuarios.sql` debe mantenerse sincronizado con las secciones 1 y 2 de `psycho-form/supabase/seed.sql`.

Con `--reset`, `--api` tiene que apuntar a un backend local, para que la carga caiga en la misma base que se limpió. El backend registra las estrategias propias (como `BFA_1992`) en el catálogo solo al arrancar, y el reset las borra. **Reinicia el backend después del reset.** El comando lo detecta: si falta alguna estrategia de los tests elegidos, lo avisa y espera hasta `--espera` segundos a que el backend vuelva con el catálogo completo.

Antes de resetear también se valida que cada número de versión tenga entre 1 y 30 caracteres.

Sin `--reset`, si un test ya existe se avisa y se crea una versión nueva; si el número de versión ya existe, la API lo rechaza.

## Cómo agregar un test nuevo al unificado

1. Crea `docs/instrumentos/<carpeta>/cargar.py` con este contrato:
   - `--solo-validar`: valida los archivos locales sin llamar a la API.
   - `--version`: número de la versión a crear.
   - `--aprobar` / `--publicar` (excluyentes).
   - `--api`, con default desde `<PREFIJO>_API_URL`.
   - Credenciales en `<PREFIJO>_API_USER` y `<PREFIJO>_API_PASSWORD`.
   - Código de salida distinto de 0 al fallar.
   - Solo biblioteca estándar de Python 3.10+.
2. Agrega una entrada `Test(...)` a `REGISTRO` en `cargar_todos.py` con: clave, carpeta, prefijo de env, código del test en la API, código de su estrategia de calificación (se comprueba en `GET /scoring/strategies` antes de cargar), nombre del atributo de `args` con su número de versión (por ejemplo `"<clave>_version"`, declarado como `--<clave>-version`), las funciones que devuelven los argumentos extra para validar y para cargar, y la lista de opciones requeridas en la carga.
3. Si necesita opciones propias (directorios, versión), decláralas en `construir_parser()` con el prefijo `--<clave>-`.
4. Documenta el test en su carpeta y agrégalo a la tabla de arriba.
