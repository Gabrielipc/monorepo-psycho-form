package com.uam.psychoform.scoring.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.uam.psychoform.academic.model.Participante;
import com.uam.psychoform.assessment.model.AsignacionTest;
import com.uam.psychoform.assessment.model.IntentoTest;
import com.uam.psychoform.assessment.model.RespuestaItem;
import com.uam.psychoform.assessment.repository.RespuestaItemRepository;
import com.uam.psychoform.assessment.repository.IntentoTestRepository;
import com.uam.psychoform.audit.service.AuditLogService;
import com.uam.psychoform.assessment.model.SesionAplicacion;
import com.uam.psychoform.instrument.model.Baremo;
import com.uam.psychoform.instrument.model.ClaveRespuesta;
import com.uam.psychoform.instrument.model.DimensionResultado;
import com.uam.psychoform.instrument.model.EstrategiaCalificacion;
import com.uam.psychoform.instrument.model.TipoReglaCalificacion;
import com.uam.psychoform.instrument.model.TipoRespuesta;
import com.uam.psychoform.instrument.model.RangoBaremo;
import com.uam.psychoform.instrument.model.Subtest;
import com.uam.psychoform.instrument.model.VersionTest;
import com.uam.psychoform.instrument.model.ReglaCalificacion;
import com.uam.psychoform.instrument.repository.BaremoRepository;
import com.uam.psychoform.instrument.repository.ClaveRespuestaLookupRepository;
import com.uam.psychoform.instrument.repository.RangoBaremoRepository;
import com.uam.psychoform.scoring.model.CalificacionRespuesta;
import com.uam.psychoform.scoring.model.Resultado;
import com.uam.psychoform.scoring.model.ResultadoDimension;
import com.uam.psychoform.scoring.repository.CalificacionRespuestaRepository;
import com.uam.psychoform.scoring.repository.ResultadoDimensionRepository;
import com.uam.psychoform.scoring.repository.ResultadoRepository;
import com.uam.psychoform.instrument.model.Item;
import com.uam.psychoform.scoring.model.EstadoRevisionManual;
import com.uam.psychoform.scoring.model.RevisionManualRespuesta;
import com.uam.psychoform.scoring.repository.RevisionManualRespuestaRepository;
import com.uam.psychoform.scoring.service.strategy.AnswerKey;
import com.uam.psychoform.scoring.service.strategy.ClaveSimpleScoringStrategy;
import com.uam.psychoform.scoring.service.strategy.MatrizDimensionalScoringStrategy;
import com.uam.psychoform.scoring.service.strategy.ScoringContext;
import com.uam.psychoform.scoring.service.strategy.ScoringContextBuilder;
import com.uam.psychoform.security.CurrentActor;
import com.uam.psychoform.security.model.Usuario;
import com.uam.psychoform.security.repository.UsuarioRepository;
import java.lang.reflect.Method;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.security.access.prepost.PreAuthorize;

class ManualReviewServiceTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-06-24T12:00:00Z"), ZoneOffset.UTC);

    private final RevisionManualRespuestaRepository reviews = Mockito.mock(RevisionManualRespuestaRepository.class);
    private final RespuestaItemRepository answers = Mockito.mock(RespuestaItemRepository.class);
    private final IntentoTestRepository attempts = Mockito.mock(IntentoTestRepository.class);
    private final ResultadoRepository results = Mockito.mock(ResultadoRepository.class);
    private final CalificacionRespuestaRepository gradings = Mockito.mock(CalificacionRespuestaRepository.class);
    private final ResultadoDimensionRepository dimensionResults = Mockito.mock(ResultadoDimensionRepository.class);
    private final ClaveRespuestaLookupRepository keys = Mockito.mock(ClaveRespuestaLookupRepository.class);
    private final UsuarioRepository users = Mockito.mock(UsuarioRepository.class);
    private final CurrentActor currentActor = Mockito.mock(CurrentActor.class);
    private final AuditLogService audit = Mockito.mock(AuditLogService.class);
    private final BaremoRepository baremos = Mockito.mock(BaremoRepository.class);
    private final RangoBaremoRepository rangosBaremo = Mockito.mock(RangoBaremoRepository.class);
    private final ScoringContextLoader loader = Mockito.mock(ScoringContextLoader.class);
    private final ScoringResultWriter writer = new ScoringResultWriter(results, gradings, dimensionResults, reviews,
            new BaremoResolver(baremos, rangosBaremo), EntityReferences.entityManager(), CLOCK);
    private final ResultRecalculator recalculator = new ResultRecalculator(
            new ScoringStrategyRegistry(List.of(new ClaveSimpleScoringStrategy())), loader, writer);
    private final ManualReviewService service = new ManualReviewService(reviews, answers, attempts, results, gradings,
            keys, recalculator, users, currentActor, audit, CLOCK);

    @Test
    void metodosExponenPermisosCorrectos() throws Exception {
        Method pending = ManualReviewService.class.getMethod("pending");
        Method createPending = ManualReviewService.class.getMethod("createPendingForAnswer", Long.class);
        Method resolve = ManualReviewService.class.getMethod("resolve", Long.class, ManualReviewService.ReviewCommand.class);

        assertThat(pending.getAnnotation(PreAuthorize.class).value())
                .isEqualTo("hasAuthority('PERM_CALIFICACION_EJECUTAR') or hasAuthority('PERM_RESULTADO_VER')");
        assertThat(createPending.getAnnotation(PreAuthorize.class).value())
                .isEqualTo("hasAuthority('PERM_CALIFICACION_EJECUTAR')");
        assertThat(resolve.getAnnotation(PreAuthorize.class).value())
                .isEqualTo("hasAuthority('PERM_CALIFICACION_EJECUTAR')");
    }

    @Test
    void createPendingForAnswerMarcaRespuestaYCreaRevisionPendiente() {
        RespuestaItem answer = answerGraph(44L);
        when(answers.findById(44L)).thenReturn(Optional.of(answer));
        when(attempts.findByIdForUpdate(33L)).thenReturn(Optional.of(answer.getIntento()));

        ManualReviewService.PendingReviewView view = service.createPendingForAnswer(44L);

        assertThat(answer.getRequiereRevisionManual()).isTrue();
        assertThat(view.answerId()).isEqualTo(44L);
        assertThat(view.status()).isEqualTo("PENDIENTE");
        verify(reviews).saveAndFlush(Mockito.argThat(review -> review.getRespuesta() == answer
                && review.getEstado() == EstadoRevisionManual.PENDIENTE
                && review.getCreadoEn().equals(CLOCK.instant().atZone(ZoneOffset.UTC).toLocalDateTime())));
        verify(answers).saveAndFlush(answer);
    }

    @Test
    void createPendingForAnswerRecalculaElResultadoSiElIntentoYaEstaCalificado() {
        Escenario e = escenario(1);
        RespuestaItem answer = e.gradingList.get(0).getRespuesta();
        when(answers.findById(answer.getId())).thenReturn(Optional.of(answer));
        when(attempts.findByIdForUpdate(33L)).thenReturn(Optional.of(answer.getIntento()));

        service.createPendingForAnswer(answer.getId());

        verify(loader).load(e.result.getIntento());
        verify(results).save(e.result);
        assertThat(e.result.getCantidadPendientesRevision()).isEqualTo(1);
    }

    @Test
    void createPendingForAnswerRechazaEstrategiasSinRevisionManual() {
        RespuestaItem answer = answerWithStrategy(44L, MatrizDimensionalScoringStrategy.CODE);
        when(answers.findById(44L)).thenReturn(Optional.of(answer));

        assertThatThrownBy(() -> serviceWithStrategies().createPendingForAnswer(44L))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("MATRIZ_DIMENSIONAL no admite revision manual");

        assertThat(answer.getRequiereRevisionManual()).isFalse();
        verify(reviews, Mockito.never()).saveAndFlush(Mockito.any());
        verify(answers, Mockito.never()).saveAndFlush(Mockito.any());
        Mockito.verifyNoInteractions(attempts);
    }

    @Test
    void createPendingForAnswerConClaveSimpleMantieneElFlujo() {
        RespuestaItem answer = answerWithStrategy(44L, ClaveSimpleScoringStrategy.CODE);
        when(answers.findById(44L)).thenReturn(Optional.of(answer));
        when(attempts.findByIdForUpdate(33L)).thenReturn(Optional.of(answer.getIntento()));

        ManualReviewService.PendingReviewView view = serviceWithStrategies().createPendingForAnswer(44L);

        assertThat(view.status()).isEqualTo("PENDIENTE");
        assertThat(answer.getRequiereRevisionManual()).isTrue();
        verify(reviews).saveAndFlush(Mockito.any());
    }

    @Test
    void resolverUnaRevisionHeredadaDeUnaEstrategiaSinRevisionManualResponde409() {
        RevisionManualRespuesta review = new RevisionManualRespuesta();
        review.setId(90L);
        review.setEstado(EstadoRevisionManual.PENDIENTE);
        review.setRespuesta(answerWithStrategy(44L, MatrizDimensionalScoringStrategy.CODE));
        when(reviews.findById(90L)).thenReturn(Optional.of(review));

        assertThatThrownBy(() -> serviceWithStrategies().resolve(90L,
                new ManualReviewService.ReviewCommand(new BigDecimal("1.00"), "ok", true)))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("no admite revision manual");

        assertThat(review.getEstado()).isEqualTo(EstadoRevisionManual.PENDIENTE);
        Mockito.verifyNoInteractions(attempts, results);
        verify(reviews, Mockito.never()).save(Mockito.any());
    }

    @Test
    void laBandejaOmiteRevisionesHeredadasDeEstrategiasSinRevisionManual() {
        RevisionManualRespuesta matriz = new RevisionManualRespuesta();
        matriz.setId(91L);
        matriz.setEstado(EstadoRevisionManual.PENDIENTE);
        matriz.setRespuesta(answerWithStrategy(44L, MatrizDimensionalScoringStrategy.CODE));
        RevisionManualRespuesta clave = new RevisionManualRespuesta();
        clave.setId(92L);
        clave.setEstado(EstadoRevisionManual.PENDIENTE);
        clave.setRespuesta(answerWithStrategy(45L, ClaveSimpleScoringStrategy.CODE));
        when(reviews.findPendingWithAnswerContext(Mockito.anyCollection())).thenReturn(List.of(matriz, clave));

        assertThat(serviceWithStrategies().pending()).extracting(ManualReviewService.PendingReviewView::reviewId)
                .containsExactly(92L);
    }

    private ManualReviewService serviceWithStrategies() {
        return new ManualReviewService(reviews, answers, attempts, results, gradings, keys, recalculator, users,
                currentActor, audit, CLOCK, new ScoringStrategyRegistry(
                        List.of(new ClaveSimpleScoringStrategy(), new MatrizDimensionalScoringStrategy())));
    }

    private static RespuestaItem answerWithStrategy(Long answerId, String strategyCode) {
        RespuestaItem answer = answerGraph(answerId);
        com.uam.psychoform.instrument.model.EstrategiaCalificacion estrategia =
                new com.uam.psychoform.instrument.model.EstrategiaCalificacion();
        estrategia.setCodigo(strategyCode);
        com.uam.psychoform.instrument.model.VersionTest version = new com.uam.psychoform.instrument.model.VersionTest();
        version.setEstrategiaCalificacion(estrategia);
        com.uam.psychoform.assessment.model.SesionAplicacion session =
                new com.uam.psychoform.assessment.model.SesionAplicacion();
        session.setVersionTest(version);
        answer.getIntento().getAsignacion().setSesionAplicacion(session);
        return answer;
    }

    @Test
    void resolveAsignaPuntajeRevisorYAuditoria() {
        Escenario e = escenario(2);
        e.reviewerStubs();

        ManualReviewService.PendingReviewView view = service.resolve(e.reviews.get(0).getId(),
                new ManualReviewService.ReviewCommand(new BigDecimal("4.50"), "Correcto", true));

        assertThat(view.status()).isEqualTo("REVISADO");
        assertThat(e.reviews.get(0).getPuntajeAsignado()).isEqualByComparingTo("4.50");
        assertThat(e.reviews.get(0).getRevisadoPor()).isSameAs(e.reviewer);
        verify(reviews).saveAndFlush(e.reviews.get(0));
        verify(audit).recordTrusted(Mockito.argThat(event -> event.action().equals("REVISION_MANUAL_GUARDADA")
                && event.entity().equals("revision_manual_respuesta")
                && event.entityId().equals(String.valueOf(e.reviews.get(0).getId()))));
    }

    @Test
    void resolverUnaSolaRevisionAplicaSuPuntajeYSigueRequiriendoRevision() {
        Escenario e = escenario(2);
        e.reviewerStubs();

        service.resolve(e.reviews.get(0).getId(), new ManualReviewService.ReviewCommand(new BigDecimal("4.50"), "ok", true));

        assertThat(e.gradingList.get(0).getPuntajeObtenido()).isEqualByComparingTo("4.50");
        assertThat(e.gradingList.get(0).getEsCorrecta()).isTrue();
        assertThat(e.gradingList.get(0).getRequiereRevisionManual()).isFalse();
        assertThat(e.gradingList.get(1).getRequiereRevisionManual()).isTrue();
        assertThat(e.result.getPuntajeTotalDirecto()).isEqualByComparingTo("4.50");
        assertThat(e.result.getCantidadCorrectas()).isEqualTo(1);
        assertThat(e.result.getCantidadIncorrectas()).isEqualTo(1);
        assertThat(e.result.getCantidadPendientesRevision()).isEqualTo(1);
        assertThat(e.result.getRequiereRevisionManual()).isTrue();
        assertThat(e.dimension.getRequiereRevisionManual()).isTrue();
    }

    @Test
    void resolverTodasLasRevisionesIncluyeSusPuntajesYQuitaLaMarcaDeRevision() {
        Escenario e = escenario(2);
        e.reviewerStubs();

        service.resolve(e.reviews.get(0).getId(), new ManualReviewService.ReviewCommand(new BigDecimal("4.50"), "ok", true));
        service.resolve(e.reviews.get(1).getId(), new ManualReviewService.ReviewCommand(BigDecimal.ZERO, "nada", true));

        assertThat(e.result.getPuntajeTotalDirecto()).isEqualByComparingTo("4.50");
        assertThat(e.result.getCantidadCorrectas()).isEqualTo(1);
        assertThat(e.result.getCantidadIncorrectas()).isEqualTo(1);
        assertThat(e.result.getCantidadPendientesRevision()).isZero();
        assertThat(e.result.getRequiereRevisionManual()).isFalse();
        assertThat(e.dimension.getRequiereRevisionManual()).isFalse();
        assertThat(e.gradingList.get(1).getEsCorrecta()).isFalse();
        verify(results, Mockito.atLeastOnce()).save(e.result);
    }

    @Test
    void volverAResolverUnaRevisionRevisadaRecalculaConElNuevoPuntaje() {
        Escenario e = escenario(2);
        e.reviewerStubs();

        service.resolve(e.reviews.get(0).getId(), new ManualReviewService.ReviewCommand(new BigDecimal("4.50"), "ok", true));
        service.resolve(e.reviews.get(0).getId(), new ManualReviewService.ReviewCommand(new BigDecimal("2.00"), "ajuste", true));

        assertThat(e.result.getPuntajeTotalDirecto()).isEqualByComparingTo("2.00");
        assertThat(e.result.getCantidadPendientesRevision()).isEqualTo(1);
    }

    @Test
    void observarNoAplicaPuntajeYSigueContandoComoPendiente() {
        Escenario e = escenario(2);
        e.reviewerStubs();

        ManualReviewService.PendingReviewView view = service.resolve(e.reviews.get(0).getId(),
                new ManualReviewService.ReviewCommand(new BigDecimal("3.00"), "falta detalle", false));

        assertThat(view.status()).isEqualTo("OBSERVADO");
        assertThat(e.gradingList.get(0).getPuntajeObtenido()).isEqualByComparingTo("0");
        assertThat(e.gradingList.get(0).getRequiereRevisionManual()).isTrue();
        assertThat(e.result.getPuntajeTotalDirecto()).isEqualByComparingTo("0");
        assertThat(e.result.getCantidadPendientesRevision()).isEqualTo(2);
        assertThat(e.result.getRequiereRevisionManual()).isTrue();
    }

    @Test
    void observarUnaRevisionYaRevisadaRevierteElPuntajeAplicado() {
        Escenario e = escenario(2);
        e.reviewerStubs();

        service.resolve(e.reviews.get(0).getId(), new ManualReviewService.ReviewCommand(new BigDecimal("4.50"), "ok", true));
        service.resolve(e.reviews.get(0).getId(), new ManualReviewService.ReviewCommand(null, "revisar de nuevo", false));

        assertThat(e.result.getPuntajeTotalDirecto()).isEqualByComparingTo("0");
        assertThat(e.result.getCantidadPendientesRevision()).isEqualTo(2);
    }

    @Test
    void resolverSinResultadoDelIntentoResponde409() {
        Escenario e = escenario(1);
        e.reviewerStubs();
        when(results.findByIntentoId(33L)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.resolve(e.reviews.get(0).getId(),
                new ManualReviewService.ReviewCommand(new BigDecimal("1"), "x", true)))
                .isInstanceOf(IllegalStateException.class);
        verify(reviews, never()).save(Mockito.any());
    }

    @Test
    void resolverValidaQueElPuntajeNoSeaNegativoNiSuperePuntajeDeLaClave() {
        Escenario e = escenario(1);
        e.reviewerStubs();

        assertThatThrownBy(() -> service.resolve(e.reviews.get(0).getId(),
                new ManualReviewService.ReviewCommand(new BigDecimal("-0.01"), "x", true)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.resolve(e.reviews.get(0).getId(),
                new ManualReviewService.ReviewCommand(new BigDecimal("5.01"), "x", true)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.resolve(e.reviews.get(0).getId(),
                new ManualReviewService.ReviewCommand(null, "x", true)))
                .isInstanceOf(IllegalArgumentException.class);
        verify(reviews, never()).save(Mockito.any());

        // el maximo exacto es valido
        service.resolve(e.reviews.get(0).getId(), new ManualReviewService.ReviewCommand(new BigDecimal("5.00"), "x", true));
        assertThat(e.result.getPuntajeTotalDirecto()).isEqualByComparingTo("5.00");
    }

    @Test
    void createPendingForAnswerEsIdempotente() {
        RespuestaItem answer = answerGraph(44L);
        RevisionManualRespuesta existing = new RevisionManualRespuesta();
        existing.setId(9L);
        existing.setRespuesta(answer);
        existing.setEstado(EstadoRevisionManual.REVISADO);
        existing.setCreadoEn(CLOCK.instant().atZone(ZoneOffset.UTC).toLocalDateTime());
        when(answers.findById(44L)).thenReturn(Optional.of(answer));
        when(attempts.findByIdForUpdate(33L)).thenReturn(Optional.of(answer.getIntento()));
        when(reviews.findByRespuestaId(44L)).thenReturn(Optional.of(existing));

        assertThat(service.createPendingForAnswer(44L).status()).isEqualTo("REVISADO");
        verify(reviews, never()).save(Mockito.any());
    }

    /** Intento 33 con n respuestas de revision manual (puntaje maximo 5.00 cada una) y su resultado. */
    private Escenario escenario(int n) {
        Escenario e = new Escenario();
        e.result = new Resultado();
        e.result.setId(70L);
        e.result.setPuntajeTotalDirecto(BigDecimal.ZERO);
        e.result.setCantidadItems(n);
        e.result.setCantidadCorrectas(0);
        e.result.setCantidadIncorrectas(n);
        e.result.setCantidadPendientesRevision(n);
        e.result.setRequiereRevisionManual(true);
        e.dimension = new ResultadoDimension();
        e.dimension.setRequiereRevisionManual(true);
        e.dimension.setDimensionResultado(dimensionOfSubtest());
        ReglaCalificacion regla = new ReglaCalificacion();
        regla.setId(80L);
        for (int i = 0; i < n; i++) {
            RespuestaItem answer = answerGraph(44L + i);
            answer.getItem().setId(22L + i);
            e.result.setIntento(answer.getIntento());
            CalificacionRespuesta grading = new CalificacionRespuesta();
            grading.setRespuesta(answer);
            grading.setReglaCalificacion(regla);
            grading.setPuntajeObtenido(BigDecimal.ZERO);
            grading.setEsCorrecta(false);
            grading.setRequiereRevisionManual(true);
            e.gradingList.add(grading);
            RevisionManualRespuesta review = new RevisionManualRespuesta();
            review.setId(55L + i);
            review.setRespuesta(answer);
            review.setEstado(EstadoRevisionManual.PENDIENTE);
            review.setCreadoEn(CLOCK.instant().atZone(ZoneOffset.UTC).toLocalDateTime());
            e.reviews.add(review);
            when(reviews.findById(review.getId())).thenReturn(Optional.of(review));
            ClaveRespuesta clave = new ClaveRespuesta();
            clave.setPuntaje(new BigDecimal("5.00"));
            when(keys.findFirstByReglaCalificacionIdAndItemId(80L, answer.getItem().getId()))
                    .thenReturn(Optional.of(clave));
        }
        EstrategiaCalificacion estrategia = new EstrategiaCalificacion();
        estrategia.setCodigo("CLAVE_SIMPLE");
        VersionTest version = new VersionTest();
        version.setId(100L);
        version.setEstrategiaCalificacion(estrategia);
        SesionAplicacion sesion = new SesionAplicacion();
        sesion.setVersionTest(version);
        e.result.getIntento().getAsignacion().setSesionAplicacion(sesion);
        when(loader.load(Mockito.any())).thenAnswer(invocation -> liveContext(e));
        when(results.findByIntentoId(33L)).thenReturn(Optional.of(e.result));
        when(attempts.findByIdForUpdate(33L)).thenReturn(Optional.of(e.result.getIntento()));
        when(gradings.findByResultadoId(70L)).thenReturn(e.gradingList);
        when(reviews.findByRespuestaIntentoId(33L)).thenReturn(e.reviews);
        when(dimensionResults.findByResultadoId(70L)).thenReturn(List.of(e.dimension));
        return e;
    }

    private final class Escenario {
        final Usuario reviewer = new Usuario();
        final List<CalificacionRespuesta> gradingList = new java.util.ArrayList<>();
        final List<RevisionManualRespuesta> reviews = new java.util.ArrayList<>();
        Resultado result;
        ResultadoDimension dimension;
        /** Si no es nulo, hay un item automatico del subtest cuya opcion aporta esos puntos por la matriz. */
        String autoPoints;
        /** Si es true, el primer item manual tiene una opcion elegida con 4.00 en la matriz (excluida por manual). */
        boolean manualMatrix;

        void reviewerStubs() {
            UUID reviewerId = UUID.randomUUID();
            reviewer.setId(reviewerId);
            when(currentActor.usuarioId()).thenReturn(reviewerId);
            when(users.findById(reviewerId)).thenReturn(Optional.of(reviewer));
        }
    }

    @Test
    void pendingDevuelveRevisionesPendientesOrdenadasComoRepositorio() {
        RevisionManualRespuesta review = new RevisionManualRespuesta();
        review.setId(55L);
        review.setRespuesta(answerGraph(44L));
        review.setEstado(EstadoRevisionManual.PENDIENTE);
        review.setCreadoEn(CLOCK.instant().atZone(ZoneOffset.UTC).toLocalDateTime());
        when(reviews.findPendingWithAnswerContext(List.of(EstadoRevisionManual.PENDIENTE, EstadoRevisionManual.OBSERVADO)))
                .thenReturn(List.of(review));

        assertThat(service.pending()).singleElement().satisfies(view -> {
            assertThat(view.reviewId()).isEqualTo(55L);
            assertThat(view.answerId()).isEqualTo(44L);
            assertThat(view.participantName()).isEqualTo("Ana Lopez");
        });
        verify(reviews).findPendingWithAnswerContext(List.of(EstadoRevisionManual.PENDIENTE, EstadoRevisionManual.OBSERVADO));
        verify(reviews, never()).findByEstadoOrderByCreadoEnAsc(EstadoRevisionManual.PENDIENTE);
    }

    private static DimensionResultado dimensionOfSubtest() {
        Subtest subtest = new Subtest();
        subtest.setId(5L);
        DimensionResultado dimension = new DimensionResultado();
        dimension.setId(60L);
        dimension.setSubtest(subtest);
        return dimension;
    }

    /**
     * Contexto de calificacion con el estado actual del escenario (las revisiones que el servicio va guardando): items
     * manuales del subtest 5 con clave de 5.00, dimension 60 vinculada al subtest y, segun el escenario, matriz.
     */
    private static ScoringContext liveContext(Escenario e) {
        ScoringContextBuilder b = ScoringContextBuilder.forVersion(100L, "CLAVE_SIMPLE").subtest(5L, "S5")
                .rule(80L, null, null, TipoReglaCalificacion.CLAVE_ITEM, 1, null)
                .dimension(60L, "D60", 5L, 1);
        for (int i = 0; i < e.gradingList.size(); i++) {
            RespuestaItem answer = e.gradingList.get(i).getRespuesta();
            long itemId = answer.getItem().getId();
            b.item(itemId, 5L, "ITEM-" + itemId, TipoRespuesta.TEXTO_ABIERTO)
                    .key(new AnswerKey(1000L + itemId, 80L, itemId, null, null, null, null, new BigDecimal("5.00"),
                            true, java.util.Set.of()));
            if (e.manualMatrix && i == 0) {
                b.option(itemId, 23L, "A").matrix(23L, 60L, "4.00", "1")
                        .answerOptions(itemId, answer.getId(), 23L);
            } else {
                b.answerText(itemId, answer.getId(), "Respuesta");
            }
            RevisionManualRespuesta review = e.reviews.get(i);
            b.review(itemId, review.getEstado(),
                    review.getPuntajeAsignado() == null ? null : review.getPuntajeAsignado().toPlainString());
        }
        if (e.autoPoints != null) {
            b.item(90L, 5L, "AUTO", TipoRespuesta.OPCION_UNICA).option(90L, 91L, "A").option(90L, 92L, "B")
                    .keyForOption(90L, 92L, "1.00").matrix(91L, 60L, e.autoPoints, "1")
                    .answerOptions(90L, 99L, 91L);
        }
        return b.context();
    }

    /**
     * Subtest 5 / dimension 60 de la version 100 con baremo (Bajo 0-3, Medio 3.01-10, Alto 10.01-20). Los items
     * manuales pertenecen al subtest y el primero tiene una opcion elegida con 4.00 en la matriz de la dimension
     * (aporte automatico que la regla vigente excluye). Si {@code autoPoints} no es nulo, se agrega una respuesta
     * automatica del subtest que aporta esos puntos por la matriz.
     */
    private DimensionResultado subtestSetup(Escenario e, String autoPoints) {
        e.autoPoints = autoPoints;
        e.manualMatrix = true;
        DimensionResultado dimension = e.dimension.getDimensionResultado();
        Baremo baremo = new Baremo();
        baremo.setId(70L);
        baremo.setDimensionResultado(dimension);
        when(baremos.findCandidatesByDimensions(Mockito.eq(100L), Mockito.anyCollection())).thenReturn(List.of(baremo));
        when(rangosBaremo.findByBaremoIdInOrderByBaremoAndRangeOrder(Mockito.anyCollection())).thenReturn(List.of(
                rango(baremo, "0", "3", "Bajo"), rango(baremo, "3.01", "10", "Medio"), rango(baremo, "10.01", "20", "Alto")));
        return dimension;
    }

    private ManualReviewService.ReviewCommand approve(String score) {
        return new ManualReviewService.ReviewCommand(new BigDecimal(score), "ok", true);
    }

    private ManualReviewService.ReviewCommand observe() {
        return new ManualReviewService.ReviewCommand(null, "revisar de nuevo", false);
    }

    @Test
    void resolverRevisionesRecalculaPuntajeYRangoDelSubtestYCuadraConElTotal() {
        Escenario e = escenario(2);
        e.reviewerStubs();
        subtestSetup(e, "1.00");
        // Flujo nuevo: la fila tiene solo el aporte automatico (1.00); las manuales aun no suman.
        e.dimension.setPuntajeDirecto(new BigDecimal("1.00"));

        service.resolve(e.reviews.get(0).getId(), approve("4.50"));

        assertThat(e.dimension.getPuntajeDirecto()).isEqualByComparingTo("5.50");
        assertThat(e.dimension.getCategoria()).isEqualTo("Medio");

        service.resolve(e.reviews.get(1).getId(), approve("5.00"));

        assertThat(e.dimension.getPuntajeDirecto()).isEqualByComparingTo("10.50");
        assertThat(e.dimension.getCategoria()).isEqualTo("Alto");
        assertThat(e.dimension.getRangoBaremo()).isNotNull();
        assertThat(e.result.getPuntajeTotalDirecto()).isEqualByComparingTo("9.50");
        // total = manuales (4.50 + 5.00); subtest = 1.00 automatico + las mismas manuales
        assertThat(e.dimension.getPuntajeDirecto().subtract(new BigDecimal("1.00")))
                .isEqualByComparingTo(e.result.getPuntajeTotalDirecto());

        // Observar una de nuevo revierte su aporte al subtest y recalcula el rango.
        service.resolve(e.reviews.get(1).getId(), observe());

        assertThat(e.dimension.getPuntajeDirecto()).isEqualByComparingTo("5.50");
        assertThat(e.dimension.getCategoria()).isEqualTo("Medio");
    }

    @Test
    void resultadoHistoricoConAporteAutomaticoDelItemManualSeRecalculaDesdeCero() {
        Escenario e = escenario(1);
        e.reviewerStubs();
        subtestSetup(e, "1.00");
        // Resultado calificado antes del cambio: la fila ya trae el 1.00 automatico mas los 4.00 de la matriz del item
        // manual (rango Medio). Un delta (+2) lo dejaria en 7.00 (Medio); lo correcto es 1.00 + 2.00 = 3.00 (Bajo).
        e.dimension.setPuntajeDirecto(new BigDecimal("5.00"));
        e.dimension.setCategoria("Medio");

        service.resolve(e.reviews.get(0).getId(), approve("2.00"));

        assertThat(e.dimension.getPuntajeDirecto()).isEqualByComparingTo("3.00");
        assertThat(e.dimension.getCategoria()).isEqualTo("Bajo");
        assertThat(e.dimension.getRangoBaremo()).isNotNull();
        assertThat(e.result.getPuntajeTotalDirecto()).isEqualByComparingTo("2.00");
    }

    @Test
    void aprobarObservarYAprobarDeNuevoNoAcumulaPuntaje() {
        Escenario e = escenario(1);
        e.reviewerStubs();
        subtestSetup(e, "1.00");
        // Fila historica con el aporte automatico del item manual incluido.
        e.dimension.setPuntajeDirecto(new BigDecimal("5.00"));

        service.resolve(e.reviews.get(0).getId(), approve("2.00"));
        assertThat(e.dimension.getPuntajeDirecto()).isEqualByComparingTo("3.00");

        service.resolve(e.reviews.get(0).getId(), observe());
        assertThat(e.dimension.getPuntajeDirecto()).isEqualByComparingTo("1.00");
        assertThat(e.dimension.getCategoria()).isEqualTo("Bajo");

        service.resolve(e.reviews.get(0).getId(), approve("4.00"));
        assertThat(e.dimension.getPuntajeDirecto()).isEqualByComparingTo("5.00");
        assertThat(e.dimension.getCategoria()).isEqualTo("Medio");

        service.resolve(e.reviews.get(0).getId(), approve("4.00"));
        assertThat(e.dimension.getPuntajeDirecto()).isEqualByComparingTo("5.00");
        assertThat(e.result.getPuntajeTotalDirecto()).isEqualByComparingTo("4.00");
    }

    @Test
    void dosRevisionesEnLaMismaDimensionSumanSusPuntajesAdjudicadosSinElAporteAutomaticoDeLosItemsManuales() {
        Escenario e = escenario(2);
        e.reviewerStubs();
        subtestSetup(e, "1.00");
        // Fila historica: 1.00 automatico + 4.00 de la matriz del primer item manual.
        e.dimension.setPuntajeDirecto(new BigDecimal("5.00"));

        service.resolve(e.reviews.get(0).getId(), approve("2.00"));
        assertThat(e.dimension.getPuntajeDirecto()).isEqualByComparingTo("3.00");

        service.resolve(e.reviews.get(1).getId(), approve("1.50"));
        assertThat(e.dimension.getPuntajeDirecto()).isEqualByComparingTo("4.50");
        assertThat(e.dimension.getCategoria()).isEqualTo("Medio");
        assertThat(e.result.getPuntajeTotalDirecto()).isEqualByComparingTo("3.50");

        // Corregir la primera no arrastra la segunda ni duplica nada.
        service.resolve(e.reviews.get(0).getId(), approve("0.50"));
        assertThat(e.dimension.getPuntajeDirecto()).isEqualByComparingTo("3.00");
        assertThat(e.dimension.getCategoria()).isEqualTo("Bajo");
    }

    @Test
    void resolverCreaLaFilaDelSubtestSiElResultadoNoLaTenia() {
        Escenario e = escenario(1);
        e.reviewerStubs();
        DimensionResultado dimension = subtestSetup(e, null);
        when(dimensionResults.findByResultadoId(70L)).thenReturn(List.of());

        service.resolve(e.reviews.get(0).getId(), approve("4.00"));

        org.mockito.ArgumentCaptor<ResultadoDimension> saved = org.mockito.ArgumentCaptor
                .forClass(ResultadoDimension.class);
        verify(dimensionResults).save(saved.capture());
        assertThat(saved.getValue().getDimensionResultado().getId()).isEqualTo(dimension.getId());
        assertThat(saved.getValue().getPuntajeDirecto()).isEqualByComparingTo("4.00");
        assertThat(saved.getValue().getRequiereRevisionManual()).isFalse();
    }

    @Test
    void unaRevisionObservadaSigueEnLaBandejaConSuEstadoYAlAprobarlaSale() {
        Escenario e = escenario(1);
        e.reviewerStubs();
        // Repositorio en memoria: la bandeja filtra por los estados pedidos, como la consulta real.
        when(reviews.findPendingWithAnswerContext(Mockito.anyCollection())).thenAnswer(invocation -> {
            java.util.Collection<EstadoRevisionManual> estados = invocation.getArgument(0);
            return e.reviews.stream().filter(r -> estados.contains(r.getEstado())).toList();
        });
        assertThat(service.pending()).hasSize(1);

        service.resolve(e.reviews.get(0).getId(), new ManualReviewService.ReviewCommand(null, "falta detalle", false));

        assertThat(service.pending()).singleElement().satisfies(view -> assertThat(view.status()).isEqualTo("OBSERVADO"));
        assertThat(e.result.getRequiereRevisionManual()).isTrue();

        service.resolve(e.reviews.get(0).getId(), new ManualReviewService.ReviewCommand(new BigDecimal("3.00"), "ok", true));

        assertThat(service.pending()).isEmpty();
        assertThat(e.result.getRequiereRevisionManual()).isFalse();
    }

    private static RangoBaremo rango(Baremo baremo, String min, String max, String categoria) {
        RangoBaremo rango = new RangoBaremo();
        rango.setBaremo(baremo);
        rango.setPuntajeMinimo(new BigDecimal(min));
        rango.setPuntajeMaximo(new BigDecimal(max));
        rango.setCategoria(categoria);
        rango.setPercentil(new BigDecimal("50"));
        return rango;
    }

    private static RespuestaItem answerGraph(Long answerId) {
        Participante participant = new Participante();
        participant.setId(UUID.randomUUID());
        participant.setNombres("Ana");
        participant.setApellidos("Lopez");
        AsignacionTest assignment = new AsignacionTest();
        assignment.setParticipante(participant);
        IntentoTest attempt = new IntentoTest();
        attempt.setId(33L);
        attempt.setAsignacion(assignment);
        Item item = new Item();
        item.setId(22L);
        item.setCodigoItem("ITEM-22");
        item.setEnunciado("Pregunta abierta");
        RespuestaItem answer = new RespuestaItem();
        answer.setId(answerId);
        answer.setIntento(attempt);
        answer.setItem(item);
        answer.setRespuestaTextoAbierto("Respuesta");
        answer.setRespuestaNumerica(new BigDecimal("5"));
        answer.setRequiereRevisionManual(false);
        return answer;
    }
}
