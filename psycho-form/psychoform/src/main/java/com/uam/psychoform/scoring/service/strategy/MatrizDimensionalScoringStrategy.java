package com.uam.psychoform.scoring.service.strategy;

import com.fasterxml.jackson.databind.JsonNode;
import com.uam.psychoform.instrument.model.TipoEstrategiaCalificacion;
import com.uam.psychoform.instrument.model.TipoRespuesta;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/**
 * Estrategia MATRIZ_DIMENSIONAL: cada opcion seleccionada aporta {@code puntaje x peso} a las escalas que le asigna la
 * matriz opcion-escala ({@code opcion_puntaje_dimension}). No usa claves de respuesta ni hay aciertos: sirve para
 * inventarios de intereses, preferencias o personalidad (por ejemplo, Thurstone o Allport).
 *
 * <p>Soporta parametros opcionales en {@code regla_calificacion.parametros}:
 * <ul>
 * <li>{@code ajustes_dimension}: mapa {@code {"CODIGO_ESCALA": delta}} con factores de correccion por escala.</li>
 * <li>{@code grupos_opciones_unicas}: valida que grupos de items (ej. Parte II de Allport) no repitan alternativas.</li>
 * </ul>
 */
@Component
public class MatrizDimensionalScoringStrategy implements ScoringStrategy {
    public static final String CODE = "MATRIZ_DIMENSIONAL";
    private static final String PARAM_AJUSTES_DIMENSION = "ajustes_dimension";
    private static final String PARAM_GRUPOS_OPCIONES_UNICAS = "grupos_opciones_unicas";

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
        validateUniqueOptionGroups(context);

        DimensionAccumulator dimensions = new DimensionAccumulator(configuration);
        List<Long> emittedDimensions = matrixDimensionsInOrder(configuration);
        emittedDimensions.forEach(id -> dimensions.add(id, BigDecimal.ZERO));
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
                        continue; // escala inactiva: validateConfiguration lo reporta antes de publicar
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

        total = total.add(applyDimensionAdjustments(configuration, dimensions, Set.copyOf(emittedDimensions)));
        return new ScoringOutcome(total, items, dimensions.build());
    }

    private static void validateUniqueOptionGroups(ScoringContext context) {
        ScoringConfiguration configuration = context.configuration();
        for (ScoringConfiguration.RuleInfo rule : configuration.rules()) {
            JsonNode params = rule.parameters();
            if (params == null || !params.has(PARAM_GRUPOS_OPCIONES_UNICAS)) {
                continue;
            }
            JsonNode groupConfig = params.get(PARAM_GRUPOS_OPCIONES_UNICAS);
            if (!groupConfig.isObject() || !groupConfig.hasNonNull("patron_grupo")) {
                continue;
            }
            String subtestCode = groupConfig.hasNonNull("subtest") ? groupConfig.get("subtest").asText() : null;
            Pattern pattern = Pattern.compile(groupConfig.get("patron_grupo").asText());
            int expectedSize = groupConfig.hasNonNull("tamanio_esperado")
                    ? groupConfig.get("tamanio_esperado").asInt()
                    : 0;

            Long targetSubtestId = subtestCode == null ? null
                    : configuration.subtests().stream()
                            .filter(s -> subtestCode.equalsIgnoreCase(s.code()))
                            .map(ScoringConfiguration.SubtestInfo::id)
                            .findFirst()
                            .orElse(null);

            Map<String, List<ScoringConfiguration.ItemInfo>> groups = new LinkedHashMap<>();
            for (ScoringConfiguration.ItemInfo item : configuration.items()) {
                if (targetSubtestId != null && item.subtestId() != targetSubtestId) {
                    continue;
                }
                Matcher matcher = pattern.matcher(item.code());
                if (matcher.matches() && matcher.groupCount() >= 1) {
                    groups.computeIfAbsent(matcher.group(1), k -> new ArrayList<>()).add(item);
                }
            }

            for (Map.Entry<String, List<ScoringConfiguration.ItemInfo>> entry : groups.entrySet()) {
                String groupKey = entry.getKey();
                Set<String> seenCodes = new LinkedHashSet<>();
                for (ScoringConfiguration.ItemInfo item : entry.getValue()) {
                    AnswerSnapshot answer = context.answer(item.id()).orElse(null);
                    if (answer == null || answer.isBlank()) {
                        continue;
                    }
                    for (String rawCode : answer.selectedOptionCodes()) {
                        String code = rawCode.trim().toUpperCase();
                        if (!seenCodes.add(code)) {
                            throw new IllegalStateException("Grupo " + groupKey
                                    + " invalido: la alternativa " + code + " esta repetida");
                        }
                    }
                }
                if (expectedSize > 0 && seenCodes.size() != expectedSize) {
                    throw new IllegalStateException("Grupo " + groupKey + " invalido: se requieren "
                            + expectedSize + " alternativas distintas y se recibieron " + seenCodes.size());
                }
            }
        }
    }

    private static BigDecimal applyDimensionAdjustments(ScoringConfiguration configuration,
            DimensionAccumulator dimensions, Set<Long> emittedDimensions) {
        Map<String, Long> dimensionIdByCode = configuration.dimensions().stream()
                .collect(Collectors.toMap(
                        dim -> dim.code().toUpperCase(),
                        ScoringConfiguration.DimensionInfo::id,
                        (first, second) -> first));

        BigDecimal totalAdjustment = BigDecimal.ZERO;
        for (ScoringConfiguration.RuleInfo rule : configuration.rules()) {
            JsonNode params = rule.parameters();
            if (params == null || !params.has(PARAM_AJUSTES_DIMENSION)) {
                continue;
            }
            JsonNode adjustments = params.get(PARAM_AJUSTES_DIMENSION);
            if (!adjustments.isObject()) {
                continue;
            }
            for (Map.Entry<String, JsonNode> entry : adjustments.properties()) {
                Long dimId = dimensionIdByCode.get(entry.getKey().toUpperCase());
                if (dimId != null && emittedDimensions.contains(dimId) && entry.getValue().isNumber()) {
                    BigDecimal delta = entry.getValue().decimalValue();
                    dimensions.add(dimId, delta);
                    totalAdjustment = totalAdjustment.add(delta);
                }
            }
        }
        return totalAdjustment;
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