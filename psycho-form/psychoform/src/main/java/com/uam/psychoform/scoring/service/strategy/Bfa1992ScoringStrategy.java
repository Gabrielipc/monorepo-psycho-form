package com.uam.psychoform.scoring.service.strategy;

import com.fasterxml.jackson.databind.JsonNode;
import com.uam.psychoform.instrument.model.TipoEstrategiaCalificacion;
import com.uam.psychoform.instrument.model.TipoRespuesta;
import com.uam.psychoform.scoring.service.ClaveCorrectnessEvaluator;
import java.math.BigDecimal;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/**
 * Estrategia {@code BFA_1992} para la Batería Factorial de Aptitudes (1992).
 *
 * <p>Cada subtest activo toma su configuración de la regla activa de alcance subtest de menor prioridad
 * ({@code factor}, {@code modo}, {@code unidad} y opcional {@code letra}). Los subtests con
 * {@code {"modo": "PRACTICA"}} no requieren clave, no generan {@code ItemScore}, no aportan a ningún factor ni cuentan
 * para su disponibilidad.
 *
 * <p>En aplicación parcial, un subtest sin ninguna fila de respuesta se considera no administrado: un factor base
 * está disponible solo si cada subtest activo (no práctica) que aporta a ese factor tiene al menos una fila de
 * respuesta en el intento ({@code context.answer(itemId)} presente, aunque esté en blanco). Calcula los factores base
 * agregando los subtests que comparten el mismo {@code factor}, deriva los factores compuestos del manual cuando todos
 * sus componentes están disponibles y emite las escalas en el orden de {@code dimensions()}. {@code totalDirectScore}
 * toma {@code EIG} si se emite o, en su defecto, la suma de los factores base disponibles ({@code 0} si ninguno).
 */
@Component
public class Bfa1992ScoringStrategy implements ScoringStrategy {
    public static final String CODE = "BFA_1992";

    private static final StrategyDescriptor DESCRIPTOR = new StrategyDescriptor(
            CODE,
            "Batería Factorial de Aptitudes (1992)",
            "Califica factores base y compuestos de la BFA (1992) con aciertos, corrección por azar y revisión manual.",
            TipoEstrategiaCalificacion.FORMULA_CONTROLADA,
            true,
            true);

    private static final String PARAM_FACTOR = "factor";
    private static final String PARAM_MODO = "modo";
    private static final String PARAM_UNIDAD = "unidad";
    private static final String PARAM_LETRA = "letra";

    private static final String FACTOR_EIG = "EIG";
    private static final Pattern WORD_SEPARATORS = Pattern.compile("[\\s,;\\.]+");

    private static final List<CompositeSpec> COMPOSITES = List.of(
            new CompositeSpec("VOCT", List.of(new Term("VOC1", 1), new Term("VOC2", 1))),
            new CompositeSpec("RT", List.of(new Term("R1", 1), new Term("R2", 1))),
            new CompositeSpec("ST", List.of(new Term("S1", 1), new Term("S2", 1))),
            new CompositeSpec("NT", List.of(new Term("N1", 1), new Term("N2", 1))),
            new CompositeSpec("EIV", List.of(new Term("CV", 2), new Term("VOCT", 1), new Term("FV", 1))),
            new CompositeSpec("EIC", List.of(new Term("RT", 2), new Term("ST", 1), new Term("NT", 1))),
            new CompositeSpec("AE", List.of(new Term("RT", 2), new Term("CV", 1), new Term("VOCT", 1))),
            new CompositeSpec(FACTOR_EIG, List.of(new Term("EIV", 1), new Term("EIC", 1))));

    private static final Set<String> COMPOSITE_CODES = COMPOSITES.stream()
            .map(CompositeSpec::code)
            .collect(Collectors.toUnmodifiableSet());

    private final ClaveSimpleScoringStrategy claveSimple = new ClaveSimpleScoringStrategy();

    private enum Modo {
        ACIERTOS,
        ACIERTOS_MENOS_ERRORES,
        REVISION_MANUAL,
        PRACTICA
    }

    private enum Unidad {
        ITEM,
        OPCION
    }

    private record Term(String factor, int weight) {
    }

    private record CompositeSpec(String code, List<Term> terms) {
    }

    private record ModeUnit(Modo modo, Unidad unidad) {
    }

    private record SubtestConfig(ScoringConfiguration.SubtestInfo subtest, String factor, Modo modo, Unidad unidad,
            String letra) {
        ModeUnit modeUnit() {
            return new ModeUnit(modo, unidad);
        }
    }

    private static final class FactorAccumulator {
        final ModeUnit modeUnit;
        BigDecimal hits = BigDecimal.ZERO;
        BigDecimal errors = BigDecimal.ZERO;

        FactorAccumulator(ModeUnit modeUnit) {
            this.modeUnit = modeUnit;
        }

        BigDecimal total() {
            if (modeUnit.modo() == Modo.ACIERTOS_MENOS_ERRORES) {
                return hits.subtract(errors).max(BigDecimal.ZERO);
            }
            return hits;
        }
    }

    @Override
    public String code() {
        return CODE;
    }

    @Override
    public StrategyDescriptor descriptor() {
        return DESCRIPTOR;
    }

    @Override
    public List<String> validateConfiguration(ScoringConfiguration configuration) {
        Set<Long> practiceSubtestIds = findPracticeSubtestIds(configuration);
        List<String> problems = new ArrayList<>(validateKeys(configuration, practiceSubtestIds));
        Set<String> activeDimensionCodes = configuration.dimensions().stream()
                .map(ScoringConfiguration.DimensionInfo::code)
                .collect(Collectors.toSet());

        Map<String, List<SubtestConfig>> subtestsByFactor = new LinkedHashMap<>();

        for (ScoringConfiguration.SubtestInfo subtest : configuration.subtests()) {
            if (!subtest.active()) {
                continue;
            }
            Optional<ScoringConfiguration.RuleInfo> ruleOpt = subtestRule(configuration, subtest.id());
            if (ruleOpt.isEmpty()) {
                problems.add("Subtest " + subtest.code() + ": falta la regla activa de alcance subtest");
                continue;
            }
            JsonNode params = ruleOpt.get().parameters();
            Modo modo = validateModo(subtest, params, problems);
            String factor = validateFactor(subtest, params, modo, activeDimensionCodes, problems);
            Unidad unidad = validateUnidad(configuration, subtest, params, modo, problems);
            validateLetra(subtest, params, modo, problems);
            validateManualReviewKeys(configuration, subtest, modo, problems);

            if (factor != null && modo != null && modo != Modo.PRACTICA
                    && (modo != Modo.ACIERTOS_MENOS_ERRORES || unidad != null)) {
                subtestsByFactor.computeIfAbsent(factor, k -> new ArrayList<>())
                        .add(new SubtestConfig(subtest, factor, modo, unidad, null));
            }
        }

        subtestsByFactor.forEach((factor, configs) -> {
            long distinctModes = configs.stream().map(SubtestConfig::modeUnit).distinct().count();
            if (distinctModes > 1) {
                String names = configs.stream()
                        .map(c -> c.subtest().code())
                        .collect(Collectors.joining(", "));
                problems.add("Subtest " + names + ": comparten el factor '" + factor
                        + "' pero tienen distinto modo o unidad");
            }
        });

        return problems;
    }

    @Override
    public ScoringOutcome score(ScoringContext context) {
        ScoringConfiguration configuration = context.configuration();
        Set<Long> activeScoredSubtestIds = new HashSet<>();
        Map<Long, SubtestConfig> configBySubtestId = new LinkedHashMap<>();
        Map<String, List<Long>> subtestIdsByFactor = new LinkedHashMap<>();
        Map<String, FactorAccumulator> baseAccumulators = new LinkedHashMap<>();

        for (ScoringConfiguration.SubtestInfo subtest : configuration.subtests()) {
            if (!subtest.active()) {
                continue;
            }
            Optional<SubtestConfig> cfgOpt = parseSubtestConfig(configuration, subtest);
            if (cfgOpt.isPresent()) {
                SubtestConfig cfg = cfgOpt.get();
                if (cfg.modo() == Modo.PRACTICA) {
                    continue;
                }
                configBySubtestId.put(subtest.id(), cfg);
                subtestIdsByFactor.computeIfAbsent(cfg.factor(), k -> new ArrayList<>()).add(subtest.id());
                baseAccumulators.putIfAbsent(cfg.factor(), new FactorAccumulator(cfg.modeUnit()));
            }
            activeScoredSubtestIds.add(subtest.id());
        }

        Set<Long> administeredSubtestIds = new HashSet<>();
        List<ItemScore> itemScores = new ArrayList<>();
        for (ScoringConfiguration.ItemInfo item : configuration.items()) {
            if (!activeScoredSubtestIds.contains(item.subtestId())) {
                continue;
            }
            AnswerSnapshot answer = context.answer(item.id()).orElse(null);
            if (answer == null) {
                continue;
            }
            administeredSubtestIds.add(item.subtestId());
            AnswerKey key = configuration.keysByItem().get(item.id());
            if (key == null) {
                continue;
            }
            SubtestConfig subtestCfg = configBySubtestId.get(item.subtestId());
            if (subtestCfg == null) {
                KeyedItemGrader.grade(configuration, item, answer).ifPresent(g -> itemScores.add(g.score()));
                continue;
            }
            FactorAccumulator acc = baseAccumulators.get(subtestCfg.factor());
            itemScores.add(scoreItem(configuration, item, answer, key, subtestCfg, acc));
        }

        Map<String, BigDecimal> baseScores = new LinkedHashMap<>();
        baseAccumulators.forEach((factor, acc) -> {
            List<Long> requiredSubtests = subtestIdsByFactor.getOrDefault(factor, List.of());
            if (!requiredSubtests.isEmpty() && administeredSubtestIds.containsAll(requiredSubtests)) {
                baseScores.put(factor, acc.total());
            }
        });

        Map<String, BigDecimal> allFactorScores = new LinkedHashMap<>(baseScores);
        Map<String, ScoringConfiguration.DimensionInfo> dimensionsByCode = new HashMap<>();
        for (ScoringConfiguration.DimensionInfo dim : configuration.dimensions()) {
            dimensionsByCode.putIfAbsent(dim.code(), dim);
        }

        for (CompositeSpec spec : COMPOSITES) {
            if (!dimensionsByCode.containsKey(spec.code())) {
                continue;
            }
            if (spec.terms().stream().allMatch(term -> allFactorScores.containsKey(term.factor()))) {
                BigDecimal value = BigDecimal.ZERO;
                for (Term term : spec.terms()) {
                    value = value.add(allFactorScores.get(term.factor()).multiply(BigDecimal.valueOf(term.weight())));
                }
                allFactorScores.put(spec.code(), value);
            }
        }

        List<DimensionScore> dimensionScores = configuration.dimensions().stream()
                .sorted(Comparator.comparingInt(ScoringConfiguration.DimensionInfo::order))
                .filter(dim -> allFactorScores.containsKey(dim.code()))
                .map(dim -> new DimensionScore(dim.id(), allFactorScores.get(dim.code()), null, null))
                .toList();

        BigDecimal totalDirectScore = allFactorScores.containsKey(FACTOR_EIG)
                ? allFactorScores.get(FACTOR_EIG)
                : baseScores.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add);

        return new ScoringOutcome(totalDirectScore, itemScores, dimensionScores);
    }

    private static ItemScore scoreItem(ScoringConfiguration configuration, ScoringConfiguration.ItemInfo item,
            AnswerSnapshot answer, AnswerKey key, SubtestConfig subtestCfg, FactorAccumulator acc) {
        if (subtestCfg.modo() == Modo.ACIERTOS_MENOS_ERRORES && subtestCfg.unidad() == Unidad.OPCION) {
            return scoreOptionLevel(configuration, item, answer, key, acc);
        }
        KeyedItemGrader.GradedItem graded = KeyedItemGrader.grade(configuration, item, answer).orElseThrow();
        ItemScore score = graded.score();
        if (subtestCfg.modo() == Modo.REVISION_MANUAL) {
            if (subtestCfg.letra() != null) {
                String note = buildWordCountNote(answer.textAnswer(), subtestCfg.letra());
                score = new ItemScore(score.answerId(), score.itemId(), score.ruleId(), score.optionId(),
                        score.score(), score.correct(), score.pendingManualReview(), score.dimensionId(), note);
            }
            if (!score.pendingManualReview()) {
                acc.hits = acc.hits.add(score.score());
            }
            return score;
        }
        if (subtestCfg.modo() == Modo.ACIERTOS) {
            if (!score.pendingManualReview()) {
                acc.hits = acc.hits.add(score.score());
            }
            return score;
        }
        // ACIERTOS_MENOS_ERRORES con unidad ITEM
        if (graded.manualReview()) {
            if (!score.pendingManualReview()) {
                acc.hits = acc.hits.add(score.score());
            }
        } else if (Boolean.TRUE.equals(score.correct())) {
            acc.hits = acc.hits.add(score.score());
        } else if (!answer.isBlank()) {
            acc.errors = acc.errors.add(BigDecimal.ONE);
        }
        return score;
    }

    private static ItemScore scoreOptionLevel(ScoringConfiguration configuration, ScoringConfiguration.ItemInfo item,
            AnswerSnapshot answer, AnswerKey key, FactorAccumulator acc) {
        boolean manual = key.requiresManualReview() || answer.flaggedForManualReview();
        if (manual) {
            KeyedItemGrader.GradedItem graded = KeyedItemGrader.grade(configuration, item, answer).orElseThrow();
            ItemScore score = graded.score();
            if (!score.pendingManualReview()) {
                acc.hits = acc.hits.add(score.score());
            }
            return score;
        }

        int itemHits = 0;
        int itemErrors = 0;
        boolean exactMatch;

        if (!key.optionSetIds().isEmpty()) {
            Set<Long> selectedIds = new LinkedHashSet<>(answer.selectedOptionIds());
            for (Long optionId : selectedIds) {
                if (key.optionSetIds().contains(optionId)) {
                    itemHits++;
                } else {
                    itemErrors++;
                }
            }
            exactMatch = selectedIds.equals(key.optionSetIds());
        } else {
            Set<String> expectedCodes = ClaveCorrectnessEvaluator.parseCodes(key.expectedText());
            if (!expectedCodes.isEmpty()) {
                Map<Long, String> codeByOptionId = new HashMap<>();
                for (ScoringConfiguration.OptionInfo opt : item.options()) {
                    codeByOptionId.put(opt.id(), opt.code());
                }
                Set<Long> seenOptionIds = new LinkedHashSet<>();
                Set<String> selectedCodes = new HashSet<>();
                List<Long> selectedIds = answer.selectedOptionIds();
                List<String> rawSelectedCodes = answer.selectedOptionCodes();
                for (int i = 0; i < selectedIds.size(); i++) {
                    Long optId = selectedIds.get(i);
                    if (!seenOptionIds.add(optId)) {
                        continue;
                    }
                    String rawCode = i < rawSelectedCodes.size() && rawSelectedCodes.get(i) != null
                            ? rawSelectedCodes.get(i)
                            : codeByOptionId.get(optId);
                    String normalized = ClaveCorrectnessEvaluator.normalizeCode(rawCode);
                    if (!normalized.isEmpty() && expectedCodes.contains(normalized)) {
                        itemHits++;
                        selectedCodes.add(normalized);
                    } else {
                        itemErrors++;
                    }
                }
                exactMatch = itemErrors == 0 && selectedCodes.equals(expectedCodes);
            } else if (key.correctOptionId() != null) {
                Set<Long> selectedIds = new LinkedHashSet<>(answer.selectedOptionIds());
                for (Long optionId : selectedIds) {
                    if (optionId.equals(key.correctOptionId())) {
                        itemHits++;
                    } else {
                        itemErrors++;
                    }
                }
                exactMatch = selectedIds.equals(Set.of(key.correctOptionId()));
            } else {
                Set<Long> selectedIds = new LinkedHashSet<>(answer.selectedOptionIds());
                itemErrors = selectedIds.size();
                exactMatch = false;
            }
        }

        acc.hits = acc.hits.add(BigDecimal.valueOf(itemHits));
        acc.errors = acc.errors.add(BigDecimal.valueOf(itemErrors));
        BigDecimal itemScoreValue = BigDecimal.valueOf(itemHits - itemErrors);
        return new ItemScore(answer.answerId(), item.id(), key.ruleId(), key.correctOptionId(),
                itemScoreValue, exactMatch, false, null, null);
    }

    private static Optional<ScoringConfiguration.RuleInfo> subtestRule(ScoringConfiguration configuration,
            long subtestId) {
        return configuration.rules().stream()
                .filter(rule -> rule.itemId() == null && Objects.equals(rule.subtestId(), subtestId))
                .min(Comparator.comparingInt(ScoringConfiguration.RuleInfo::priority)
                        .thenComparingLong(ScoringConfiguration.RuleInfo::id));
    }

    private static Set<Long> findPracticeSubtestIds(ScoringConfiguration configuration) {
        Set<Long> ids = new HashSet<>();
        for (ScoringConfiguration.SubtestInfo subtest : configuration.subtests()) {
            if (!subtest.active()) {
                continue;
            }
            subtestRule(configuration, subtest.id()).ifPresent(rule -> {
                JsonNode params = rule.parameters();
                if (params != null && parseModo(params.path(PARAM_MODO)) == Modo.PRACTICA) {
                    ids.add(subtest.id());
                }
            });
        }
        return ids;
    }

    private List<String> validateKeys(ScoringConfiguration configuration, Set<Long> practiceSubtestIds) {
        if (configuration.items().isEmpty() || practiceSubtestIds.isEmpty()) {
            return claveSimple.validateConfiguration(configuration);
        }
        List<ScoringConfiguration.ItemInfo> nonPracticeItems = configuration.items().stream()
                .filter(item -> !practiceSubtestIds.contains(item.subtestId()))
                .toList();
        if (nonPracticeItems.isEmpty()) {
            return List.of();
        }
        ScoringConfiguration withoutPractice = new ScoringConfiguration(
                configuration.versionId(),
                configuration.strategyCode(),
                configuration.subtests(),
                nonPracticeItems,
                configuration.rules(),
                configuration.keysByItem(),
                configuration.matrix(),
                configuration.dimensions());
        return claveSimple.validateConfiguration(withoutPractice);
    }

    private static Optional<SubtestConfig> parseSubtestConfig(ScoringConfiguration configuration,
            ScoringConfiguration.SubtestInfo subtest) {
        Optional<ScoringConfiguration.RuleInfo> ruleOpt = subtestRule(configuration, subtest.id());
        if (ruleOpt.isEmpty()) {
            return Optional.empty();
        }
        JsonNode params = ruleOpt.get().parameters();
        if (params == null || !params.isObject()) {
            return Optional.empty();
        }
        Modo modo = parseModo(params.path(PARAM_MODO));
        if (modo == null) {
            return Optional.empty();
        }
        if (modo == Modo.PRACTICA) {
            return Optional.of(new SubtestConfig(subtest, null, Modo.PRACTICA, null, null));
        }
        JsonNode factorNode = params.path(PARAM_FACTOR);
        if (!factorNode.isTextual() || factorNode.asText().isBlank()) {
            return Optional.empty();
        }
        String factor = factorNode.asText();
        if (COMPOSITE_CODES.contains(factor)) {
            return Optional.empty();
        }
        Unidad unidad = null;
        if (modo == Modo.ACIERTOS_MENOS_ERRORES) {
            JsonNode unidadNode = params.path(PARAM_UNIDAD);
            if (unidadNode.isMissingNode() || unidadNode.isNull()) {
                unidad = Unidad.ITEM;
            } else if (unidadNode.isTextual()) {
                unidad = parseUnidad(unidadNode.asText());
            }
            if (unidad == null) {
                return Optional.empty();
            }
        }
        String letra = null;
        if (modo == Modo.REVISION_MANUAL) {
            JsonNode letraNode = params.path(PARAM_LETRA);
            if (isSingleLetter(letraNode)) {
                letra = Normalizer.normalize(letraNode.asText(), Normalizer.Form.NFC);
            }
        }
        return Optional.of(new SubtestConfig(subtest, factor, modo, unidad, letra));
    }

    private static String validateFactor(ScoringConfiguration.SubtestInfo subtest, JsonNode params, Modo modo,
            Set<String> activeDimensionCodes, List<String> problems) {
        JsonNode factorNode = params == null ? null : params.path(PARAM_FACTOR);
        boolean present = factorNode != null && !factorNode.isMissingNode() && !factorNode.isNull();
        if (modo == Modo.PRACTICA) {
            if (present) {
                problems.add("Subtest " + subtest.code()
                        + ": el parametro 'factor' no aplica cuando 'modo' es PRACTICA");
            }
            return null;
        }
        if (!present || !factorNode.isTextual() || factorNode.asText().isBlank()) {
            problems.add("Subtest " + subtest.code()
                    + ": la regla del subtest debe definir 'factor' como texto en parametros");
            return null;
        }
        String factor = factorNode.asText();
        if (COMPOSITE_CODES.contains(factor)) {
            problems.add("Subtest " + subtest.code() + ": el factor '" + factor
                    + "' es una escala compuesta y no puede asignarse a un subtest");
            return null;
        }
        if (!activeDimensionCodes.contains(factor)) {
            problems.add("Subtest " + subtest.code() + ": no existe una escala activa con codigo '" + factor + "'");
        }
        return factor;
    }

    private static Modo validateModo(ScoringConfiguration.SubtestInfo subtest, JsonNode params, List<String> problems) {
        Modo modo = params == null ? null : parseModo(params.path(PARAM_MODO));
        if (modo == null) {
            problems.add("Subtest " + subtest.code()
                    + ": la regla del subtest debe definir 'modo' valido (ACIERTOS, ACIERTOS_MENOS_ERRORES, REVISION_MANUAL o PRACTICA)");
        }
        return modo;
    }

    private static Unidad validateUnidad(ScoringConfiguration configuration, ScoringConfiguration.SubtestInfo subtest,
            JsonNode params, Modo modo, List<String> problems) {
        JsonNode unidadNode = params == null ? null : params.path(PARAM_UNIDAD);
        boolean present = unidadNode != null && !unidadNode.isMissingNode() && !unidadNode.isNull();
        if (modo == Modo.ACIERTOS_MENOS_ERRORES) {
            if (!present) {
                return Unidad.ITEM;
            }
            Unidad unidad = unidadNode.isTextual() ? parseUnidad(unidadNode.asText()) : null;
            if (unidad == null) {
                problems.add("Subtest " + subtest.code() + ": 'unidad' invalida (valores validos: ITEM, OPCION)");
                return null;
            }
            if (unidad == Unidad.OPCION && configuration.itemsOfSubtest(subtest.id()).stream()
                    .anyMatch(item -> item.answerType() != TipoRespuesta.OPCION_MULTIPLE)) {
                problems.add("Subtest " + subtest.code()
                        + ": la unidad 'OPCION' solo es valida cuando todos los items del subtest son OPCION_MULTIPLE");
            }
            return unidad;
        }
        if (present) {
            if (modo != null) {
                problems.add("Subtest " + subtest.code()
                        + ": el parametro 'unidad' solo aplica cuando 'modo' es ACIERTOS_MENOS_ERRORES");
            } else if (!unidadNode.isTextual() || parseUnidad(unidadNode.asText()) == null) {
                problems.add("Subtest " + subtest.code() + ": 'unidad' invalida (valores validos: ITEM, OPCION)");
            }
        }
        return null;
    }

    private static void validateLetra(ScoringConfiguration.SubtestInfo subtest, JsonNode params, Modo modo,
            List<String> problems) {
        JsonNode letraNode = params == null ? null : params.path(PARAM_LETRA);
        if (letraNode == null || letraNode.isMissingNode() || letraNode.isNull()) {
            return;
        }
        if (modo != null && modo != Modo.REVISION_MANUAL) {
            problems.add("Subtest " + subtest.code()
                    + ": el parametro 'letra' solo aplica cuando 'modo' es REVISION_MANUAL");
        }
        if (!isSingleLetter(letraNode)) {
            problems.add("Subtest " + subtest.code() + ": el parametro 'letra' debe ser una sola letra");
        }
    }

    private static void validateManualReviewKeys(ScoringConfiguration configuration,
            ScoringConfiguration.SubtestInfo subtest, Modo modo, List<String> problems) {
        if (modo != Modo.REVISION_MANUAL) {
            return;
        }
        for (ScoringConfiguration.ItemInfo item : configuration.itemsOfSubtest(subtest.id())) {
            AnswerKey key = configuration.keysByItem().get(item.id());
            if (key != null && !key.requiresManualReview()) {
                problems.add("Subtest " + subtest.code() + ": el item " + item.code()
                        + " debe tener clave con revision manual requerida para modo REVISION_MANUAL");
            }
        }
    }

    private static Modo parseModo(JsonNode node) {
        if (node == null || !node.isTextual()) {
            return null;
        }
        return switch (node.asText()) {
            case "ACIERTOS" -> Modo.ACIERTOS;
            case "ACIERTOS_MENOS_ERRORES" -> Modo.ACIERTOS_MENOS_ERRORES;
            case "REVISION_MANUAL" -> Modo.REVISION_MANUAL;
            case "PRACTICA" -> Modo.PRACTICA;
            default -> null;
        };
    }

    private static Unidad parseUnidad(String raw) {
        return switch (raw) {
            case "ITEM" -> Unidad.ITEM;
            case "OPCION" -> Unidad.OPCION;
            default -> null;
        };
    }

    private static boolean isSingleLetter(JsonNode node) {
        if (node == null || !node.isTextual()) {
            return false;
        }
        String normalized = Normalizer.normalize(node.asText(), Normalizer.Form.NFC);
        return normalized.codePointCount(0, normalized.length()) == 1
                && Character.isLetter(normalized.codePointAt(0));
    }

    private static String buildWordCountNote(String textAnswer, String letra) {
        String target = normalizePreservingEnye(letra);
        int count = countDistinctWordsStartingWith(textAnswer, target);
        String displayLetter = target.toUpperCase(Locale.ROOT);
        return "Conteo automático orientativo: " + count + " palabras distintas que empiezan por «" + displayLetter
                + "». El revisor debe descontar nombres propios y extranjerismos.";
    }

    private static int countDistinctWordsStartingWith(String textAnswer, String normalizedTargetLetter) {
        if (textAnswer == null || textAnswer.isBlank() || normalizedTargetLetter.isEmpty()) {
            return 0;
        }
        String normalizedText = normalizePreservingEnye(textAnswer);
        Set<String> distinct = new HashSet<>();
        for (String token : WORD_SEPARATORS.split(normalizedText)) {
            if (!token.isEmpty() && token.startsWith(normalizedTargetLetter)) {
                distinct.add(token);
            }
        }
        return distinct.size();
    }

    /** Minúsculas sin tildes ni diéresis, conservando la ñ. */
    private static String normalizePreservingEnye(String input) {
        if (input == null || input.isEmpty()) {
            return "";
        }
        String nfc = Normalizer.normalize(input, Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
        String nfd = Normalizer.normalize(nfc, Normalizer.Form.NFD);
        StringBuilder sb = new StringBuilder(nfd.length());
        int prevCodePoint = -1;
        for (int i = 0; i < nfd.length();) {
            int cp = nfd.codePointAt(i);
            int type = Character.getType(cp);
            if (type == Character.NON_SPACING_MARK) {
                if (cp == '\u0303' && prevCodePoint == 'n') {
                    sb.appendCodePoint(cp);
                }
            } else {
                sb.appendCodePoint(cp);
                prevCodePoint = cp;
            }
            i += Character.charCount(cp);
        }
        return Normalizer.normalize(sb.toString(), Normalizer.Form.NFC);
    }
}
