import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;

/**
 * Datos de la Prueba No Verbal de Weill, Forma A: clave, baremos, equivalencia de CI de Wechsler y validaciones.
 *
 * <p>No llama a la API. Lo usan {@code Cargar} y {@code Simular}. Las validaciones lanzan
 * {@link IllegalArgumentException} con un mensaje que indica el grupo, el percentil o el archivo afectado.
 */
final class WeillCatalogo {

    static final String TEST_CODE = "WEILL";
    static final String TEST_NAME = "Test de inteligencia de Weill";
    static final String TEST_DESCRIPTION = "Prueba no verbal de Pierre Gilles Weill.";
    static final String STRATEGY_CODE = "CLAVE_SIMPLE";
    static final String SUBTEST_CODE = "A";
    static final String DIMENSION_CODE = "CI";
    static final int ITEM_COUNT = 60;
    static final int OPTION_COUNT = 8;
    static final int MAX_SCORE = ITEM_COUNT;

    /** "Clave de respuesta: 2-8-7-4-5-6-8-4-4-7-3-2 por pagina": 12 items por pagina, paginas 2 a 6. */
    static final int[] KEY_PER_PAGE = {2, 8, 7, 4, 5, 6, 8, 4, 4, 7, 3, 2};

    static final String INSTRUCTIONS = "En cada dibujo falta una parte, marcada con un recuadro vacío. "
            + "Observa el dibujo y elige, entre las ocho figuras de abajo, la que completa el espacio vacío. "
            + "Las figuras están numeradas del 1 al 4 en la fila superior y del 5 al 8 en la fila inferior.";
    static final String ITEM_PROMPT = "¿Qué figura completa el espacio vacío?";

    /** Equivalencia rango de percentil -> CI de Wechsler (1955), de la misma tabla. */
    static final Map<Integer, Integer> WECHSLER_CI = Map.ofEntries(
            Map.entry(99, 135), Map.entry(97, 129), Map.entry(95, 125), Map.entry(90, 119),
            Map.entry(80, 113), Map.entry(75, 110), Map.entry(70, 108), Map.entry(60, 104),
            Map.entry(50, 100), Map.entry(40, 96), Map.entry(30, 92), Map.entry(25, 90),
            Map.entry(20, 87), Map.entry(10, 81), Map.entry(5, 75), Map.entry(3, 72), Map.entry(1, 65));

    /** Clasificacion por CI de la misma tabla, de mayor a menor. */
    record Classification(int minCi, String label) {
    }

    static final List<Classification> CLASSIFICATION = List.of(
            new Classification(130, "Inteligencia muy superior"),
            new Classification(120, "Inteligencia superior"),
            new Classification(110, "Inteligencia normal alta"),
            new Classification(90, "Normal medio"),
            new Classification(80, "Normal bajo"),
            new Classification(70, "Límite inferior"),
            new Classification(0, "Deficiente o discapacidad intelectual"));

    /** Correccion de la tabla fuente. Exige el valor original para no aplicarse sobre un CSV distinto. */
    record Correction(String group, int percentile, int original, int value, String reason) {
    }

    static final List<Correction> CORRECTIONS = List.of(
            new Correction("7", 25, 29, 19,
                    "La fuente da 29 a P25, mayor que P30 (21) e igual a P70. Se lee 19, entre P30 (21) y P20 (17)."),
            new Correction("9", 75, 36, 37,
                    "La fuente da P75 = 36 y P70 = 37, invertidos. Se intercambian: P75 = 37 y P70 = 36."),
            new Correction("9", 70, 37, 36,
                    "La fuente da P75 = 36 y P70 = 37, invertidos. Se intercambian: P75 = 37 y P70 = 36."));

    /**
     * Grupo que se carga como baremo. {@code maxAge} nulo significa sin limite superior.
     * AN y AD no se cargan: la plataforma elige el baremo por edad, sexo y carrera, y no distingue escolaridad.
     */
    record Group(String source, String code, String name, int minAge, Integer maxAge) {
        boolean includes(int age) {
            return age >= minAge && (maxAge == null || age <= maxAge);
        }
    }

    static final List<Group> LOADED_GROUPS = loadedGroups();

    /** Columnas de la fuente que se validan pero no se cargan. */
    static final List<String> UNLOADED_SOURCES = List.of("AN", "AD");

    /** Rango cerrado [minScore, maxScore] de un baremo. {@code percentile} nulo en el rango inferior. */
    record Range(int minScore, int maxScore, Integer percentile, String category, String interpretation, int order) {
        boolean contains(int score) {
            return minScore <= score && score <= maxScore;
        }
    }

    /** Imagenes de un item: el dibujo y las 8 figuras en orden. */
    record ItemImages(Path item, List<Path> options) {
    }

    private WeillCatalogo() {
    }

    private static List<Group> loadedGroups() {
        List<Group> groups = new ArrayList<>();
        for (int age = 7; age <= 16; age++) {
            groups.add(new Group(String.valueOf(age), "EDAD-" + age, age + " años", age, age));
        }
        groups.add(new Group("UN", "UN", "Universitarios (17 años o más)", 17, null));
        return List.copyOf(groups);
    }

    static int keyFor(int itemNumber) {
        return KEY_PER_PAGE[(itemNumber - 1) % KEY_PER_PAGE.length];
    }

    static String classify(int ci) {
        return CLASSIFICATION.stream().filter(c -> ci >= c.minCi()).findFirst().orElseThrow().label();
    }

    static Optional<Group> groupForAge(int age) {
        return LOADED_GROUPS.stream().filter(group -> group.includes(age)).findFirst();
    }

    static boolean isLoaded(String source) {
        return LOADED_GROUPS.stream().anyMatch(group -> group.source().equals(source));
    }

    // ------------------------------------------------------------------ baremos

    /** Devuelve {grupo: {percentil: puntaje minimo}} tal como esta en la fuente, con las columnas en orden. */
    static Map<String, Map<Integer, Integer>> readSource(Path csv) throws IOException {
        List<String> lines = new ArrayList<>();
        for (String raw : Files.readAllLines(csv, StandardCharsets.UTF_8)) {
            String line = raw.strip();
            if (!line.isEmpty() && !line.startsWith("#")) {
                lines.add(line);
            }
        }
        if (lines.isEmpty()) {
            throw new IllegalArgumentException(csv + ": el archivo no tiene datos");
        }
        String[] header = lines.get(0).split(";", -1);
        if (!header[0].equals("percentil")) {
            throw new IllegalArgumentException(csv + ": la primera columna debe ser 'percentil'");
        }
        List<String> groups = Arrays.asList(header).subList(1, header.length);
        Map<String, Map<Integer, Integer>> table = new LinkedHashMap<>();
        for (String group : groups) {
            table.put(group, new TreeMap<>());
        }
        for (String line : lines.subList(1, lines.size())) {
            String[] fields = line.split(";", -1);
            if (fields.length != header.length) {
                throw new IllegalArgumentException(csv + ": fila con " + fields.length + " campos, se esperaban "
                        + header.length + ": " + line);
            }
            int percentile = parseInt(csv, fields[0]);
            if (!WECHSLER_CI.containsKey(percentile)) {
                throw new IllegalArgumentException(
                        "Percentil " + percentile + " sin equivalencia de CI en la tabla de Wechsler");
            }
            for (int column = 1; column < fields.length; column++) {
                table.get(header[column]).put(percentile, parseInt(csv, fields[column]));
            }
        }
        return table;
    }

    private static int parseInt(Path csv, String value) {
        try {
            return Integer.parseInt(value.strip());
        } catch (NumberFormatException error) {
            throw new IllegalArgumentException(csv + ": valor no numerico '" + value + "'");
        }
    }

    static Map<String, Map<Integer, Integer>> applyCorrections(Map<String, Map<Integer, Integer>> table) {
        Map<String, Map<Integer, Integer>> corrected = new LinkedHashMap<>();
        table.forEach((group, cuts) -> corrected.put(group, new TreeMap<>(cuts)));
        for (Correction correction : CORRECTIONS) {
            Integer found = table.getOrDefault(correction.group(), Map.of()).get(correction.percentile());
            if (found == null || found != correction.original()) {
                throw new IllegalArgumentException("Correccion " + correction.group() + "/P" + correction.percentile()
                        + ": la fuente tiene " + found + ", se esperaba " + correction.original()
                        + ". Revisa CORRECTIONS.");
            }
            corrected.get(correction.group()).put(correction.percentile(), correction.value());
        }
        return corrected;
    }

    /**
     * Convierte puntos de corte en rangos cerrados [min, max] que cubren 0..MAX_SCORE sin huecos ni solapes.
     *
     * <p>El puntaje de la tabla es el minimo para alcanzar el percentil. El rango de un percentil va de su punto de
     * corte hasta uno menos que el corte del percentil superior. El primero llega a MAX_SCORE y por debajo del
     * ultimo queda un rango "inferior al percentil minimo".
     */
    static List<Range> deriveRanges(String group, Map<Integer, Integer> cuts) {
        List<Integer> percentiles = new ArrayList<>(cuts.keySet());
        percentiles.sort(Comparator.reverseOrder());
        List<Range> ranges = new ArrayList<>();
        int upper = MAX_SCORE;
        for (int index = 0; index < percentiles.size(); index++) {
            int percentile = percentiles.get(index);
            int cut = cuts.get(percentile);
            if (cut > upper) {
                int higher = percentiles.get(index - 1);
                throw new IllegalArgumentException("Grupo " + group + ": P" + percentile + " = " + cut
                        + " no es menor que P" + higher + " = " + cuts.get(higher));
            }
            int ci = WECHSLER_CI.get(percentile);
            String category;
            String interpretation;
            if (index == 0) {
                category = classify(ci) + " o superior";
                interpretation = "Percentil " + percentile + " o superior. CI equivalente " + ci + " o superior "
                        + "(Wechsler, 1955). La tabla no discrimina por encima de P" + percentile + ".";
            } else {
                category = classify(ci);
                interpretation = "Percentil " + percentile + ". CI equivalente " + ci + " (Wechsler, 1955).";
            }
            ranges.add(new Range(cut, upper, percentile, category, interpretation, ranges.size() + 1));
            upper = cut - 1;
        }
        int lowest = percentiles.get(percentiles.size() - 1);
        if (upper >= 0) {
            int ci = WECHSLER_CI.get(lowest);
            ranges.add(new Range(0, upper, null, "Inferior a P" + lowest,
                    "Inferior al percentil " + lowest + ". CI equivalente inferior a " + ci
                            + " (Wechsler, 1955). Requiere evaluación individual.",
                    ranges.size() + 1));
        }
        validateCoverage(group, ranges);
        return List.copyOf(ranges);
    }

    static void validateCoverage(String group, List<Range> ranges) {
        List<Range> sorted = new ArrayList<>(ranges);
        sorted.sort(Comparator.comparingInt(Range::minScore));
        int expectedNext = 0;
        for (Range range : sorted) {
            if (range.minScore() != expectedNext || range.maxScore() < range.minScore()) {
                throw new IllegalArgumentException("Grupo " + group + ": rangos con hueco o solape en "
                        + range.minScore() + ".." + range.maxScore() + " (se esperaba " + expectedNext + ")");
            }
            expectedNext = range.maxScore() + 1;
        }
        if (expectedNext != MAX_SCORE + 1) {
            throw new IllegalArgumentException("Grupo " + group + ": los rangos terminan en " + (expectedNext - 1)
                    + ", deben llegar a " + MAX_SCORE);
        }
    }

    /** Rangos de TODOS los grupos de la fuente (tambien AN y AD, para validarlos aunque no se carguen). */
    static Map<String, List<Range>> buildNorms(Path csv) throws IOException {
        Map<String, Map<Integer, Integer>> table = applyCorrections(readSource(csv));
        Set<String> expected = new HashSet<>(UNLOADED_SOURCES);
        LOADED_GROUPS.forEach(group -> expected.add(group.source()));
        if (!table.keySet().equals(expected)) {
            throw new IllegalArgumentException("Columnas de la fuente " + new TreeMap<>(table).keySet()
                    + ", se esperaban " + new java.util.TreeSet<>(expected));
        }
        Map<String, List<Range>> norms = new LinkedHashMap<>();
        table.forEach((group, cuts) -> norms.put(group, deriveRanges(group, cuts)));
        return norms;
    }

    static Range rangeFor(List<Range> ranges, int score) {
        return ranges.stream().filter(range -> range.contains(score)).findFirst().orElseThrow();
    }

    // ------------------------------------------------------------------ imagenes

    private static final byte[] PNG_SIGNATURE = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'};

    /** Imagenes de los 60 items; falla si falta alguna o no es PNG. */
    static Map<Integer, ItemImages> imagePaths(Path folder) throws IOException {
        List<String> problems = new ArrayList<>();
        Map<Integer, ItemImages> result = new TreeMap<>();
        for (int n = 1; n <= ITEM_COUNT; n++) {
            Path item = folder.resolve(String.format("W-%02d.png", n));
            List<Path> options = new ArrayList<>();
            for (int k = 1; k <= OPTION_COUNT; k++) {
                options.add(folder.resolve(String.format("W-%02d-op%d.png", n, k)));
            }
            List<Path> all = new ArrayList<>(options);
            all.add(0, item);
            for (Path path : all) {
                if (!Files.isRegularFile(path)) {
                    problems.add("falta " + path.getFileName());
                } else if (!isPng(path)) {
                    problems.add(path.getFileName() + " no es PNG");
                }
            }
            result.put(n, new ItemImages(item, List.copyOf(options)));
        }
        if (!problems.isEmpty()) {
            String shown = String.join("; ", problems.subList(0, Math.min(10, problems.size())));
            if (problems.size() > 10) {
                shown += "; y " + (problems.size() - 10) + " mas";
            }
            throw new IllegalArgumentException("Imagenes en " + folder + ": " + shown);
        }
        return result;
    }

    private static boolean isPng(Path path) throws IOException {
        try (var in = Files.newInputStream(path)) {
            return Arrays.equals(in.readNBytes(PNG_SIGNATURE.length), PNG_SIGNATURE);
        }
    }
}
