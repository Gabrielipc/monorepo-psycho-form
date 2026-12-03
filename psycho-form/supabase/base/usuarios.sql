-- ============================================================
-- BASE LIMPIA: USUARIOS DEL PERSONAL, ROLES Y CATALOGOS ACADEMICOS
-- ============================================================
-- Seed minimo para partir de una base sin datos demo: solo usuarios con sus roles y
-- carreras, cohortes y grupos academicos. Sin participantes, tests ni sesiones.
-- Los tests se cargan despues por la API (docs/instrumentos/cargar_todos.py).
--
-- Uso (lo invoca docs/instrumentos/cargar_todos.py --reset):
--   supabase --workdir psycho-form db reset --local --sql-paths ./base/usuarios.sql
--
-- Credenciales: todos los usuarios usan la contrasena Demo2026!
--   admin, psicologa, aplicador, aplicadora, consultor, ex.aplicador (inactivo)
--
-- MANTENER SINCRONIZADO con las secciones 1 (USUARIOS DEL PERSONAL Y ROLES) y
-- 2 (CATALOGOS ACADEMICOS) de supabase/seed.sql.
-- ============================================================

BEGIN;

SET search_path = public, extensions;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM participante) OR EXISTS (SELECT 1 FROM usuario) THEN
        RAISE EXCEPTION 'base/usuarios.sql requiere una base sin datos de negocio. Ejecute: supabase db reset';
    END IF;
END;
$$;

-- Referencia temporal usada por la seccion de usuarios.
CREATE TEMP TABLE seed_ref ON COMMIT DROP AS
SELECT date_trunc('day', now() AT TIME ZONE 'UTC') AS hoy;

-- ============================================================
-- 1. USUARIOS DEL PERSONAL Y ROLES
-- ============================================================

INSERT INTO usuario (usuario_id, nombre_usuario, correo, hash_contrasena, nombre_completo, estado, creado_en, actualizado_en)
SELECT u.id::uuid, u.usr, u.correo, crypt('Demo2026!', gen_salt('bf', 10)), u.nombre, u.estado::estado_general,
       r.hoy - u.antig, r.hoy - u.antig
FROM seed_ref r,
(VALUES
    ('a0000000-0000-4000-8000-000000000001', 'admin',        'admin@bfa-demo.local',        'Administrador del Sistema', 'ACTIVO',   interval '120 days'),
    ('a0000000-0000-4000-8000-000000000002', 'psicologa',    'laura.mendez@bfa-demo.local', 'Dra. Laura Mendez',         'ACTIVO',   interval '110 days'),
    ('a0000000-0000-4000-8000-000000000003', 'aplicador',    'roberto.salazar@bfa-demo.local', 'Lic. Roberto Salazar',   'ACTIVO',   interval '100 days'),
    ('a0000000-0000-4000-8000-000000000004', 'aplicadora',   'karla.ramirez@bfa-demo.local', 'Lic. Karla Ramirez',       'ACTIVO',   interval '95 days'),
    ('a0000000-0000-4000-8000-000000000005', 'consultor',    'jorge.paredes@bfa-demo.local', 'MSc. Jorge Paredes',       'ACTIVO',   interval '60 days'),
    ('a0000000-0000-4000-8000-000000000006', 'ex.aplicador', 'ex.aplicador@bfa-demo.local', 'Lic. Mario Urbina',         'INACTIVO', interval '200 days')
) AS u(id, usr, correo, nombre, estado, antig);

INSERT INTO usuario_rol (usuario_id, rol_id)
SELECT u.id::uuid, r.rol_id
FROM (VALUES
    ('a0000000-0000-4000-8000-000000000001', 'ADMINISTRADOR'),
    ('a0000000-0000-4000-8000-000000000002', 'PSICOLOGO_COORDINADOR'),
    ('a0000000-0000-4000-8000-000000000003', 'APLICADOR'),
    ('a0000000-0000-4000-8000-000000000004', 'APLICADOR'),
    ('a0000000-0000-4000-8000-000000000005', 'CONSULTOR_REPORTES'),
    ('a0000000-0000-4000-8000-000000000006', 'APLICADOR')
) AS u(id, rol)
JOIN rol r ON r.nombre_rol = u.rol;

-- ============================================================
-- 2. CATALOGOS ACADEMICOS (catalogo_sexo ya viene de las migraciones)
-- ============================================================

INSERT INTO carrera (carrera_id, codigo_carrera, nombre_carrera, estado) VALUES
(1, 'PSI', 'Psicologia', 'ACTIVO'),
(2, 'ISC', 'Ingenieria en Sistemas de Computacion', 'ACTIVO'),
(3, 'MED', 'Medicina', 'ACTIVO'),
(4, 'ADM', 'Administracion de Empresas', 'ACTIVO'),
(5, 'DER', 'Derecho', 'ACTIVO');

INSERT INTO cohorte (cohorte_id, codigo_cohorte, nombre_cohorte, anio, periodo, estado) VALUES
(1, '2024-I', 'Ingreso 2024 - Primer semestre', 2024, 'I', 'ACTIVO'),
(2, '2025-I', 'Ingreso 2025 - Primer semestre', 2025, 'I', 'ACTIVO'),
(3, '2026-I', 'Ingreso 2026 - Primer semestre', 2026, 'I', 'ACTIVO');

INSERT INTO grupo_academico (grupo_academico_id, carrera_id, codigo_grupo, nombre_grupo, estado) VALUES
(1, 1, 'PSI-1A', 'Psicologia 1er anio - Grupo A', 'ACTIVO'),
(2, 1, 'PSI-2A', 'Psicologia 2do anio - Grupo A', 'ACTIVO'),
(3, 2, 'ISC-1A', 'Sistemas 1er anio - Grupo A', 'ACTIVO'),
(4, 2, 'ISC-2A', 'Sistemas 2do anio - Grupo A', 'ACTIVO'),
(5, 3, 'MED-1A', 'Medicina 1er anio - Grupo A', 'ACTIVO'),
(6, 4, 'ADM-2A', 'Administracion 2do anio - Grupo A', 'ACTIVO'),
(7, 4, 'ADM-3A', 'Administracion 3er anio - Grupo A', 'ACTIVO'),
(8, 5, 'DER-2A', 'Derecho 2do anio - Grupo A', 'ACTIVO'),
(9, 5, 'DER-3A', 'Derecho 3er anio - Grupo A', 'INACTIVO');

-- ============================================================
-- SECUENCIAS: continuar despues de los IDs explicitos
-- (misma logica que la seccion 11 de seed.sql)
-- ============================================================

DO $$
DECLARE
    v RECORD;
BEGIN
    FOR v IN
        SELECT c.table_name, c.column_name, pg_get_serial_sequence(c.table_name, c.column_name) AS seq
        FROM information_schema.columns c
        WHERE c.table_schema = 'public'
          AND c.column_default LIKE 'nextval(%'
    LOOP
        EXECUTE format('SELECT setval(%L, COALESCE((SELECT max(%I) FROM %I), 0) + 1, false)',
                       v.seq, v.column_name, v.table_name);
    END LOOP;
END;
$$;

COMMIT;
