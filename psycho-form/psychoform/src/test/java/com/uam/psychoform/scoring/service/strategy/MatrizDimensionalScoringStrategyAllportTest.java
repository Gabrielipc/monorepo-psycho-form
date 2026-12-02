
package com.uam.psychoform.scoring.service.strategy;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.uam.psychoform.instrument.model.TipoItem;
import com.uam.psychoform.instrument.model.TipoReglaCalificacion;
import com.uam.psychoform.instrument.model.TipoRespuesta;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class MatrizDimensionalScoringStrategyAllportTest {

    private final MatrizDimensionalScoringStrategy strategy = new MatrizDimensionalScoringStrategy();
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void calificaMatrizConRepartoEnDosDimensionesYAjustes() throws Exception {
        var subtest = new ScoringConfiguration.SubtestInfo(1L, "ALLPORT-P1", "Parte 1", 1, "MATRIZ_DIMENSIONAL", true);
        var opt2a1b = new ScoringConfiguration.OptionInfo(102L, "B", 2, null, true);
        var item1 = new ScoringConfiguration.ItemInfo(
                10L, 1L, "P1-01", TipoItem.SOLO_TEXTO, TipoRespuesta.OPCION_UNICA,
                BigDecimal.ONE, 1, true, List.of(opt2a1b));

        var dimTeo = new ScoringConfiguration.DimensionInfo(1L, "TEO", "Teorico", null, 1, BigDecimal.ZERO, new BigDecimal("240"));
        var dimEco = new ScoringConfiguration.DimensionInfo(2L, "ECO", "Economico", null, 2, BigDecimal.ZERO, new BigDecimal("240"));

        var params = mapper.readTree("""
                { "ajustes_dimension": { "TEO": 3, "ECO": -1 } }
                """);
        var rule = new ScoringConfiguration.RuleInfo(50L, null, null, TipoReglaCalificacion.OPCION_DIMENSION, 1, params);

        // Opcion B: 2 pts a Teorico, 1 pt a Economico
        var matrix = List.of(
                new ScoringConfiguration.MatrixRow(102L, 1L, 50L, new BigDecimal("2"), BigDecimal.ONE),
                new ScoringConfiguration.MatrixRow(102L, 2L, 50L, new BigDecimal("1"), BigDecimal.ONE));

        var config = new ScoringConfiguration(
                1L, "MATRIZ_DIMENSIONAL", List.of(subtest), List.of(item1),
                List.of(rule), Map.of(), matrix, List.of(dimTeo, dimEco));

        assertTrue(strategy.validateConfiguration(config).isEmpty());

        var answer = new AnswerSnapshot(900L, 10L, List.of(102L), List.of("B"), null, null, 15, false, null);

        var attempt = new AttemptSnapshot(
                1L, null, null, new NormativeProfile(null, null, null, null), Map.of(10L, answer));
        var outcome = strategy.score(new ScoringContext(config, attempt));

        // 1 solo ItemScore por respuesta, con puntaje 3 y correct = null
        assertEquals(1, outcome.items().size());
        assertEquals(0, new BigDecimal("3").compareTo(outcome.items().get(0).score()));
        assertNull(outcome.items().get(0).correct());

        // TEO: 2 + 3 = 5 ; ECO: 1 - 1 = 0
        Map<Long, BigDecimal> byDim = outcome.dimensions().stream()
                .collect(java.util.stream.Collectors.toMap(DimensionScore::dimensionId, DimensionScore::directScore));
        assertEquals(0, new BigDecimal("5").compareTo(byDim.get(1L)));
        assertEquals(0, new BigDecimal("0").compareTo(byDim.get(2L)));
    }
}