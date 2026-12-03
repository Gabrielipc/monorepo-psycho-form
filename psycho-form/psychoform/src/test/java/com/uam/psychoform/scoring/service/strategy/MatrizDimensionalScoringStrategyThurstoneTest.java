package com.uam.psychoform.scoring.service.strategy;

import static org.assertj.core.api.Assertions.assertThat;

import com.uam.psychoform.instrument.model.TipoEstrategiaCalificacion;
import com.uam.psychoform.instrument.model.TipoRespuesta;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * Pruebas puras (sin Spring, Mockito ni BD) de MATRIZ_DIMENSIONAL. Los pares replican la forma del inventario de
 * intereses de Thurstone: cada par tiene las opciones A (primera ocupacion), B (segunda), AMB (ambas) y NIN (ninguna);
 * cada circulo marcado suma 1 punto al area de la ocupacion.
 */
class MatrizDimensionalScoringStrategyThurstoneTest {
    private final MatrizDimensionalScoringStrategy strategy = new MatrizDimensionalScoringStrategy();

    // Escalas (areas)
    private static final long CF = 61L;
    private static final long CB = 62L;
    private static final long H = 63L;

    private static ScoringContextBuilder base() {
        return ScoringContextBuilder.forVersion(100L, MatrizDimensionalScoringStrategy.CODE)
                .subtest(5L, "INT")
                .dimension(CF, "CF", null, 1)
                .dimension(CB, "CB", null, 2)
                .dimension(H, "H", null, 3);
    }

    /**
     * Agrega un par como item 10*n con opciones 10*n+1..4 (A, B, AMB, NIN). Si ambas ocupaciones son de la misma
     * area, AMB suma 2 a esa area (dos circulos), como en la hoja de papel.
     */
    private static ScoringContextBuilder pair(ScoringContextBuilder b, int n, long area1, long area2) {
        long item = 10L * n;
        b.item(item, 5L, "P-" + n, TipoRespuesta.OPCION_UNICA)
                .option(item, item + 1, "A").option(item, item + 2, "B")
                .option(item, item + 3, "AMB").option(item, item + 4, "NIN")
                .matrix(item + 1, area1, "1", "1")
                .matrix(item + 2, area2, "1", "1");
        if (area1 == area2) {
            b.matrix(item + 3, area1, "2", "1");
        } else {
            b.matrix(item + 3, area1, "1", "1").matrix(item + 3, area2, "1", "1");
        }
        return b;
    }

    /** Opcion elegida en el par n: 1=A, 2=B, 3=AMB, 4=NIN. */
    private static ScoringContextBuilder answer(ScoringContextBuilder b, int n, int choice) {
        long item = 10L * n;
        return b.answerOptions(item, 1000L + n, item + choice);
    }

    private static Map<Long, BigDecimal> byDimension(ScoringOutcome outcome) {
        Map<Long, BigDecimal> scores = new LinkedHashMap<>();
        outcome.dimensions().forEach(d -> scores.put(d.dimensionId(), d.directScore()));
        return scores;
    }

    @Test
    void descriptorCoincideConElCatalogo() {
        assertThat(strategy.code()).isEqualTo("MATRIZ_DIMENSIONAL");
        assertThat(strategy.descriptor().code()).isEqualTo(strategy.code());
        assertThat(strategy.descriptor().type()).isEqualTo(TipoEstrategiaCalificacion.MATRIZ_DIMENSIONAL);
        assertThat(strategy.descriptor().requiresManualReview()).isFalse();
        assertThat(strategy.descriptor().allowsBaremo()).isTrue();
    }

    // ---- puntaje por opcion ----

    @Test
    void cadaOpcionSumaASuArea() {
        ScoringContextBuilder b = pair(base(), 1, CF, CB);

        ScoringOutcome primera = strategy.score(answer(b, 1, 1).context());
        assertThat(byDimension(primera)).containsEntry(CF, new BigDecimal("1")).containsEntry(CB, BigDecimal.ZERO);

        ScoringOutcome segunda = strategy.score(answer(b, 1, 2).context());
        assertThat(byDimension(segunda)).containsEntry(CF, BigDecimal.ZERO).containsEntry(CB, new BigDecimal("1"));

        ScoringOutcome ambas = strategy.score(answer(b, 1, 3).context());
        assertThat(byDimension(ambas)).containsEntry(CF, new BigDecimal("1")).containsEntry(CB, new BigDecimal("1"));
        assertThat(ambas.totalDirectScore()).isEqualByComparingTo("2");

        ScoringOutcome ninguna = strategy.score(answer(b, 1, 4).context());
        assertThat(ninguna.totalDirectScore()).isEqualByComparingTo("0");
        assertThat(ninguna.items()).singleElement().satisfies(item -> {
            assertThat(item.score()).isEqualByComparingTo("0");
            assertThat(item.ruleId()).isNull();
        });
    }

    @Test
    void parDeLaMismaAreaSumaDosConAmbas() {
        ScoringContextBuilder b = pair(base(), 1, CF, CF);

        assertThat(byDimension(strategy.score(answer(b, 1, 3).context()))).containsEntry(CF, new BigDecimal("2"));
        assertThat(byDimension(strategy.score(answer(b, 1, 1).context()))).containsEntry(CF, new BigDecimal("1"));
    }

    @Test
    void lasEscalasSinPuntosSeEmitenEnCeroYEnOrden() {
        ScoringOutcome outcome = strategy.score(answer(pair(base(), 1, CF, CB), 1, 1).context());

        // H no aparece en la matriz: no se emite. CF y CB si, en orden de presentacion.
        assertThat(outcome.dimensions()).extracting(DimensionScore::dimensionId).containsExactly(CF, CB);
        assertThat(outcome.dimensions()).allSatisfy(d -> assertThat(d.transformedScore()).isNull());
    }

    @Test
    void elPuntajeDeLaMatrizSeMultiplicaPorElPeso() {
        ScoringContextBuilder b = base().item(10L, 5L, "P-1", TipoRespuesta.OPCION_UNICA)
                .option(10L, 11L, "A").option(10L, 12L, "B")
                .matrix(11L, CF, "2", "0.5").matrix(11L, H, "3", "1");

        ScoringOutcome outcome = strategy.score(b.answerOptions(10L, 500L, 11L).context());

        assertThat(byDimension(outcome)).containsEntry(CF, new BigDecimal("1.0")).containsEntry(H, new BigDecimal("3"));
        assertThat(outcome.items()).singleElement().satisfies(item -> {
            assertThat(item.score()).isEqualByComparingTo("4");
            assertThat(item.optionId()).isEqualTo(11L);
            assertThat(item.ruleId()).isEqualTo(ScoringContextBuilder.DEFAULT_RULE_ID);
            assertThat(item.correct()).isNull();
            assertThat(item.pendingManualReview()).isFalse();
        });
    }

    @Test
    void opcionMultipleSumaTodasLasOpcionesMarcadas() {
        ScoringContextBuilder b = base().item(10L, 5L, "P-1", TipoRespuesta.OPCION_MULTIPLE)
                .option(10L, 11L, "A").option(10L, 12L, "B").option(10L, 13L, "C")
                .matrix(11L, CF, "1", "1").matrix(12L, CB, "1", "1").matrix(13L, CB, "1", "1");

        ScoringOutcome outcome = strategy.score(b.answerOptions(10L, 500L, 11L, 13L).context());

        assertThat(byDimension(outcome)).containsEntry(CF, new BigDecimal("1")).containsEntry(CB, new BigDecimal("1"));
        assertThat(outcome.items()).singleElement().satisfies(item -> {
            assertThat(item.score()).isEqualByComparingTo("2");
            assertThat(item.optionId()).isNull();
        });
    }

    // ---- omisiones y blancos ----

    @Test
    void itemOmitidoNoSeCalificaYEnBlancoValeCero() {
        ScoringContextBuilder b = pair(pair(base(), 1, CF, CB), 2, CB, H);
        b.answerOptions(10L, 1001L);   // fila de respuesta sin opciones (en blanco); el par 2 queda omitido

        ScoringOutcome outcome = strategy.score(b.context());

        assertThat(outcome.items()).singleElement().satisfies(item -> {
            assertThat(item.answerId()).isEqualTo(1001L);
            assertThat(item.score()).isEqualByComparingTo("0");
        });
        assertThat(outcome.totalDirectScore()).isEqualByComparingTo("0");
        assertThat(byDimension(outcome)).containsOnlyKeys(CF, CB, H)
                .allSatisfy((id, score) -> assertThat(score).isEqualByComparingTo("0"));
    }

    // ---- protocolos resueltos a mano ----

    /**
     * Seis pares que cubren las 3 areas, cada area aparece 4 veces (maximo posible por area: 4 + 1 extra por el par
     * diagonal con AMB). Matriz: P1 CF-CB, P2 CF-H, P3 CB-H, P4 CF-CF, P5 CB-CB, P6 H-H.
     */
    private static ScoringContextBuilder seisPares() {
        ScoringContextBuilder b = base();
        pair(b, 1, CF, CB);
        pair(b, 2, CF, H);
        pair(b, 3, CB, H);
        pair(b, 4, CF, CF);
        pair(b, 5, CB, CB);
        pair(b, 6, H, H);
        return b;
    }

    @Test
    void protocoloAltoEnCF() {
        // P1 A(CF) P2 A(CF) P3 NIN P4 AMB(CF+2) P5 NIN P6 B(H)  =>  CF 4, CB 0, H 1, total 5
        ScoringContextBuilder b = seisPares();
        answer(b, 1, 1); answer(b, 2, 1); answer(b, 3, 4); answer(b, 4, 3); answer(b, 5, 4); answer(b, 6, 2);

        ScoringOutcome outcome = strategy.score(b.context());

        assertThat(byDimension(outcome)).containsEntry(CF, new BigDecimal("4"))
                .containsEntry(CB, BigDecimal.ZERO).containsEntry(H, new BigDecimal("1"));
        assertThat(outcome.totalDirectScore()).isEqualByComparingTo("5");
        assertThat(outcome.items()).hasSize(6);
    }

    @Test
    void protocoloMedioRepartido() {
        // P1 AMB(CF+CB) P2 B(H) P3 A(CB) P4 A(CF) P5 B(CB) P6 NIN  =>  CF 2, CB 3, H 1, total 6
        ScoringContextBuilder b = seisPares();
        answer(b, 1, 3); answer(b, 2, 2); answer(b, 3, 1); answer(b, 4, 1); answer(b, 5, 2); answer(b, 6, 4);

        ScoringOutcome outcome = strategy.score(b.context());

        assertThat(byDimension(outcome)).containsEntry(CF, new BigDecimal("2"))
                .containsEntry(CB, new BigDecimal("3")).containsEntry(H, new BigDecimal("1"));
        assertThat(outcome.totalDirectScore()).isEqualByComparingTo("6");
    }

    @Test
    void protocoloBajoTodoNinguna() {
        // Todos NIN  =>  CF 0, CB 0, H 0, total 0; las 6 respuestas quedan calificadas en 0
        ScoringContextBuilder b = seisPares();
        for (int n = 1; n <= 6; n++) {
            answer(b, n, 4);
        }

        ScoringOutcome outcome = strategy.score(b.context());

        assertThat(outcome.totalDirectScore()).isEqualByComparingTo("0");
        assertThat(outcome.items()).hasSize(6).allSatisfy(item -> assertThat(item.score()).isEqualByComparingTo("0"));
        assertThat(byDimension(outcome)).containsOnlyKeys(CF, CB, H)
                .allSatisfy((id, score) -> assertThat(score).isEqualByComparingTo("0"));
    }

    @Test
    void protocoloMaximoTodoAmbas() {
        // Todos AMB: cada area suma 1 por cada par mixto y 2 por su par diagonal => CF 4, CB 4, H 4, total 12
        ScoringContextBuilder b = seisPares();
        for (int n = 1; n <= 6; n++) {
            answer(b, n, 3);
        }

        ScoringOutcome outcome = strategy.score(b.context());

        assertThat(byDimension(outcome)).allSatisfy((id, score) -> assertThat(score).isEqualByComparingTo("4"));
        assertThat(outcome.totalDirectScore()).isEqualByComparingTo("12");
    }

    // ---- validacion de configuracion ----

    @Test
    void configuracionCompletaEsValida() {
        assertThat(strategy.validateConfiguration(seisPares().configuration())).isEmpty();
    }

    @Test
    void sinItemsSinEscalasOSinMatrizNoSePublica() {
        assertThat(strategy.validateConfiguration(base().configuration()))
                .containsExactly("La version no tiene items activos para calificar");

        ScoringContextBuilder sinEscalas = ScoringContextBuilder.forVersion(100L, "MATRIZ_DIMENSIONAL")
                .subtest(5L, "INT").item(10L, 5L, "P-1", TipoRespuesta.OPCION_UNICA).option(10L, 11L, "A");
        assertThat(strategy.validateConfiguration(sinEscalas.configuration()))
                .containsExactly("La version no tiene escalas de resultado activas");

        ScoringContextBuilder sinMatriz = base().item(10L, 5L, "P-1", TipoRespuesta.OPCION_UNICA)
                .option(10L, 11L, "A");
        assertThat(strategy.validateConfiguration(sinMatriz.configuration())).singleElement()
                .asString().contains("no tiene matriz");
    }

    @Test
    void itemSinOpcionesEnLaMatrizSeReporta() {
        ScoringContextBuilder b = pair(base(), 1, CF, CB)
                .item(20L, 5L, "P-2", TipoRespuesta.OPCION_UNICA).option(20L, 21L, "A").option(20L, 22L, "B")
                .item(30L, 5L, "P-3", TipoRespuesta.OPCION_UNICA).option(30L, 31L, "A");

        assertThat(strategy.validateConfiguration(b.configuration())).containsExactly(
                "Subtest INT: los items P-2, P-3 no tienen ninguna opcion activa con puntaje en la matriz");
    }

    @Test
    void opcionInactivaEnLaMatrizNoCuenta() {
        ScoringContextBuilder b = base().item(10L, 5L, "P-1", TipoRespuesta.OPCION_UNICA)
                .option(10L, 11L, "A").inactiveOption(10L, 12L, "B")
                .matrix(12L, CF, "1", "1");

        assertThat(strategy.validateConfiguration(b.configuration())).containsExactly(
                "Subtest INT: el item P-1 no tiene ninguna opcion activa con puntaje en la matriz");
    }

    @Test
    void itemNumericoOTextoNoSeCalificaConMatriz() {
        ScoringContextBuilder b = pair(base(), 1, CF, CB)
                .item(20L, 5L, "N-1", TipoRespuesta.NUMERICA);

        assertThat(strategy.validateConfiguration(b.configuration())).containsExactly(
                "Subtest INT: el item N-1 no se responde con opciones y no se puede calificar con matriz");
    }

    @Test
    void escalaDeLaMatrizQueNoEstaActivaSeReportaYNoSeEmite() {
        ScoringContextBuilder b = base().item(10L, 5L, "P-1", TipoRespuesta.OPCION_UNICA)
                .option(10L, 11L, "A").matrix(11L, CF, "1", "1").matrix(11L, 99L, "1", "1");

        assertThat(strategy.validateConfiguration(b.configuration())).containsExactly(
                "La matriz asigna puntaje a la escala 99, que no esta activa en la version");

        ScoringOutcome outcome = strategy.score(b.answerOptions(10L, 500L, 11L).context());
        assertThat(outcome.dimensions()).extracting(DimensionScore::dimensionId).containsExactly(CF);
        assertThat(outcome.totalDirectScore()).isEqualByComparingTo("1");
    }
}