import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Plus,
  Redo2,
  Save,
  Undo2,
} from "lucide-react";
import { ApiError } from "../../../api/errors";
import { Alert, AlertDescription, AlertTitle } from "../../../app/components/ui/alert";
import { Button } from "../../../app/components/ui/button";
import { ConfirmDialog } from "../../../app/components/ui/confirm-dialog";
import { StatusBadge } from "../../../app/components/ui/status-badge";
import { captureAccountScope, type AccountScope } from "../../../store/accountScope";
import { BaremoEditor } from "../baremos/BaremoEditor";
import { buildPendingScaleCopy, findPendingCopyTarget, useBuilderStore } from "../builderStore";
import {
  collectPendingImageUploads,
  createDefaultDraftId,
  detectOrderCollisions,
  isActiveDraftNode,
  isDocumentDirty,
  validateVersionDocument,
  type DocumentConflictNode,
  type UncertainImageResolutionChoice,
  type VersionDocument,
} from "../document";
import {
  OrderCollisionError,
  PartialSaveError,
  SAVE_STEP_LABELS,
  VersionConflictError,
} from "../document/adapters";
import { useApproveVersion, usePublishVersion, useSaveVersionDocument } from "../mutations";
import { useInstrumentPermissions } from "../permissions";
import { PreviewRunner } from "../preview/PreviewRunner";
import { instrumentKeys, useScoringStrategies, versionDocumentQuery } from "../queries";
import { ItemEditor } from "./ItemEditor";
import { OutlineTree } from "./OutlineTree";
import { ProblemsPanel } from "./ProblemsPanel";
import { PublishDialog, type VersionTransition } from "./PublishDialog";
import { ReuseSubtestDialog } from "./ReuseSubtestDialog";
import {
  copySubtestScaleConfiguration,
  DimensionsPanel,
  OptionScoreMatrix,
  RuleParametersEditor,
} from "../scoring-config";
import { SubtestPanel } from "./SubtestPanel";
import { VersionMetaPanel } from "./VersionMetaPanel";

export function BuilderLayout({
  testId,
  versionId,
  initialFocus,
}: {
  testId: number;
  versionId: number;
  initialFocus?: "subtest";
}) {
  const loaded = useQuery(versionDocumentQuery(versionId, { testId }));
  const strategies = useScoringStrategies();
  const permissions = useInstrumentPermissions();
  const store = useBuilderStore();
  const saveMutation = useSaveVersionDocument(versionId);
  const approveMutation = useApproveVersion(versionId, testId);
  const publishMutation = usePublishVersion(versionId, testId);
  const [transition, setTransition] = useState<VersionTransition>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [reuseOpen, setReuseOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const [conflicts, setConflicts] = useState<DocumentConflictNode[]>([]);
  const [copyingScales, setCopyingScales] = useState(false);
  const [discardCopyOpen, setDiscardCopyOpen] = useState(false);
  /** Conflictos y errores del último intento de copia: visibles hasta el siguiente intento. */
  const [copyIssues, setCopyIssues] = useState<string[]>([]);
  const queryClient = useQueryClient();
  const working = useRef(false);
  const leaving = useRef(false);
  const pending =
    saveMutation.isPending || approveMutation.isPending || publishMutation.isPending || copyingScales;
  const doc = store.versionId === versionId ? store.document : null;
  const dirty = doc !== null && isDocumentDirty(doc);
  const initialized = useRef(false);
  const mountedScope = useRef(captureAccountScope());

  useEffect(() => {
    return () => {
      initialized.current = false;
      if (useBuilderStore.getState().versionId === versionId) useBuilderStore.getState().reset();
    };
  }, [versionId]);

  useEffect(() => {
    const serverDoc = loaded.data?.document;
    const state = useBuilderStore.getState();
    if (!serverDoc || state.serverBaseline === serverDoc) return;
    if (!initialized.current) {
      initialized.current = true;
      state.initDocument(serverDoc);
      if (initialFocus === "subtest") {
        const firstActiveSubtest = [...serverDoc.subtests]
          .filter(isActiveDraftNode)
          .sort((a, b) => a.order - b.order)[0];
        if (firstActiveSubtest) {
          useBuilderStore.getState().selectNode({
            kind: "subtest",
            subtestDraftId: firstActiveSubtest.draftId,
          });
        }
      }
    } else if (
      state.document &&
      ((!isDocumentDirty(state.document) && !state.reconciliationPending) ||
        serverDoc.version.status !== "BORRADOR")
    ) {
      state.commitSaved(serverDoc);
    }
  }, [loaded.data, initialFocus]);

  const hasUnpersistedFiles = doc !== null && collectPendingImageUploads(doc)
    .some(({ pendingFileId }) => pendingFileId in store.pendingFiles);
  useBlocker({
    shouldBlockFn: () => mountedScope.current.isCurrent() && working.current,
    enableBeforeUnload: () => working.current || hasUnpersistedFiles || (dirty && !store.autosaveSavedAt),
  });
  const navigation = useBlocker({
    shouldBlockFn: () => mountedScope.current.isCurrent() && !working.current && (hasUnpersistedFiles || (dirty && !store.autosaveSavedAt)),
    enableBeforeUnload: false,
    withResolver: true,
  });

  useEffect(() => {
    if (navigation.status === "idle") leaving.current = false;
  }, [navigation.status]);

  const orderCollisions = useMemo(
    () => (doc ? detectOrderCollisions(doc, store.serverBaseline) : []),
    [doc, store.serverBaseline],
  );

  if (!doc) {
    if (loaded.isError) {
      return (
        <div role="alert" className="space-y-2">
          <p>{loaded.error.message}</p>
          <Button variant="outline" onClick={() => void loaded.refetch()}>Reintentar carga</Button>
        </div>
      );
    }
    return <p role="status">Cargando documento de versión…</p>;
  }

  const readOnly = pending || doc.version.status !== "BORRADOR" || loaded.data?.version.status !== "BORRADOR";
  const versionStrategy = strategies.data?.find((entry) => entry.id === doc.version.strategyId);
  const pendingCopySubtestDraftIds = store.pendingScaleCopies.flatMap((entry) => {
    const target = findPendingCopyTarget(doc, entry);
    return target ? [target.draftId] : [];
  });
  const validation = validateVersionDocument(doc, {
    hasUnsavedChanges: dirty,
    pendingScaleCopySubtestDraftIds: pendingCopySubtestDraftIds,
    hasActiveScoringRules: loaded.data?.hasActiveScoringRules ?? false,
    strategy: versionStrategy
      ? {
          code: versionStrategy.code,
          strategyType: versionStrategy.strategyType,
          implemented: versionStrategy.implemented,
        }
      : null,
  });
  const selected = store.selectedNode;
  const subtest = selected.kind === "subtest" || selected.kind === "item"
    ? doc.subtests.find((entry) => entry.draftId === selected.subtestDraftId)
    : undefined;
  const item = selected.kind === "item" ? subtest?.items.find((entry) => entry.draftId === selected.itemDraftId) : undefined;
  const versionStatus = doc.version.status;
  const action = versionStatus === "APROBADO" ? "publish" : "approve";
  const canTransition = permissions.canPublish &&
    (versionStatus === "BORRADOR" || versionStatus === "EN_REVISION" || versionStatus === "APROBADO");
  const canEditDraft = !readOnly && (permissions.canEdit || permissions.canConfigureBaremos);
  const partialSave = store.partialSave;
  const isReconciliationPending =
    Boolean(partialSave?.reconciliationPending) || store.reconciliationPending;
  const canSave =
    !readOnly &&
    (dirty || isReconciliationPending) &&
    validation.canSave &&
    orderCollisions.length === 0 &&
    (permissions.canEdit || permissions.canConfigureBaremos);
  const canRetryReconciliation =
    isReconciliationPending &&
    !readOnly &&
    (permissions.canEdit || permissions.canConfigureBaremos);
  const hasSavedPendingCopies =
    !readOnly &&
    !dirty &&
    store.pendingScaleCopies.some((entry) => {
      const target = findPendingCopyTarget(doc, entry);
      return target !== undefined && target.id !== null;
    });
  const canRetryScaleCopies = hasSavedPendingCopies && permissions.canConfigureScoring;
  const dispatch = store.dispatch;

  function resolveUncertainImage(
    conflictIndex: number,
    choice: UncertainImageResolutionChoice,
  ) {
    const target = conflicts[conflictIndex];
    if (
      !target ||
      target.kind !== "UNCERTAIN_IMAGE_OPERATION" ||
      !target.resolution ||
      target.stale ||
      !doc
    ) {
      return;
    }
    const remainingConflicts = conflicts.filter((_, idx) => idx !== conflictIndex);
    const outcome = store.resolveUncertainImageConflict(target.resolution, choice, {
      clearPartialIfClean: remainingConflicts.length === 0,
    });
    if (outcome.stale) {
      const staleReason =
        outcome.staleReason ??
        "La imagen local cambió desde que se detectó el conflicto; vuelve a sincronizar.";
      setConflicts((prev) =>
        prev.map((conflict, idx) =>
          idx === conflictIndex
            ? {
                ...conflict,
                stale: true,
                reason: `Conflicto obsoleto: ${staleReason}`,
              }
            : conflict,
        ),
      );
      setError(
        "El conflicto de imagen quedó obsoleto porque cambió el borrador local. Usa «Reintentar sincronización» para reconciliar nuevamente.",
      );
      return;
    }

    setConflicts(remainingConflicts);
    if (remainingConflicts.length === 0) {
      setError(undefined);
      const nextDoc = useBuilderStore.getState().document;
      const nextDirty = nextDoc ? isDocumentDirty(nextDoc) : false;
      if (choice === "keep_server" && !nextDirty && !useBuilderStore.getState().reconciliationPending) {
        setMessage("Se conservó la imagen del servidor.");
      }
    }
  }

  /**
   * Copia escalas, matriz y baremos por escala de los subtests reutilizados, ya con ids reales.
   * Devuelve el resumen (con advertencias) y los problemas (errores y conflictos): una copia solo
   * deja de estar pendiente si terminó completa; si no, queda para reintentar.
   */
  async function runPendingScaleCopies(
    freshDoc: VersionDocument,
    scope: AccountScope,
  ): Promise<{ summary: string[]; failures: string[] }> {
    const summary: string[] = [];
    const failures: string[] = [];
    // Resolver aquí también permite completar el mapeo en un reintento con el documento limpio.
    useBuilderStore.getState().resolvePendingScaleCopyIds(freshDoc);
    const entries = [...useBuilderStore.getState().pendingScaleCopies];
    if (entries.length === 0) {
      setCopyIssues([]);
      return { summary, failures };
    }
    setCopyingScales(true);
    let attempted = false;
    try {
      for (const entry of entries) {
        const target = findPendingCopyTarget(freshDoc, entry);
        if (!target || target.id === null) {
          failures.push(
            "No se pudo identificar el subtest copiado en la versión guardada: guarda de nuevo la versión para completar la copia de escalas.",
          );
          continue;
        }
        attempted = true;
        const label = target.name || target.code;
        try {
          const result = await copySubtestScaleConfiguration({
            sourceVersionId: entry.sourceVersionId,
            sourceSubtestId: entry.sourceSubtestId,
            targetVersionId: versionId,
            targetSubtestId: target.id,
            targetSubtestLabel: label,
            itemMap: entry.itemMap,
            optionMap: entry.optionMap,
            strategyId: freshDoc.version.strategyId,
            canConfigureScoring: permissions.canConfigureScoring,
            canConfigureBaremos: permissions.canConfigureBaremos,
            scope,
          });
          if (!scope.isCurrent()) return { summary, failures };
          if (result.complete) {
            useBuilderStore.getState().removePendingScaleCopy(entry.targetSubtestDraftId);
          }
          summary.push(
            `Subtest «${label}»: ${result.createdDimensions} escala(s) nueva(s), ${result.copiedRules} regla(s) con ${result.copiedRows} fila(s) de matriz y ${result.copiedBaremos} baremo(s) por escala copiados.`,
          );
          if (result.warnings.length > 0) {
            summary.push(`Advertencias: ${result.warnings.join(" ")}`);
          }
          for (const message of result.errors) {
            failures.push(`No se pudieron copiar las escalas del subtest «${label}»: ${message}.`);
          }
          for (const message of result.conflicts) {
            failures.push(`Copia de escalas incompleta en el subtest «${label}»: ${message}`);
          }
          void queryClient.invalidateQueries({ queryKey: instrumentKeys.scoringRules(target.id) });
        } catch (cause) {
          if (!scope.isCurrent()) return { summary, failures };
          failures.push(
            `No se pudieron copiar las escalas del subtest «${label}»: ${
              cause instanceof Error ? cause.message : "error desconocido"
            }.`,
          );
        }
      }
      if (attempted) {
        void queryClient.invalidateQueries({ queryKey: instrumentKeys.dimensions(versionId) });
        void queryClient.invalidateQueries({ queryKey: instrumentKeys.baremos(versionId) });
        // Los baremos creados por API entran al borrador recargando el servidor. Se reemplazan
        // documento y línea base a la vez (como «Descartar»), así que no quedan como cambios
        // locales ni se duplican en el siguiente guardado. Con ediciones locales en curso no se
        // sustituye nada: el efecto de carga las respeta y el próximo guardado recarga igualmente.
        const reloaded = await loaded.refetch();
        if (!scope.isCurrent()) return { summary, failures };
        const current = useBuilderStore.getState();
        if (reloaded.isSuccess) {
          if (current.document && !isDocumentDirty(current.document) && !current.reconciliationPending) {
            current.commitSaved(reloaded.data.document);
          }
        } else {
          failures.push("No se pudo recargar la versión; recarga la página para ver los baremos copiados.");
        }
      }
    } finally {
      setCopyingScales(false);
    }
    setCopyIssues(failures);
    return { summary, failures };
  }

  async function retryScaleCopies() {
    const current = useBuilderStore.getState().document;
    if (!current || working.current) return;
    const scope = captureAccountScope();
    working.current = true;
    setError(undefined);
    setMessage(undefined);
    try {
      const { summary } = await runPendingScaleCopies(current, scope);
      if (!scope.isCurrent()) return;
      if (summary.length > 0) setMessage(summary.join(" "));
    } finally {
      working.current = false;
    }
  }

  function discardPendingScaleCopies() {
    const current = useBuilderStore.getState();
    if (!current.document) return;
    for (const entry of current.pendingScaleCopies) {
      current.removePendingScaleCopy(entry.targetSubtestDraftId);
    }
    setCopyIssues([]);
    setMessage("Copia de escalas descartada: el subtest quedó sin escalas, matriz ni baremos copiados.");
  }

  async function save() {
    if (!doc || (!canSave && !canRetryReconciliation) || working.current) return;
    const scope = captureAccountScope();
    working.current = true;
    setError(undefined);
    setMessage(undefined);
    setConflicts([]);
    const previousPartial = partialSave;
    // Se anotan los códigos actuales de subtest, ítems y opciones sobre el MISMO documento que se
    // envía: son los que el backend persistirá y permiten resolver los ids reales en el documento
    // recargado (los snapshots de guardado no traen ids de ítems ni de opciones).
    useBuilderStore.getState().annotatePendingScaleCopyCodes(doc);
    try {
      const fresh = await saveMutation.mutateAsync({
        document: doc,
        pendingFiles: store.getPendingFilesMap(),
        baselineDocument: store.serverBaseline ?? undefined,
        baselineSignature: store.baselineSignature,
        reconciliationPending: isReconciliationPending,
        sent: store.sent,
        completedSteps: previousPartial?.completedSteps,
        pendingSteps: previousPartial?.pendingSteps,
        onStepCommitted: (snapshot) => {
          if (scope.isCurrent()) {
            store.reconcilePartialSave(
              snapshot.document,
              snapshot.baselineDocument,
              snapshot.baselineSignature,
              {
                reconciliationPending: snapshot.reconciliationPending,
                ...(snapshot.reconciliationPending === false && !snapshot.step
                  ? { partialSave: null }
                  : {}),
                ...(snapshot.sent !== undefined ? { sent: snapshot.sent } : {}),
              },
            );
            // El snapshot sí trae el id del subtest: se conserva por si el guardado queda parcial.
            useBuilderStore.getState().capturePendingScaleCopyIds(snapshot.document);
          }
        },
        permissions,
      });
      if (scope.isCurrent()) {
        // Solo tras un guardado exitoso se consolidan las omisiones intencionales (ítems/opciones que
        // el usuario eliminó) y se descartan los pendientes cuyo subtest ya no está en el borrador:
        // si el guardado falla, la marca no cambia y deshacer la eliminación sigue siendo posible.
        useBuilderStore.getState().reconcilePendingScaleCopies(doc);
        // Antes de commitSaved (que descarta pendientes sin subtest): ids reales por código anotado.
        useBuilderStore.getState().resolvePendingScaleCopyIds(fresh.document);
        store.commitSaved(fresh.document);
        setConflicts([]);
        setMessage("Versión guardada.");
        const { summary } = await runPendingScaleCopies(fresh.document, scope);
        if (scope.isCurrent() && summary.length > 0) {
          setMessage(`Versión guardada. ${summary.join(" ")}`);
        }
      }
    } catch (cause) {
      if (!scope.isCurrent()) return;
      if (cause instanceof PartialSaveError) {
        const nextPartial = {
          message: cause.message,
          completedSteps: cause.completedSteps,
          pendingSteps: cause.pendingSteps,
          reconciliationPending: cause.reconciliationPending,
        };
        store.reconcilePartialSave(
          cause.document,
          cause.baselineDocument,
          cause.baselineSignature,
          {
            reconciliationPending: cause.reconciliationPending,
            partialSave: nextPartial,
            sent: cause.sent,
          },
        );
      } else if (cause instanceof VersionConflictError) {
        setConflicts(cause.conflicts);
        setError(cause.message);
      } else if (cause instanceof ApiError && cause.code === "VERSION_DOCUMENT_CHANGED") {
        setConflicts(
          (cause.details ?? []).map((label, idx) => ({
            kind: "version",
            node: { kind: "version" },
            nodeKey: `conflict-${idx}`,
            label,
            reason: "Cambio externo en el servidor.",
          })),
        );
        setError(cause.message);
      } else if (cause instanceof OrderCollisionError) {
        setError(cause.message);
      } else {
        setError(cause instanceof Error ? cause.message : "No se pudo guardar la versión.");
      }
    } finally {
      working.current = false;
    }
  }

  async function changeStatus() {
    if (!canTransition || !transition || working.current) return;
    if (transition === "approve" ? !validation.canApprove : !validation.canPublish) return;
    const scope = captureAccountScope();
    working.current = true;
    setError(undefined);
    setMessage(undefined);
    try {
      const version = await (transition === "approve" ? approveMutation : publishMutation).mutateAsync();
      if (scope.isCurrent() && doc) {
        store.commitSaved({ ...doc, version: { ...doc.version, status: version.status } });
        setTransition(undefined);
        setMessage(version.status === "PUBLICADO" ? "Versión publicada." : "Versión aprobada.");
      }
    } catch (cause) {
      if (scope.isCurrent()) setError(cause instanceof Error ? cause.message : "No se pudo actualizar la versión.");
    } finally {
      working.current = false;
    }
  }

  const common = { document: doc, validation, readOnly, ...permissions, onDispatch: dispatch };
  const scoring = { strategies: strategies.data ?? [], strategiesLoading: strategies.isLoading,
    strategiesError: strategies.error?.message };
  const copyOptions = { canEdit: permissions.canEdit, canConfigureScoring: permissions.canConfigureScoring };
  const activeSubtests = [...doc.subtests].filter(isActiveDraftNode).sort((a, b) => a.order - b.order);
  const activeSubtestItems = subtest
    ? [...subtest.items].filter(isActiveDraftNode).sort((a, b) => a.order - b.order)
    : [];
  const currentItemIndex = item
    ? activeSubtestItems.findIndex((entry) => entry.draftId === item.draftId)
    : -1;
  const prevItem = currentItemIndex > 0 ? activeSubtestItems[currentItemIndex - 1] : undefined;
  const nextItem =
    currentItemIndex >= 0 && currentItemIndex < activeSubtestItems.length - 1
      ? activeSubtestItems[currentItemIndex + 1]
      : undefined;
  const isEditableContent = !readOnly && permissions.canEdit;
  const badgeStatus = versionStatus === "DESCONOCIDO" ? "BORRADOR" : versionStatus;

  function handleQuickAddSubtest() {
    if (!isEditableContent) return;
    const draftId = createDefaultDraftId("sub");
    dispatch({ type: "ADD_SUBTEST", input: { draftId } });
    store.selectNode({ kind: "subtest", subtestDraftId: draftId });
  }

  function handleQuickAddItem(targetSubtestDraftId: string) {
    if (!isEditableContent) return;
    const itemDraftId = createDefaultDraftId("item");
    dispatch({ type: "ADD_ITEM", subtestDraftId: targetSubtestDraftId, input: { draftId: itemDraftId } });
    store.selectNode({ kind: "item", subtestDraftId: targetSubtestDraftId, itemDraftId });
  }

  return (
    <section aria-label="Editor de versión" className="space-y-3">
      {/* Barra superior minimalista: estado + botones de icono + guardar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">Versión {doc.version.number}</h2>
          <StatusBadge domain="version" status={badgeStatus} />
          <p role="status" className="text-xs text-muted-foreground">
            {versionStatus}
            {dirty ? " · Cambios pendientes" : ""}
            {dirty && store.autosaveSavedAt && " · Borrador guardado en este navegador"}
            {isReconciliationPending && " · Reconciliación pendiente"}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {canEditDraft && (
            <>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label="Deshacer"
                title="Deshacer"
                disabled={!store.past.length}
                onClick={store.undo}
              >
                <Undo2 className="size-4" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label="Rehacer"
                title="Rehacer"
                disabled={!store.future.length}
                onClick={store.redo}
              >
                <Redo2 className="size-4" aria-hidden="true" />
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label="Vista previa"
            title="Vista previa como participante"
            disabled={pending}
            onClick={() => setPreviewOpen(true)}
          >
            <Eye className="size-4" aria-hidden="true" />
          </Button>
          {(canEditDraft || saveMutation.isPending) && (
            <Button size="sm" className="h-8 gap-1.5" disabled={!canSave} onClick={() => void save()}>
              <Save className="size-3.5" aria-hidden="true" />
              <span>{saveMutation.isPending ? "Guardando…" : "Guardar borrador"}</span>
            </Button>
          )}
        </div>
      </div>
      {dirty && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {store.autosaveRestored && <span>Se recuperó un borrador local. Si faltan imágenes, adjunta los archivos otra vez.</span>}
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => setDiscardOpen(true)}>Descartar cambios locales</Button>
        </div>
      )}
      {message && <p role="status" className="text-sm">{message}</p>}
      {copyIssues.length > 0 && (
        <Alert role="alert" className="border-status-danger-border bg-status-danger-bg text-status-danger-fg">
          <AlertTitle>La copia de escalas no se completó</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {copyIssues.map((issue) => <li key={issue}>{issue}</li>)}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {hasSavedPendingCopies && (
        <div className="flex flex-wrap gap-4">
          {canRetryScaleCopies && (
            <Button variant="link" className="h-auto p-0" disabled={pending} onClick={() => void retryScaleCopies()}>
              Reintentar copia de escalas
            </Button>
          )}
          <Button
            variant="link"
            className="h-auto p-0 text-destructive"
            disabled={pending}
            onClick={() => setDiscardCopyOpen(true)}
          >
            Descartar copia pendiente
          </Button>
        </div>
      )}
      {dirty && !validation.canSave && (
        <Alert role="alert" className="border-status-danger-border bg-status-danger-bg text-status-danger-fg">
          <AlertTitle>No se puede guardar mientras existan conflictos de validación</AlertTitle>
          <AlertDescription className="space-y-1 text-xs text-status-danger-fg">
            <p>
              Hay {validation.saveErrors.length} conflicto(s) que impiden persistir en el servidor.
              Revisa cada nodo marcado en el panel de validación para resolverlos.
            </p>
          </AlertDescription>
        </Alert>
      )}
      {orderCollisions.length > 0 && (
        <Alert role="alert" className="border-status-warning-border bg-status-warning-bg text-status-warning-fg">
          <AlertTitle>Reordenamiento incompatible con guardado directo (B18)</AlertTitle>
          <AlertDescription className="space-y-2 text-xs text-status-warning-fg">
            <p>
              Los siguientes niveles intercambian posiciones ocupadas por registros ya guardados y
              colisionarían en un guardado simple (no se guardarán metadatos hasta resolverlo):
            </p>
            <ul className="list-disc space-y-1 pl-4">
              {orderCollisions.map((col) => (
                <li key={`${col.level}:${col.nodeKey}`}>
                  <button
                    type="button"
                    className="underline font-medium"
                    onClick={() => store.selectNode(col.node)}
                  >
                    {col.label}
                  </button>
                  {": "}
                  {col.entries.map((e) => `${e.code} (#${e.fromOrder > 0 ? e.fromOrder : "nuevo"} → #${e.toOrder})`).join(", ")}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending || !store.serverBaseline}
                onClick={() => {
                  if (!store.serverBaseline) return;
                  dispatch({ type: "REVERT_REORDERING", baseline: store.serverBaseline });
                  setError(undefined);
                }}
              >
                Revertir solo el reordenamiento
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      {(partialSave !== null || isReconciliationPending) && (
        <Alert role="alert" className="border-status-danger-border bg-status-danger-bg text-status-danger-fg">
          <AlertTitle>
            {(partialSave?.pendingSteps.length ?? 0) > 0
              ? "Guardado parcial: se requiere reintentar lo pendiente"
              : "Reconciliación pendiente con el servidor"}
          </AlertTitle>
          <AlertDescription className="space-y-2 text-xs text-status-danger-fg">
            {partialSave?.message && <p>{partialSave.message}</p>}
            {isReconciliationPending && (
              <p>
                <strong>Reconciliación pendiente:</strong> no se pudo recargar el estado del
                servidor; al reintentar se recargará y reconciliará la línea base antes de
                continuar con los pasos pendientes.
              </p>
            )}
            {partialSave && partialSave.completedSteps.length > 0 && (
              <p>
                <strong>Pasos guardados:</strong>{" "}
                {partialSave.completedSteps.map((s) => SAVE_STEP_LABELS[s]).join(", ")}.
              </p>
            )}
            {partialSave && partialSave.pendingSteps.length > 0 && (
              <p>
                <strong>Pasos pendientes:</strong>{" "}
                {partialSave.pendingSteps.map((s) => SAVE_STEP_LABELS[s]).join(", ")}.
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending || (isReconciliationPending ? !canRetryReconciliation : !canSave)}
              onClick={() => void save()}
            >
              {isReconciliationPending ? "Reintentar sincronización" : "Reintentar"}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {conflicts.length > 0 && (
        <Alert role="alert" className="border-status-danger-border bg-status-danger-bg text-status-danger-fg">
          <AlertTitle>Conflicto con cambios externos en el servidor (409)</AlertTitle>
          <AlertDescription className="space-y-2 text-xs text-status-danger-fg">
            <p>
              Los siguientes nodos fueron modificados en el servidor mientras trabajabas. Tus
              ediciones en nodos sin conflicto se conservan en el borrador:
            </p>
            <ul className="list-disc space-y-1 pl-4">
              {conflicts.map((conflict, index) => (
                <li key={`${conflict.nodeKey}:${index}`}>
                  <button
                    type="button"
                    className="underline font-medium"
                    onClick={() => store.selectNode(conflict.node)}
                  >
                    {conflict.label}
                  </button>
                  {conflict.stale ? " (Conflicto obsoleto)" : ""}
                  {`: ${conflict.reason}`}
                  {conflict.kind === "UNCERTAIN_IMAGE_OPERATION" &&
                    conflict.resolution &&
                    !conflict.stale && (
                      <div className="mt-1 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={pending}
                          onClick={() => resolveUncertainImage(index, "keep_server")}
                        >
                          Conservar la imagen del servidor
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={pending}
                          onClick={() => resolveUncertainImage(index, "apply_mine")}
                        >
                          Aplicar mi cambio
                        </Button>
                      </div>
                    )}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {error && !transition && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="grid items-start gap-4 lg:grid-cols-[16.5rem_minmax(0,1fr)]">
        <OutlineTree
          {...common}
          selectedNode={selected}
          onSelectNode={store.selectNode}
          onOpenReuseSubtest={() => setReuseOpen(true)}
        />
        <div className="min-w-0 space-y-3">
          {/* Breadcrumb minimalista con acciones de icono */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-muted-foreground">
              <button
                type="button"
                onClick={() => store.selectNode({ kind: "version" })}
                className={
                  selected.kind === "version"
                    ? "font-medium text-foreground"
                    : "hover:text-foreground hover:underline"
                }
              >
                Versión {doc.version.number}
              </button>

              {subtest && (
                <>
                  <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() =>
                      store.selectNode({ kind: "subtest", subtestDraftId: subtest.draftId })
                    }
                    className={
                      selected.kind === "subtest"
                        ? "truncate font-medium text-foreground"
                        : "truncate hover:text-foreground hover:underline"
                    }
                  >
                    {subtest.order}. {subtest.name || subtest.code}
                  </button>
                </>
              )}

              {item && subtest && (
                <>
                  <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="font-mono font-semibold text-foreground">{item.code}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {currentItemIndex + 1}/{activeSubtestItems.length}
                  </span>
                </>
              )}

              {selected.kind === "dimensions" && (
                <>
                  <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="font-medium text-foreground">Escalas</span>
                </>
              )}

              {selected.kind === "baremos" && (
                <>
                  <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="font-medium text-foreground">Baremos</span>
                </>
              )}

              {selected.kind === "publish" && (
                <>
                  <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="font-medium text-foreground">Revisión y publicación</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1">
              {selected.kind === "version" && isEditableContent && activeSubtests.length === 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={handleQuickAddSubtest}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>Primer subtest</span>
                </Button>
              )}

              {selected.kind === "subtest" && subtest && isEditableContent && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label="Añadir ítem rápido"
                  title="Añadir ítem rápido"
                  onClick={() => handleQuickAddItem(subtest.draftId)}
                >
                  <Plus className="size-4" aria-hidden="true" />
                </Button>
              )}

              {selected.kind === "item" && subtest && item && (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label="Ítem anterior"
                    title="Ítem anterior"
                    disabled={!prevItem}
                    onClick={() =>
                      prevItem &&
                      store.selectNode({
                        kind: "item",
                        subtestDraftId: subtest.draftId,
                        itemDraftId: prevItem.draftId,
                      })
                    }
                  >
                    <ChevronLeft className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label="Ítem siguiente"
                    title="Ítem siguiente"
                    disabled={!nextItem}
                    onClick={() =>
                      nextItem &&
                      store.selectNode({
                        kind: "item",
                        subtestDraftId: subtest.draftId,
                        itemDraftId: nextItem.draftId,
                      })
                    }
                  >
                    <ChevronRight className="size-4" aria-hidden="true" />
                  </Button>
                  {isEditableContent && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label="Añadir ítem rápido"
                      title="Añadir ítem"
                      onClick={() => handleQuickAddItem(subtest.draftId)}
                    >
                      <Plus className="size-4" aria-hidden="true" />
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>

          {selected.kind === "version" && <VersionMetaPanel {...common} {...scoring} />}
          {selected.kind === "subtest" && subtest && (
            <SubtestPanel
              {...common}
              {...scoring}
              key={subtest.draftId}
              subtest={subtest}
              scoringRules={loaded.data?.scoringRulesBySubtestId[subtest.id ?? -1]}
              onSelectItem={(itemDraftId) => store.selectNode({ kind: "item", subtestDraftId: subtest.draftId, itemDraftId })}
            />
          )}
          {selected.kind === "subtest" && subtest && (
            <>
              <OptionScoreMatrix
                key={`matrix-${subtest.draftId}`}
                document={doc}
                subtest={subtest}
                readOnly={readOnly}
                canConfigureScoring={permissions.canConfigureScoring}
                strategyType={versionStrategy?.strategyType}
              />
              <RuleParametersEditor
                key={`rules-${subtest.draftId}`}
                subtest={subtest}
                readOnly={readOnly}
                canConfigureScoring={permissions.canConfigureScoring}
              />
            </>
          )}
          {selected.kind === "dimensions" && (
            <DimensionsPanel
              document={doc}
              readOnly={readOnly}
              canConfigureScoring={permissions.canConfigureScoring}
            />
          )}
          {item && subtest && (
            <ItemEditor
              {...copyOptions}
              key={item.draftId}
              item={item}
              subtest={subtest}
              validation={validation}
              readOnly={readOnly}
              onDispatch={dispatch}
              onRegisterPendingFile={store.registerPendingFile}
              onRemovePendingFile={store.removePendingFile}
            />
          )}
          {selected.kind === "baremos" && (
            <BaremoEditor
              {...common}
              selectedBaremoDraftId={selected.baremoDraftId}
              onSelectBaremo={(baremoDraftId) => store.selectNode({ kind: "baremos", baremoDraftId })}
            />
          )}
          {selected.kind === "publish" && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-card p-4 shadow-[var(--shadow-xs)]">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-foreground">
                  Publicación · Versión {doc.version.number}
                </h3>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {activeSubtests.length} subtest(s) ·{" "}
                  {activeSubtests.reduce(
                    (acc, entry) => acc + entry.items.filter(isActiveDraftNode).length,
                    0,
                  )}{" "}
                  ítem(s) · {doc.baremos.filter(isActiveDraftNode).length} baremo(s)
                </p>
              </div>
              {canTransition && (
                <Button
                  size="sm"
                  disabled={pending || !(action === "approve" ? validation.canApprove : validation.canPublish)}
                  onClick={() => { setError(undefined); setTransition(action); }}
                >
                  {action === "approve" ? "Aprobar versión" : "Publicar versión"}
                </Button>
              )}
            </div>
          )}
          <ProblemsPanel
            report={validation}
            defaultOpen={selected.kind === "publish"}
            onSelect={store.selectNode}
          />
        </div>
      </div>
      {previewOpen && <PreviewRunner document={doc} onClose={() => setPreviewOpen(false)} />}
      {reuseOpen && (
        <ReuseSubtestDialog
          onClose={() => setReuseOpen(false)}
          onImport={(template, source) => {
            if (readOnly || !permissions.canEdit) return;
            dispatch({
              type: "IMPORT_SUBTEST_CLONE",
              template: permissions.canConfigureScoring ? template : {
                ...template, items: template.items.map((entry) => ({ ...entry, answerKey: null })),
              },
            });
            const imported = useBuilderStore.getState().document?.subtests.at(-1);
            if (imported) {
              store.selectNode({ kind: "subtest", subtestDraftId: imported.draftId });
              // Mapa de identidad ítem/opción de origen ↔ borrador, antes de cualquier edición.
              store.addPendingScaleCopy(buildPendingScaleCopy(imported, template, source));
            }
            setReuseOpen(false);
          }}
        />
      )}
      {transition && (
        <PublishDialog
          action={transition}
          document={doc}
          validation={validation}
          pending={pending}
          error={error}
          onClose={() => { setTransition(undefined); setError(undefined); }}
          onConfirm={() => void changeStatus()}
        />
      )}
      <ConfirmDialog
        open={navigation.status === "blocked"}
        onOpenChange={(open) => { if (!open && navigation.status === "blocked" && !leaving.current) navigation.reset(); }}
        title="Salir del editor"
        description={hasUnpersistedFiles
          ? "Los archivos de imagen pendientes se perderán. Tendrás que adjuntarlos nuevamente para guardar."
          : "El navegador no pudo guardar el borrador local. Si sales, perderás los cambios."}
        confirmLabel="Salir del editor"
        onConfirm={() => {
          if (navigation.status !== "blocked") return;
          leaving.current = true;
          navigation.proceed();
        }}
      />
      <ConfirmDialog
        open={discardCopyOpen}
        onOpenChange={setDiscardCopyOpen}
        tone="danger"
        title="Descartar copia pendiente"
        description="El subtest reutilizado se quedará sin las escalas, la matriz opción-escala y los baremos que faltaban por copiar. Podrás configurarlos manualmente."
        confirmLabel="Descartar copia"
        onConfirm={discardPendingScaleCopies}
      />
      <ConfirmDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        tone="danger"
        title="Descartar cambios locales"
        description="Se eliminarán las ediciones locales y se cargará la configuración del servidor."
        confirmLabel="Descartar"
        onConfirm={async () => {
          const scope = captureAccountScope();
          const result = await loaded.refetch();
          if (!scope.isCurrent()) return;
          if (result.isSuccess) {
            store.commitSaved(result.data.document);
            setConflicts([]);
            setError(undefined);
          } else {
            setError(result.error?.message ?? "No se pudo recargar la versión.");
          }
        }}
      />
    </section>
  );
}
