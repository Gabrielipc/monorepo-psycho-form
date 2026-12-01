import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import {
  ChevronRight,
  Eye,
  Plus,
  Redo2,
  Save,
  Undo2,
} from "lucide-react";
import { ApiError } from "../../../api/errors";
import type { Dimension, ScoringRule } from "../../../api/schemas/instruments";
import { Alert, AlertDescription, AlertTitle } from "../../../app/components/ui/alert";
import { Button } from "../../../app/components/ui/button";
import { ConfirmDialog } from "../../../app/components/ui/confirm-dialog";
import { StatusBadge } from "../../../app/components/ui/status-badge";
import { cn } from "../../../app/components/ui/utils";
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
  type DocumentNodeRef,
  type UncertainImageResolutionChoice,
  type VersionDocument,
} from "../document";
import {
  deepCheckContentSignature,
  deepCheckVersionDocument,
  type DeepCheckReport,
} from "../document/deepCheck";
import {
  OrderCollisionError,
  PartialSaveError,
  SAVE_STEP_LABELS,
  VersionConflictError,
  type LoadedVersionDocument,
} from "../document/adapters";
import { useApproveVersion, usePublishVersion, useSaveVersionDocument } from "../mutations";
import { useInstrumentPermissions } from "../permissions";
import { PreviewRunner } from "../preview/PreviewRunner";
import {
  dimensionsQuery,
  instrumentKeys,
  optionScoresQuery,
  useScoringStrategies,
  versionDocumentQuery,
} from "../queries";
import {
  copySubtestScaleConfiguration,
  DimensionsPanel,
  OptionScoreMatrix,
  RuleParametersEditor,
} from "../scoring-config";
import {
  getEditorNavigation,
  getSubtestOuterNavigation,
  type EditorStepNavigation,
  type EditorStepTarget,
} from "./editorNavigation";
import { buildAddItemActions } from "./itemCreation";
import { OutlineTree } from "./OutlineTree";
import { PublishDialog } from "./PublishDialog";
import { PublishPanel } from "./PublishPanel";
import { ReuseSubtestDialog } from "./ReuseSubtestDialog";
import { StepFooter, type StepNavigationTarget } from "./StepFooter";
import { SubtestPanel, type SubtestTab } from "./SubtestPanel";
import { VersionMetaPanel } from "./VersionMetaPanel";

export type BuilderInitialFocus = "subtest" | "items";

const OUTLINE_COLLAPSED_STORAGE_KEY = "bfa.builderOutlineCollapsed";

function readOutlineCollapsed(): boolean {
  try {
    return localStorage.getItem(OUTLINE_COLLAPSED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

const SUBTEST_TAB_LABELS: Record<SubtestTab, string> = {
  general: "General",
  items: "Ítems",
  scoring: "Calificación",
};

interface VerificationState {
  report: DeepCheckReport;
  contextSignature: string;
  externallyInvalidated: boolean;
  subtestIds: ReadonlySet<number>;
  ruleIds: ReadonlySet<number>;
  versionContentSignature: string;
  scoringRulesSnapshot: string;
  scoringRulesBySubtestJson: Readonly<Record<number, string>>;
  dimensionsSnapshot: string | null;
  optionScoresByRuleJson: Readonly<Record<number, string>>;
}

function buildDeepCheckContextSignature(params: {
  doc: VersionDocument;
  dirty: boolean;
  hasUnpersistedFiles: boolean;
  reconciliationPending: boolean;
  pendingScaleCopies: unknown;
  scoringRulesBySubtestId: Record<number, readonly ScoringRule[]>;
  strategyImplemented: boolean | null;
}): string {
  return JSON.stringify({
    content: deepCheckContentSignature(params.doc),
    dirty: params.dirty,
    hasUnpersistedFiles: params.hasUnpersistedFiles,
    reconciliationPending: params.reconciliationPending,
    pendingScaleCopies: params.pendingScaleCopies,
    scoringRules: params.scoringRulesBySubtestId,
    strategyId: params.doc.version.strategyId,
    strategyImplemented: params.strategyImplemented,
  });
}

function toStepFooterProps(
  nav: EditorStepNavigation,
  onNavigate: (target: EditorStepTarget) => void,
): { back?: StepNavigationTarget; next?: StepNavigationTarget } {
  return {
    ...(nav.back
      ? {
          back: {
            label: nav.back.label,
            onSelect: () => onNavigate(nav.back!),
          },
        }
      : {}),
    ...(nav.next
      ? {
          next: {
            label: nav.next.label,
            onSelect: () => onNavigate(nav.next!),
          },
        }
      : {}),
  };
}

export function BuilderLayout({
  testId,
  versionId,
  initialFocus,
}: {
  testId: number;
  versionId: number;
  initialFocus?: BuilderInitialFocus;
}) {
  const loaded = useQuery(versionDocumentQuery(versionId, { testId }));
  const strategies = useScoringStrategies();
  const permissions = useInstrumentPermissions();
  const store = useBuilderStore();
  const saveMutation = useSaveVersionDocument(versionId);
  const approveMutation = useApproveVersion(versionId, testId);
  const publishMutation = usePublishVersion(versionId, testId);
  const [outlineCollapsed, setOutlineCollapsed] = useState<boolean>(readOutlineCollapsed);
  const [subtestTab, setSubtestTab] = useState<SubtestTab>(() =>
    initialFocus === "items" ? "items" : "general",
  );
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verificationState, setVerificationState] = useState<VerificationState | null>(null);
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
  const selfFetchingRef = useRef(false);
  const isPublishingTransitionRef = useRef(false);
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
      if (initialFocus === "subtest" || initialFocus === "items") {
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

  useEffect(() => {
    const queryCache = queryClient.getQueryCache();
    return queryCache.subscribe((event) => {
      const key = event.query.queryKey;
      if (!Array.isArray(key) || key[0] !== "instruments") return;

      const isRemoveOrInvalidate =
        event.type === "removed" ||
        (event.type === "updated" && event.action.type === "invalidate");
      const isDataMutation =
        (event.type === "added" && event.query.state.data !== undefined) ||
        (event.type === "updated" &&
          (event.action.type === "success" || event.action.type === "setState"));

      if (!isRemoveOrInvalidate && !isDataMutation) return;

      const isManualSet =
        event.type === "updated" && event.action.type === "success" && event.action.manual === true;

      setVerificationState((prev) => {
        if (!prev || prev.externallyInvalidated) return prev;

        const segment = key[1];
        const targetId = key[2];

        if (segment === "dimensions" && targetId === versionId) {
          if (isRemoveOrInvalidate) {
            return { ...prev, externallyInvalidated: true };
          }
          if (selfFetchingRef.current) return prev;
          if (
            isManualSet ||
            prev.dimensionsSnapshot === null ||
            JSON.stringify(event.query.state.data ?? null) !== prev.dimensionsSnapshot
          ) {
            return { ...prev, externallyInvalidated: true };
          }
          return prev;
        }

        if (segment === "baremos" && targetId === versionId) {
          if (selfFetchingRef.current) return prev;
          return { ...prev, externallyInvalidated: true };
        }

        if (segment === "version-document" && targetId === versionId) {
          if (event.type === "removed") {
            return { ...prev, externallyInvalidated: true };
          }
          if (event.type === "updated" && event.action.type === "invalidate") {
            if (isPublishingTransitionRef.current) return prev;
            return { ...prev, externallyInvalidated: true };
          }
          if (selfFetchingRef.current) return prev;
          const loadedDoc = event.query.state.data as LoadedVersionDocument | undefined;
          if (
            loadedDoc &&
            !isManualSet &&
            deepCheckContentSignature(loadedDoc.document) === prev.versionContentSignature &&
            JSON.stringify(loadedDoc.scoringRulesBySubtestId) === prev.scoringRulesSnapshot
          ) {
            return prev;
          }
          return { ...prev, externallyInvalidated: true };
        }

        if (
          segment === "scoring-rules" &&
          typeof targetId === "number" &&
          prev.subtestIds.has(targetId)
        ) {
          if (isRemoveOrInvalidate) {
            return { ...prev, externallyInvalidated: true };
          }
          if (selfFetchingRef.current) return prev;
          if (
            isManualSet ||
            JSON.stringify(event.query.state.data ?? []) !==
              (prev.scoringRulesBySubtestJson[targetId] ?? "[]")
          ) {
            return { ...prev, externallyInvalidated: true };
          }
          return prev;
        }

        if (segment === "option-scores" && typeof targetId === "number") {
          let belongsToVersion = prev.ruleIds.has(targetId);
          if (!belongsToVersion) {
            for (const subId of prev.subtestIds) {
              const cachedRules = queryClient.getQueryData<ScoringRule[]>(
                instrumentKeys.scoringRules(subId),
              );
              if (cachedRules?.some((r) => r.id === targetId)) {
                belongsToVersion = true;
                break;
              }
            }
          }
          if (!belongsToVersion) return prev;
          if (isRemoveOrInvalidate) {
            return { ...prev, externallyInvalidated: true };
          }
          if (selfFetchingRef.current) return prev;
          if (
            isManualSet ||
            prev.optionScoresByRuleJson[targetId] === undefined ||
            JSON.stringify(event.query.state.data ?? []) !==
              prev.optionScoresByRuleJson[targetId]
          ) {
            return { ...prev, externallyInvalidated: true };
          }
          return prev;
        }

        return prev;
      });
    });
  }, [queryClient, versionId]);

  const orderCollisions = useMemo(
    () => (doc ? detectOrderCollisions(doc, store.serverBaseline) : []),
    [doc, store.serverBaseline],
  );

  const partialSave = store.partialSave;
  const isReconciliationPending =
    Boolean(partialSave?.reconciliationPending) || store.reconciliationPending;
  const versionStrategy = strategies.data?.find((entry) => entry.id === doc?.version.strategyId);

  const currentContextSignature = useMemo(() => {
    if (!doc) return "";
    return buildDeepCheckContextSignature({
      doc,
      dirty,
      hasUnpersistedFiles,
      reconciliationPending: isReconciliationPending,
      pendingScaleCopies: store.pendingScaleCopies,
      scoringRulesBySubtestId: loaded.data?.scoringRulesBySubtestId ?? {},
      strategyImplemented: versionStrategy?.implemented ?? null,
    });
  }, [
    doc,
    dirty,
    hasUnpersistedFiles,
    isReconciliationPending,
    store.pendingScaleCopies,
    loaded.data?.scoringRulesBySubtestId,
    versionStrategy?.implemented,
  ]);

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
  const canTransition = permissions.canPublish &&
    (versionStatus === "BORRADOR" || versionStatus === "EN_REVISION" || versionStatus === "APROBADO");
  const canEditDraft = !readOnly && (permissions.canEdit || permissions.canConfigureBaremos);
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

  const verification = verificationState?.report ?? null;
  const verificationStale =
    verificationState !== null &&
    (verificationState.externallyInvalidated ||
      verificationState.contextSignature !== currentContextSignature);
  const canPublishVersion =
    canTransition &&
    !dirty &&
    !isReconciliationPending &&
    verification !== null &&
    !verificationStale &&
    verification.passed;

  function toggleOutlineCollapsed() {
    setOutlineCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(OUTLINE_COLLAPSED_STORAGE_KEY, String(next));
      } catch {
        // storage no disponible
      }
      return next;
    });
  }

  function handleSelectNode(nextNode: DocumentNodeRef, explicitTab?: SubtestTab) {
    const prev = useBuilderStore.getState().selectedNode;
    const prevSubtestId =
      prev.kind === "subtest" || prev.kind === "item" ? prev.subtestDraftId : null;
    store.selectNode(nextNode);
    if (nextNode.kind === "item") {
      setSubtestTab("items");
    } else if (nextNode.kind === "subtest") {
      if (explicitTab) {
        setSubtestTab(explicitTab);
      } else if (prevSubtestId !== nextNode.subtestDraftId) {
        setSubtestTab("general");
      }
    }
  }

  function navigateToStep(target: EditorStepTarget) {
    handleSelectNode(target.node, target.subtestTab);
  }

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
          for (const msg of result.errors) {
            failures.push(`No se pudieron copiar las escalas del subtest «${label}»: ${msg}.`);
          }
          for (const msg of result.conflicts) {
            failures.push(`Copia de escalas incompleta en el subtest «${label}»: ${msg}`);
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

  async function executeFreshDeepCheck(): Promise<{
    report: DeepCheckReport;
    freshLoaded: LoadedVersionDocument;
    nextState: VerificationState;
  }> {
    const currentStore = useBuilderStore.getState();
    const currentDoc = currentStore.document;
    if (!currentDoc) {
      throw new Error("El documento de versión aún no está cargado.");
    }

    selfFetchingRef.current = true;
    try {
      const freshLoaded = await queryClient.fetchQuery({
        ...versionDocumentQuery(versionId, { testId }),
        staleTime: 0,
      });
      for (const [subtestIdKey, rules] of Object.entries(freshLoaded.scoringRulesBySubtestId)) {
        queryClient.setQueryData(instrumentKeys.scoringRules(Number(subtestIdKey)), rules);
      }

      const latestStore = useBuilderStore.getState();
      const localDoc = latestStore.document ?? currentDoc;
      const freshDirty = isDocumentDirty(localDoc);
      const freshReconciliationPending =
        Boolean(latestStore.partialSave?.reconciliationPending) || latestStore.reconciliationPending;
      const effectiveDoc = !freshDirty && !freshReconciliationPending ? freshLoaded.document : localDoc;
      const freshHasPendingUploads = collectPendingImageUploads(effectiveDoc).some(
        ({ pendingFileId }) => pendingFileId in latestStore.pendingFiles,
      );
      const freshPendingCopyDraftIds = latestStore.pendingScaleCopies.flatMap((entry) => {
        const target = findPendingCopyTarget(effectiveDoc, entry);
        return target ? [target.draftId] : [];
      });
      const effectiveStrategy = strategies.data?.find(
        (entry) => entry.id === effectiveDoc.version.strategyId,
      );

      let capturedDimensions: Dimension[] | null = null;
      const capturedOptionScoresByRuleJson: Record<number, string> = {};

      const report = await deepCheckVersionDocument({
        document: effectiveDoc,
        hasUnsavedChanges: freshDirty,
        hasPendingUploads: freshHasPendingUploads,
        reconciliationPending: freshReconciliationPending,
        pendingScaleCopySubtestDraftIds: freshPendingCopyDraftIds,
        strategy: effectiveStrategy
          ? {
              code: effectiveStrategy.code,
              name: effectiveStrategy.name,
              strategyType: effectiveStrategy.strategyType,
              implemented: effectiveStrategy.implemented,
              allowsBaremo: effectiveStrategy.allowsBaremo,
              requiresManualReview: effectiveStrategy.requiresManualReview,
            }
          : null,
        scoringRulesBySubtestId: freshLoaded.scoringRulesBySubtestId,
        deps: {
          fetchDimensions: async (id) => {
            const dims = await queryClient.fetchQuery({
              ...dimensionsQuery(id),
              staleTime: 0,
            });
            capturedDimensions = dims;
            return dims;
          },
          fetchOptionScores: async (ruleId) => {
            const rows = await queryClient.fetchQuery({
              ...optionScoresQuery(ruleId),
              staleTime: 0,
            });
            capturedOptionScoresByRuleJson[ruleId] = JSON.stringify(rows);
            return rows;
          },
        },
      });

      const contextSignature = buildDeepCheckContextSignature({
        doc: effectiveDoc,
        dirty: freshDirty,
        hasUnpersistedFiles: freshHasPendingUploads,
        reconciliationPending: freshReconciliationPending,
        pendingScaleCopies: latestStore.pendingScaleCopies,
        scoringRulesBySubtestId: freshLoaded.scoringRulesBySubtestId,
        strategyImplemented: effectiveStrategy?.implemented ?? null,
      });

      const subtestIds = new Set<number>();
      for (const s of effectiveDoc.subtests) {
        if (s.id !== null) subtestIds.add(s.id);
      }
      for (const idKey of Object.keys(freshLoaded.scoringRulesBySubtestId)) {
        subtestIds.add(Number(idKey));
      }

      const ruleIds = new Set<number>();
      const scoringRulesBySubtestJson: Record<number, string> = {};
      for (const [idKey, rules] of Object.entries(freshLoaded.scoringRulesBySubtestId)) {
        const subId = Number(idKey);
        scoringRulesBySubtestJson[subId] = JSON.stringify(rules);
        for (const r of rules) ruleIds.add(r.id);
      }
      for (const s of effectiveDoc.subtests) {
        if (s.defaultRuleId !== null) ruleIds.add(s.defaultRuleId);
        for (const it of s.items) {
          if (it.answerKey?.ruleId !== null && it.answerKey?.ruleId !== undefined) {
            ruleIds.add(it.answerKey.ruleId);
          }
        }
      }

      return {
        report,
        freshLoaded,
        nextState: {
          report,
          contextSignature,
          externallyInvalidated: false,
          subtestIds,
          ruleIds,
          versionContentSignature: deepCheckContentSignature(effectiveDoc),
          scoringRulesSnapshot: JSON.stringify(freshLoaded.scoringRulesBySubtestId),
          scoringRulesBySubtestJson,
          dimensionsSnapshot: capturedDimensions !== null ? JSON.stringify(capturedDimensions) : null,
          optionScoresByRuleJson: capturedOptionScoresByRuleJson,
        },
      };
    } finally {
      selfFetchingRef.current = false;
    }
  }

  async function runDeepCheck() {
    if (!doc || verifying) return;
    const scope = captureAccountScope();
    setVerifying(true);
    setError(undefined);
    try {
      const freshCheck = await executeFreshDeepCheck();
      if (!scope.isCurrent()) return;
      setVerificationState(freshCheck.nextState);
    } catch (cause) {
      if (!scope.isCurrent()) return;
      setVerificationState(null);
      setError(
        cause instanceof Error
          ? cause.message
          : "No se pudo completar la verificación de la versión.",
      );
    } finally {
      if (scope.isCurrent()) setVerifying(false);
    }
  }

  async function confirmPublish() {
    if (!canTransition || !publishDialogOpen || working.current || !doc || !canPublishVersion) {
      return;
    }
    const scope = captureAccountScope();
    working.current = true;
    setError(undefined);
    setMessage(undefined);
    const initialStatus = doc.version.status;
    let currentStatus = initialStatus;
    try {
      setVerifying(true);
      let freshCheck: Awaited<ReturnType<typeof executeFreshDeepCheck>>;
      try {
        freshCheck = await executeFreshDeepCheck();
      } catch (checkCause) {
        if (!scope.isCurrent()) return;
        setVerificationState(null);
        throw checkCause;
      }
      if (!scope.isCurrent()) return;
      setVerificationState(freshCheck.nextState);
      setVerifying(false);

      if (!freshCheck.report.passed) {
        setError("La verificación previa detectó errores y se canceló la publicación.");
        return;
      }

      currentStatus = freshCheck.freshLoaded.document.version.status;
      if (currentStatus !== "BORRADOR" && currentStatus !== "EN_REVISION" && currentStatus !== "APROBADO") {
        setError(`La versión se encuentra en estado ${currentStatus} y no puede publicarse.`);
        return;
      }

      if (currentStatus === "BORRADOR" || currentStatus === "EN_REVISION") {
        isPublishingTransitionRef.current = true;
        const approved = await approveMutation.mutateAsync();
        if (!scope.isCurrent()) return;
        currentStatus = approved.status;
        const latestBeforePublish = useBuilderStore.getState().document ?? doc;
        store.commitSaved({
          ...latestBeforePublish,
          version: { ...latestBeforePublish.version, status: approved.status },
        });
      }
      isPublishingTransitionRef.current = true;
      const published = await publishMutation.mutateAsync();
      if (scope.isCurrent()) {
        const latestDoc = useBuilderStore.getState().document ?? doc;
        store.commitSaved({
          ...latestDoc,
          version: { ...latestDoc.version, status: published.status },
        });
        setPublishDialogOpen(false);
        setMessage("Versión publicada.");
      }
    } catch (cause) {
      if (!scope.isCurrent()) return;
      const detail = cause instanceof Error ? cause.message : "No se pudo publicar la versión.";
      if (
        (initialStatus === "BORRADOR" || initialStatus === "EN_REVISION") &&
        currentStatus === "APROBADO"
      ) {
        setError(
          `La versión quedó Aprobada, pero falló la publicación: ${detail}. Puedes reintentar «Publicar versión».`,
        );
      } else {
        setError(detail);
      }
    } finally {
      isPublishingTransitionRef.current = false;
      if (scope.isCurrent()) setVerifying(false);
      working.current = false;
    }
  }

  const common = { document: doc, validation, readOnly, ...permissions, onDispatch: dispatch };
  const scoring = {
    strategies: strategies.data ?? [],
    strategiesLoading: strategies.isLoading,
    strategiesError: strategies.error?.message,
  };
  const activeSubtests = [...doc.subtests].filter(isActiveDraftNode).sort((a, b) => a.order - b.order);
  const isEditableContent = !readOnly && permissions.canEdit;
  const badgeStatus = versionStatus === "DESCONOCIDO" ? "BORRADOR" : versionStatus;

  const currentNav = toStepFooterProps(
    getEditorNavigation(doc, selected, subtestTab),
    navigateToStep,
  );
  const subtestOuterNav = subtest
    ? toStepFooterProps(getSubtestOuterNavigation(doc, subtest.draftId), navigateToStep)
    : {};

  function handleQuickAddSubtest() {
    if (!isEditableContent) return;
    const draftId = createDefaultDraftId("sub");
    dispatch({ type: "ADD_SUBTEST", input: { draftId } });
    store.selectNode({ kind: "subtest", subtestDraftId: draftId });
    setSubtestTab("general");
  }

  function handleQuickAddItem(targetSubtestDraftId: string) {
    if (!isEditableContent || !doc) return;
    const targetSubtest = doc.subtests.find((entry) => entry.draftId === targetSubtestDraftId);
    if (!targetSubtest) return;
    const itemDraftId = createDefaultDraftId("item");
    for (const action of buildAddItemActions(targetSubtest, "blank", itemDraftId)) {
      dispatch(action);
    }
    store.selectNode({ kind: "item", subtestDraftId: targetSubtestDraftId, itemDraftId });
    setSubtestTab("items");
  }

  return (
    <section aria-label="Editor de versión" className="min-w-0 space-y-3">
      {/* Barra superior compacta en una sola línea */}
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="shrink-0 text-sm font-semibold text-foreground">
            Versión {doc.version.number}
          </h2>
          <StatusBadge domain="version" status={badgeStatus} />
          <p role="status" className="min-w-0 truncate text-xs text-muted-foreground">
            {versionStatus}
            {dirty ? " · Cambios pendientes" : ""}
            {dirty && store.autosaveSavedAt && " · Borrador guardado en este navegador"}
            {isReconciliationPending && " · Reconciliación pendiente"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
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
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          {store.autosaveRestored && (
            <span>
              Se recuperó un borrador local. Si faltan imágenes, adjunta los archivos otra vez.
            </span>
          )}
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => setDiscardOpen(true)}>
            Descartar cambios locales
          </Button>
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
              Revisa los campos marcados o el panel de «Revisión y publicación» para resolverlos.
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
                    onClick={() => handleSelectNode(col.node)}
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
                    onClick={() => handleSelectNode(conflict.node)}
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
      {error && !publishDialogOpen && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div
        className={cn(
          "grid min-w-0 items-start gap-4",
          outlineCollapsed
            ? "lg:grid-cols-[2.5rem_minmax(0,1fr)]"
            : "lg:grid-cols-[16.5rem_minmax(0,1fr)]",
        )}
      >
        <OutlineTree
          {...common}
          selectedNode={selected}
          onSelectNode={(node) => handleSelectNode(node)}
          onOpenReuseSubtest={() => setReuseOpen(true)}
          collapsed={outlineCollapsed}
          onToggleCollapse={toggleOutlineCollapsed}
          className="lg:self-stretch"
        />
        <div className="min-w-0 space-y-3">
          {/* Línea compacta de contexto y acciones útiles */}
          <div className="flex min-w-0 items-center justify-between gap-2 px-0.5 text-xs">
            <div className="flex min-w-0 items-center gap-1.5 truncate text-muted-foreground">
              {selected.kind === "version" && (
                <span className="truncate font-medium text-foreground">Datos de versión</span>
              )}

              {subtest && (
                <>
                  <span className="shrink-0">Subtests</span>
                  <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() =>
                      handleSelectNode(
                        { kind: "subtest", subtestDraftId: subtest.draftId },
                        "general",
                      )
                    }
                    className="truncate hover:text-foreground hover:underline"
                  >
                    {subtest.order}. {subtest.name || subtest.code}
                  </button>
                  <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="shrink-0 font-medium text-foreground">
                    {SUBTEST_TAB_LABELS[subtestTab]}
                  </span>
                  {item && (
                    <>
                      <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="shrink-0 font-mono font-semibold text-foreground">
                        {item.code}
                      </span>
                    </>
                  )}
                </>
              )}

              {selected.kind === "dimensions" && (
                <span className="truncate font-medium text-foreground">Escalas</span>
              )}

              {selected.kind === "baremos" && (
                <span className="truncate font-medium text-foreground">Baremos</span>
              )}

              {selected.kind === "publish" && (
                <span className="truncate font-medium text-foreground">
                  Revisión y publicación
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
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

              {(selected.kind === "subtest" || selected.kind === "item") &&
                subtest &&
                isEditableContent && (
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
            </div>
          </div>

          {selected.kind === "version" && (
            <>
              <VersionMetaPanel {...common} {...scoring} />
              <StepFooter {...currentNav} />
            </>
          )}
          {(selected.kind === "subtest" || selected.kind === "item") && subtest && (
            <SubtestPanel
              document={doc}
              subtest={subtest}
              validation={validation}
              readOnly={readOnly}
              canEdit={permissions.canEdit}
              canConfigureScoring={permissions.canConfigureScoring}
              strategies={strategies.data ?? []}
              scoringRules={loaded.data?.scoringRulesBySubtestId[subtest.id ?? -1]}
              onDispatch={dispatch}
              onRegisterPendingFile={store.registerPendingFile}
              onRemovePendingFile={store.removePendingFile}
              activeTab={subtestTab}
              onTabChange={setSubtestTab}
              focusedItemDraftId={item?.draftId ?? null}
              onFocusItem={(itemDraftId) => {
                if (itemDraftId) {
                  store.selectNode({
                    kind: "item",
                    subtestDraftId: subtest.draftId,
                    itemDraftId,
                  });
                  setSubtestTab("items");
                } else {
                  store.selectNode({
                    kind: "subtest",
                    subtestDraftId: subtest.draftId,
                  });
                }
              }}
              scoringContent={
                <div className="min-w-0 space-y-4">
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
                </div>
              }
              navigation={subtestOuterNav}
              onDeleted={() => setSubtestTab("general")}
            />
          )}
          {selected.kind === "dimensions" && (
            <>
              <DimensionsPanel
                document={doc}
                readOnly={readOnly}
                canConfigureScoring={permissions.canConfigureScoring}
              />
              <StepFooter {...currentNav} />
            </>
          )}
          {selected.kind === "baremos" && (
            <BaremoEditor
              {...common}
              selectedBaremoDraftId={selected.baremoDraftId}
              onSelectBaremo={(baremoDraftId) => store.selectNode({ kind: "baremos", baremoDraftId })}
              navigation={currentNav}
            />
          )}
          {selected.kind === "publish" && (
            <>
              <PublishPanel
                document={doc}
                validation={validation}
                canTransition={canTransition}
                canPublish={canPublishVersion}
                hasUnsavedChanges={dirty}
                pending={pending}
                verifying={verifying}
                verification={verification}
                verificationStale={verificationStale}
                onVerify={() => void runDeepCheck()}
                onPublish={() => {
                  setError(undefined);
                  setPublishDialogOpen(true);
                }}
                onNavigateToNode={(node, tab) => handleSelectNode(node, tab)}
              />
              <StepFooter back={currentNav.back} next={undefined} />
            </>
          )}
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
              setSubtestTab("general");
              // Mapa de identidad ítem/opción de origen ↔ borrador, antes de cualquier edición.
              store.addPendingScaleCopy(buildPendingScaleCopy(imported, template, source));
            }
            setReuseOpen(false);
          }}
        />
      )}
      {publishDialogOpen && (
        <PublishDialog
          document={doc}
          validation={validation}
          canConfirm={canPublishVersion}
          extraWarnings={verification?.warnings.map((w) => w.message)}
          extraErrors={
            verification && !verification.passed
              ? verification.errors.map((e) => e.message)
              : undefined
          }
          pending={pending || verifying}
          error={error}
          onClose={() => { setPublishDialogOpen(false); setError(undefined); }}
          onConfirm={() => void confirmPublish()}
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
