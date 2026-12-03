package com.uam.psychoform.scoring.service.strategy;

import static org.assertj.core.api.Assertions.assertThat;

import com.uam.psychoform.instrument.model.TipoEstrategiaCalificacion;
import com.uam.psychoform.instrument.model.TipoReglaCalificacion;
import com.uam.psychoform.instrument.model.TipoRespuesta;
import com.uam.psychoform.scoring.model.EstadoRevisionManual;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Pruebas unitarias puras (sin Spring, Mockito ni BD) para {@link Bfa1992ScoringStrategy}. */
class Bfa1992ScoringStrategyTest {
    private final Bfa1992ScoringStrategy strategy = new Bfa1992ScoringStrategy();

    @Test
    void descriptorYCodigoCoincidenConElContrato() {
        assertThat(strategy.code()).isEqualTo("BFA_1992");
        StrategyDescriptor d = strategy.descriptor();
        assertThat(d.code()).isEqualTo("BFA_1992");
        assertThat(d.name()).isEqualTo("Batería Factorial de Aptitudes (1992)");
        assertThat(d.type()).isEqualTo(TipoEstrategiaCalificacion.FORMULA_CONTROLADA);
        assertThat(d.requiresManualReview()).isTrue();
        assertThat(d.allowsBaremo()).isTrue();
    }

    @Test
    void casoMedioBateriaCompletaEnMiniaturaVerificaLos18FactoresYElTotal() {
        ScoringContextBuilder b = fullMiniatureBattery();

        // VOC1: 1 acierto, 1 error -> VOC1 = 1
        b.answerOptions(101L, 1001L, 1011L)
                .answerOptions(102L, 1002L, 1022L);
        // VOC2: 2 aciertos -> VOC2 = 2  => VOCT = 3
        b.answerOptions(201L, 2001L, 2011L)
                .answerOptions(202L, 2002L, 2021L);
        // FI (2 aciertos) + LC (1 acierto, 1 omitido) -> S1 = 3
        b.answerOptions(301L, 3001L, 3011L)
                .answerOptions(302L, 3002L, 3021L)
                .answerOptions(501L, 5001L, 5011L);
        // DES: DES-01 clave A,E, marca A,B,E (+2-1); DES-02 clave B,C, marca B,C (+2-0) -> S2 = 4-1 = 3  => ST = 6
        b.answerOptions(401L, 4001L, 4011L, 4012L, 4015L)
                .answerOptions(402L, 4002L, 4022L, 4023L);
        // R1: 1 acierto, 1 en blanco -> R1 = 1
        b.answerOptions(601L, 6001L, 6011L)
                .answerOptions(602L, 6002L);
        // R2: 2 aciertos -> R2 = 2  => RT = 3
        b.answerOptions(701L, 7001L, 7011L)
                .answerOptions(702L, 7002L, 7021L);
        // CV: 2 aciertos, 1 error -> CV = 2
        b.answerOptions(801L, 8001L, 8011L)
                .answerOptions(802L, 8002L, 8021L)
                .answerOptions(803L, 8003L, 8032L);
        // NS: 2 aciertos, 1 error; NM: 1 acierto, 1 error, 1 en blanco -> N1 = (2+1)-(1+1) = 1
        b.answerOptions(901L, 9001L, 9011L)
                .answerOptions(902L, 9002L, 9021L)
                .answerOptions(903L, 9003L, 9032L)
                .answerOptions(1001L, 10001L, 10011L)
                .answerOptions(1002L, 10002L, 10022L)
                .answerOptions(1003L, 10003L);
        // NO (1 acierto, 1 error) + NP (2 aciertos) -> N2 = 3  => NT = 4
        b.answerOptions(1101L, 11001L, 11011L)
                .answerOptions(1102L, 11002L, 11022L)
                .answerOptions(1201L, 12001L, 12011L)
                .answerOptions(1202L, 12002L, 12021L);
        // FV: revision manual resuelta = 8
        b.answerText(1301L, 13001L, "perro, pato, piedra, pared, pluma, puerta, puente, pino")
                .review(1301L, EstadoRevisionManual.REVISADO, "8");

        assertThat(strategy.validateConfiguration(b.configuration())).isEmpty();

        ScoringOutcome outcome = strategy.score(b.context());

        // EIV = 2*CV(2) + VOCT(3) + FV(8) = 15
        // EIC = 2*RT(3) + ST(6) + NT(4) = 16
        // EIG = 15 + 16 = 31
        // AE  = 2*RT(3) + CV(2) + VOCT(3) = 11
        assertThat(outcome.totalDirectScore()).isEqualByComparingTo("31");
        assertThat(outcome.dimensions()).extracting(DimensionScore::dimensionId)
                .containsExactly(1L, 2L, 3L, 4L, 5L, 6L, 7L, 8L, 9L, 10L, 11L, 12L, 13L, 14L, 15L, 16L, 17L, 18L);
        assertThat(outcome.dimensions()).allSatisfy(d -> assertThat(d.transformedScore()).isNull());

        Map<Long, BigDecimal> scores = byDimension(outcome);
        assertThat(scores.get(1L)).isEqualByComparingTo("1");   // VOC1
        assertThat(scores.get(2L)).isEqualByComparingTo("2");   // VOC2
        assertThat(scores.get(3L)).isEqualByComparingTo("3");   // VOCT
        assertThat(scores.get(4L)).isEqualByComparingTo("2");   // CV
        assertThat(scores.get(5L)).isEqualByComparingTo("8");   // FV
        assertThat(scores.get(6L)).isEqualByComparingTo("1");   // R1
        assertThat(scores.get(7L)).isEqualByComparingTo("2");   // R2
        assertThat(scores.get(8L)).isEqualByComparingTo("3");   // RT
        assertThat(scores.get(9L)).isEqualByComparingTo("3");   // S1
        assertThat(scores.get(10L)).isEqualByComparingTo("3");  // S2
        assertThat(scores.get(11L)).isEqualByComparingTo("6");  // ST
        assertThat(scores.get(12L)).isEqualByComparingTo("1");  // N1
        assertThat(scores.get(13L)).isEqualByComparingTo("3");  // N2
        assertThat(scores.get(14L)).isEqualByComparingTo("4");  // NT
        assertThat(scores.get(15L)).isEqualByComparingTo("15"); // EIV
        assertThat(scores.get(16L)).isEqualByComparingTo("16"); // EIC
        assertThat(scores.get(17L)).isEqualByComparingTo("31"); // EIG
        assertThat(scores.get(18L)).isEqualByComparingTo("11"); // AE
    }

    @Test
    void n1EsConjuntoEntreNsYNmYSeTopeaEnCeroCuandoEsNegativo() {
        ScoringContextBuilder b = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(9L, "NS")
                .subtest(10L, "NM")
                .subtest(11L, "NO")
                .rule(9L, 9L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"N1\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"ITEM\"}")
                .rule(10L, 10L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"N1\",\"modo\":\"ACIERTOS_MENOS_ERRORES\"}")
                .rule(11L, 11L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"N2\",\"modo\":\"ACIERTOS\"}")
                .dimension(12L, "N1", null, 1)
                .dimension(13L, "N2", null, 2)
                .dimension(14L, "NT", null, 3);
        for (int i = 1; i <= 4; i++) {
            addBinaryItem(b, 90L + i, 9L, "NS-0" + i);
            addBinaryItem(b, 100L + i, 10L, "NM-0" + i);
        }
        addBinaryItem(b, 111L, 11L, "NO-01");
        addBinaryItem(b, 112L, 11L, "NO-02");

        // Caso A: NS tiene 3 aciertos y 1 error (+2); NM tiene 1 acierto y 2 errores (-1).
        // Conjunto: A=4, E=3 => N1 = 1 (si fuera por subtest daria 2 + 0 = 2).
        b.answerOptions(91L, 901L, 911L)
                .answerOptions(92L, 902L, 921L)
                .answerOptions(93L, 903L, 931L)
                .answerOptions(94L, 904L, 942L)
                .answerOptions(101L, 1001L, 1011L)
                .answerOptions(102L, 1002L, 1022L)
                .answerOptions(103L, 1003L, 1032L)
                .answerOptions(111L, 1101L, 1111L);

        ScoringOutcome jointPositive = strategy.score(b.context());
        assertThat(byDimension(jointPositive).get(12L)).isEqualByComparingTo("1");
        assertThat(byDimension(jointPositive).get(13L)).isEqualByComparingTo("1");
        assertThat(byDimension(jointPositive).get(14L)).isEqualByComparingTo("2");

        // Caso B: NS tiene 2 aciertos y 1 error (+1); NM tiene 0 aciertos y 3 errores (-3) => A=2, E=4 => N1 = 0.
        ScoringContextBuilder bNeg = ScoringContextBuilder.forVersion(2L, Bfa1992ScoringStrategy.CODE)
                .subtest(9L, "NS")
                .subtest(10L, "NM")
                .subtest(11L, "NO")
                .rule(9L, 9L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"N1\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"ITEM\"}")
                .rule(10L, 10L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"N1\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"ITEM\"}")
                .rule(11L, 11L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"N2\",\"modo\":\"ACIERTOS\"}")
                .dimension(12L, "N1", null, 1)
                .dimension(13L, "N2", null, 2)
                .dimension(14L, "NT", null, 3);
        for (int i = 1; i <= 3; i++) {
            addBinaryItem(bNeg, 90L + i, 9L, "NS-0" + i);
            addBinaryItem(bNeg, 100L + i, 10L, "NM-0" + i);
        }
        addBinaryItem(bNeg, 111L, 11L, "NO-01");
        bNeg.answerOptions(91L, 901L, 911L)
                .answerOptions(92L, 902L, 921L)
                .answerOptions(93L, 903L, 932L)
                .answerOptions(101L, 1001L, 1012L)
                .answerOptions(102L, 1002L, 1022L)
                .answerOptions(103L, 1003L, 1032L)
                .answerOptions(111L, 1101L, 1111L);

        ScoringOutcome jointNegative = strategy.score(bNeg.context());
        assertThat(byDimension(jointNegative).get(12L)).isEqualByComparingTo("0");
        assertThat(byDimension(jointNegative).get(13L)).isEqualByComparingTo("1");
        assertThat(byDimension(jointNegative).get(14L)).isEqualByComparingTo("1");
    }

    @Test
    void desPorLetraCalculaExactaExtraParcialBlancoNegativoYS2ConTopeCero() {
        ScoringContextBuilder b = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(4L, "DES")
                .rule(4L, 4L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"S2\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"OPCION\"}")
                .dimension(10L, "S2", null, 1);
        for (int i = 1; i <= 5; i++) {
            long id = 400L + i;
            b.item(id, 4L, "DES-0" + i, TipoRespuesta.OPCION_MULTIPLE)
                    .option(id, id * 10 + 1, "A")
                    .option(id, id * 10 + 2, "B")
                    .option(id, id * 10 + 3, "C")
                    .option(id, id * 10 + 4, "D")
                    .option(id, id * 10 + 5, "E");
        }
        b.keyCodes(401L, "a, e", "1")            // expectedText normalizado
                .keyCodes(402L, "A,E", "1")
                .keyOptionSet(403L, "1", 4031L, 4035L) // precedencia optionSetIds
                .keyCodes(404L, "A,E", "1")
                .keyCodes(405L, "A,E", "1");

        // 401 exacta (A,E) => +2, correct=true
        // 402 extra (A,B,E) => 2-1=+1, correct=false
        // 403 parcial (A) => +1, correct=false
        // 404 en blanco => 0, correct=false
        // 405 negativo (B,C,D) => 0-3=-3, correct=false
        b.answerOptions(401L, 1L, 4011L, 4015L)
                .answerOptions(402L, 2L, 4021L, 4022L, 4025L)
                .answerOptions(403L, 3L, 4031L)
                .answerOptions(404L, 4L)
                .answerOptions(405L, 5L, 4052L, 4053L, 4054L);

        ScoringOutcome outcome = strategy.score(b.context());
        assertThat(outcome.items()).hasSize(5);

        ItemScore s1 = itemById(outcome, 401L);
        assertThat(s1.score()).isEqualByComparingTo("2");
        assertThat(s1.correct()).isTrue();
        assertThat(s1.ruleId()).isEqualTo(ScoringContextBuilder.DEFAULT_RULE_ID);

        ItemScore s2 = itemById(outcome, 402L);
        assertThat(s2.score()).isEqualByComparingTo("1");
        assertThat(s2.correct()).isFalse();

        ItemScore s3 = itemById(outcome, 403L);
        assertThat(s3.score()).isEqualByComparingTo("1");
        assertThat(s3.correct()).isFalse();

        ItemScore s4 = itemById(outcome, 404L);
        assertThat(s4.score()).isEqualByComparingTo("0");
        assertThat(s4.correct()).isFalse();

        ItemScore s5 = itemById(outcome, 405L);
        assertThat(s5.score()).isEqualByComparingTo("-3");
        assertThat(s5.correct()).isFalse();

        // Sum A = 2+2+1+0+0 = 5; Sum E = 0+1+0+0+3 = 4 => S2 = 1
        assertThat(byDimension(outcome).get(10L)).isEqualByComparingTo("1");

        // Si quitamos los aciertos y dejamos el negativo (-3) + extra (0) => S2 se topea en 0
        ScoringContextBuilder bZero = ScoringContextBuilder.forVersion(2L, Bfa1992ScoringStrategy.CODE)
                .subtest(4L, "DES")
                .rule(4L, 4L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"S2\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"OPCION\"}")
                .dimension(10L, "S2", null, 1)
                .item(405L, 4L, "DES-05", TipoRespuesta.OPCION_MULTIPLE)
                .option(405L, 4051L, "A").option(405L, 4052L, "B").option(405L, 4053L, "C")
                .keyCodes(405L, "A", "1")
                .answerOptions(405L, 5L, 4052L, 4053L);

        ScoringOutcome zeroCapped = strategy.score(bZero.context());
        assertThat(itemById(zeroCapped, 405L).score()).isEqualByComparingTo("-2");
        assertThat(byDimension(zeroCapped).get(10L)).isEqualByComparingTo("0");
    }

    @Test
    void enBlancoNoCuentaComoErrorEItemSinFilaDeRespuestaNoSeCalifica() {
        ScoringContextBuilder b = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(9L, "NS")
                .rule(9L, 9L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"N1\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"ITEM\"}")
                .dimension(12L, "N1", null, 1);
        addBinaryItem(b, 91L, 9L, "NS-01"); // acierto
        addBinaryItem(b, 92L, 9L, "NS-02"); // acierto
        addBinaryItem(b, 93L, 9L, "NS-03"); // fila en blanco -> score 0, NO error
        addBinaryItem(b, 94L, 9L, "NS-04"); // sin fila (omitido) -> NO se califica
        addBinaryItem(b, 95L, 9L, "NS-05"); // error -> E += 1

        b.answerOptions(91L, 901L, 911L)
                .answerOptions(92L, 902L, 921L)
                .answerOptions(93L, 903L)
                .answerOptions(95L, 905L, 952L);

        ScoringOutcome outcome = strategy.score(b.context());

        assertThat(outcome.items()).extracting(ItemScore::itemId).containsExactly(91L, 92L, 93L, 95L);
        ItemScore blank = itemById(outcome, 93L);
        assertThat(blank.score()).isEqualByComparingTo("0");
        assertThat(blank.correct()).isFalse();
        assertThat(blank.ruleId()).isEqualTo(ScoringContextBuilder.DEFAULT_RULE_ID);
        // 2 aciertos - 1 error = 1 (el blanco no resta y el omitido no resta)
        assertThat(byDimension(outcome).get(12L)).isEqualByComparingTo("1");
    }

    @Test
    void fvPendienteYResueltoConNotaOrientativaYConteoPreservandoEnye() {
        ScoringContextBuilder b = fullMiniatureBattery();
        // Respuestas minimas en los demas subtests: CV=2, VOC1=1, VOC2=0 => VOCT=1; R1=1, R2=0 => RT=1
        // El resto con una fila en blanco para marcarlos como administrados (puntaje 0).
        b.answerOptions(101L, 1001L, 1011L)
                .answerOptions(201L, 2001L)
                .answerOptions(301L, 3001L)
                .answerOptions(401L, 4001L)
                .answerOptions(501L, 5001L)
                .answerOptions(601L, 6001L, 6011L)
                .answerOptions(701L, 7001L)
                .answerOptions(801L, 8001L, 8011L)
                .answerOptions(802L, 8002L, 8021L)
                .answerOptions(901L, 9001L)
                .answerOptions(1001L, 10001L)
                .answerOptions(1101L, 11001L)
                .answerOptions(1201L, 12001L)
                // FV con texto: palabras repetidas, tildes, diéresis, mayúsculas, saltos de línea, comas, punto y coma, puntos
                .answerText(1301L, 13001L, "Perro, perro; PÁJARO.\nPingüino\npato, árbol, Pedro");

        ScoringOutcome pending = strategy.score(b.context());
        ItemScore pendingFv = itemById(pending, 1301L);
        assertThat(pendingFv.pendingManualReview()).isTrue();
        assertThat(pendingFv.correct()).isFalse();
        assertThat(pendingFv.score()).isEqualByComparingTo("0");
        assertThat(pendingFv.note()).isEqualTo(
                "Conteo automático orientativo: 5 palabras distintas que empiezan por «P». El revisor debe descontar nombres propios y extranjerismos.");

        Map<Long, BigDecimal> pendingScores = byDimension(pending);
        assertThat(pendingScores.get(5L)).isEqualByComparingTo("0");   // FV = 0
        // EIV = 2*CV(2) + VOCT(1) + FV(0) = 5
        assertThat(pendingScores.get(15L)).isEqualByComparingTo("5");
        // EIC = 2*RT(1) + ST(0) + NT(0) = 2
        assertThat(pendingScores.get(16L)).isEqualByComparingTo("2");
        // EIG = 5 + 2 = 7
        assertThat(pendingScores.get(17L)).isEqualByComparingTo("7");
        assertThat(pending.totalDirectScore()).isEqualByComparingTo("7");

        // Ahora resuelta con puntaje asignado = 11
        b.review(1301L, EstadoRevisionManual.REVISADO, "11");
        ScoringOutcome resolved = strategy.score(b.context());
        ItemScore resolvedFv = itemById(resolved, 1301L);
        assertThat(resolvedFv.pendingManualReview()).isFalse();
        assertThat(resolvedFv.correct()).isTrue();
        assertThat(resolvedFv.score()).isEqualByComparingTo("11");
        assertThat(resolvedFv.note()).contains("5 palabras distintas que empiezan por «P»");

        Map<Long, BigDecimal> resolvedScores = byDimension(resolved);
        assertThat(resolvedScores.get(5L)).isEqualByComparingTo("11");  // FV = 11
        assertThat(resolvedScores.get(15L)).isEqualByComparingTo("16"); // EIV = 4 + 1 + 11
        assertThat(resolvedScores.get(17L)).isEqualByComparingTo("18"); // EIG = 16 + 2
        assertThat(resolved.totalDirectScore()).isEqualByComparingTo("18");

        // Verificacion de preservacion de ñ en conteo orientativo
        ScoringContextBuilder bEnye = ScoringContextBuilder.forVersion(2L, Bfa1992ScoringStrategy.CODE)
                .subtest(13L, "FV")
                .rule(13L, 13L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"FV\",\"modo\":\"REVISION_MANUAL\",\"letra\":\"ñ\"}")
                .dimension(5L, "FV", null, 1)
                .item(1301L, 13L, "FV-01", TipoRespuesta.TEXTO_ABIERTO)
                .keyManual(1301L, "1")
                .answerText(1301L, 13001L, "Ñandú, ñu; niño. ÑANDÚ");

        ItemScore enyeScore = itemById(strategy.score(bEnye.context()), 1301L);
        assertThat(enyeScore.note()).isEqualTo(
                "Conteo automático orientativo: 2 palabras distintas que empiezan por «Ñ». El revisor debe descontar nombres propios y extranjerismos.");
    }

    @Test
    void aplicacionParcialSinFvNoEmiteFvEivNiEigPeroSiAe() {
        ScoringContextBuilder b = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(1L, "VOC1").subtest(2L, "VOC2").subtest(6L, "R1").subtest(7L, "R2").subtest(8L, "CV")
                .inactiveSubtest(13L, "FV")
                .rule(1L, 1L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"VOC1\",\"modo\":\"ACIERTOS\"}")
                .rule(2L, 2L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"VOC2\",\"modo\":\"ACIERTOS\"}")
                .rule(6L, 6L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"R1\",\"modo\":\"ACIERTOS\"}")
                .rule(7L, 7L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"R2\",\"modo\":\"ACIERTOS\"}")
                .rule(8L, 8L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"CV\",\"modo\":\"ACIERTOS\"}")
                .rule(13L, 13L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"FV\",\"modo\":\"REVISION_MANUAL\",\"letra\":\"P\"}")
                .dimension(1L, "VOC1", null, 1).dimension(2L, "VOC2", null, 2).dimension(3L, "VOCT", null, 3)
                .dimension(4L, "CV", null, 4).dimension(5L, "FV", null, 5)
                .dimension(6L, "R1", null, 6).dimension(7L, "R2", null, 7).dimension(8L, "RT", null, 8)
                .dimension(15L, "EIV", null, 15).dimension(17L, "EIG", null, 17).dimension(18L, "AE", null, 18);

        addSingleChoiceItem(b, 101L, 1L, "VOC1-01");
        addSingleChoiceItem(b, 201L, 2L, "VOC2-01");
        addSingleChoiceItem(b, 601L, 6L, "R1-01");
        addSingleChoiceItem(b, 701L, 7L, "R2-01");
        addSingleChoiceItem(b, 801L, 8L, "CV-01");

        b.answerOptions(101L, 1L, 1011L) // VOC1 = 1
                .answerOptions(201L, 2L, 2011L) // VOC2 = 1 => VOCT = 2
                .answerOptions(601L, 3L, 6011L) // R1 = 1
                .answerOptions(701L, 4L, 7011L) // R2 = 1 => RT = 2
                .answerOptions(801L, 5L, 8012L); // CV = 0

        assertThat(strategy.validateConfiguration(b.configuration())).isEmpty();

        ScoringOutcome outcome = strategy.score(b.context());
        // No se emiten FV(5), EIV(15) ni EIG(17); si VOC1, VOC2, VOCT, CV, R1, R2, RT, AE
        assertThat(outcome.dimensions()).extracting(DimensionScore::dimensionId)
                .containsExactly(1L, 2L, 3L, 4L, 6L, 7L, 8L, 18L);

        Map<Long, BigDecimal> scores = byDimension(outcome);
        assertThat(scores.get(3L)).isEqualByComparingTo("2");  // VOCT
        assertThat(scores.get(4L)).isEqualByComparingTo("0");  // CV aunque valga 0
        assertThat(scores.get(8L)).isEqualByComparingTo("2");  // RT
        assertThat(scores.get(18L)).isEqualByComparingTo("6"); // AE = 2*2 + 0 + 2 = 6
        // Sin EIG, totalDirectScore = suma de factores base disponibles = 1 + 1 + 0 + 1 + 1 = 4
        assertThat(outcome.totalDirectScore()).isEqualByComparingTo("4");
    }

    @Test
    void validateConfigurationDetectaTodosLosProblemasDelContrato() {
        // 1) Heredados de ClaveSimple (sin items activos, clave faltante/incoherente)
        ScoringContextBuilder sinItems = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE);
        assertThat(strategy.validateConfiguration(sinItems.configuration()))
                .contains("La version no tiene items activos para calificar");

        // 2) Subtest activo sin regla de subtest (solo regla de item o version) + subtest inactivo sin regla (no falla)
        ScoringContextBuilder sinRegla = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(1L, "VOC1")
                .inactiveSubtest(99L, "INACT")
                .rule(2L, 1L, 10L, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"VOC1\",\"modo\":\"ACIERTOS\"}")
                .dimension(1L, "VOC1", null, 1);
        addSingleChoiceItem(sinRegla, 10L, 1L, "VOC1-01");
        assertThat(strategy.validateConfiguration(sinRegla.configuration()))
                .anySatisfy(msg -> assertThat(msg).contains("Subtest VOC1").contains("regla"))
                .noneSatisfy(msg -> assertThat(msg).contains("INACT"));

        // 3) Falta factor o modo validos; unidad invalida; letra no es una sola letra; letra en modo no manual
        ScoringContextBuilder paramsInvalidos = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(1L, "S_FACT")
                .subtest(2L, "S_MODO")
                .subtest(3L, "S_UNID")
                .subtest(4L, "S_LETR")
                .subtest(5L, "S_LMOD")
                .rule(10L, 1L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"modo\":\"ACIERTOS\"}")
                .rule(20L, 2L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"F2\",\"modo\":\"OTRO\"}")
                .rule(30L, 3L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"F3\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"LETRA\"}")
                .rule(40L, 4L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"F4\",\"modo\":\"REVISION_MANUAL\",\"letra\":\"AB\"}")
                .rule(50L, 5L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"F5\",\"modo\":\"ACIERTOS\",\"unidad\":\"ITEM\",\"letra\":\"P\"}")
                .dimension(2L, "F2", null, 1).dimension(3L, "F3", null, 2)
                .dimension(4L, "F4", null, 3).dimension(5L, "F5", null, 4);
        addSingleChoiceItem(paramsInvalidos, 101L, 1L, "I-1");
        addSingleChoiceItem(paramsInvalidos, 201L, 2L, "I-2");
        addSingleChoiceItem(paramsInvalidos, 301L, 3L, "I-3");
        paramsInvalidos.item(401L, 4L, "I-4", TipoRespuesta.TEXTO_ABIERTO).keyManual(401L, "1");
        addSingleChoiceItem(paramsInvalidos, 501L, 5L, "I-5");

        List<String> problems = strategy.validateConfiguration(paramsInvalidos.configuration());
        assertThat(problems)
                .anySatisfy(m -> assertThat(m).contains("S_FACT").contains("factor"))
                .anySatisfy(m -> assertThat(m).contains("S_MODO").contains("modo"))
                .anySatisfy(m -> assertThat(m).contains("S_UNID").contains("unidad"))
                .anySatisfy(m -> assertThat(m).contains("S_LETR").contains("letra"))
                .anySatisfy(m -> assertThat(m).contains("S_LMOD").contains("unidad"))
                .anySatisfy(m -> assertThat(m).contains("S_LMOD").contains("letra"));

        // 4) OPCION en subtest con items que no son OPCION_MULTIPLE
        ScoringContextBuilder opcionNoMultiple = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(4L, "DES")
                .rule(40L, 4L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"S2\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"OPCION\"}")
                .dimension(10L, "S2", null, 1);
        addSingleChoiceItem(opcionNoMultiple, 401L, 4L, "DES-01");
        assertThat(strategy.validateConfiguration(opcionNoMultiple.configuration()))
                .singleElement().asString().contains("DES").contains("OPCION_MULTIPLE");

        // 5) Factor sin escala con ese codigo (comparacion exacta)
        ScoringContextBuilder sinEscala = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(1L, "VOC1")
                .rule(10L, 1L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"voc1\",\"modo\":\"ACIERTOS\"}")
                .dimension(1L, "VOC1", null, 1);
        addSingleChoiceItem(sinEscala, 101L, 1L, "VOC1-01");
        assertThat(strategy.validateConfiguration(sinEscala.configuration()))
                .singleElement().asString().contains("VOC1").contains("voc1");

        // 6) Mismo factor con modos/unidades distintos
        ScoringContextBuilder distintoModo = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(9L, "NS").subtest(10L, "NM")
                .rule(90L, 9L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"N1\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"ITEM\"}")
                .rule(100L, 10L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"N1\",\"modo\":\"ACIERTOS\"}")
                .dimension(12L, "N1", null, 1);
        addBinaryItem(distintoModo, 901L, 9L, "NS-01");
        addBinaryItem(distintoModo, 1001L, 10L, "NM-01");
        assertThat(strategy.validateConfiguration(distintoModo.configuration()))
                .singleElement().asString().contains("NS").contains("NM").contains("N1");

        // 7) REVISION_MANUAL con item sin requiresManualReview en su clave
        ScoringContextBuilder manualSinClaveManual = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(13L, "FV")
                .rule(130L, 13L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"FV\",\"modo\":\"REVISION_MANUAL\"}")
                .dimension(5L, "FV", null, 1)
                .item(1301L, 13L, "FV-01", TipoRespuesta.TEXTO_ABIERTO)
                .keyText(1301L, "agua", "1");
        assertThat(strategy.validateConfiguration(manualSinClaveManual.configuration()))
                .singleElement().asString().contains("FV").contains("FV-01").contains("revision manual");

        // 8) Codigo de escala compuesto usado como factor de un subtest
        for (String composite : List.of("VOCT", "RT", "ST", "NT", "EIV", "EIC", "EIG", "AE")) {
            ScoringContextBuilder compBuilder = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                    .subtest(1L, "SUB_" + composite)
                    .rule(10L, 1L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                            "{\"factor\":\"" + composite + "\",\"modo\":\"ACIERTOS\"}")
                    .dimension(1L, composite, null, 1);
            addSingleChoiceItem(compBuilder, 101L, 1L, "I-01");
            assertThat(strategy.validateConfiguration(compBuilder.configuration()))
                    .singleElement().asString().contains("SUB_" + composite).contains(composite);
        }

        // 9) Regla de subtest de menor prioridad prevalece (invalida vs valida)
        ScoringContextBuilder prioridad = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(1L, "VOC1")
                .rule(10L, 1L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"VOC1\",\"modo\":\"ACIERTOS\"}")
                .rule(11L, 1L, null, TipoReglaCalificacion.CLAVE_ITEM, 5, "{\"factor\":\"EIG\",\"modo\":\"OTRO\"}")
                .dimension(1L, "VOC1", null, 1);
        addSingleChoiceItem(prioridad, 101L, 1L, "VOC1-01");
        assertThat(strategy.validateConfiguration(prioridad.configuration())).isEmpty();
    }

    @Test
    void desOpcionSoportaFallbackCorrectOptionIdYRevisionManualYSinLetraNoHayNota() {
        ScoringContextBuilder b = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(4L, "DES")
                .subtest(13L, "FV")
                .rule(40L, 4L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"S2\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"OPCION\"}")
                .rule(130L, 13L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"FV\",\"modo\":\"REVISION_MANUAL\"}")
                .dimension(5L, "FV", null, 2)
                .dimension(10L, "S2", null, 1)
                .item(401L, 4L, "DES-01", TipoRespuesta.OPCION_MULTIPLE)
                .option(401L, 4011L, "A").option(401L, 4012L, "B")
                .keyForOption(401L, 4011L, "1")
                .item(402L, 4L, "DES-02", TipoRespuesta.OPCION_MULTIPLE)
                .option(402L, 4021L, "A").option(402L, 4022L, "B")
                .keyCodes(402L, "A", "1")
                .item(1301L, 13L, "FV-01", TipoRespuesta.TEXTO_ABIERTO)
                .keyManual(1301L, "1")
                .answerOptions(401L, 1L, 4011L, 4012L) // 1 acierto - 1 error = 0, correct=false
                .answerOptions(402L, 2L, 4021L).flagForManualReview(402L)
                .review(402L, EstadoRevisionManual.REVISADO, "2.50")
                .answerText(1301L, 3L, "casa");

        ScoringOutcome outcome = strategy.score(b.context());
        // Orden respetado segun DimensionInfo.order: S2(1), FV(2)
        assertThat(outcome.dimensions()).extracting(DimensionScore::dimensionId).containsExactly(10L, 5L);
        assertThat(byDimension(outcome).get(10L)).isEqualByComparingTo("2.50");
        assertThat(itemById(outcome, 401L).score()).isEqualByComparingTo("0");
        assertThat(itemById(outcome, 401L).correct()).isFalse();
        assertThat(itemById(outcome, 1301L).note()).isNull();
    }

    @Test
    void practicaSinClaveValidaSinProblemasYNoProduceItemScoreNiDimensiones() {
        ScoringContextBuilder soloPractica = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(99L, "PRAC")
                .rule(99L, 99L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"modo\":\"PRACTICA\"}")
                .item(9901L, 99L, "PRAC-01", TipoRespuesta.OPCION_UNICA)
                .option(9901L, 99011L, "A").option(9901L, 99012L, "B")
                .answerOptions(9901L, 1L, 99011L);

        assertThat(strategy.validateConfiguration(soloPractica.configuration())).isEmpty();
        ScoringOutcome soloOutcome = strategy.score(soloPractica.context());
        assertThat(soloOutcome.items()).isEmpty();
        assertThat(soloOutcome.dimensions()).isEmpty();
        assertThat(soloOutcome.totalDirectScore()).isEqualByComparingTo("0");

        // Incluso si un item de practica tiene clave y respuesta, no genera ItemScore ni aporta a dimensiones
        ScoringContextBuilder conScored = ScoringContextBuilder.forVersion(2L, Bfa1992ScoringStrategy.CODE)
                .subtest(99L, "PRAC")
                .subtest(1L, "VOC1")
                .rule(99L, 99L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"modo\":\"PRACTICA\"}")
                .rule(10L, 1L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"VOC1\",\"modo\":\"ACIERTOS\"}")
                .dimension(1L, "VOC1", null, 1)
                .item(9901L, 99L, "PRAC-01", TipoRespuesta.OPCION_UNICA)
                .option(9901L, 99011L, "A").option(9901L, 99012L, "B")
                .item(9902L, 99L, "PRAC-02", TipoRespuesta.OPCION_UNICA)
                .option(9902L, 99021L, "A").option(9902L, 99022L, "B")
                .keyForOption(9902L, 99021L, "1")
                .answerOptions(9901L, 1L, 99011L)
                .answerOptions(9902L, 2L, 99021L);
        addSingleChoiceItem(conScored, 101L, 1L, "VOC1-01");
        conScored.answerOptions(101L, 3L, 1011L);

        assertThat(strategy.validateConfiguration(conScored.configuration())).isEmpty();
        ScoringOutcome outcome = strategy.score(conScored.context());
        assertThat(outcome.items()).extracting(ItemScore::itemId).containsExactly(101L);
        assertThat(outcome.dimensions()).extracting(DimensionScore::dimensionId).containsExactly(1L);
        assertThat(byDimension(outcome).get(1L)).isEqualByComparingTo("1");
        assertThat(outcome.totalDirectScore()).isEqualByComparingTo("1");
    }

    @Test
    void practicaConFactorUnidadOLetraProduceProblemaDeValidacion() {
        ScoringContextBuilder conFactor = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(99L, "PRAC_FACT")
                .rule(99L, 99L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"modo\":\"PRACTICA\",\"factor\":\"VOC1\"}")
                .dimension(1L, "VOC1", null, 1)
                .item(9901L, 99L, "PRAC-01", TipoRespuesta.OPCION_UNICA)
                .option(9901L, 99011L, "A").option(9901L, 99012L, "B");

        assertThat(strategy.validateConfiguration(conFactor.configuration()))
                .singleElement().asString().contains("PRAC_FACT").contains("factor");

        ScoringContextBuilder conUnidadYLetra = ScoringContextBuilder.forVersion(2L, Bfa1992ScoringStrategy.CODE)
                .subtest(98L, "PRAC_UL")
                .rule(98L, 98L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"modo\":\"PRACTICA\",\"unidad\":\"ITEM\",\"letra\":\"P\"}")
                .item(9801L, 98L, "PRAC-02", TipoRespuesta.OPCION_UNICA)
                .option(9801L, 98011L, "A");

        assertThat(strategy.validateConfiguration(conUnidadYLetra.configuration()))
                .anySatisfy(m -> assertThat(m).contains("PRAC_UL").contains("unidad"))
                .anySatisfy(m -> assertThat(m).contains("PRAC_UL").contains("letra"));
    }

    @Test
    void sesionParcialEnVersionCompletaSoloEmiteFactoresConTodosSusSubtestsRespondidos() {
        // Sin LC: solo FI, DES y FV tienen filas -> solo S2 y FV (S1 falta porque LC no tiene filas)
        ScoringContextBuilder sinLc = fullMiniatureBattery()
                .answerOptions(301L, 3001L, 3011L) // FI: 1 acierto
                .answerOptions(401L, 4001L, 4011L, 4015L) // DES: +2 => S2 = 2
                .answerText(1301L, 13001L, "perro, pato")
                .review(1301L, EstadoRevisionManual.REVISADO, "4"); // FV = 4

        ScoringOutcome outcomeSinLc = strategy.score(sinLc.context());
        assertThat(outcomeSinLc.dimensions()).extracting(DimensionScore::dimensionId)
                .containsExactly(5L, 10L); // FV(5), S2(10)
        assertThat(byDimension(outcomeSinLc).get(5L)).isEqualByComparingTo("4");
        assertThat(byDimension(outcomeSinLc).get(10L)).isEqualByComparingTo("2");
        assertThat(outcomeSinLc.totalDirectScore()).isEqualByComparingTo("6"); // FV(4) + S2(2)

        // Con una fila en blanco en LC: ahora FI y LC tienen filas => S1=1 y compuesto ST=3 tambien se emiten
        sinLc.answerOptions(501L, 5001L);
        ScoringOutcome outcomeConLc = strategy.score(sinLc.context());
        assertThat(outcomeConLc.dimensions()).extracting(DimensionScore::dimensionId)
                .containsExactly(5L, 9L, 10L, 11L); // FV(5), S1(9), S2(10), ST(11)
        Map<Long, BigDecimal> scores = byDimension(outcomeConLc);
        assertThat(scores.get(5L)).isEqualByComparingTo("4");
        assertThat(scores.get(9L)).isEqualByComparingTo("1");
        assertThat(scores.get(10L)).isEqualByComparingTo("2");
        assertThat(scores.get(11L)).isEqualByComparingTo("3");
        assertThat(outcomeConLc.totalDirectScore()).isEqualByComparingTo("7"); // FV(4) + S1(1) + S2(2)
    }

    // ---- helpers ----

    private static ScoringContextBuilder fullMiniatureBattery() {
        ScoringContextBuilder b = ScoringContextBuilder.forVersion(1L, Bfa1992ScoringStrategy.CODE)
                .subtest(1L, "VOC1").subtest(2L, "VOC2").subtest(3L, "FI").subtest(4L, "DES")
                .subtest(5L, "LC").subtest(6L, "R1").subtest(7L, "R2").subtest(8L, "CV")
                .subtest(9L, "NS").subtest(10L, "NM").subtest(11L, "NO").subtest(12L, "NP")
                .subtest(13L, "FV")
                .rule(10L, 1L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"VOC1\",\"modo\":\"ACIERTOS\"}")
                .rule(20L, 2L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"VOC2\",\"modo\":\"ACIERTOS\"}")
                .rule(30L, 3L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"S1\",\"modo\":\"ACIERTOS\"}")
                .rule(40L, 4L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"S2\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"OPCION\"}")
                .rule(50L, 5L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"S1\",\"modo\":\"ACIERTOS\"}")
                .rule(60L, 6L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"R1\",\"modo\":\"ACIERTOS\"}")
                .rule(70L, 7L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"R2\",\"modo\":\"ACIERTOS\"}")
                .rule(80L, 8L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"CV\",\"modo\":\"ACIERTOS\"}")
                .rule(90L, 9L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"N1\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"ITEM\"}")
                .rule(100L, 10L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"N1\",\"modo\":\"ACIERTOS_MENOS_ERRORES\",\"unidad\":\"ITEM\"}")
                .rule(110L, 11L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"N2\",\"modo\":\"ACIERTOS\"}")
                .rule(120L, 12L, null, TipoReglaCalificacion.CLAVE_ITEM, 1, "{\"factor\":\"N2\",\"modo\":\"ACIERTOS\"}")
                .rule(130L, 13L, null, TipoReglaCalificacion.CLAVE_ITEM, 1,
                        "{\"factor\":\"FV\",\"modo\":\"REVISION_MANUAL\",\"letra\":\"P\"}")
                .dimension(1L, "VOC1", null, 1).dimension(2L, "VOC2", null, 2).dimension(3L, "VOCT", null, 3)
                .dimension(4L, "CV", null, 4).dimension(5L, "FV", null, 5).dimension(6L, "R1", null, 6)
                .dimension(7L, "R2", null, 7).dimension(8L, "RT", null, 8).dimension(9L, "S1", null, 9)
                .dimension(10L, "S2", null, 10).dimension(11L, "ST", null, 11).dimension(12L, "N1", null, 12)
                .dimension(13L, "N2", null, 13).dimension(14L, "NT", null, 14).dimension(15L, "EIV", null, 15)
                .dimension(16L, "EIC", null, 16).dimension(17L, "EIG", null, 17).dimension(18L, "AE", null, 18);

        addSingleChoiceItem(b, 101L, 1L, "VOC1-01");
        addSingleChoiceItem(b, 102L, 1L, "VOC1-02");
        addSingleChoiceItem(b, 201L, 2L, "VOC2-01");
        addSingleChoiceItem(b, 202L, 2L, "VOC2-02");
        addSingleChoiceItem(b, 301L, 3L, "FI-01");
        addSingleChoiceItem(b, 302L, 3L, "FI-02");
        addMultipleChoiceItem(b, 401L, 4L, "DES-01", "A,E");
        addMultipleChoiceItem(b, 402L, 4L, "DES-02", "B,C");
        addSingleChoiceItem(b, 501L, 5L, "LC-01");
        addSingleChoiceItem(b, 502L, 5L, "LC-02");
        addSingleChoiceItem(b, 601L, 6L, "R1-01");
        addSingleChoiceItem(b, 602L, 6L, "R1-02");
        addSingleChoiceItem(b, 701L, 7L, "R2-01");
        addSingleChoiceItem(b, 702L, 7L, "R2-02");
        addSingleChoiceItem(b, 801L, 8L, "CV-01");
        addSingleChoiceItem(b, 802L, 8L, "CV-02");
        addSingleChoiceItem(b, 803L, 8L, "CV-03");
        addBinaryItem(b, 901L, 9L, "NS-01");
        addBinaryItem(b, 902L, 9L, "NS-02");
        addBinaryItem(b, 903L, 9L, "NS-03");
        addBinaryItem(b, 1001L, 10L, "NM-01");
        addBinaryItem(b, 1002L, 10L, "NM-02");
        addBinaryItem(b, 1003L, 10L, "NM-03");
        addSingleChoiceItem(b, 1101L, 11L, "NO-01");
        addSingleChoiceItem(b, 1102L, 11L, "NO-02");
        addSingleChoiceItem(b, 1201L, 12L, "NP-01");
        addSingleChoiceItem(b, 1202L, 12L, "NP-02");
        b.item(1301L, 13L, "FV-01", TipoRespuesta.TEXTO_ABIERTO).keyManual(1301L, "1");
        return b;
    }

    private static void addSingleChoiceItem(ScoringContextBuilder b, long itemId, long subtestId, String code) {
        b.item(itemId, subtestId, code, TipoRespuesta.OPCION_UNICA)
                .option(itemId, itemId * 10 + 1, "A")
                .option(itemId, itemId * 10 + 2, "B")
                .option(itemId, itemId * 10 + 3, "C")
                .keyForOption(itemId, itemId * 10 + 1, "1");
    }

    private static void addBinaryItem(ScoringContextBuilder b, long itemId, long subtestId, String code) {
        b.item(itemId, subtestId, code, TipoRespuesta.VERDADERO_FALSO)
                .option(itemId, itemId * 10 + 1, "A")
                .option(itemId, itemId * 10 + 2, "B")
                .keyForOption(itemId, itemId * 10 + 1, "1");
    }

    private static void addMultipleChoiceItem(ScoringContextBuilder b, long itemId, long subtestId, String code,
            String expectedCodes) {
        b.item(itemId, subtestId, code, TipoRespuesta.OPCION_MULTIPLE)
                .option(itemId, itemId * 10 + 1, "A")
                .option(itemId, itemId * 10 + 2, "B")
                .option(itemId, itemId * 10 + 3, "C")
                .option(itemId, itemId * 10 + 4, "D")
                .option(itemId, itemId * 10 + 5, "E")
                .keyCodes(itemId, expectedCodes, "1");
    }

    private static Map<Long, BigDecimal> byDimension(ScoringOutcome outcome) {
        Map<Long, BigDecimal> scores = new LinkedHashMap<>();
        outcome.dimensions().forEach(d -> scores.put(d.dimensionId(), d.directScore()));
        return scores;
    }

    private static ItemScore itemById(ScoringOutcome outcome, long itemId) {
        return outcome.items().stream().filter(i -> i.itemId() == itemId).findFirst().orElseThrow();
    }
}
