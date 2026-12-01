# Demostración local de BFA y Weill

El importador agrega `demo-pdf-1` al catálogo BFA y al test `WEILL`. Crea las sesiones abiertas `DEMO-PDF-BFA` y `DEMO-PDF-WEILL`, con dos participantes ficticios por sesión. Al terminar imprime los códigos de acceso vigentes.

- **BFA.** Tres reactivos por subtest de Figuras idénticas, Desplazamiento y Espacial (Ladrillos–Cubos). Los códigos de reactivo conservan el número del cuadernillo. Las claves de la muestra se resolvieron a partir de las figuras.
- **Weill.** Los 60 reactivos puntuables de la Forma A, con ocho opciones y un punto por acierto según la tabla adjunta. El PDF no indica duración y el subtest queda sin límite.
- **Baremos.** Las versiones `ref-normas-1` conservan las tablas históricas en borrador. La BFA mantiene las 18 escalas y los huecos impresos. Weill mantiene los puntos de corte, la coincidencia de dos percentiles para un puntaje y las inversiones que aparecen para las edades de 7 y 9 años. Las sesiones de demo muestran puntajes directos.

## Cargar de nuevo

Desde la raíz del repositorio, con Supabase local iniciado, los datos ficticios de `supabase/seed.sql` y el bucket privado `images`:

```sh
unzip /ruta/a/recortes-demo.zip -d /tmp/recortes-demo
python3 psycho-form/supabase/demo/cargar.py /tmp/recortes-demo
```

El importador usa `supabase`, `psql` y `curl` con soporte para `--aws-sigv4`. Carga los PNG en S3 con rutas derivadas del SHA-256 y publica las versiones en una sola transacción. Si se repite la carga con los mismos recortes, se reutilizan los objetos y las sesiones existentes. El archivo ZIP se distribuye por separado.

Para servir los recortes, el backend local usa `BFA_STORAGE_S3_ACCESS_KEY` y `BFA_STORAGE_S3_SECRET_KEY` con las credenciales S3 de `supabase status`. Los códigos impresos se pueden pegar en `/evaluacion/acceso`.
