-- ============================================================================
-- SEED INSTRUMENTO: Estudio de Valores de Allport (v1.0)
-- Estrategia: MATRIZ_DIMENSIONAL (Opción A: 30 ítems P1 + 60 ítems P2 = 90 ítems)
-- Factores de corrección: TEO +3, ECO -1, EST +4, SOC -3, POL +2, REL -5
-- ============================================================================

BEGIN;
SET LOCAL search_path TO public;

DO $$
DECLARE
    v_actor_id       UUID;
    v_est_matriz_id  SMALLINT;
    v_test_id        BIGINT;
    v_version_id     BIGINT;
    v_subtest_p1_id  BIGINT;
    v_subtest_p2_id  BIGINT;
    v_regla_id       BIGINT;

    v_dim_teo        BIGINT;
    v_dim_eco        BIGINT;
    v_dim_est        BIGINT;
    v_dim_soc        BIGINT;
    v_dim_pol        BIGINT;
    v_dim_rel        BIGINT;

    v_item_id        BIGINT;
    v_opt_a          BIGINT;
    v_opt_b          BIGINT;
    v_opt_c          BIGINT;
    v_opt_d          BIGINT;

    v_baremo_id      BIGINT;
    v_orden_p2       INT := 0;
    v_rank           INT;
    v_rank_label     TEXT;
    v_rank_instr     TEXT;

    r_p1             RECORD;
    r_p2             RECORD;
    r_dim            RECORD;
    v_da             BIGINT;
    v_db             BIGINT;
    v_dc             BIGINT;
    v_dd             BIGINT;
BEGIN
    -- 0. Evitar duplicados si ya se ejecutó antes
    IF EXISTS (SELECT 1 FROM test WHERE codigo_test = 'ALLPORT') THEN
        RAISE EXCEPTION 'El test ALLPORT ya existe en la base de datos.';
    END IF;

    -- 1. Obtener usuario aprobador (prefiere 'psicologa', sino cualquier usuario activo)
    SELECT usuario_id INTO v_actor_id
    FROM usuario
    ORDER BY (nombre_usuario = 'psicologa') DESC, creado_en ASC
    LIMIT 1;

    IF v_actor_id IS NULL THEN
        RAISE EXCEPTION 'No existen usuarios en la tabla usuario. Ejecute seed.sql o cree un usuario primero.';
    END IF;

    -- 2. Obtener estrategia MATRIZ_DIMENSIONAL
    SELECT estrategia_calificacion_id INTO v_est_matriz_id
    FROM estrategia_calificacion
    WHERE codigo = 'MATRIZ_DIMENSIONAL';

    IF v_est_matriz_id IS NULL THEN
        RAISE EXCEPTION 'No se encontro la estrategia MATRIZ_DIMENSIONAL en estrategia_calificacion.';
    END IF;

    -- 3. Crear Test y Versión (nace en APROBADO; se pasa a PUBLICADO al final)
    INSERT INTO test (codigo_test, nombre_test, descripcion, creado_por, estado)
    VALUES (
        'ALLPORT',
        'Estudio de Valores de Allport',
        'Instrumento psicométrico axiológico (Allport-Vernon-Lindzey) que mide la prominencia relativa de seis valores: Teórico, Económico, Estético, Social, Político y Religioso.',
        v_actor_id,
        'ACTIVO'
    )
    RETURNING test_id INTO v_test_id;

    INSERT INTO version_test (
        test_id, estrategia_calificacion_id, numero_version, estado,
        instrucciones_generales, tiempo_limite_segundos,
        permite_aleatorizar_subtests, permite_aleatorizar_items,
        aprobado_por, aprobado_en, creado_por
    )
    VALUES (
        v_test_id, v_est_matriz_id, '1.0', 'APROBADO',
        'Esta prueba evalúa sus preferencias personales frente a situaciones cotidianas. No existen respuestas correctas ni incorrectas; responda con sinceridad según sus propios criterios.',
        2400,
        FALSE, FALSE,
        v_actor_id, CURRENT_TIMESTAMP, v_actor_id
    )
    RETURNING version_test_id INTO v_version_id;

    -- 4. Crear los 2 Subtests
    INSERT INTO subtest (
        version_test_id, estrategia_calificacion_id, codigo_subtest, nombre_subtest,
        descripcion, instrucciones, numero_orden, tiempo_limite_segundos
    )
    VALUES (
        v_version_id, v_est_matriz_id, 'ALLPORT-P1', 'Parte I - Preferencias entre pares',
        '30 afirmaciones con dos alternativas (a y b) entre las cuales se reparten 3 puntos.',
        'Para cada enunciado, elija cómo distribuiría 3 puntos entre las alternativas (a) y (b): 3-0 si está totalmente de acuerdo con (a), 2-1 si se inclina por (a), 1-2 si se inclina por (b), o 0-3 si está totalmente de acuerdo con (b).',
        1, 1200
    )
    RETURNING subtest_id INTO v_subtest_p1_id;

    INSERT INTO subtest (
        version_test_id, estrategia_calificacion_id, codigo_subtest, nombre_subtest,
        descripcion, instrucciones, numero_orden, tiempo_limite_segundos
    )
    VALUES (
        v_version_id, v_est_matriz_id, 'ALLPORT-P2', 'Parte II - Ordenamiento de situaciones',
        '15 situaciones con 4 alternativas que deben jerarquizarse del 4 (mayor preferencia) al 1 (menor preferencia).',
        'Cada situación se presenta en 4 pasos consecutivos (4, 3, 2 y 1 punto). Elija una alternativa distinta en cada puesto sin repetir la misma opción dentro de la misma situación.',
        2, 1200
    )
    RETURNING subtest_id INTO v_subtest_p2_id;

    -- 5. Crear las 6 Dimensiones Axiológicas
    INSERT INTO dimension_resultado (version_test_id, subtest_id, codigo_dimension, nombre_dimension, descripcion, orden_presentacion, puntaje_minimo, puntaje_maximo)
    VALUES (v_version_id, NULL, 'TEO', 'Teórico',   'Interés dominante en el descubrimiento de la verdad, el pensamiento crítico, racional y científico.', 1, 0, 240)
    RETURNING dimension_resultado_id INTO v_dim_teo;

    INSERT INTO dimension_resultado (version_test_id, subtest_id, codigo_dimension, nombre_dimension, descripcion, orden_presentacion, puntaje_minimo, puntaje_maximo)
    VALUES (v_version_id, NULL, 'ECO', 'Económico', 'Interés orientado hacia lo útil, lo práctico, la eficiencia y la acumulación de bienes o recursos.', 2, 0, 240)
    RETURNING dimension_resultado_id INTO v_dim_eco;

    INSERT INTO dimension_resultado (version_test_id, subtest_id, codigo_dimension, nombre_dimension, descripcion, orden_presentacion, puntaje_minimo, puntaje_maximo)
    VALUES (v_version_id, NULL, 'EST', 'Estético',  'Valoración suprema de la forma, la armonía, el arte y la experiencia estética de la vida.', 3, 0, 240)
    RETURNING dimension_resultado_id INTO v_dim_est;

    INSERT INTO dimension_resultado (version_test_id, subtest_id, codigo_dimension, nombre_dimension, descripcion, orden_presentacion, puntaje_minimo, puntaje_maximo)
    VALUES (v_version_id, NULL, 'SOC', 'Social',    'Amor altruista y filantrópico hacia las personas, empatía, servicio y bienestar comunitario.', 4, 0, 240)
    RETURNING dimension_resultado_id INTO v_dim_soc;

    INSERT INTO dimension_resultado (version_test_id, subtest_id, codigo_dimension, nombre_dimension, descripcion, orden_presentacion, puntaje_minimo, puntaje_maximo)
    VALUES (v_version_id, NULL, 'POL', 'Político',  'Interés principal en el poder, el liderazgo, la influencia personal y el reconocimiento.', 5, 0, 240)
    RETURNING dimension_resultado_id INTO v_dim_pol;

    INSERT INTO dimension_resultado (version_test_id, subtest_id, codigo_dimension, nombre_dimension, descripcion, orden_presentacion, puntaje_minimo, puntaje_maximo)
    VALUES (v_version_id, NULL, 'REL', 'Religioso', 'Búsqueda de unidad espiritual, sentido trascendente del universo y valores místicos o éticos.', 6, 0, 240)
    RETURNING dimension_resultado_id INTO v_dim_rel;

    -- 6. Crear Regla de Calificación con los factores de corrección oficiales de Allport
    INSERT INTO regla_calificacion (
        version_test_id, subtest_id, item_id, estrategia_calificacion_id,
        tipo_regla, prioridad, activa, estado, parametros, observacion,
        creado_por, aprobado_por, aprobado_en
    )
    VALUES (
        v_version_id, NULL, NULL, v_est_matriz_id,
        'OPCION_DIMENSION', 1, TRUE, 'PUBLICADO',
        '{"ajustes_dimension": {"TEO": 3, "ECO": -1, "EST": 4, "SOC": -3, "POL": 2, "REL": -5}}'::jsonb,
        'Matriz dimensional oficial de Allport-Vernon-Lindzey con factores de corrección estándar (suma total = 240).',
        v_actor_id, v_actor_id, CURRENT_TIMESTAMP
    )
    RETURNING regla_calificacion_id INTO v_regla_id;

    -- ========================================================================
    -- 7. PARTE I: 30 ÍTEMS (4 opciones cada uno: 3-0, 2-1, 1-2, 0-3)
    -- ========================================================================
    FOR r_p1 IN
        SELECT * FROM (VALUES
            ( 1, 'El principal objeto de la investigación científica es el descubrir la verdad y no darle una aplicación práctica. (a) Sí (b) No', 'TEO', 'ECO'),
            ( 2, 'La Biblia se debe mirar desde un punto de vista de su bella mitología y de su hermoso estilo literario y no como una revelación espiritual. (a) Sí (b) No', 'EST', 'REL'),
            ( 3, '¿A cuál de los siguientes hombres cree que debe atribuírsele más mérito como contribuidor al progreso de la humanidad? (a) Aristóteles (b) Simón Bolívar', 'TEO', 'POL'),
            ( 4, 'Dando por hecho que usted tiene la habilidad necesaria, preferiría ser: (a) Banquero (b) Político', 'ECO', 'POL'),
            ( 5, '¿Cree justificable que los grandes artistas como Beethoven, Wagner y Byron, hayan sido egoístas e indiferentes a los sentimientos de otros? (a) Sí (b) No', 'EST', 'SOC'),
            ( 6, '¿Cuál de estas dos disciplinas cree que llegarán a tener en el futuro un mayor valor para la humanidad? (a) Las matemáticas (b) La teología', 'TEO', 'REL'),
            ( 7, '¿Cuál considera usted que debe ser la función más importante de los grandes dirigentes modernos? (a) Inducir a la gente a obtener resultados prácticos (b) Inducir a la gente a interesarse por los derechos de otros', 'ECO', 'SOC'),
            ( 8, 'Cuando presencia una ceremonia pomposa (eclesiástica o académica), ¿qué le impresiona más? (a) El colorido y formalidad del acto mismo (b) La influencia y la fuerza del grupo', 'EST', 'POL'),
            ( 9, '¿Cuáles de estos rasgos de carácter consideraría más deseables? (a) Los altos ideales y el respeto (b) El desinterés y la condolencia', 'REL', 'SOC'),
            (10, 'Si fuera catedrático universitario y tuviera la habilidad necesaria, preferiría dar clases de: (a) Literatura (b) Química y física', 'EST', 'TEO'),
            (11, 'Si tuviera las siguientes noticias en el periódico matutino con encabezados de igual tamaño, ¿cuál leería con más atención? (a) Dignatarios de la iglesia resuelven importante problema religioso (b) Grandes mejoras en las condiciones del mercado', 'REL', 'ECO'),
            (12, 'En las mismas circunstancias que en la pregunta 11: (a) La Suprema Corte anuncia su decisión (b) Nueva teoría política es anunciada', 'SOC', 'TEO'),
            (13, 'Cuando visita una catedral, ¿le impresiona más el sentido de reverencia y religiosidad que las características arquitectónicas y los emplomados? (a) Sí (b) No', 'REL', 'EST'),
            (14, 'Suponiendo que tenga tiempo disponible, ¿preferiría utilizarlo en? (a) Desarrollar maestría en su habilidad favorita (b) Hacer labor social o servicio público', 'POL', 'SOC'),
            (15, 'En una exposición, ¿le gusta más ir a lugares donde pueda ver? (a) Nuevos productos industriales (b) Aparatos científicos tales como microscopios, péndulos, brújulas, etc.', 'ECO', 'TEO'),
            (16, 'Si tuviera la oportunidad y si ninguna de estas actividades existiesen en donde usted vive, ¿qué preferiría fundar? (a) Una sociedad de debates sobre problemas nacionales (b) Una orquesta de música clásica', 'POL', 'EST'),
            (17, 'La finalidad de las iglesias en la actualidad debería ser: (a) Exaltar las tendencias altruistas y caritativas (b) Fomentar el recogimiento espiritual y el sentido de comunión con el Altísimo', 'SOC', 'REL'),
            (18, 'Si tuviera que pasar algún tiempo en una sala de espera y hubiera sólo dos revistas, ¿cuál escogería? (a) Seminario de estudios científicos (b) Arte y decoración', 'TEO', 'EST'),
            (19, 'Preferiría usted escuchar una serie de conferencias sobre: (a) Comparación de méritos en los sistemas de gobierno de España y México (b) Comparación del desarrollo de las grandes creencias religiosas', 'POL', 'REL'),
            (20, '¿Cuál de las siguientes funciones de la educación formal considera más importante? (a) La preparación que da en los aspectos de utilidad práctica y recompensa monetaria (b) La preparación que da para participar en las actividades de la comunidad y en la ayuda de seres desafortunados', 'ECO', 'SOC'),
            (21, 'Tiene usted más interés en leer relatos sobre la vida y obra de hombres como: (a) Alejandro Magno, Julio César y Carlomagno (b) Aristóteles, Sócrates y Kant', 'POL', 'TEO'),
            (22, 'Nuestro actual desarrollo industrial y científico es muestra de mayor grado de civilización que el alcanzado por cualquiera otra sociedad de tiempos anteriores, por ejemplo los griegos: (a) Sí (b) No', 'ECO', 'EST'),
            (23, 'Si estuviera empleado en una organización industrial y suponiendo que los sueldos fueran iguales, preferiría usted ser: (a) Consejero de empleados (b) Tener un puesto administrativo', 'SOC', 'POL'),
            (24, 'Si de dos libros tuviese que elegir uno, ¿cuál de los siguientes escogería? (a) Historia de la religión en México (b) Historia del desarrollo industrial en México', 'REL', 'ECO'),
            (25, 'Aprovecharía más a la sociedad moderna: (a) Mayor preocupación por los derechos y bienestar de los ciudadanos (b) Mayor conocimiento de las leyes fundamentales del comportamiento humano', 'SOC', 'TEO'),
            (26, 'Si usted estuviera en condiciones propicias para elevar el nivel de vida o para modificar la opinión pública según sus deseos, preferiría utilizar su influencia para: (a) Elevar el nivel de vida (b) Influenciar la opinión pública', 'ECO', 'POL'),
            (27, 'Si escuchara una serie de conferencias populares, ¿sobre qué tema las preferiría? (a) El progreso de los servicios sociales en la ciudad donde usted reside (b) Pintores contemporáneos', 'SOC', 'EST'),
            (28, 'La evidencia acumulada hasta ahora parece demostrar que el universo se ha desarrollado hasta su elevado estado actual de acuerdo con leyes naturales de manera que no sería necesario recurrir a una causa primera, propósito cósmico o divinidad para explicarlos: (a) Estoy de acuerdo (b) Estoy en desacuerdo', 'TEO', 'REL'),
            (29, 'En un periódico de circulación nacional, ¿qué leería usted con mayor interés? (a) Los anuncios de compra y venta de casas y precios del mercado (b) La información sobre galerías de pinturas', 'ECO', 'EST'),
            (30, '¿Qué considera usted más importante en el desarrollo de la educación de sus hijos? (a) La religión (b) La educación física', 'REL', 'POL')
        ) AS t(orden, texto, cod_a, cod_b)
    LOOP
        v_da := CASE r_p1.cod_a
            WHEN 'TEO' THEN v_dim_teo WHEN 'ECO' THEN v_dim_eco WHEN 'EST' THEN v_dim_est
            WHEN 'SOC' THEN v_dim_soc WHEN 'POL' THEN v_dim_pol WHEN 'REL' THEN v_dim_rel END;
        v_db := CASE r_p1.cod_b
            WHEN 'TEO' THEN v_dim_teo WHEN 'ECO' THEN v_dim_eco WHEN 'EST' THEN v_dim_est
            WHEN 'SOC' THEN v_dim_soc WHEN 'POL' THEN v_dim_pol WHEN 'REL' THEN v_dim_rel END;

        INSERT INTO item (
            subtest_id, codigo_item, tipo_item, tipo_respuesta,
            enunciado, instruccion, numero_orden, puntaje_base
        )
        VALUES (
            v_subtest_p1_id,
            'P1-' || lpad(r_p1.orden::text, 2, '0'),
            'SOLO_TEXTO', 'OPCION_UNICA',
            r_p1.texto,
            'Seleccione cómo reparte los 3 puntos entre la opción (a) y la opción (b).',
            r_p1.orden, 3.00
        )
        RETURNING item_id INTO v_item_id;

        INSERT INTO opcion_item (item_id, codigo_opcion, texto_opcion, numero_orden)
        VALUES (v_item_id, 'A', 'Totalmente de acuerdo con (a) [3 pts] / En desacuerdo con (b) [0 pts]', 1)
        RETURNING opcion_id INTO v_opt_a;

        INSERT INTO opcion_item (item_id, codigo_opcion, texto_opcion, numero_orden)
        VALUES (v_item_id, 'B', 'Más de acuerdo con (a) [2 pts] / Poco de acuerdo con (b) [1 pt]', 2)
        RETURNING opcion_id INTO v_opt_b;

        INSERT INTO opcion_item (item_id, codigo_opcion, texto_opcion, numero_orden)
        VALUES (v_item_id, 'C', 'Poco de acuerdo con (a) [1 pt] / Más de acuerdo con (b) [2 pts]', 3)
        RETURNING opcion_id INTO v_opt_c;

        INSERT INTO opcion_item (item_id, codigo_opcion, texto_opcion, numero_orden)
        VALUES (v_item_id, 'D', 'En desacuerdo con (a) [0 pts] / Totalmente de acuerdo con (b) [3 pts]', 4)
        RETURNING opcion_id INTO v_opt_d;

        -- Matriz opción-dimensión: 3-0, 2-1, 1-2, 0-3
        INSERT INTO opcion_puntaje_dimension (regla_calificacion_id, opcion_id, dimension_resultado_id, puntaje, peso)
        VALUES
            (v_regla_id, v_opt_a, v_da, 3.00, 1.0000),
            (v_regla_id, v_opt_b, v_da, 2.00, 1.0000),
            (v_regla_id, v_opt_b, v_db, 1.00, 1.0000),
            (v_regla_id, v_opt_c, v_da, 1.00, 1.0000),
            (v_regla_id, v_opt_c, v_db, 2.00, 1.0000),
            (v_regla_id, v_opt_d, v_db, 3.00, 1.0000);
    END LOOP;

    -- ========================================================================
    -- 8. PARTE II: 15 SITUACIONES DESDOBLADAS EN 4 PUESTOS (60 ÍTEMS)
    -- ========================================================================
    FOR r_p2 IN
        SELECT * FROM (VALUES
            ( 1, 'Le parece a usted que un buen gobierno debe preocuparse más por:',
                 'a. Dar más ayuda a los pobres, enfermos y ancianos.', 'SOC',
                 'b. Desarrollar la industria y el comercio.', 'ECO',
                 'c. Introducir los más elevados principios de la ética en su política y su diplomacia.', 'REL',
                 'd. Colocar a la nación en una posición de prestigio y respeto en relación con otras naciones.', 'POL'),
            ( 2, 'En tu opinión, ¿cómo podría utilizar mejor su domingo un hombre de negocios que trabaja durante toda la semana?',
                 'a. Leyendo libros serios para elevar su nivel cultural.', 'TEO',
                 'b. Tratando de ganar jugando al tenis o compitiendo en carreras.', 'POL',
                 'c. Concurriendo a escuchar conciertos sinfónicos.', 'EST',
                 'd. Concurriendo a escuchar un sermón religioso de gran trascendencia.', 'REL'),
            ( 3, 'Si pudiera alterar el sistema de enseñanza de su comunidad trataría usted de:',
                 'a. Darle mayor importancia al estudio de las bellas artes.', 'EST',
                 'b. Incrementar el interés por el estudio de los problemas sociales.', 'SOC',
                 'c. Dotar de mayor número de aparatos y elementos indispensables para los laboratorios.', 'TEO',
                 'd. Aumentar el valor práctico de la enseñanza.', 'ECO'),
            ( 4, 'En amigos de su propio sexo prefiere usted uno que:',
                 'a. Sea eficiente, trabajador y que tenga manera práctica de pensar.', 'ECO',
                 'b. Se interese seriamente en pensar acerca de su actitud hacia la vida.', 'REL',
                 'c. Posea cualidades como líder y organizador.', 'POL',
                 'd. Demuestre sensibilidad artística y sentimental.', 'EST'),
            ( 5, 'Si viviera en una ciudad pequeña y progresista y tuviera más ingresos de los necesarios para cubrir todas sus necesidades preferiría:',
                 'a. Aplicar ese dinero para ayudar al progreso industrial y comercial.', 'ECO',
                 'b. Ayudar a los grupos religiosos a desarrollar sus actividades.', 'REL',
                 'c. Cederlo para el desarrollo de la investigación científica de la localidad.', 'TEO',
                 'd. Darlo a una sociedad para el fomento del bienestar familiar.', 'SOC'),
            ( 6, 'Cuando va usted al teatro por lo regular disfruta más:',
                 'a. Los argumentos que tratan de la vida de los grandes hombres.', 'POL',
                 'b. El ballet o las representaciones similares.', 'EST',
                 'c. Argumentos que versan sobre el sufrimiento humano y el amor.', 'SOC',
                 'd. Argumentos que se proponen demostrar un punto de vista.', 'TEO'),
            ( 7, 'Suponiendo que usted tenga la habilidad necesaria y que el sueldo para cada uno de los siguientes empleos fuera el mismo, ¿cuál preferiría usted desempeñar?',
                 'a. Matemático.', 'TEO',
                 'b. Gerente de ventas.', 'ECO',
                 'c. Sacerdote.', 'REL',
                 'd. Político.', 'POL'),
            ( 8, 'Si tuvieras suficiente tiempo y dinero te gustaría más:',
                 'a. Hacer una colección de esculturas y pinturas escogidas.', 'EST',
                 'b. Establecer un centro para el cuidado y rehabilitación de retrasados morales.', 'SOC',
                 'c. Postularse para senador o ministro de estado.', 'POL',
                 'd. Establecer una negociación o una organización industrial de su propiedad.', 'ECO'),
            ( 9, 'Estando en una velada con unos amigos íntimos del propio sexo, ¿qué tema preferiría usted tratar?',
                 'a. El significado de la vida.', 'REL',
                 'b. Las últimas novedades del campo de la ciencia.', 'TEO',
                 'c. La literatura.', 'EST',
                 'd. El socialismo y el mejoramiento social.', 'SOC'),
            (10, '¿Qué preferiría usted hacer en sus vacaciones venideras si tuviera la habilidad y los medios?',
                 'a. Escribir y publicar un ensayo o un artículo original sobre biología.', 'TEO',
                 'b. Permanecer en un rincón lejano del país donde se pueda disfrutar de hermosos paisajes.', 'EST',
                 'c. Inscribirse en un torneo local de tenis u otro deporte.', 'POL',
                 'd. Iniciarse en un nuevo campo de negocios.', 'ECO'),
            (11, 'Las grandes exploraciones y descubrimientos como los de Colón, Magallanes, Marco Polo y Byrd, le parecen más significativos a causa de:',
                 'a. Representan conquistas del hombre sobre las fuerzas de la naturaleza.', 'POL',
                 'b. Acrecientan nuestro conocimiento de la geografía, la meteorología, la oceanografía, etc.', 'TEO',
                 'c. Son lazos de unión para los intereses y sentimientos de todas las naciones.', 'SOC',
                 'd. Cada uno de ellos contribuye un poco a la comprensión del universo.', 'REL'),
            (12, 'Debemos ajustar nuestra conducta de acuerdo con, o brindar nuestra mayor lealtad a:',
                 'a. Nuestra fe religiosa.', 'REL',
                 'b. Nuestros ideales de belleza.', 'EST',
                 'c. Nuestros compañeros o la organización para la que trabajamos.', 'ECO',
                 'd. Nuestros ideales acerca de la caridad.', 'SOC'),
            (13, '¿Hasta qué punto admira usted a las siguientes personas?',
                 'a. La fundadora de la Cruz Roja, Florence Nightingale.', 'SOC',
                 'b. Napoleón.', 'POL',
                 'c. Henry Ford.', 'ECO',
                 'd. Galileo.', 'TEO'),
            (14, 'Al escoger a su cónyuge preferiría a una persona que:',
                 'a. Pueda adquirir prestigio social y se gane la admiración de los demás.', 'POL',
                 'b. Guste de ayudar a la gente.', 'SOC',
                 'c. Sea fundamentalmente espiritual en sus actitudes ante la vida.', 'REL',
                 'd. Tenga talento artístico.', 'EST'),
            (15, 'Examinando el cuadro de Leonardo Da Vinci ''La Última Cena'', ¿qué tendería a pensar de él?',
                 'a. Como la expresión de las más altas aspiraciones y sentimientos espirituales.', 'REL',
                 'b. Como uno de los más valiosos e irreemplazables cuadros que jamás se han pintado.', 'ECO',
                 'c. En relación con las múltiples habilidades de Leonardo y su lugar en la historia.', 'TEO',
                 'd. Como la quintaesencia de la armonía y la composición.', 'EST')
        ) AS t(sit, texto, ta, ca, tb, cb, tc, cc, td, cd)
    LOOP
        v_da := CASE r_p2.ca
            WHEN 'TEO' THEN v_dim_teo WHEN 'ECO' THEN v_dim_eco WHEN 'EST' THEN v_dim_est
            WHEN 'SOC' THEN v_dim_soc WHEN 'POL' THEN v_dim_pol WHEN 'REL' THEN v_dim_rel END;
        v_db := CASE r_p2.cb
            WHEN 'TEO' THEN v_dim_teo WHEN 'ECO' THEN v_dim_eco WHEN 'EST' THEN v_dim_est
            WHEN 'SOC' THEN v_dim_soc WHEN 'POL' THEN v_dim_pol WHEN 'REL' THEN v_dim_rel END;
        v_dc := CASE r_p2.cc
            WHEN 'TEO' THEN v_dim_teo WHEN 'ECO' THEN v_dim_eco WHEN 'EST' THEN v_dim_est
            WHEN 'SOC' THEN v_dim_soc WHEN 'POL' THEN v_dim_pol WHEN 'REL' THEN v_dim_rel END;
        v_dd := CASE r_p2.cd
            WHEN 'TEO' THEN v_dim_teo WHEN 'ECO' THEN v_dim_eco WHEN 'EST' THEN v_dim_est
            WHEN 'SOC' THEN v_dim_soc WHEN 'POL' THEN v_dim_pol WHEN 'REL' THEN v_dim_rel END;

        FOREACH v_rank IN ARRAY ARRAY[4, 3, 2, 1] LOOP
            v_orden_p2 := v_orden_p2 + 1;

            v_rank_label := CASE v_rank
                WHEN 4 THEN '1.ª preferencia (4 puntos - MAYOR afinidad)'
                WHEN 3 THEN '2.ª preferencia (3 puntos)'
                WHEN 2 THEN '3.ª preferencia (2 puntos)'
                WHEN 1 THEN '4.ª preferencia (1 punto - MENOR afinidad)'
            END;

            v_rank_instr := CASE v_rank
                WHEN 4 THEN 'Elija la opción con la que MÁS se identifica (4 puntos).'
                WHEN 3 THEN 'Elija su SEGUNDA opción en orden de preferencia (3 puntos). No repita su elección anterior.'
                WHEN 2 THEN 'Elija su TERCERA opción en orden de preferencia (2 puntos). No repita elecciones anteriores.'
                WHEN 1 THEN 'Elija la opción restante con la que MENOS se identifica (1 punto).'
            END;

            INSERT INTO item (
                subtest_id, codigo_item, tipo_item, tipo_respuesta,
                enunciado, instruccion, numero_orden, puntaje_base
            )
            VALUES (
                v_subtest_p2_id,
                'P2-' || lpad(r_p2.sit::text, 2, '0') || '-R' || v_rank,
                'SOLO_TEXTO', 'OPCION_UNICA',
                format('[Situación %s/15 — %s] %s', r_p2.sit, v_rank_label, r_p2.texto),
                v_rank_instr,
                v_orden_p2, v_rank::numeric(8,2)
            )
            RETURNING item_id INTO v_item_id;

            INSERT INTO opcion_item (item_id, codigo_opcion, texto_opcion, numero_orden)
            VALUES (v_item_id, 'A', r_p2.ta, 1) RETURNING opcion_id INTO v_opt_a;

            INSERT INTO opcion_item (item_id, codigo_opcion, texto_opcion, numero_orden)
            VALUES (v_item_id, 'B', r_p2.tb, 2) RETURNING opcion_id INTO v_opt_b;

            INSERT INTO opcion_item (item_id, codigo_opcion, texto_opcion, numero_orden)
            VALUES (v_item_id, 'C', r_p2.tc, 3) RETURNING opcion_id INTO v_opt_c;

            INSERT INTO opcion_item (item_id, codigo_opcion, texto_opcion, numero_orden)
            VALUES (v_item_id, 'D', r_p2.td, 4) RETURNING opcion_id INTO v_opt_d;

            INSERT INTO opcion_puntaje_dimension (regla_calificacion_id, opcion_id, dimension_resultado_id, puntaje, peso)
            VALUES
                (v_regla_id, v_opt_a, v_da, v_rank::numeric(8,2), 1.0000),
                (v_regla_id, v_opt_b, v_db, v_rank::numeric(8,2), 1.0000),
                (v_regla_id, v_opt_c, v_dc, v_rank::numeric(8,2), 1.0000),
                (v_regla_id, v_opt_d, v_dd, v_rank::numeric(8,2), 1.0000);
        END LOOP;
    END LOOP;

    -- ========================================================================
    -- 9. BAREMOS ESTÁNDAR DE ALLPORT (Media = 40) PARA CADA DIMENSIÓN
    -- ========================================================================
    FOR r_dim IN
        SELECT dimension_resultado_id, codigo_dimension, nombre_dimension
        FROM dimension_resultado
        WHERE version_test_id = v_version_id
        ORDER BY orden_presentacion
    LOOP
        INSERT INTO baremo (
            version_test_id, dimension_resultado_id, codigo_baremo, nombre,
            descripcion, grupo_normativo, vigente_desde, estado,
            creado_por, aprobado_por, aprobado_en
        )
        VALUES (
            v_version_id, r_dim.dimension_resultado_id,
            'BAR-ALLPORT-' || r_dim.codigo_dimension,
            'Baremo Allport - ' || r_dim.nombre_dimension,
            'Escala normativa estándar del Estudio de Valores de Allport (media teórica = 40).',
            'Población universitaria general',
            CURRENT_DATE, 'PUBLICADO',
            v_actor_id, v_actor_id, CURRENT_TIMESTAMP
        )
        RETURNING baremo_id INTO v_baremo_id;

        INSERT INTO rango_baremo (baremo_id, puntaje_minimo, puntaje_maximo, percentil, categoria, interpretacion, recomendacion, orden)
        VALUES
            (v_baremo_id, -10.00, 29.99, 10.00, 'Muy Bajo', 'Presencia muy baja de este valor en el perfil axiológico.', 'Considerar áreas complementarias con mayor motivación.', 1),
            (v_baremo_id,  30.00, 34.99, 25.00, 'Bajo',     'Presencia por debajo del promedio poblacional.',           'No representa un motivador prioritario.', 2),
            (v_baremo_id,  35.00, 45.99, 50.00, 'Promedio', 'Nivel equilibrado dentro del rango esperado.',             'Perfil balanceado respecto a este valor.', 3),
            (v_baremo_id,  46.00, 50.99, 75.00, 'Alto',     'Valor predominante por encima del promedio.',              'Factor relevante en la toma de decisiones y vocación.', 4),
            (v_baremo_id,  51.00, 240.00, 90.00, 'Muy Alto', 'Valor altamente dominante en el perfil axiológico.',       'Eje central de motivación personal y profesional.', 5);
    END LOOP;

    -- ========================================================================
    -- 10. PUBLICAR LA VERSIÓN (Congela contenido oficial vía trigger)
    -- ========================================================================
    UPDATE version_test
    SET estado = 'PUBLICADO',
        publicado_en = CURRENT_TIMESTAMP
    WHERE version_test_id = v_version_id;

    RAISE NOTICE 'Test ALLPORT v1.0 cargado y publicado exitosamente (version_test_id = %).', v_version_id;
END;
$$;

SET CONSTRAINTS ALL IMMEDIATE;
COMMIT;