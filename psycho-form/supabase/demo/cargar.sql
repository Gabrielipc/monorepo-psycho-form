-- Carga local y por separado del seed de datos ficticios. Ejecutar con cargar.py.
BEGIN;
SET LOCAL search_path = public, extensions;
DO $$ BEGIN PERFORM pg_advisory_xact_lock(hashtext('demo-instrumentos-pdf-1')); END $$;

CREATE TEMP TABLE demo_items (
    test text NOT NULL,
    subtest text NOT NULL,
    orden int NOT NULL,
    codigo text NOT NULL PRIMARY KEY,
    archivo text NOT NULL UNIQUE,
    opciones text[] NOT NULL,
    correcta int NOT NULL CHECK (correcta BETWEEN 1 AND cardinality(opciones)),
    UNIQUE (test, subtest, orden)
) ON COMMIT DROP;
\copy demo_items FROM 'items.csv' WITH (FORMAT csv, HEADER)

CREATE TEMP TABLE demo_imagen ON COMMIT DROP AS
SELECT * FROM jsonb_to_recordset(:'imagenes'::jsonb)
    AS media(codigo text, ruta text, bytes bigint, sha256 text);

CREATE TEMP TABLE demo_baremos (
    test text NOT NULL,
    codigo text NOT NULL,
    nombre text NOT NULL,
    minimo int NOT NULL,
    maximo int NOT NULL,
    percentil int NOT NULL,
    categoria text NOT NULL,
    nota text
) ON COMMIT DROP;
\copy demo_baremos FROM 'baremos.csv' WITH (FORMAT csv, HEADER)

CREATE TEMP TABLE demo_actor ON COMMIT DROP AS
SELECT usuario_id FROM usuario
WHERE usuario_id = 'a0000000-0000-4000-8000-000000000002';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM demo_actor) OR (
        SELECT count(*) FROM participante
        WHERE participante_id IN ('b0000000-0000-4000-8000-000000000001',
                                  'b0000000-0000-4000-8000-000000000002')
    ) <> 2 THEN
        RAISE EXCEPTION 'El demo requiere los usuarios y participantes de supabase/seed.sql';
    END IF;
    IF EXISTS (
        SELECT codigo FROM demo_items
        EXCEPT SELECT codigo FROM demo_imagen
    ) OR (SELECT count(*) FROM demo_items) <> (SELECT count(*) FROM demo_imagen) THEN
        RAISE EXCEPTION 'Debe existir exactamente un recorte subido por cada reactivo';
    END IF;
END $$;

INSERT INTO test (codigo_test, nombre_test, descripcion, creado_por)
SELECT t.codigo, t.nombre, t.descripcion, a.usuario_id
FROM demo_actor a CROSS JOIN (VALUES
    ('BFA', 'Batería Factorial de Aptitudes', 'Batería de subtests de aptitudes.'),
    ('WEILL', 'Test de inteligencia de Weill', 'Prueba no verbal de Pierre Gilles Weill.')
) AS t(codigo, nombre, descripcion)
ON CONFLICT (codigo_test) DO NOTHING;

CREATE TEMP TABLE demo_version ON COMMIT DROP AS
WITH nuevas AS (
    INSERT INTO version_test (test_id, estrategia_calificacion_id, numero_version, instrucciones_generales,
                              creado_por, creado_en)
    SELECT t.test_id, CASE WHEN v.numero = 'demo-pdf-1' THEN e.estrategia_calificacion_id END,
           v.numero, v.instrucciones, a.usuario_id, now() AT TIME ZONE 'UTC'
    FROM (VALUES
        ('BFA', 'demo-pdf-1', 'Selección de reactivos para demostración. Lee las instrucciones de cada subtest.'),
        ('WEILL', 'demo-pdf-1', 'Forma A. Observa cada figura y selecciona la pieza que completa el espacio vacío.'),
        ('BFA', 'ref-normas-1', 'Normas Nacionales de la BFA, Nicaragua (1992). Referencia documental con los códigos de la tabla original.'),
        ('WEILL', 'ref-normas-1', 'Tabla histórica de Weill. Los datos por edad y grupo son puntos de corte de la fuente.')
    ) AS v(test, numero, instrucciones)
    JOIN test t ON t.codigo_test = v.test
    CROSS JOIN demo_actor a
    CROSS JOIN estrategia_calificacion e
    WHERE e.codigo = 'CLAVE_SIMPLE' AND e.activa
    ON CONFLICT (test_id, numero_version) DO NOTHING
    RETURNING version_test_id, test_id, numero_version, estrategia_calificacion_id
)
SELECT n.*, t.codigo_test AS test FROM nuevas n JOIN test t USING (test_id);

INSERT INTO subtest (version_test_id, estrategia_calificacion_id, codigo_subtest, nombre_subtest,
                     instrucciones, numero_orden, tiempo_limite_segundos)
SELECT v.version_test_id, v.estrategia_calificacion_id, s.codigo, s.nombre, s.instrucciones, s.orden, s.tiempo
FROM demo_version v
JOIN (VALUES
    ('BFA', 'FI', 'Figuras idénticas',
     'Compara la figura del margen izquierdo con las opciones A–E. Selecciona la figura exactamente igual.', 1, 180),
    ('BFA', 'DES', 'Desplazamiento',
     'Compara las opciones A–E con el modelo de la izquierda. Elige la figura que coincide al desplazarla o girarla en el plano, sin voltearla.', 2, 300),
    ('BFA', 'ESP', 'Espacial (Ladrillos–Cubos)',
     'Cuenta las piezas del conjunto. Incluye las que quedan ocultas y se necesitan para sostener las piezas visibles. Selecciona la cantidad correspondiente.', 3, 210),
    ('WEILL', 'A', 'Forma A',
     'Elige la pieza que completa la figura. Numera las opciones de izquierda a derecha, del 1 al 4 en la fila superior y del 5 al 8 en la inferior.', 1, NULL)
) AS s(test, codigo, nombre, instrucciones, orden, tiempo) ON s.test = v.test
WHERE v.numero_version = 'demo-pdf-1';

CREATE TEMP TABLE demo_item_ids ON COMMIT DROP AS
WITH nuevos AS (
    INSERT INTO item (subtest_id, codigo_item, tipo_item, tipo_respuesta, enunciado, numero_orden)
    SELECT s.subtest_id, d.codigo, 'TEXTO_E_IMAGEN', 'OPCION_UNICA',
           CASE s.codigo_subtest
               WHEN 'FI' THEN '¿Qué figura es idéntica al modelo?'
               WHEN 'DES' THEN '¿Qué figura coincide con el modelo al desplazarla o girarla en el plano?'
               WHEN 'ESP' THEN '¿Cuántas piezas componen el conjunto?'
               ELSE '¿Qué pieza completa la figura?'
           END, d.orden
    FROM demo_items d
    JOIN demo_version v ON v.test = d.test AND v.numero_version = 'demo-pdf-1'
    JOIN subtest s ON s.version_test_id = v.version_test_id AND s.codigo_subtest = d.subtest
    RETURNING item_id, subtest_id, codigo_item
)
SELECT * FROM nuevos;

INSERT INTO opcion_item (item_id, codigo_opcion, texto_opcion, numero_orden)
SELECT i.item_id, CASE WHEN d.test = 'WEILL' THEN o.orden::text ELSE chr(64 + o.orden::int) END,
       o.texto, o.orden
FROM demo_item_ids i
JOIN demo_items d ON d.codigo = i.codigo_item
CROSS JOIN LATERAL unnest(d.opciones) WITH ORDINALITY AS o(texto, orden);

WITH recursos AS (
    INSERT INTO recurso_multimedia (nombre_archivo, ruta_almacenamiento, tipo_mime, tamano_bytes,
                                    hash_integridad, subido_por)
    SELECT d.archivo, m.ruta, 'image/png', m.bytes, m.sha256, a.usuario_id
    FROM demo_item_ids i
    JOIN demo_items d ON d.codigo = i.codigo_item
    JOIN demo_imagen m ON m.codigo = d.codigo
    CROSS JOIN demo_actor a
    RETURNING recurso_id, ruta_almacenamiento
)
INSERT INTO imagen_item (item_id, recurso_id, rol_imagen, numero_orden, texto_alternativo)
SELECT i.item_id, r.recurso_id, 'ENUNCIADO', 1, 'Figura y opciones del reactivo ' || i.codigo_item
FROM demo_item_ids i
JOIN demo_imagen m ON m.codigo = i.codigo_item
JOIN recursos r ON r.ruta_almacenamiento = m.ruta;

INSERT INTO dimension_resultado (version_test_id, subtest_id, codigo_dimension, nombre_dimension,
                                 orden_presentacion, puntaje_minimo, puntaje_maximo)
SELECT v.version_test_id, s.subtest_id, s.codigo_subtest, s.nombre_subtest, s.numero_orden, 0, count(i.item_id)
FROM demo_version v
JOIN subtest s USING (version_test_id)
JOIN demo_item_ids i USING (subtest_id)
GROUP BY v.version_test_id, s.subtest_id;

INSERT INTO regla_calificacion (version_test_id, subtest_id, estrategia_calificacion_id,
                                tipo_regla, estado, observacion, creado_por, aprobado_por, aprobado_en)
SELECT v.version_test_id, s.subtest_id, v.estrategia_calificacion_id, 'CLAVE_ITEM', 'PUBLICADO',
       CASE v.test WHEN 'BFA' THEN 'Un punto por acierto. Clave de la muestra verificada a partir de las figuras.'
                   ELSE 'Un punto por acierto según la tabla de corrección de la Forma A.' END,
       a.usuario_id, a.usuario_id, now() AT TIME ZONE 'UTC'
FROM demo_version v JOIN subtest s USING (version_test_id) CROSS JOIN demo_actor a;

INSERT INTO clave_respuesta (regla_calificacion_id, item_id, opcion_correcta_id, creado_por)
SELECT r.regla_calificacion_id, i.item_id, o.opcion_id, a.usuario_id
FROM demo_item_ids i
JOIN demo_items d ON d.codigo = i.codigo_item
JOIN regla_calificacion r USING (subtest_id)
JOIN opcion_item o ON o.item_id = i.item_id AND o.numero_orden = d.correcta
CROSS JOIN demo_actor a;

INSERT INTO opcion_puntaje_dimension (regla_calificacion_id, opcion_id, dimension_resultado_id, puntaje)
SELECT c.regla_calificacion_id, o.opcion_id, d.dimension_resultado_id,
       CASE WHEN o.opcion_id = c.opcion_correcta_id THEN 1 ELSE 0 END
FROM demo_item_ids i
JOIN clave_respuesta c USING (item_id)
JOIN opcion_item o USING (item_id)
JOIN dimension_resultado d USING (subtest_id);

-- Las tablas de referencia permanecen en borrador, en sus propias versiones.
INSERT INTO baremo (version_test_id, codigo_baremo, nombre, grupo_normativo,
                    criterio_edad_minima, criterio_edad_maxima, descripcion, creado_por)
SELECT DISTINCT v.version_test_id, b.codigo, b.nombre,
       CASE v.test WHEN 'BFA' THEN 'Nicaragua, 1992' ELSE b.nombre END,
       CASE WHEN b.codigo LIKE 'EDAD-%' THEN split_part(b.codigo, '-', 2)::smallint END,
       CASE WHEN b.codigo LIKE 'EDAD-%' THEN split_part(b.codigo, '-', 2)::smallint END,
       CASE v.test WHEN 'BFA' THEN 'Rangos transcritos de la columna indicada en la tabla original.'
                   ELSE 'Valores transcritos sin interpolación ni corrección de los datos de origen.' END,
       a.usuario_id
FROM demo_baremos b
JOIN demo_version v ON v.test = b.test AND v.numero_version = 'ref-normas-1'
CROSS JOIN demo_actor a;

INSERT INTO rango_baremo (baremo_id, puntaje_minimo, puntaje_maximo, percentil, categoria, interpretacion, orden)
SELECT b.baremo_id, n.minimo, n.maximo,
       CASE WHEN count(*) = 1 THEN min(n.percentil) END,
       string_agg(n.categoria, ' / ' ORDER BY n.percentil),
       string_agg(DISTINCT n.nota, ' '),
       row_number() OVER (PARTITION BY b.baremo_id ORDER BY n.minimo, n.maximo)
FROM demo_baremos n
JOIN demo_version v ON v.test = n.test AND v.numero_version = 'ref-normas-1'
JOIN baremo b ON b.version_test_id = v.version_test_id AND b.codigo_baremo = n.codigo
GROUP BY b.baremo_id, n.minimo, n.maximo;

-- También se comprueba el vínculo de Storage al volver a ejecutar el importador.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM demo_items d JOIN demo_imagen m USING (codigo)
        WHERE NOT EXISTS (
            SELECT 1 FROM test t JOIN version_test v USING (test_id)
            JOIN subtest s USING (version_test_id) JOIN item i USING (subtest_id)
            JOIN imagen_item im USING (item_id) JOIN recurso_multimedia r USING (recurso_id)
            WHERE t.codigo_test = d.test AND v.numero_version = 'demo-pdf-1'
              AND s.codigo_subtest = d.subtest AND i.codigo_item = d.codigo
              AND r.ruta_almacenamiento = m.ruta AND r.hash_integridad = m.sha256
        )
    ) THEN
        RAISE EXCEPTION 'Los recortes no coinciden con el material de la versión demo-pdf-1';
    END IF;
END $$;

UPDATE version_test v
SET estado = 'PUBLICADO', aprobado_por = a.usuario_id,
    aprobado_en = now() AT TIME ZONE 'UTC', publicado_en = now() AT TIME ZONE 'UTC'
FROM demo_version d CROSS JOIN demo_actor a
WHERE d.version_test_id = v.version_test_id AND d.numero_version = 'demo-pdf-1';

CREATE TEMP TABLE demo_sesion ON COMMIT DROP AS
WITH nuevas AS (
    INSERT INTO sesion_aplicacion (version_test_id, codigo_sesion, nombre_sesion, inicio_programado,
                                  inicio_real, estado, creado_por)
    SELECT v.version_test_id, 'DEMO-PDF-' || t.codigo_test, t.codigo_test || ' · Demostración PDF',
           now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC', 'ABIERTA', a.usuario_id
    FROM version_test v JOIN test t USING (test_id) CROSS JOIN demo_actor a
    WHERE v.numero_version = 'demo-pdf-1' AND v.estado = 'PUBLICADO' AND t.codigo_test IN ('BFA', 'WEILL')
    ON CONFLICT (codigo_sesion) DO NOTHING
    RETURNING sesion_aplicacion_id, version_test_id, creado_por
)
SELECT * FROM nuevas;

INSERT INTO sesion_subtest (sesion_aplicacion_id, version_test_id, subtest_id, numero_orden, tiempo_limite_segundos)
SELECT d.sesion_aplicacion_id, s.version_test_id, s.subtest_id, s.numero_orden, s.tiempo_limite_segundos
FROM demo_sesion d JOIN subtest s USING (version_test_id);

WITH participantes AS (
    SELECT d.sesion_aplicacion_id, d.creado_por, p.*, nextval(pg_get_serial_sequence('asignacion_test', 'asignacion_id')) AS id
    FROM demo_sesion d CROSS JOIN participante p
    WHERE p.participante_id IN ('b0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002')
)
INSERT INTO asignacion_test (asignacion_id, sesion_aplicacion_id, participante_id, evaluador_id,
                             token_acceso_hash, token_expira_en, edad_registrada_aplicacion,
                             sexo_id_aplicacion, carrera_id_aplicacion, cohorte_id_aplicacion, grupo_academico_id_aplicacion)
SELECT p.id, p.sesion_aplicacion_id, p.participante_id, p.creado_por,
       crypt('PDFDEMO' || p.id, gen_salt('bf', 10)), (now() AT TIME ZONE 'UTC') + interval '14 days',
       extract(year FROM age(current_date, p.fecha_nacimiento)), p.sexo_id, p.carrera_id, p.cohorte_id, p.grupo_academico_id
FROM participantes p;

SET CONSTRAINTS ALL IMMEDIATE;

SELECT s.codigo_sesion, p.nombres, a.asignacion_id || '-PDFDEMO' || a.asignacion_id AS codigo_acceso
FROM sesion_aplicacion s JOIN asignacion_test a USING (sesion_aplicacion_id)
JOIN participante p USING (participante_id)
WHERE s.codigo_sesion IN ('DEMO-PDF-BFA', 'DEMO-PDF-WEILL')
  AND s.estado = 'ABIERTA' AND a.estado IN ('ASIGNADO', 'EN_PROGRESO')
  AND a.token_expira_en > (now() AT TIME ZONE 'UTC')
  AND a.token_acceso_hash = crypt('PDFDEMO' || a.asignacion_id, a.token_acceso_hash)
ORDER BY s.codigo_sesion, a.asignacion_id;

COMMIT;
