package com.uam.psychoform.scoring.service.strategy;

import com.uam.psychoform.instrument.model.TipoEstrategiaCalificacion;
import com.uam.psychoform.instrument.model.TipoRespuesta;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/**
 * Estrategia MATRIZ_DIMENSIONAL: cada opcion seleccionada aporta {@code puntaje x peso} a las escalas que le asigna la
 * matriz opcion-escala ({@code opcion_puntaje_dimension}). No usa claves de respuesta ni hay aciertos: sirve para
 * inventarios de intereses, preferencias o personalidad (por ejemplo, la escala de intereses de Thurstone).
 *
 * <ul>
 * <li>Puntaje de cada respuesta: suma de {@code puntaje x peso} de sus opciones seleccionadas. Una opcion sin filas en
 * la matriz (por ejemplo "ninguna") aporta 0.</li>
 * <li>Escalas: se emiten todas las escalas que aparecen en la matriz, aunque queden en 0, para que el perfil este
 * completo.</li>
 * <li>Total: suma de los puntajes de las respuestas.</li>
 * </ul>
 */
@Component
public class MatrizDimensionalScoringStrategy implements ScoringStrategy {
    public static final String CODE = "MATRIZ_DIMENSIONAL";

    /** Mismos datos que la fila de catalogo que ya crea la migracion inicial. */
    private static final StrategyDescriptor DESCRIPTOR = new StrategyDescriptor(CODE, "Matriz dimensional",
            "Cada opcion seleccionada aporta puntaje a una o varias dimensiones de resultado.",
            TipoEstrategiaCalificacion.MATRIZ_DIMENSIONAL, false, true);

    private static final Set<TipoRespuesta> OPTION_TYPES = EnumSet.of(TipoRespuesta.OPCION_UNICA,
            TipoRespuesta.OPCION_MULTIPLE, TipoRespuesta.VERDADERO_FALSO);

    @Override
    public String code() {
        return CODE;
    }

    @Override
    public StrategyDescriptor descriptor() {
        return DESCRIPTOR;
    }

    /** No hay aciertos: cada respuesta solo aporta puntaje a las escalas. */
    @Override
    public boolean reportsCorrectness() {
        return false;
    }

    /** El puntaje sale solo de la matriz; una revision manual no lo cambiaria. */
    @Override
    public boolean supportsManualReview() {
        return false;
    }

    @Override
    public List<String> validateConfiguration(ScoringConfiguration configuration) {
        if (configuration.items().isEmpty()) {
            return List.of("La version no tiene items activos para calificar");
        }
        if (configuration.dimensions().isEmpty()) {
            return List.of("La version no tiene escalas de resultado activas");
        }
        if (configuration.matrix().isEmpty()) {
            return List.of("La version no tiene matriz opcion-escala: ninguna opcion aporta puntaje a una escala");
        }
        List<String> problems = new ArrayList<>();
        Map<Long, List<String>> notOptionBased = new LinkedHashMap<>();
        Map<Long, List<String>> withoutMatrix = new LinkedHashMap<>();
        for (ScoringConfiguration.ItemInfo item : configuration.items()) {
            if (item.answerType() != null && !OPTION_TYPES.contains(item.answerType())) {
                notOptionBased.computeIfAbsent(item.subtestId(), id -> new ArrayList<>()).add(item.code());
            } else if (!hasActiveOptionInMatrix(configuration, item)) {
                withoutMatrix.computeIfAbsent(item.subtestId(), id -> new ArrayList<>()).add(item.code());
            }
        }
        notOptionBased.forEach((subtestId, codes) -> problems.add("Subtest " + subtestLabel(configuration, subtestId)
                + ": " + itemsLabel(codes) + " no se responde" + (codes.size() == 1 ? "" : "n")
                + " con opciones y no se puede calificar con matriz"));
        withoutMatrix.forEach((subtestId, codes) -> problems.add("Subtest " + subtestLabel(configuration, subtestId)
                + ": " + itemsLabel(codes) + " no tiene" + (codes.size() == 1 ? "" : "n")
                + " ninguna opcion activa con puntaje en la matriz"));
        Set<Long> activeDimensions = activeDimensionIds(configuration);
        configuration.matrix().stream()
                .map(ScoringConfiguration.MatrixRow::dimensionId)
                .filter(id -> !activeDimensions.contains(id))
                .distinct()
                .sorted()
                .forEach(id -> problems.add("La matriz asigna puntaje a la escala " + id
                        + ", que no esta activa en la version"));
        return problems;
    }

    private static Set<Long> activeDimensionIds(ScoringConfiguration configuration) {
        return configuration.dimensions().stream()
                .map(ScoringConfiguration.DimensionInfo::id)
                .collect(Collectors.toSet());
    }

    @Override
    public ScoringOutcome score(ScoringContext context) {
        ScoringConfiguration configuration = context.configuration();
        DimensionAccumulator dimensions = new DimensionAccumulator(configuration);
        matrixDimensionsInOrder(configuration).forEach(id -> dimensions.add(id, BigDecimal.ZERO));
        Set<Long> activeDimensions = activeDimensionIds(configuration);

        BigDecimal total = BigDecimal.ZERO;
        List<ItemScore> items = new ArrayList<>();
        for (ScoringConfiguration.ItemInfo item : configuration.items()) {
            AnswerSnapshot answer = context.answer(item.id()).orElse(null);
            if (answer == null) {
                continue;
            }
            BigDecimal points = BigDecimal.ZERO;
            Long ruleId = null;
            for (Long optionId : answer.selectedOptionIds()) {
                for (ScoringConfiguration.MatrixRow row : configuration.matrixForOption(optionId)) {
                    if (!activeDimensions.contains(row.dimensionId())) {
                        continue;  // escala inactiva: validateConfiguration lo reporta antes de publicar
                    }
                    BigDecimal contribution = row.score().multiply(row.weight());
                    dimensions.add(row.dimensionId(), contribution);
                    points = points.add(contribution);
                    if (ruleId == null) {
                        ruleId = row.ruleId();
                    }
                }
            }
            Long optionId = answer.selectedOptionIds().size() == 1 ? answer.selectedOptionIds().getFirst() : null;
            items.add(new ItemScore(answer.answerId(), item.id(), ruleId, optionId, points, null, false, null, null));
            total = total.add(points);
        }
        return new ScoringOutcome(total, items, dimensions.build());
    }

    private static boolean hasActiveOptionInMatrix(ScoringConfiguration configuration,
            ScoringConfiguration.ItemInfo item) {
        return item.options().stream()
                .filter(ScoringConfiguration.OptionInfo::active)
                .anyMatch(option -> !configuration.matrixForOption(option.id()).isEmpty());
    }

    /** Escalas referenciadas por la matriz, en el orden de presentacion de la version. */
    private static List<Long> matrixDimensionsInOrder(ScoringConfiguration configuration) {
        Set<Long> inMatrix = configuration.matrix().stream()
                .map(ScoringConfiguration.MatrixRow::dimensionId)
                .collect(Collectors.toSet());
        return configuration.dimensions().stream()
                .filter(dimension -> inMatrix.contains(dimension.id()))
                .sorted(Comparator.comparingInt(ScoringConfiguration.DimensionInfo::order))
                .map(ScoringConfiguration.DimensionInfo::id)
                .toList();
    }

    private static String itemsLabel(List<String> codes) {
        return codes.size() == 1 ? "el item " + codes.getFirst() : "los items " + String.join(", ", codes);
    }

    private static String subtestLabel(ScoringConfiguration configuration, long subtestId) {
        return configuration.subtests().stream()
                .filter(subtest -> subtest.id() == subtestId)
                .map(ScoringConfiguration.SubtestInfo::code)
                .findFirst()
                .orElse(String.valueOf(subtestId));
    }
}
