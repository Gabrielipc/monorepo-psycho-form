package com.uam.psychoform.scoring.service;

import com.uam.psychoform.assessment.model.RespuestaItem;
import com.uam.psychoform.assessment.repository.IntentoTestRepository;
import com.uam.psychoform.assessment.repository.RespuestaItemRepository;
import com.uam.psychoform.audit.service.AuditLogService;
import com.uam.psychoform.instrument.model.ClaveRespuesta;
import com.uam.psychoform.instrument.model.EstrategiaCalificacion;
import com.uam.psychoform.instrument.repository.ClaveRespuestaLookupRepository;
import com.uam.psychoform.scoring.model.CalificacionRespuesta;
import com.uam.psychoform.scoring.model.EstadoRevisionManual;
import com.uam.psychoform.scoring.model.Resultado;
import com.uam.psychoform.scoring.model.RevisionManualRespuesta;
import com.uam.psychoform.scoring.repository.CalificacionRespuestaRepository;
import com.uam.psychoform.scoring.repository.ResultadoRepository;
import com.uam.psychoform.scoring.repository.RevisionManualRespuestaRepository;
import com.uam.psychoform.scoring.service.strategy.ScoringStrategy;
import com.uam.psychoform.security.CurrentActor;
import com.uam.psychoform.security.SecurityPermissions;
import com.uam.psychoform.security.model.Usuario;
import com.uam.psychoform.security.repository.UsuarioRepository;
import jakarta.persistence.EntityNotFoundException;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class ManualReviewService {
    private static final List<EstadoRevisionManual> INBOX_STATES = List.of(EstadoRevisionManual.PENDIENTE,
            EstadoRevisionManual.OBSERVADO);

    private final RevisionManualRespuestaRepository reviews;
    private final RespuestaItemRepository answers;
    private final IntentoTestRepository attempts;
    private final ResultadoRepository results;
    private final CalificacionRespuestaRepository gradings;
    private final ClaveRespuestaLookupRepository keys;
    private final ResultRecalculator recalculator;
    private final UsuarioRepository users;
    private final CurrentActor currentActor;
    private final AuditLogService audit;
    private final Clock clock;
    private final ScoringStrategyRegistry strategies;

    public ManualReviewService(RevisionManualRespuestaRepository reviews, RespuestaItemRepository answers,
            IntentoTestRepository attempts, ResultadoRepository results, CalificacionRespuestaRepository gradings,
            ClaveRespuestaLookupRepository keys, ResultRecalculator recalculator, UsuarioRepository users,
            CurrentActor currentActor, AuditLogService audit, Clock clock) {
        this(reviews, answers, attempts, results, gradings, keys, recalculator, users, currentActor, audit, clock,
                null);
    }

    @Autowired
    public ManualReviewService(RevisionManualRespuestaRepository reviews, RespuestaItemRepository answers,
            IntentoTestRepository attempts, ResultadoRepository results, CalificacionRespuestaRepository gradings,
            ClaveRespuestaLookupRepository keys, ResultRecalculator recalculator, UsuarioRepository users,
            CurrentActor currentActor, AuditLogService audit, Clock clock, ScoringStrategyRegistry strategies) {
        this.strategies = strategies;
        this.reviews = reviews;
        this.answers = answers;
        this.attempts = attempts;
        this.results = results;
        this.gradings = gradings;
        this.keys = keys;
        this.recalculator = recalculator;
        this.users = users;
        this.currentActor = currentActor;
        this.audit = audit;
        this.clock = clock;
    }

    /**
     * Bandeja de revision: PENDIENTE y OBSERVADO (una observada requiere otra decision del revisor). Las REVISADO
     * salen de la bandeja.
     */
    @PreAuthorize(SecurityPermissions.CALIFICACION_EJECUTAR + " or " + SecurityPermissions.RESULTADO_VER)
    public List<PendingReviewView> pending() {
        // Las revisiones heredadas de una estrategia que no admite revision manual no se pueden resolver: no se listan.
        return reviews.findPendingWithAnswerContext(INBOX_STATES).stream()
                .filter(review -> supportsManualReview(review.getRespuesta()))
                .map(this::toView)
                .toList();
    }

    @Transactional
    @PreAuthorize(SecurityPermissions.CALIFICACION_EJECUTAR)
    public PendingReviewView createPendingForAnswer(Long answerId) {
        RespuestaItem answer = answers.findById(answerId)
                .orElseThrow(() -> new EntityNotFoundException("Respuesta no encontrada: " + answerId));
        requireManualReviewSupport(answer);
        lockAttempt(answer.getIntento().getId());
        RevisionManualRespuesta existing = reviews.findByRespuestaId(answerId).orElse(null);
        if (existing != null) {
            return toView(existing);
        }
        RevisionManualRespuesta review = new RevisionManualRespuesta();
        review.setRespuesta(answer);
        review.setEstado(EstadoRevisionManual.PENDIENTE);
        review.setCreadoEn(LocalDateTime.now(clock));
        reviews.saveAndFlush(review);
        answer.setRequiereRevisionManual(true);
        answers.saveAndFlush(answer);
        // Si el intento ya esta calificado, el resultado debe reflejar la nueva revision pendiente.
        results.findByIntentoId(answer.getIntento().getId()).ifPresent(recalculator::recalculate);
        return toView(review);
    }

    @Transactional
    @PreAuthorize(SecurityPermissions.CALIFICACION_EJECUTAR)
    public PendingReviewView resolve(Long reviewId, ReviewCommand command) {
        RevisionManualRespuesta review = reviews.findById(reviewId)
                .orElseThrow(() -> new EntityNotFoundException("Revision no encontrada: " + reviewId));
        RespuestaItem answer = review.getRespuesta();
        // Una revision creada antes de rechazar estas estrategias no debe aplicarse: el recalculo ignoraria el puntaje.
        requireManualReviewSupport(answer);
        Long attemptId = answer.getIntento().getId();
        // Serializa por intento: cada resolucion recalcula el total completo. El bloqueo dura toda la transaccion.
        lockAttempt(attemptId);
        BigDecimal score = command.score();
        if (score != null && score.signum() < 0) {
            throw new IllegalArgumentException("El puntaje no puede ser negativo");
        }
        if (command.approved() && score == null) {
            throw new IllegalArgumentException("El puntaje es obligatorio para aprobar la revision");
        }
        Resultado result = results.findByIntentoId(attemptId).orElseThrow(
                () -> new IllegalStateException("El intento aun no tiene resultado calificado"));
        CalificacionRespuesta grading = gradings.findByResultadoId(result.getId()).stream()
                .filter(g -> g.getRespuesta().getId().equals(answer.getId()))
                .findFirst()
                .orElseThrow(() -> new IllegalStateException(
                        "La respuesta no forma parte del resultado calificado del intento"));
        validateScoreAgainstKey(score, grading, answer);

        review.setEstado(command.approved() ? EstadoRevisionManual.REVISADO : EstadoRevisionManual.OBSERVADO);
        review.setPuntajeAsignado(score);
        review.setComentario(command.comment());
        review.setRevisadoPor(currentUser());
        review.setRevisadoEn(LocalDateTime.now(clock));
        reviews.saveAndFlush(review);

        // La calificacion, los totales y las dimensiones los recalcula la estrategia de la version.
        recalculator.recalculate(result);
        audit.recordTrusted(new AuditLogService.AuditEvent("REVISION_MANUAL_GUARDADA", "revision_manual_respuesta",
                String.valueOf(reviewId), null,
                "{\"score\":" + command.score() + ",\"approved\":" + command.approved() + "}", null, null));
        return toView(review);
    }

    /**
     * Rechaza (409) marcar para revision una respuesta cuya estrategia no la admite: la revision quedaria pendiente
     * para siempre y el resultado la ignoraria.
     */
    private void requireManualReviewSupport(RespuestaItem answer) {
        if (!supportsManualReview(answer)) {
            throw new IllegalStateException("La estrategia de calificacion " + strategyOf(answer).getCodigo()
                    + " no admite revision manual de respuestas");
        }
    }

    /** Sin registro, sin estrategia o con una estrategia desconocida se conserva el flujo actual. */
    private boolean supportsManualReview(RespuestaItem answer) {
        EstrategiaCalificacion estrategia = strategies == null ? null : strategyOf(answer);
        if (estrategia == null) {
            return true;
        }
        return strategies.find(estrategia.getCodigo()).map(ScoringStrategy::supportsManualReview).orElse(true);
    }

    private static EstrategiaCalificacion strategyOf(RespuestaItem answer) {
        if (answer == null || answer.getIntento() == null || answer.getIntento().getAsignacion() == null
                || answer.getIntento().getAsignacion().getSesionAplicacion() == null
                || answer.getIntento().getAsignacion().getSesionAplicacion().getVersionTest() == null) {
            return null;
        }
        return answer.getIntento().getAsignacion().getSesionAplicacion().getVersionTest().getEstrategiaCalificacion();
    }

    private void lockAttempt(Long attemptId) {
        attempts.findByIdForUpdate(attemptId).orElseThrow(
                () -> new EntityNotFoundException("Intento no encontrado: " + attemptId));
    }

    private void validateScoreAgainstKey(BigDecimal score, CalificacionRespuesta grading, RespuestaItem answer) {
        if (score == null || grading.getReglaCalificacion() == null) {
            return;
        }
        ClaveRespuesta key = keys.findFirstByReglaCalificacionIdAndItemId(grading.getReglaCalificacion().getId(),
                answer.getItem().getId()).orElse(null);
        if (key != null && key.getPuntaje() != null && score.compareTo(key.getPuntaje()) > 0) {
            throw new IllegalArgumentException("El puntaje no puede superar el maximo del item (" + key.getPuntaje() + ")");
        }
    }

    private PendingReviewView toView(RevisionManualRespuesta review) {
        RespuestaItem answer = review.getRespuesta();
        return new PendingReviewView(review.getId(), answer.getId(), answer.getIntento().getId(),
                answer.getIntento().getAsignacion().getParticipante().getId().toString(),
                answer.getIntento().getAsignacion().getParticipante().getNombres() + " "
                        + answer.getIntento().getAsignacion().getParticipante().getApellidos(),
                answer.getItem().getId(), answer.getItem().getCodigoItem(), answer.getItem().getEnunciado(),
                answer.getRespuestaTextoAbierto(), answer.getRespuestaNumerica(), review.getEstado().name(),
                review.getPuntajeAsignado(), review.getComentario(), review.getCreadoEn(), review.getRevisadoEn());
    }

    private Usuario currentUser() {
        return users.findById(currentActor.usuarioId())
                .orElseThrow(() -> new EntityNotFoundException("Usuario autenticado no encontrado"));
    }

    public record ReviewCommand(BigDecimal score, String comment, boolean approved) {
    }

    public record PendingReviewView(Long reviewId, Long answerId, Long attemptId, String participantId,
            String participantName, Long itemId, String itemCode, String prompt, String textAnswer,
            BigDecimal numericAnswer, String status, BigDecimal score, String comment, LocalDateTime createdAt,
            LocalDateTime reviewedAt) {
    }
}
