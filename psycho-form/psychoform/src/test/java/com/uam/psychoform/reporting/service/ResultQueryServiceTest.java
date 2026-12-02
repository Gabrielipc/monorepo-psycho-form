package com.uam.psychoform.reporting.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.uam.psychoform.assessment.model.AsignacionTest;
import com.uam.psychoform.assessment.model.IntentoTest;
import com.uam.psychoform.assessment.model.SesionAplicacion;
import com.uam.psychoform.assessment.repository.AsignacionTestRepository;
import com.uam.psychoform.assessment.repository.IntentoTestRepository;
import com.uam.psychoform.assessment.repository.SesionSubtestRepository;
import com.uam.psychoform.assessment.repository.RespuestaItemRepository;
import com.uam.psychoform.assessment.repository.OpcionSeleccionadaRespuestaRepository;
import com.uam.psychoform.instrument.model.Baremo;
import com.uam.psychoform.instrument.model.DimensionResultado;
import com.uam.psychoform.instrument.model.RangoBaremo;
import com.uam.psychoform.instrument.model.VersionTest;
import com.uam.psychoform.instrument.repository.ItemLookupRepository;
import com.uam.psychoform.instrument.repository.OpcionItemLookupRepository;
import com.uam.psychoform.instrument.repository.ClaveRespuestaLookupRepository;
import com.uam.psychoform.instrument.repository.ImagenItemRepository;
import com.uam.psychoform.instrument.repository.ImagenOpcionRepository;
import com.uam.psychoform.scoring.model.Resultado;
import com.uam.psychoform.scoring.model.ResultadoDimension;
import com.uam.psychoform.scoring.repository.ResultadoDimensionRepository;
import com.uam.psychoform.scoring.repository.ResultadoRepository;
import com.uam.psychoform.scoring.repository.CalificacionRespuestaRepository;
import com.uam.psychoform.scoring.service.AppliedNorm;
import com.uam.psychoform.scoring.service.BaremoResolver;
import java.lang.reflect.Method;
import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.security.access.prepost.PreAuthorize;

class ResultQueryServiceTest {
    private final AsignacionTestRepository asignaciones = Mockito.mock(AsignacionTestRepository.class);
    private final IntentoTestRepository intentos = Mockito.mock(IntentoTestRepository.class);
    private final ResultadoRepository resultados = Mockito.mock(ResultadoRepository.class);
    private final ResultadoDimensionRepository dimensiones = Mockito.mock(ResultadoDimensionRepository.class);
    private final SesionSubtestRepository sesionSubtests = Mockito.mock(SesionSubtestRepository.class);
    private final ItemLookupRepository items = Mockito.mock(ItemLookupRepository.class);
    private final OpcionItemLookupRepository opciones = Mockito.mock(OpcionItemLookupRepository.class);
    private final ClaveRespuestaLookupRepository claves = Mockito.mock(ClaveRespuestaLookupRepository.class);
    private final BaremoResolver baremoResolver = Mockito.mock(BaremoResolver.class);
    private final RespuestaItemRepository respuestas = Mockito.mock(RespuestaItemRepository.class);
    private final OpcionSeleccionadaRespuestaRepository opcionesSeleccionadas = Mockito.mock(OpcionSeleccionadaRespuestaRepository.class);
    private final CalificacionRespuestaRepository calificaciones = Mockito.mock(CalificacionRespuestaRepository.class);
    private final ImagenItemRepository imagenesItem = Mockito.mock(ImagenItemRepository.class);
    private final ImagenOpcionRepository imagenesOpcion = Mockito.mock(ImagenOpcionRepository.class);

    private final ResultQueryService service = new ResultQueryService(
            asignaciones, intentos, resultados, dimensiones,
            sesionSubtests, items, opciones, claves,
            baremoResolver, java.time.Clock.systemUTC(),
            respuestas, opcionesSeleccionadas, calificaciones,
            imagenesItem, imagenesOpcion
    );

    @Test
    void getAttemptResultRequierePermisoResultadoVer() throws Exception {
        Method method = ResultQueryService.class.getMethod("getAttemptResult", long.class);

        assertThat(method.getAnnotation(PreAuthorize.class).value()).isEqualTo("hasAuthority('PERM_RESULTADO_VER')");
    }

    @Test
    void getAttemptResultDevuelveDtoSanitizado() {
        Resultado resultado = new Resultado();
        resultado.setId(8L);
        resultado.setEstado("CALCULADO");
        resultado.setPuntajeTotalDirecto(new BigDecimal("42.00"));
        resultado.setIntento(intentoConVersion(100L));
        DimensionResultado dimension = new DimensionResultado();
        dimension.setId(3L);
        dimension.setNombreDimension("Espacial");
        ResultadoDimension resultadoDimension = new ResultadoDimension();
        resultadoDimension.setDimensionResultado(dimension);
        resultadoDimension.setPuntajeDirecto(new BigDecimal("14.00"));
        resultadoDimension.setCategoria("Alto");
        resultadoDimension.setPercentil(new BigDecimal("75"));
        resultadoDimension.setInterpretacion("Interpretacion aprobada");
        when(resultados.findByIntentoId(7L)).thenReturn(Optional.of(resultado));
        when(dimensiones.findByResultadoId(8L)).thenReturn(List.of(resultadoDimension));
        when(baremoResolver.resolve(Mockito.eq(100L), Mockito.isNull(), Mockito.any(), Mockito.any()))
                .thenReturn(Optional.empty());

        ResultQueryService.IndividualResultView view = service.getAttemptResult(7L);

        assertThat(view.resultId()).isEqualTo(8L);
        assertThat(view.totalScore()).isEqualByComparingTo("42.00");
        assertThat(view.dimensions()).singleElement().satisfies(d -> {
            assertThat(d.name()).isEqualTo("Espacial");
            assertThat(d.category()).isEqualTo("Alto");
        });
        assertThat(view.disclaimer()).contains("no emite diagnosticos");
    }

    @Test
    void getAttemptResultInterpretaPuntajeTotalConBaremoGeneral() {
        Resultado resultado = new Resultado();
        resultado.setId(8L);
        resultado.setEstado("CALCULADO");
        resultado.setPuntajeTotalDirecto(new BigDecimal("100.00"));
        resultado.setIntento(intentoConVersion(3L));
        Baremo baremo = new Baremo();
        baremo.setId(6L);
        baremo.setCodigoBaremo("GENERAL");
        RangoBaremo rango = new RangoBaremo();
        rango.setId(8L);
        rango.setBaremo(baremo);
        rango.setCategoria("IQ 100");
        rango.setPercentil(new BigDecimal("100.00"));
        rango.setInterpretacion("Duro");
        rango.setRecomendacion(null);
        when(resultados.findByIntentoId(5L)).thenReturn(Optional.of(resultado));
        when(dimensiones.findByResultadoId(8L)).thenReturn(List.of());
        when(baremoResolver.resolve(Mockito.eq(3L), Mockito.isNull(), Mockito.any(), Mockito.eq(new BigDecimal("100.00"))))
                .thenReturn(Optional.of(new AppliedNorm(baremo, rango)));

        ResultQueryService.IndividualResultView view = service.getAttemptResult(5L);

        assertThat(view.dimensions()).isEmpty();
        assertThat(view.totalInterpretation()).isNotNull();
        assertThat(view.totalInterpretation().baremoCode()).isEqualTo("GENERAL");
        assertThat(view.totalInterpretation().category()).isEqualTo("IQ 100");
        assertThat(view.totalInterpretation().percentile()).isEqualByComparingTo("100.00");
        assertThat(view.totalInterpretation().interpretation()).isEqualTo("Duro");
    }

    @Test
    void getDimensionAveragesCargaDimensionesEnBatchParaEvitarConsultaPorResultado() {
        Resultado first = new Resultado();
        first.setId(8L);
        Resultado second = new Resultado();
        second.setId(9L);
        DimensionResultado dimension = new DimensionResultado();
        dimension.setId(3L);
        dimension.setNombreDimension("Espacial");
        ResultadoDimension firstDimension = new ResultadoDimension();
        firstDimension.setDimensionResultado(dimension);
        firstDimension.setPuntajeDirecto(new BigDecimal("14.00"));
        ResultadoDimension secondDimension = new ResultadoDimension();
        secondDimension.setDimensionResultado(dimension);
        secondDimension.setPuntajeDirecto(new BigDecimal("16.00"));
        when(resultados.findBySessionId(30L)).thenReturn(List.of(first, second));
        when(dimensiones.findByResultadoIdIn(List.of(8L, 9L))).thenReturn(List.of(firstDimension, secondDimension));

        List<ResultQueryService.DimensionAggregateView> averages =
                service.getDimensionAverages(new ResultQueryService.ResultFilter(30L));

        assertThat(averages).singleElement().satisfies(row -> {
            assertThat(row.dimensionId()).isEqualTo(3L);
            assertThat(row.count()).isEqualTo(2);
        });
        verify(dimensiones).findByResultadoIdIn(List.of(8L, 9L));
        verify(dimensiones, never()).findByResultadoId(8L);
        verify(dimensiones, never()).findByResultadoId(9L);
    }

    @Test
    void getDetailedAttemptResultConResultadoInexistente() {
        IntentoTest intento = Mockito.mock(IntentoTest.class);
        AsignacionTest asignacion = Mockito.mock(AsignacionTest.class);
        com.uam.psychoform.academic.model.Participante participante = Mockito.mock(com.uam.psychoform.academic.model.Participante.class);
        com.uam.psychoform.assessment.model.SesionAplicacion sesion = Mockito.mock(com.uam.psychoform.assessment.model.SesionAplicacion.class);
        com.uam.psychoform.instrument.model.VersionTest version = Mockito.mock(com.uam.psychoform.instrument.model.VersionTest.class);
        com.uam.psychoform.instrument.model.TestPsicologico test = Mockito.mock(com.uam.psychoform.instrument.model.TestPsicologico.class);

        when(intento.getAsignacion()).thenReturn(asignacion);
        when(asignacion.getParticipante()).thenReturn(participante);
        when(asignacion.getSesionAplicacion()).thenReturn(sesion);
        when(sesion.getVersionTest()).thenReturn(version);
        when(version.getTest()).thenReturn(test);

        when(participante.getNombres()).thenReturn("Gabriel");
        when(participante.getApellidos()).thenReturn("Pérez");
        when(participante.getCodigoParticipante()).thenReturn("2026-0001");
        when(intento.getEstado()).thenReturn(com.uam.psychoform.assessment.model.EstadoIntento.COMPLETADO);
        when(test.getNombreTest()).thenReturn("BFA");
        when(version.getNumeroVersion()).thenReturn("v1.0");

        when(intentos.findByIdWithAsignacionAndParticipanteAndSesion(7L)).thenReturn(Optional.of(intento));
        when(resultados.findByIntentoId(7L)).thenReturn(Optional.empty());
        when(sesionSubtests.findBySesionAplicacionIdWithSubtestOrderByNumeroOrdenAsc(Mockito.anyLong())).thenReturn(List.of());

        ResultQueryService.DetailedAttemptResultView view = service.getDetailedAttemptResult(7L);

        assertThat(view.participantName()).isEqualTo("Gabriel Pérez");
        assertThat(view.participantCode()).isEqualTo("2026-0001");
        assertThat(view.totalScore()).isNull();
    }

    @Test
    void getDetailedAttemptResultConResultadoExistente() {
        IntentoTest intento = Mockito.mock(IntentoTest.class);
        AsignacionTest asignacion = Mockito.mock(AsignacionTest.class);
        com.uam.psychoform.academic.model.Participante participante = Mockito.mock(com.uam.psychoform.academic.model.Participante.class);
        com.uam.psychoform.assessment.model.SesionAplicacion sesion = Mockito.mock(com.uam.psychoform.assessment.model.SesionAplicacion.class);
        com.uam.psychoform.instrument.model.VersionTest version = Mockito.mock(com.uam.psychoform.instrument.model.VersionTest.class);
        com.uam.psychoform.instrument.model.TestPsicologico test = Mockito.mock(com.uam.psychoform.instrument.model.TestPsicologico.class);

        when(intento.getAsignacion()).thenReturn(asignacion);
        when(asignacion.getParticipante()).thenReturn(participante);
        when(asignacion.getSesionAplicacion()).thenReturn(sesion);
        when(sesion.getVersionTest()).thenReturn(version);
        when(version.getTest()).thenReturn(test);

        when(participante.getNombres()).thenReturn("Silvio");
        when(participante.getApellidos()).thenReturn("Mora");
        when(participante.getCodigoParticipante()).thenReturn("2026-0002");
        when(intento.getEstado()).thenReturn(com.uam.psychoform.assessment.model.EstadoIntento.COMPLETADO);
        when(test.getNombreTest()).thenReturn("BFA");
        when(version.getNumeroVersion()).thenReturn("v1.0");

        Resultado resultado = new Resultado();
        resultado.setId(8L);
        resultado.setPuntajeTotalDirecto(new BigDecimal("35.00"));
        resultado.setEstado("CALCULADO");

        when(intentos.findByIdWithAsignacionAndParticipanteAndSesion(7L)).thenReturn(Optional.of(intento));
        when(resultados.findByIntentoId(7L)).thenReturn(Optional.of(resultado));
        when(dimensiones.findByResultadoId(8L)).thenReturn(List.of());
        when(calificaciones.findByResultadoId(8L)).thenReturn(List.of());
        when(sesionSubtests.findBySesionAplicacionIdWithSubtestOrderByNumeroOrdenAsc(Mockito.anyLong())).thenReturn(List.of());

        ResultQueryService.DetailedAttemptResultView view = service.getDetailedAttemptResult(7L);

        assertThat(view.participantName()).isEqualTo("Silvio Mora");
        assertThat(view.totalScore()).isEqualByComparingTo("35.00");
    }

    @Test
    void detalleConEstrategiaSinAciertosNoInformaCorrectasNiIncorrectasYMuestraElPuntaje() {
        DetalleEscenario d = detalleEscenario(com.uam.psychoform.instrument.model.TipoRespuesta.OPCION_UNICA);
        estrategiaDeLaVersion(d, "MATRIZ_DIMENSIONAL");
        resultadoConConteos(0, 100);
        d.calificacion.setEsCorrecta(null);
        d.calificacion.setPuntajeObtenido(BigDecimal.ZERO);

        ResultQueryService.DetailedAttemptResultView view = serviceWithStrategies().getDetailedAttemptResult(7L);

        assertThat(view.correctnessApplies()).isFalse();
        assertThat(view.correctCount()).isNull();
        assertThat(view.incorrectCount()).isNull();
        ResultQueryService.ResponseDetailView response = view.subtests().getFirst().items().getFirst().response();
        assertThat(response.graded()).isTrue();
        assertThat(response.scoreObtained()).isEqualByComparingTo("0");
        assertThat(response.isCorrect()).isNull();
    }

    @Test
    void detalleNoMuestraRevisionManualHeredadaSiLaEstrategiaNoLaAdmite() {
        DetalleEscenario d = detalleEscenario(com.uam.psychoform.instrument.model.TipoRespuesta.OPCION_UNICA);
        estrategiaDeLaVersion(d, "MATRIZ_DIMENSIONAL");
        d.respuesta.setRequiereRevisionManual(true);
        when(calificaciones.findByResultadoId(8L)).thenReturn(List.of());

        assertThat(serviceWithStrategies().getDetailedAttemptResult(7L).subtests().getFirst().items().getFirst()
                .response().requiresManualReview()).isFalse();

        estrategiaDeLaVersion(d, "CLAVE_SIMPLE");
        assertThat(serviceWithStrategies().getDetailedAttemptResult(7L).subtests().getFirst().items().getFirst()
                .response().requiresManualReview()).isTrue();
    }

    @Test
    void detalleConClaveSimpleSigueInformandoCorrectasEIncorrectas() {
        DetalleEscenario d = detalleEscenario(com.uam.psychoform.instrument.model.TipoRespuesta.OPCION_UNICA);
        estrategiaDeLaVersion(d, "CLAVE_SIMPLE");
        resultadoConConteos(9, 1);

        ResultQueryService.DetailedAttemptResultView view = serviceWithStrategies().getDetailedAttemptResult(7L);

        assertThat(view.correctnessApplies()).isTrue();
        assertThat(view.correctCount()).isEqualTo(9);
        assertThat(view.incorrectCount()).isEqualTo(1);
    }

    private ResultQueryService serviceWithStrategies() {
        return new ResultQueryService(asignaciones, intentos, resultados, dimensiones, sesionSubtests, items, opciones,
                claves, baremoResolver, java.time.Clock.systemUTC(), respuestas, opcionesSeleccionadas, calificaciones,
                imagenesItem, imagenesOpcion, new com.uam.psychoform.scoring.service.ScoringStrategyRegistry(List.of(
                        new com.uam.psychoform.scoring.service.strategy.ClaveSimpleScoringStrategy(),
                        new com.uam.psychoform.scoring.service.strategy.MatrizDimensionalScoringStrategy())));
    }

    private static void estrategiaDeLaVersion(DetalleEscenario d, String code) {
        com.uam.psychoform.instrument.model.EstrategiaCalificacion estrategia =
                new com.uam.psychoform.instrument.model.EstrategiaCalificacion();
        estrategia.setCodigo(code);
        d.respuesta.getIntento().getAsignacion().getSesionAplicacion().getVersionTest()
                .setEstrategiaCalificacion(estrategia);
    }

    private void resultadoConConteos(int correctas, int incorrectas) {
        Resultado resultado = new Resultado();
        resultado.setId(8L);
        resultado.setPuntajeTotalDirecto(BigDecimal.ZERO);
        resultado.setCantidadCorrectas(correctas);
        resultado.setCantidadIncorrectas(incorrectas);
        when(resultados.findByIntentoId(7L)).thenReturn(Optional.of(resultado));
    }

    @Test
    void detalleNoMarcaIncorrectoUnItemPendienteDeRevisionManualYUsaLaCalificacion() {
        DetalleEscenario d = detalleEscenario(com.uam.psychoform.instrument.model.TipoRespuesta.TEXTO_ABIERTO);
        d.calificacion.setRequiereRevisionManual(true);
        d.calificacion.setEsCorrecta(false);
        d.respuesta.setRequiereRevisionManual(false);

        ResultQueryService.ResponseDetailView pendiente = detalleDelItem(d);

        assertThat(pendiente.requiresManualReview()).isTrue();
        assertThat(pendiente.isCorrect()).isNull();

        // Ya adjudicada: la calificacion manda sobre la marca vieja de la respuesta (que sigue en true).
        d.calificacion.setRequiereRevisionManual(false);
        d.calificacion.setEsCorrecta(true);
        d.calificacion.setPuntajeObtenido(new BigDecimal("4.00"));
        d.respuesta.setRequiereRevisionManual(true);

        ResultQueryService.ResponseDetailView revisada = detalleDelItem(d);

        assertThat(revisada.requiresManualReview()).isFalse();
        assertThat(revisada.isCorrect()).isTrue();
        assertThat(revisada.scoreObtained()).isEqualByComparingTo("4.00");
    }

    @Test
    void detalleMarcaCorrectasLasOpcionesDelTextoEsperadoComoLaCalificacion() {
        DetalleEscenario d = detalleEscenario(com.uam.psychoform.instrument.model.TipoRespuesta.OPCION_MULTIPLE);
        d.opciones.addAll(List.of(opcion(1L, "A", d.item), opcion(2L, "B", d.item), opcion(3L, "C", d.item),
                opcion(4L, "D", d.item)));
        d.clave.setTextoEsperado("C, d");
        d.clave.setOpcionCorrecta(d.opciones.get(1)); // B: la precedencia manda sobre la opcion singular

        assertThat(opcionesCorrectas(d)).containsExactly("C", "D");
    }

    @Test
    void detalleUsaLasFilasDelConjuntoAntesQueElTextoEsperadoYLaOpcionSingular() {
        DetalleEscenario d = detalleEscenario(com.uam.psychoform.instrument.model.TipoRespuesta.OPCION_MULTIPLE);
        d.opciones.addAll(List.of(opcion(1L, "A", d.item), opcion(2L, "B", d.item), opcion(3L, "C", d.item)));
        d.clave.setTextoEsperado("B");
        d.clave.setOpcionCorrecta(d.opciones.get(1));
        when(claves.findOptionSetRowsByKeyIds(List.of(41L))).thenReturn(List.<Object[]>of(
                new Object[] {41L, 1L}, new Object[] {41L, 3L}));

        assertThat(opcionesCorrectas(d)).containsExactly("A", "C");
    }

    @Test
    void detalleDeOpcionUnicaMarcaLaOpcionCorrectaSingular() {
        DetalleEscenario d = detalleEscenario(com.uam.psychoform.instrument.model.TipoRespuesta.OPCION_UNICA);
        d.opciones.addAll(List.of(opcion(1L, "A", d.item), opcion(2L, "B", d.item)));
        d.clave.setTextoEsperado("A");
        d.clave.setOpcionCorrecta(d.opciones.get(1));

        assertThat(opcionesCorrectas(d)).containsExactly("B");
    }

    @Test
    void detalleSinAciertosNoMarcaOpcionesCorrectasAunqueHayaUnaClaveGuardada() {
        DetalleEscenario d = detalleEscenario(com.uam.psychoform.instrument.model.TipoRespuesta.OPCION_UNICA);
        d.opciones.addAll(List.of(opcion(1L, "A", d.item), opcion(2L, "B", d.item)));
        d.clave.setOpcionCorrecta(d.opciones.get(1));
        estrategiaDeLaVersion(d, "MATRIZ_DIMENSIONAL");

        assertThat(serviceWithStrategies().getDetailedAttemptResult(7L).subtests().getFirst().items().getFirst()
                .options()).noneMatch(ResultQueryService.OptionDetailedResponseView::isCorrect);

        estrategiaDeLaVersion(d, "CLAVE_SIMPLE");
        assertThat(serviceWithStrategies().getDetailedAttemptResult(7L).subtests().getFirst().items().getFirst()
                .options()).filteredOn(ResultQueryService.OptionDetailedResponseView::isCorrect)
                .extracting(ResultQueryService.OptionDetailedResponseView::code).containsExactly("B");
    }

    private List<String> opcionesCorrectas(DetalleEscenario d) {
        return service.getDetailedAttemptResult(7L).subtests().getFirst().items().getFirst().options().stream()
                .filter(ResultQueryService.OptionDetailedResponseView::isCorrect)
                .map(ResultQueryService.OptionDetailedResponseView::code)
                .toList();
    }

    private static com.uam.psychoform.instrument.model.OpcionItem opcion(long id, String code,
            com.uam.psychoform.instrument.model.Item item) {
        com.uam.psychoform.instrument.model.OpcionItem option = new com.uam.psychoform.instrument.model.OpcionItem();
        option.setId(id);
        option.setItem(item);
        option.setCodigoOpcion(code);
        option.setTextoOpcion("Opcion " + code);
        option.setNumeroOrden((int) id);
        return option;
    }

    private ResultQueryService.ResponseDetailView detalleDelItem(DetalleEscenario d) {
        return service.getDetailedAttemptResult(7L).subtests().getFirst().items().getFirst().response();
    }

    private final class DetalleEscenario {
        com.uam.psychoform.assessment.model.RespuestaItem respuesta;
        com.uam.psychoform.scoring.model.CalificacionRespuesta calificacion;
        com.uam.psychoform.instrument.model.ClaveRespuesta clave;
        com.uam.psychoform.instrument.model.Item item;
        java.util.List<com.uam.psychoform.instrument.model.OpcionItem> opciones = new java.util.ArrayList<>();
    }

    /** Intento 7 con un subtest, un item del tipo dado, su respuesta, su calificacion y su clave oficial. */
    private DetalleEscenario detalleEscenario(com.uam.psychoform.instrument.model.TipoRespuesta tipo) {
        DetalleEscenario d = new DetalleEscenario();
        IntentoTest intento = Mockito.mock(IntentoTest.class);
        AsignacionTest asignacion = Mockito.mock(AsignacionTest.class);
        com.uam.psychoform.academic.model.Participante participante = new com.uam.psychoform.academic.model.Participante();
        participante.setNombres("Ana");
        participante.setApellidos("Lopez");
        participante.setCodigoParticipante("2026-0003");
        com.uam.psychoform.assessment.model.SesionAplicacion sesion = new com.uam.psychoform.assessment.model.SesionAplicacion();
        sesion.setId(5L);
        VersionTest version = new VersionTest();
        version.setId(100L);
        version.setNumeroVersion("v1.0");
        com.uam.psychoform.instrument.model.TestPsicologico test = new com.uam.psychoform.instrument.model.TestPsicologico();
        test.setNombreTest("BFA");
        version.setTest(test);
        sesion.setVersionTest(version);
        when(intento.getAsignacion()).thenReturn(asignacion);
        when(asignacion.getParticipante()).thenReturn(participante);
        when(asignacion.getSesionAplicacion()).thenReturn(sesion);
        when(intento.getEstado()).thenReturn(com.uam.psychoform.assessment.model.EstadoIntento.COMPLETADO);

        com.uam.psychoform.instrument.model.Subtest subtest = new com.uam.psychoform.instrument.model.Subtest();
        subtest.setId(11L);
        subtest.setNombreSubtest("Verbal");
        subtest.setCodigoSubtest("VERB");
        com.uam.psychoform.assessment.model.SesionSubtest sesionSubtest = new com.uam.psychoform.assessment.model.SesionSubtest();
        sesionSubtest.setSubtest(subtest);
        sesionSubtest.setNumeroOrden(1);
        d.item = new com.uam.psychoform.instrument.model.Item();
        d.item.setId(21L);
        d.item.setSubtest(subtest);
        d.item.setCodigoItem("V-1");
        d.item.setNumeroOrden(1);
        d.item.setEnunciado("Pregunta");
        d.item.setTipoItem(com.uam.psychoform.instrument.model.TipoItem.values()[0]);
        d.item.setTipoRespuesta(tipo);
        d.item.setEsObligatorio(true);

        d.respuesta = new com.uam.psychoform.assessment.model.RespuestaItem();
        d.respuesta.setId(31L);
        d.respuesta.setItem(d.item);
        d.respuesta.setIntento(intento);
        d.calificacion = new com.uam.psychoform.scoring.model.CalificacionRespuesta();
        d.calificacion.setRespuesta(d.respuesta);
        d.calificacion.setPuntajeObtenido(BigDecimal.ZERO);
        d.clave = new com.uam.psychoform.instrument.model.ClaveRespuesta();
        d.clave.setId(41L);
        d.clave.setItem(d.item);

        Resultado resultado = new Resultado();
        resultado.setId(8L);
        resultado.setPuntajeTotalDirecto(BigDecimal.ZERO);
        when(intentos.findByIdWithAsignacionAndParticipanteAndSesion(7L)).thenReturn(Optional.of(intento));
        when(resultados.findByIntentoId(7L)).thenReturn(Optional.of(resultado));
        when(dimensiones.findByResultadoId(8L)).thenReturn(List.of());
        when(calificaciones.findByResultadoId(8L)).thenReturn(List.of(d.calificacion));
        when(sesionSubtests.findBySesionAplicacionIdWithSubtestOrderByNumeroOrdenAsc(5L)).thenReturn(List.of(sesionSubtest));
        when(items.findBySubtestIdInAndEstadoOrderBySubtestAndItemOrder(Mockito.anyCollection(), Mockito.any()))
                .thenReturn(List.of(d.item));
        when(opciones.findByItemIdInAndEstadoOrderByItemAndOptionOrder(Mockito.anyCollection(), Mockito.any()))
                .thenAnswer(invocation -> d.opciones);
        when(claves.findOfficialKeysByVersionId(100L)).thenReturn(List.of(d.clave));
        when(respuestas.findByIntentoIdWithItem(7L)).thenReturn(List.of(d.respuesta));
        return d;
    }

    private static IntentoTest intentoConVersion(Long versionId) {
        VersionTest version = new VersionTest();
        version.setId(versionId);
        SesionAplicacion sesion = new SesionAplicacion();
        sesion.setVersionTest(version);
        AsignacionTest asignacion = new AsignacionTest();
        asignacion.setSesionAplicacion(sesion);
        IntentoTest intento = new IntentoTest();
        intento.setAsignacion(asignacion);
        return intento;
    }
}
