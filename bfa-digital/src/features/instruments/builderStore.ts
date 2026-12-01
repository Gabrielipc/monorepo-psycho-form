import { create } from "zustand";
import type { SubtestCloneTemplate } from "../../api/schemas/instruments";
import { registerAccountReset } from "../../store/accountReset";
import { useStaffAuth } from "../../store/staffAuth";
import type { SaveStepId } from "./document/adapters";
import { collectPendingImageUploads } from "./document/diff";
import {
  resolveUncertainImageConflict as resolveUncertainImageConflictInDoc,
  type UncertainImageResolutionChoice,
  type UncertainImageResolutionContext,
} from "./document/reconcile";
import { documentReducer, isDocumentDirty, type DocumentAction } from "./document/reducer";
import {
  baremoNaturalKey,
  cloneSentSnapshot,
  codeKey,
  createEmptySentSnapshot,
  isSentSnapshot,
  type SentSnapshot,
} from "./document/sent";
import {
  createDefaultDraftId,
  documentSignature,
  isActiveDraftNode,
  type DocumentImage,
  type DocumentNodeRef,
  type DocumentSubtest,
  type VersionDocument,
} from "./document/types";

export const BUILDER_DRAFT_STORAGE_PREFIX = "bfa-instrument-draft:v1:";
export const MAX_HISTORY = 50;

export function getDraftStorageKey(userId: string, versionId: number): string {
  return `${BUILDER_DRAFT_STORAGE_PREFIX}${userId}:${versionId}`;
}

export interface PendingFileEntry {
  file: File;
  previewUrl: string;
  fileName: string;
}

export interface PersistedPartialSaveInfo {
  message: string;
  completedSteps: SaveStepId[];
  pendingSteps: SaveStepId[];
  reconciliationPending: boolean;
}

interface PersistedDraftPayload {
  versionId: number;
  userId: string;
  savedAt: string;
  document: VersionDocument;
  serverBaseline?: VersionDocument | null;
  baselineSignature?: string;
  reconciliationPending?: boolean;
  partialSave?: PersistedPartialSaveInfo | null;
  sent?: SentSnapshot;
  /** Copias de escalas pendientes: viajan con el autoguardado (misma clave por usuario y versión). */
  pendingScaleCopies?: PendingScaleCopy[];
}

/** Ítem importado: ítem de origen ↔ ítem del borrador (draftId) y, tras guardar, su id real. */
export interface PendingItemMapEntry {
  sourceItemId: number;
  targetItemDraftId: string;
  /** Id real; se captura al guardar (onStepCommitted). null mientras no se conozca. */
  targetItemId: number | null;
  /** Código del ítem anotado justo antes de guardar: con él se localiza el nodo persistido. */
  targetItemCode: string | null;
  /** El usuario eliminó el ítem del borrador: se omiten sus filas con advertencia. */
  removed: boolean;
}

export interface PendingOptionMapEntry {
  sourceOptionId: number;
  targetOptionDraftId: string;
  targetOptionId: number | null;
  /** Códigos de la opción y de su ítem anotados justo antes de guardar. */
  targetOptionCode: string | null;
  targetOptionItemCode: string | null;
  removed: boolean;
}

/**
 * Copia de escalas, matriz y baremos por escala de un subtest reutilizado, pendiente del guardado.
 * El mapeo de ítems y opciones es por identidad (draftId del borrador), nunca por código: el usuario
 * puede renombrar códigos antes de guardar.
 */
export interface PendingScaleCopy {
  targetSubtestDraftId: string;
  /** Id real del subtest; se captura al guardar. */
  targetSubtestId: number | null;
  /** Código del subtest anotado justo antes de guardar. */
  targetSubtestCode: string | null;
  sourceSubtestId: number;
  sourceVersionId: number;
  itemMap: PendingItemMapEntry[];
  optionMap: PendingOptionMapEntry[];
}

/**
 * Construye el pendiente justo después de importar (antes de cualquier edición): el reducer deja en
 * cada nodo clonado `sourceId` con el id de origen, que identifica ítem/opción de forma inequívoca.
 */
export function buildPendingScaleCopy(
  imported: DocumentSubtest,
  template: SubtestCloneTemplate,
  source: { versionId: number; subtestId: number },
): PendingScaleCopy {
  const itemMap: PendingItemMapEntry[] = [];
  const optionMap: PendingOptionMapEntry[] = [];
  for (const templateItem of template.items) {
    const item = imported.items.find((entry) => entry.sourceId === templateItem.sourceItemId);
    if (!item) continue;
    itemMap.push({
      sourceItemId: templateItem.sourceItemId,
      targetItemDraftId: item.draftId,
      targetItemId: null,
      targetItemCode: null,
      removed: false,
    });
    for (const templateOption of templateItem.options) {
      const option = item.options.find((entry) => entry.sourceId === templateOption.sourceOptionId);
      if (!option) continue;
      optionMap.push({
        sourceOptionId: templateOption.sourceOptionId,
        targetOptionDraftId: option.draftId,
        targetOptionId: null,
        targetOptionCode: null,
        targetOptionItemCode: null,
        removed: false,
      });
    }
  }
  return {
    targetSubtestDraftId: imported.draftId,
    targetSubtestId: null,
    targetSubtestCode: null,
    sourceSubtestId: source.subtestId,
    sourceVersionId: source.versionId,
    itemMap,
    optionMap,
  };
}

/** Subtest activo del documento al que apunta una copia pendiente: por draftId o por id real. */
export function findPendingCopyTarget(
  doc: VersionDocument,
  entry: PendingScaleCopy,
): VersionDocument["subtests"][number] | undefined {
  const active = doc.subtests.filter(isActiveDraftNode);
  return (
    active.find((subtest) => subtest.draftId === entry.targetSubtestDraftId) ??
    (entry.targetSubtestId !== null
      ? active.find((subtest) => subtest.id === entry.targetSubtestId)
      : undefined)
  );
}

/** Captura el id real del subtest (los snapshots de guardado lo traen; los de ítems y opciones no). */
export function captureCopySubtestId(doc: VersionDocument, entry: PendingScaleCopy): PendingScaleCopy {
  if (entry.targetSubtestId !== null) return entry;
  const subtest = findPendingCopyTarget(doc, entry);
  return subtest && subtest.id !== null ? { ...entry, targetSubtestId: subtest.id } : entry;
}

/**
 * Anota los códigos actuales (trim) del subtest y de los ítems/opciones mapeados, localizándolos por
 * draftId (o por id real ya conocido) en el documento que se va a enviar. Son los códigos con los que
 * el backend persistirá esos nodos (la validación garantiza su unicidad), y permiten resolver los
 * ids reales en el documento recargado, donde los draftIds del cliente ya no existen.
 */
export function annotateCopyCodes(doc: VersionDocument, entry: PendingScaleCopy): PendingScaleCopy {
  const subtest = findPendingCopyTarget(doc, entry);
  if (!subtest) return entry;
  const items = subtest.items.filter(isActiveDraftNode);
  let changed = false;
  const subtestCode = subtest.code.trim();
  if (subtestCode !== entry.targetSubtestCode) changed = true;
  const itemMap = entry.itemMap.map((mapping) => {
    if (mapping.removed) return mapping;
    const item = items.find(
      (candidate) =>
        candidate.draftId === mapping.targetItemDraftId ||
        (mapping.targetItemId !== null && candidate.id === mapping.targetItemId),
    );
    if (!item || item.code.trim() === mapping.targetItemCode) return mapping;
    changed = true;
    return { ...mapping, targetItemCode: item.code.trim() };
  });
  const optionMap = entry.optionMap.map((mapping) => {
    if (mapping.removed) return mapping;
    for (const item of items) {
      const option = item.options
        .filter(isActiveDraftNode)
        .find(
          (candidate) =>
            candidate.draftId === mapping.targetOptionDraftId ||
            (mapping.targetOptionId !== null && candidate.id === mapping.targetOptionId),
        );
      if (!option) continue;
      const optionCode = option.code.trim();
      const itemCode = item.code.trim();
      if (optionCode === mapping.targetOptionCode && itemCode === mapping.targetOptionItemCode) {
        return mapping;
      }
      changed = true;
      return { ...mapping, targetOptionCode: optionCode, targetOptionItemCode: itemCode };
    }
    return mapping;
  });
  return changed ? { ...entry, targetSubtestCode: subtestCode, itemMap, optionMap } : entry;
}

/**
 * Resuelve los ids reales en un documento recargado del servidor usando los códigos anotados antes
 * de guardar: subtest por id (si ya se conocía) o por código; ítem por código dentro del subtest;
 * opción por código dentro de su ítem. Lo que no aparece queda sin id (conflicto de reanudación).
 */
export function resolveCopyIds(doc: VersionDocument, entry: PendingScaleCopy): PendingScaleCopy {
  const active = doc.subtests.filter(isActiveDraftNode);
  const persisted = active.filter((candidate) => candidate.id !== null);
  const subtest =
    (entry.targetSubtestId !== null
      ? persisted.find((candidate) => candidate.id === entry.targetSubtestId)
      : undefined) ??
    (entry.targetSubtestCode !== null
      ? persisted.find((candidate) => codeKey(candidate.code) === codeKey(entry.targetSubtestCode!))
      : undefined);
  if (!subtest) return entry;
  const items = subtest.items.filter((item) => isActiveDraftNode(item) && item.id !== null);
  let changed = false;
  const itemMap = entry.itemMap.map((mapping) => {
    if (mapping.removed || mapping.targetItemId !== null || mapping.targetItemCode === null) return mapping;
    const item = items.find((candidate) => codeKey(candidate.code) === codeKey(mapping.targetItemCode!));
    if (!item) return mapping;
    changed = true;
    return { ...mapping, targetItemId: item.id };
  });
  const optionMap = entry.optionMap.map((mapping) => {
    if (
      mapping.removed ||
      mapping.targetOptionId !== null ||
      mapping.targetOptionCode === null ||
      mapping.targetOptionItemCode === null
    ) {
      return mapping;
    }
    const item = items.find((candidate) => codeKey(candidate.code) === codeKey(mapping.targetOptionItemCode!));
    const option = item?.options.find(
      (candidate) =>
        isActiveDraftNode(candidate) &&
        candidate.id !== null &&
        codeKey(candidate.code) === codeKey(mapping.targetOptionCode!),
    );
    if (!option) return mapping;
    changed = true;
    return { ...mapping, targetOptionId: option.id };
  });
  const targetSubtestId = subtest.id;
  if (targetSubtestId !== entry.targetSubtestId) changed = true;
  return changed ? { ...entry, targetSubtestId, itemMap, optionMap } : entry;
}

/**
 * Recalcula la marca `removed` (omisión intencional) de los ítems/opciones mapeados según el
 * documento enviado a guardar: sin existir activos (por draftId del cliente) quedan marcados; si
 * existen vuelven a normal (deshacer una eliminación). Las entradas ya resueltas se buscan por su id
 * real. Debe aplicarse solo tras un guardado exitoso (ver `reconcilePendingScaleCopies`).
 */
export function markRemovedCopyNodes(doc: VersionDocument, entry: PendingScaleCopy): PendingScaleCopy {
  const subtest = findPendingCopyTarget(doc, entry);
  if (!subtest) return entry;
  const activeItems = subtest.items.filter(isActiveDraftNode);
  const activeOptions = activeItems.flatMap((item) => item.options.filter(isActiveDraftNode));
  let changed = false;
  const itemMap = entry.itemMap.map((mapping) => {
    // Con id real se busca por id: una eliminación de un nodo ya guardado también cuenta.
    const removed =
      mapping.targetItemId !== null
        ? !activeItems.some((item) => item.id === mapping.targetItemId)
        : !activeItems.some((item) => item.draftId === mapping.targetItemDraftId);
    if (removed === mapping.removed) return mapping;
    changed = true;
    return { ...mapping, removed };
  });
  const optionMap = entry.optionMap.map((mapping) => {
    const removed =
      mapping.targetOptionId !== null
        ? !activeOptions.some((option) => option.id === mapping.targetOptionId)
        : !activeOptions.some((option) => option.draftId === mapping.targetOptionDraftId);
    if (removed === mapping.removed) return mapping;
    changed = true;
    return { ...mapping, removed };
  });
  return changed ? { ...entry, itemMap, optionMap } : entry;
}

function isValidPendingScaleCopy(value: unknown): value is PendingScaleCopy {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<PendingScaleCopy>;
  return (
    typeof entry.targetSubtestDraftId === "string" &&
    (entry.targetSubtestId === null || typeof entry.targetSubtestId === "number") &&
    typeof entry.sourceSubtestId === "number" &&
    typeof entry.sourceVersionId === "number" &&
    Array.isArray(entry.itemMap) &&
    Array.isArray(entry.optionMap)
  );
}

/** Descarta los pendientes cuyo subtest destino ya no existe en el documento. */
function pruneOrphanCopies(doc: VersionDocument | null, entries: PendingScaleCopy[]): PendingScaleCopy[] {
  if (!doc) return [];
  return entries.filter((entry) => findPendingCopyTarget(doc, entry) !== undefined);
}

export interface BuilderState {
  versionId: number | null;
  document: VersionDocument | null;
  serverBaseline: VersionDocument | null;
  selectedNode: DocumentNodeRef;
  past: VersionDocument[];
  future: VersionDocument[];
  pendingFiles: Record<string, PendingFileEntry>;
  autosaveRestored: boolean;
  autosaveSavedAt: string | null;
  baselineSignature: string | undefined;
  reconciliationPending: boolean;
  partialSave: PersistedPartialSaveInfo | null;
  sent: SentSnapshot;
  /**
   * Copias de escalas pendientes. Se persisten con el autoguardado (misma entrada de sessionStorage
   * por usuario y versión), también cuando el documento está limpio pero la copia sigue incompleta.
   */
  pendingScaleCopies: PendingScaleCopy[];
  addPendingScaleCopy: (entry: PendingScaleCopy) => void;
  removePendingScaleCopy: (targetSubtestDraftId: string) => void;
  /** Guarda el id real del subtest que ya trae un snapshot de guardado (guardados parciales). */
  capturePendingScaleCopyIds: (doc: VersionDocument) => void;
  /** Anota los códigos actuales de subtest, ítems y opciones del documento que se va a guardar. */
  annotatePendingScaleCopyCodes: (doc: VersionDocument) => void;
  /** Resuelve ids reales de subtest, ítems y opciones en un documento recargado del servidor. */
  resolvePendingScaleCopyIds: (doc: VersionDocument) => void;
  /**
   * Descarta pendientes huérfanos y recalcula los nodos eliminados según el documento enviado. Llamar
   * solo tras un guardado exitoso: si el guardado falla, la marca no debe cambiar.
   */
  reconcilePendingScaleCopies: (doc: VersionDocument) => void;
  initDocument: (serverDoc: VersionDocument) => void;
  dispatch: (action: DocumentAction) => void;
  undo: () => void;
  redo: () => void;
  selectNode: (ref: DocumentNodeRef) => void;
  registerPendingFile: (file: File) => {
    pendingFileId: string;
    previewUrl: string;
    fileName: string;
  };
  removePendingFile: (pendingFileId: string) => void;
  getPendingFilesMap: () => Record<string, File>;
  discardAutosave: () => void;
  reconcilePartialSave: (
    reconciledDoc: VersionDocument,
    reconciledBaseline: VersionDocument | null,
    reconciledBaselineSignature?: string,
    options?: {
      reconciliationPending?: boolean;
      partialSave?: PersistedPartialSaveInfo | null;
      sent?: SentSnapshot;
    },
  ) => void;
  resolveUncertainImageConflict: (
    resolution: UncertainImageResolutionContext,
    choice: UncertainImageResolutionChoice,
    options?: { clearPartialIfClean?: boolean },
  ) => { applied: boolean; stale: boolean; staleReason?: string };
  commitSaved: (freshServerDoc: VersionDocument) => void;
  reset: () => void;
}

const DEFAULT_SELECTED_NODE: DocumentNodeRef = { kind: "version" };

function getCurrentUserId(): string | null {
  return useStaffAuth.getState().user?.id ?? null;
}

/**
 * Libera los archivos pendientes que solo referenciaban documentos que salen del historial
 * (rehacer descartado o pasado recortado). Los referenciados por el documento vigente o por el
 * historial que se conserva siguen disponibles; los recién registrados y aún sin adjuntar no se
 * tocan porque no aparecen en los documentos descartados.
 */
function prunePendingFilesFromDroppedHistory(
  pendingFiles: Record<string, PendingFileEntry>,
  droppedDocs: readonly VersionDocument[],
  keptDocs: readonly VersionDocument[],
): Record<string, PendingFileEntry> {
  if (droppedDocs.length === 0) return pendingFiles;
  const candidates = new Set<string>();
  for (const doc of droppedDocs) {
    for (const upload of collectPendingImageUploads(doc)) candidates.add(upload.pendingFileId);
  }
  if (candidates.size === 0) return pendingFiles;
  for (const doc of keptDocs) {
    for (const upload of collectPendingImageUploads(doc)) candidates.delete(upload.pendingFileId);
  }
  let next = pendingFiles;
  for (const id of candidates) {
    const entry = pendingFiles[id];
    if (!entry) continue;
    try {
      URL.revokeObjectURL(entry.previewUrl);
    } catch {
      // Ignorar si ya estaba revocada
    }
    if (next === pendingFiles) next = { ...pendingFiles };
    delete next[id];
  }
  return next;
}

function revokePendingUrls(pendingFiles: Record<string, PendingFileEntry>): void {
  for (const entry of Object.values(pendingFiles)) {
    try {
      URL.revokeObjectURL(entry.previewUrl);
    } catch {
      // Ignorar si el entorno no soporta revokeObjectURL o ya fue revocada
    }
  }
}

function removeAutosave(userId: string | null, versionId: number | null): void {
  if (!userId || versionId === null) return;
  try {
    sessionStorage.removeItem(getDraftStorageKey(userId, versionId));
  } catch {
    // storage no disponible
  }
}

function writeAutosave(
  userId: string | null,
  doc: VersionDocument,
  serverBaseline: VersionDocument | null,
  baselineSignature: string | undefined,
  reconciliationPending?: boolean,
  partialSave?: PersistedPartialSaveInfo | null,
  sent?: SentSnapshot,
  pendingScaleCopies?: readonly PendingScaleCopy[],
): string | null {
  if (!userId) return null;
  const savedAt = new Date().toISOString();
  const hasSent =
    sent !== undefined &&
    (Object.keys(sent.nodes).length > 0 || Object.keys(sent.uploads).length > 0);
  const payload: PersistedDraftPayload = {
    versionId: doc.version.versionId,
    userId,
    savedAt,
    document: doc,
    ...(serverBaseline ? { serverBaseline } : {}),
    baselineSignature,
    ...(reconciliationPending ? { reconciliationPending: true } : {}),
    ...(partialSave ? { partialSave } : {}),
    ...(hasSent ? { sent } : {}),
    ...(pendingScaleCopies && pendingScaleCopies.length > 0
      ? { pendingScaleCopies: [...pendingScaleCopies] }
      : {}),
  };
  try {
    sessionStorage.setItem(
      getDraftStorageKey(userId, doc.version.versionId),
      JSON.stringify(payload),
    );
    return savedAt;
  } catch {
    return null;
  }
}

function sanitizeRestoredImage(image: DocumentImage): DocumentImage {
  if (image.pendingFileId !== null && image.resourceId === null) {
    return { ...image, previewUrl: null };
  }
  return image;
}

function sanitizeRestoredDocument(doc: VersionDocument): VersionDocument {
  return {
    ...doc,
    subtests: doc.subtests.map((subtest) => ({
      ...subtest,
      items: subtest.items.map((item) => ({
        ...item,
        images: item.images.map(sanitizeRestoredImage),
        options: item.options.map((opt) => ({
          ...opt,
          images: opt.images.map(sanitizeRestoredImage),
        })),
      })),
    })),
  };
}

function isValidPartialSaveInfo(value: unknown): value is PersistedPartialSaveInfo {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<PersistedPartialSaveInfo>;
  return (
    typeof record.message === "string" &&
    Array.isArray(record.completedSteps) &&
    Array.isArray(record.pendingSteps) &&
    typeof record.reconciliationPending === "boolean"
  );
}

function readRestoredAutosave(
  userId: string | null,
  versionId: number,
): {
  document: VersionDocument;
  serverBaseline?: VersionDocument;
  savedAt: string | null;
  baselineSignature?: string;
  reconciliationPending?: boolean;
  partialSave?: PersistedPartialSaveInfo | null;
  sent?: SentSnapshot;
  pendingScaleCopies: PendingScaleCopy[];
  /** Documento limpio: solo se restauran las copias pendientes, no el documento. */
  pendingOnly: boolean;
} | null {
  if (!userId) return null;
  try {
    const raw = sessionStorage.getItem(getDraftStorageKey(userId, versionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedDraftPayload> | null;
    if (
      !parsed ||
      parsed.versionId !== versionId ||
      parsed.userId !== userId ||
      !parsed.document ||
      parsed.document.version?.versionId !== versionId
    ) {
      return null;
    }
    const pendingScaleCopies = Array.isArray(parsed.pendingScaleCopies)
      ? parsed.pendingScaleCopies.filter(isValidPendingScaleCopy)
      : [];
    if (!isDocumentDirty(parsed.document) && !parsed.reconciliationPending) {
      if (pendingScaleCopies.length === 0) {
        removeAutosave(userId, versionId);
        return null;
      }
      return {
        document: sanitizeRestoredDocument(parsed.document),
        savedAt: null,
        pendingScaleCopies,
        pendingOnly: true,
      };
    }
    const restoredBaseline =
      parsed.serverBaseline && parsed.serverBaseline.version?.versionId === versionId
        ? sanitizeRestoredDocument(parsed.serverBaseline)
        : undefined;
    return {
      document: sanitizeRestoredDocument(parsed.document),
      serverBaseline: restoredBaseline,
      baselineSignature: typeof parsed.baselineSignature === "string" ? parsed.baselineSignature : undefined,
      reconciliationPending: parsed.reconciliationPending === true,
      partialSave: isValidPartialSaveInfo(parsed.partialSave) ? parsed.partialSave : null,
      sent: isSentSnapshot(parsed.sent) ? cloneSentSnapshot(parsed.sent) : undefined,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : null,
      pendingScaleCopies,
      pendingOnly: false,
    };
  } catch {
    return null;
  }
}

function reconcileSelectedNode(doc: VersionDocument | null, ref: DocumentNodeRef): DocumentNodeRef {
  if (!doc) return DEFAULT_SELECTED_NODE;

  switch (ref.kind) {
    case "version":
    case "publish":
      return ref;

    case "subtest": {
      const exists = doc.subtests.some(
        (s) => s.draftId === ref.subtestDraftId && isActiveDraftNode(s),
      );
      return exists ? ref : DEFAULT_SELECTED_NODE;
    }

    case "item": {
      const subtest = doc.subtests.find(
        (s) => s.draftId === ref.subtestDraftId && isActiveDraftNode(s),
      );
      if (!subtest) return DEFAULT_SELECTED_NODE;
      const itemExists = subtest.items.some(
        (i) => i.draftId === ref.itemDraftId && isActiveDraftNode(i),
      );
      return itemExists ? ref : { kind: "subtest", subtestDraftId: subtest.draftId };
    }

    case "dimensions":
      return ref;

    case "baremos": {
      if (!ref.baremoDraftId) return ref;
      const baremoExists = doc.baremos.some(
        (b) => b.draftId === ref.baremoDraftId && isActiveDraftNode(b),
      );
      return baremoExists ? ref : { kind: "baremos" };
    }
  }
}

function remapSelectedNodeAfterSave(
  prevDoc: VersionDocument | null,
  freshDoc: VersionDocument,
  ref: DocumentNodeRef,
): DocumentNodeRef {
  if (!prevDoc) return reconcileSelectedNode(freshDoc, ref);

  switch (ref.kind) {
    case "version":
    case "publish":
      return ref;

    case "subtest": {
      const direct = freshDoc.subtests.find(
        (s) => s.draftId === ref.subtestDraftId && isActiveDraftNode(s),
      );
      if (direct) return { kind: "subtest", subtestDraftId: direct.draftId };

      const prevSubtest = prevDoc.subtests.find((s) => s.draftId === ref.subtestDraftId);
      if (!prevSubtest) return DEFAULT_SELECTED_NODE;

      const byCode = freshDoc.subtests.find(
        (s) => isActiveDraftNode(s) && codeKey(s.code) === codeKey(prevSubtest.code),
      );
      return byCode ? { kind: "subtest", subtestDraftId: byCode.draftId } : DEFAULT_SELECTED_NODE;
    }

    case "item": {
      const prevSubtest = prevDoc.subtests.find((s) => s.draftId === ref.subtestDraftId);
      const freshSubtest =
        freshDoc.subtests.find(
          (s) => s.draftId === ref.subtestDraftId && isActiveDraftNode(s),
        ) ??
        (prevSubtest
          ? freshDoc.subtests.find(
              (s) =>
                isActiveDraftNode(s) &&
                codeKey(s.code) === codeKey(prevSubtest.code),
            )
          : undefined);

      if (!freshSubtest) return DEFAULT_SELECTED_NODE;

      const directItem = freshSubtest.items.find(
        (i) => i.draftId === ref.itemDraftId && isActiveDraftNode(i),
      );
      if (directItem) {
        return {
          kind: "item",
          subtestDraftId: freshSubtest.draftId,
          itemDraftId: directItem.draftId,
        };
      }

      const prevItem = prevSubtest?.items.find((i) => i.draftId === ref.itemDraftId);
      if (prevItem) {
        const byCodeItem = freshSubtest.items.find(
          (i) => isActiveDraftNode(i) && codeKey(i.code) === codeKey(prevItem.code),
        );
        if (byCodeItem) {
          return {
            kind: "item",
            subtestDraftId: freshSubtest.draftId,
            itemDraftId: byCodeItem.draftId,
          };
        }
      }

      return { kind: "subtest", subtestDraftId: freshSubtest.draftId };
    }

    case "dimensions":
      return ref;

    case "baremos": {
      if (!ref.baremoDraftId) return ref;
      const direct = freshDoc.baremos.find(
        (b) => b.draftId === ref.baremoDraftId && isActiveDraftNode(b),
      );
      if (direct) return { kind: "baremos", baremoDraftId: direct.draftId };

      const prevBaremo = prevDoc.baremos.find((b) => b.draftId === ref.baremoDraftId);
      if (!prevBaremo) return { kind: "baremos" };

      const prevNatural = baremoNaturalKey(prevBaremo);
      const byNatural =
        prevNatural !== ""
          ? freshDoc.baremos.find(
              (b) => isActiveDraftNode(b) && baremoNaturalKey(b) === prevNatural,
            )
          : undefined;
      return byNatural ? { kind: "baremos", baremoDraftId: byNatural.draftId } : { kind: "baremos" };
    }
  }
}

function syncAutosaveForDocument(
  userId: string | null,
  doc: VersionDocument,
  serverBaseline: VersionDocument | null,
  baselineSignature: string | undefined,
  reconciliationPending?: boolean,
  partialSave?: PersistedPartialSaveInfo | null,
  sent?: SentSnapshot,
  pendingScaleCopies?: readonly PendingScaleCopy[],
): { autosaveSavedAt: string | null } {
  if (doc.version.status !== "BORRADOR") {
    removeAutosave(userId, doc.version.versionId);
    return { autosaveSavedAt: null };
  }
  const hasPendingCopies = (pendingScaleCopies?.length ?? 0) > 0;
  if (isDocumentDirty(doc) || reconciliationPending || hasPendingCopies) {
    const savedAt = writeAutosave(
      userId,
      doc,
      serverBaseline,
      baselineSignature,
      reconciliationPending,
      partialSave,
      sent,
      pendingScaleCopies,
    );
    return { autosaveSavedAt: savedAt };
  }
  removeAutosave(userId, doc.version.versionId);
  return { autosaveSavedAt: null };
}

/** Reescribe (o borra) la entrada de autosave para reflejar los pendientes actuales. */
function persistPendingScaleCopies(state: BuilderState): void {
  const doc = state.document;
  if (!doc) return;
  syncAutosaveForDocument(
    getCurrentUserId(),
    doc,
    state.serverBaseline,
    state.baselineSignature,
    state.reconciliationPending,
    state.partialSave,
    state.sent,
    state.pendingScaleCopies,
  );
}

/** Aplica una transformación a cada pendiente; solo escribe (y persiste) si algo cambió. */
function applyToPendingCopies(
  get: () => BuilderState,
  set: (partial: Partial<BuilderState>) => void,
  transform: (entry: PendingScaleCopy) => PendingScaleCopy,
): void {
  const current = get().pendingScaleCopies;
  const next = current.map(transform);
  if (next.every((entry, index) => entry === current[index])) return;
  set({ pendingScaleCopies: next });
  persistPendingScaleCopies(get());
}

export const useBuilderStore = create<BuilderState>()((set, get) => ({
  versionId: null,
  document: null,
  serverBaseline: null,
  selectedNode: DEFAULT_SELECTED_NODE,
  past: [],
  future: [],
  pendingFiles: {},
  autosaveRestored: false,
  autosaveSavedAt: null,
  baselineSignature: undefined,
  reconciliationPending: false,
  partialSave: null,
  sent: createEmptySentSnapshot(),
  pendingScaleCopies: [],

  addPendingScaleCopy: (entry) => {
    set((state) => ({
      pendingScaleCopies: [
        ...state.pendingScaleCopies.filter(
          (existing) => existing.targetSubtestDraftId !== entry.targetSubtestDraftId,
        ),
        entry,
      ],
    }));
    persistPendingScaleCopies(get());
  },

  removePendingScaleCopy: (targetSubtestDraftId) => {
    set((state) => ({
      pendingScaleCopies: state.pendingScaleCopies.filter(
        (existing) => existing.targetSubtestDraftId !== targetSubtestDraftId,
      ),
    }));
    persistPendingScaleCopies(get());
  },

  capturePendingScaleCopyIds: (doc) => {
    applyToPendingCopies(get, set, (entry) => captureCopySubtestId(doc, entry));
  },

  annotatePendingScaleCopyCodes: (doc) => {
    applyToPendingCopies(get, set, (entry) => annotateCopyCodes(doc, entry));
  },

  resolvePendingScaleCopyIds: (doc) => {
    applyToPendingCopies(get, set, (entry) => resolveCopyIds(doc, entry));
  },

  reconcilePendingScaleCopies: (doc) => {
    const state = get();
    const next = pruneOrphanCopies(
      doc,
      state.pendingScaleCopies.map((entry) => markRemovedCopyNodes(doc, entry)),
    );
    if (
      next.length === state.pendingScaleCopies.length &&
      next.every((entry, index) => entry === state.pendingScaleCopies[index])
    ) {
      return;
    }
    set({ pendingScaleCopies: next });
    persistPendingScaleCopies(get());
  },

  initDocument: (serverDoc) => {
    const userId = getCurrentUserId();
    revokePendingUrls(get().pendingFiles);

    if (serverDoc.version.status !== "BORRADOR") {
      removeAutosave(userId, serverDoc.version.versionId);
      set({
        versionId: serverDoc.version.versionId,
        document: serverDoc,
        serverBaseline: serverDoc,
        baselineSignature: documentSignature(serverDoc),
        reconciliationPending: false,
        partialSave: null,
        sent: createEmptySentSnapshot(),
        selectedNode: DEFAULT_SELECTED_NODE,
        pendingScaleCopies: [],
        past: [],
        future: [],
        pendingFiles: {},
        autosaveRestored: false,
        autosaveSavedAt: null,
      });
      return;
    }

    const restored = readRestoredAutosave(userId, serverDoc.version.versionId);
    if (restored?.pendingOnly) {
      // Documento limpio con copias de escalas incompletas: se carga el servidor y se restauran solo
      // los pendientes cuyo subtest sigue existiendo.
      const pendingScaleCopies = pruneOrphanCopies(serverDoc, restored.pendingScaleCopies);
      set({
        versionId: serverDoc.version.versionId,
        document: serverDoc,
        serverBaseline: serverDoc,
        baselineSignature: documentSignature(serverDoc),
        reconciliationPending: false,
        partialSave: null,
        sent: createEmptySentSnapshot(),
        selectedNode: DEFAULT_SELECTED_NODE,
        pendingScaleCopies,
        past: [],
        future: [],
        pendingFiles: {},
        autosaveRestored: false,
        autosaveSavedAt: null,
      });
      persistPendingScaleCopies(get());
      return;
    }
    if (restored) {
      set({
        versionId: serverDoc.version.versionId,
        document: restored.document,
        serverBaseline: restored.serverBaseline ?? serverDoc,
        baselineSignature: restored.baselineSignature ?? documentSignature(serverDoc),
        reconciliationPending: restored.reconciliationPending ?? false,
        partialSave: restored.partialSave ?? null,
        sent: restored.sent ?? createEmptySentSnapshot(),
        selectedNode: DEFAULT_SELECTED_NODE,
        pendingScaleCopies: pruneOrphanCopies(restored.document, restored.pendingScaleCopies),
        past: [],
        future: [],
        pendingFiles: {},
        autosaveRestored: true,
        autosaveSavedAt: restored.savedAt,
      });
      return;
    }

    set({
      versionId: serverDoc.version.versionId,
      document: serverDoc,
      serverBaseline: serverDoc,
      baselineSignature: documentSignature(serverDoc),
      reconciliationPending: false,
      partialSave: null,
      sent: createEmptySentSnapshot(),
      selectedNode: DEFAULT_SELECTED_NODE,
      pendingScaleCopies: [],
      past: [],
      future: [],
      pendingFiles: {},
      autosaveRestored: false,
      autosaveSavedAt: null,
    });
  },

  dispatch: (action) => {
    const state = get();
    const currentDoc = state.document;
    if (!currentDoc) return;

    const nextDoc = documentReducer(currentDoc, action);
    if (nextDoc === currentDoc) return;

    const fullPast = [...state.past, currentDoc];
    const nextPast = fullPast.slice(-MAX_HISTORY);
    const droppedPast = fullPast.slice(0, fullPast.length - nextPast.length);
    const nextPendingFiles = prunePendingFilesFromDroppedHistory(
      state.pendingFiles,
      [...state.future, ...droppedPast],
      [nextDoc, ...nextPast],
    );
    const nextSelected = reconcileSelectedNode(nextDoc, state.selectedNode);
    const { autosaveSavedAt } = syncAutosaveForDocument(
      getCurrentUserId(),
      nextDoc,
      state.serverBaseline,
      state.baselineSignature,
      state.reconciliationPending,
      state.partialSave,
      state.sent,
      state.pendingScaleCopies,
    );

    set({
      document: nextDoc,
      past: nextPast,
      future: [],
      selectedNode: nextSelected,
      autosaveSavedAt,
      pendingFiles: nextPendingFiles,
    });
  },

  undo: () => {
    const state = get();
    if (!state.document || state.past.length === 0) return;
    if (state.document.version.status !== "BORRADOR") return;

    const previousDoc = state.past[state.past.length - 1]!;
    const nextPast = state.past.slice(0, -1);
    const nextFuture = [state.document, ...state.future].slice(0, MAX_HISTORY);
    const nextSelected = reconcileSelectedNode(previousDoc, state.selectedNode);
    const { autosaveSavedAt } = syncAutosaveForDocument(
      getCurrentUserId(),
      previousDoc,
      state.serverBaseline,
      state.baselineSignature,
      state.reconciliationPending,
      state.partialSave,
      state.sent,
      state.pendingScaleCopies,
    );

    set({
      document: previousDoc,
      past: nextPast,
      future: nextFuture,
      selectedNode: nextSelected,
      autosaveSavedAt,
    });
  },

  redo: () => {
    const state = get();
    if (!state.document || state.future.length === 0) return;
    if (state.document.version.status !== "BORRADOR") return;

    const nextDoc = state.future[0]!;
    const nextFuture = state.future.slice(1);
    const nextPast = [...state.past, state.document].slice(-MAX_HISTORY);
    const nextSelected = reconcileSelectedNode(nextDoc, state.selectedNode);
    const { autosaveSavedAt } = syncAutosaveForDocument(
      getCurrentUserId(),
      nextDoc,
      state.serverBaseline,
      state.baselineSignature,
      state.reconciliationPending,
      state.partialSave,
      state.sent,
      state.pendingScaleCopies,
    );

    set({
      document: nextDoc,
      past: nextPast,
      future: nextFuture,
      selectedNode: nextSelected,
      autosaveSavedAt,
    });
  },

  selectNode: (ref) => {
    const nextSelected = reconcileSelectedNode(get().document, ref);
    set({ selectedNode: nextSelected });
  },

  registerPendingFile: (file) => {
    const pendingFileId = createDefaultDraftId("file");
    const previewUrl = URL.createObjectURL(file);
    const fileName = file.name;

    set((state) => ({
      pendingFiles: {
        ...state.pendingFiles,
        [pendingFileId]: { file, previewUrl, fileName },
      },
    }));

    return { pendingFileId, previewUrl, fileName };
  },

  removePendingFile: (pendingFileId) => {
    const state = get();
    const entry = state.pendingFiles[pendingFileId];
    if (!entry) return;
    // Una imagen del documento o de su historial debe seguir disponible al deshacer.
    const retained = [state.document, ...state.past, ...state.future].some(
      (doc) => doc && collectPendingImageUploads(doc).some((upload) => upload.pendingFileId === pendingFileId),
    );
    if (retained) return;

    try {
      URL.revokeObjectURL(entry.previewUrl);
    } catch {
      // Ignorar si ya estaba revocada
    }

    set((state) => {
      const rest = { ...state.pendingFiles };
      delete rest[pendingFileId];
      return { pendingFiles: rest };
    });
  },

  getPendingFilesMap: () => {
    const map: Record<string, File> = {};
    for (const [id, entry] of Object.entries(get().pendingFiles)) {
      map[id] = entry.file;
    }
    return map;
  },

  discardAutosave: () => {
    const state = get();
    const userId = getCurrentUserId();
    revokePendingUrls(state.pendingFiles);
    removeAutosave(userId, state.versionId);

    const baseline = state.serverBaseline;
    set({
      document: baseline,
      baselineSignature: baseline ? documentSignature(baseline) : undefined,
      reconciliationPending: false,
      partialSave: null,
      sent: createEmptySentSnapshot(),
      selectedNode: reconcileSelectedNode(baseline, state.selectedNode),
      pendingScaleCopies: pruneOrphanCopies(baseline, state.pendingScaleCopies),
      past: [],
      future: [],
      pendingFiles: {},
      autosaveRestored: false,
      autosaveSavedAt: null,
    });
    persistPendingScaleCopies(get());
  },

  reconcilePartialSave: (reconciledDoc, reconciledBaseline, reconciledBaselineSignature, options) => {
    const state = get();
    const userId = getCurrentUserId();
    const stillNeededFileIds = new Set(
      collectPendingImageUploads(reconciledDoc).map((u) => u.pendingFileId),
    );
    const nextPendingFiles: Record<string, PendingFileEntry> = {};
    for (const [id, entry] of Object.entries(state.pendingFiles)) {
      if (stillNeededFileIds.has(id)) {
        nextPendingFiles[id] = entry;
      } else {
        try {
          URL.revokeObjectURL(entry.previewUrl);
        } catch {
          // Ignorar si ya estaba revocada
        }
      }
    }

    const nextBaseline = reconciledBaseline ?? state.serverBaseline;
    const nextBaselineSignature =
      reconciledBaselineSignature ??
      (nextBaseline ? documentSignature(nextBaseline) : state.baselineSignature);
    const nextReconciliationPending =
      options?.reconciliationPending ?? state.reconciliationPending;
    const nextPartialSave =
      options?.partialSave !== undefined ? options.partialSave : state.partialSave;
    const nextSent =
      options?.sent !== undefined ? cloneSentSnapshot(options.sent) : state.sent;
    const remappedSelection = remapSelectedNodeAfterSave(
      state.document,
      reconciledDoc,
      state.selectedNode,
    );
    const { autosaveSavedAt } = syncAutosaveForDocument(
      userId,
      reconciledDoc,
      nextBaseline,
      nextBaselineSignature,
      nextReconciliationPending,
      nextPartialSave,
      nextSent,
      state.pendingScaleCopies,
    );

    set({
      document: reconciledDoc,
      serverBaseline: nextBaseline,
      baselineSignature: nextBaselineSignature,
      reconciliationPending: nextReconciliationPending,
      partialSave: nextPartialSave,
      sent: nextSent,
      selectedNode: remappedSelection,
      past: [],
      future: [],
      pendingFiles: nextPendingFiles,
      autosaveSavedAt,
    });
  },

  resolveUncertainImageConflict: (resolution, choice, options) => {
    const state = get();
    const currentDoc = state.document;
    if (!currentDoc) {
      return { applied: false, stale: true, staleReason: "No hay documento cargado." };
    }

    const resolved = resolveUncertainImageConflictInDoc({
      document: currentDoc,
      baseline: state.serverBaseline,
      sent: state.sent,
      resolution,
      choice,
    });
    const userId = getCurrentUserId();

    if (resolved.stale) {
      const staleMessage =
        resolved.staleReason ??
        "La imagen local cambió desde que se detectó el conflicto; vuelve a sincronizar antes de continuar.";
      const nextPartialSave: PersistedPartialSaveInfo = state.partialSave
        ? {
            ...state.partialSave,
            message: staleMessage,
            reconciliationPending: true,
          }
        : {
            message: staleMessage,
            completedSteps: [],
            pendingSteps: [],
            reconciliationPending: true,
          };
      const { autosaveSavedAt } = syncAutosaveForDocument(
        userId,
        currentDoc,
        state.serverBaseline,
        state.baselineSignature,
        true,
        nextPartialSave,
        state.sent,
        state.pendingScaleCopies,
      );
      set({
        reconciliationPending: true,
        partialSave: nextPartialSave,
        autosaveSavedAt,
      });
      return { applied: false, stale: true, staleReason: staleMessage };
    }

    // Nunca retirar un File pendiente que no sea exactamente el del snapshot de origen.
    const snapshotPendingFileId = resolution.origin.localImage?.pendingFileId ?? null;
    const stillNeededFileIds = new Set(
      collectPendingImageUploads(resolved.document).map((u) => u.pendingFileId),
    );
    const nextPendingFiles: Record<string, PendingFileEntry> = {};
    for (const [id, entry] of Object.entries(state.pendingFiles)) {
      const isSnapshotFile = snapshotPendingFileId !== null && id === snapshotPendingFileId;
      if (!isSnapshotFile || stillNeededFileIds.has(id)) {
        nextPendingFiles[id] = entry;
      } else {
        try {
          URL.revokeObjectURL(entry.previewUrl);
        } catch {
          // Ignorar si ya estaba revocada
        }
      }
    }

    const nextBaseline = resolved.baseline ?? state.serverBaseline;
    const nextBaselineSignature = nextBaseline
      ? documentSignature(nextBaseline)
      : state.baselineSignature;
    const nextSent = cloneSentSnapshot(resolved.sent);
    const shouldClearPartial =
      Boolean(options?.clearPartialIfClean) &&
      !isDocumentDirty(resolved.document) &&
      !state.reconciliationPending;
    const nextPartialSave = shouldClearPartial ? null : state.partialSave;
    const remappedSelection = remapSelectedNodeAfterSave(
      currentDoc,
      resolved.document,
      state.selectedNode,
    );
    const { autosaveSavedAt } = syncAutosaveForDocument(
      userId,
      resolved.document,
      nextBaseline,
      nextBaselineSignature,
      state.reconciliationPending,
      nextPartialSave,
      nextSent,
      state.pendingScaleCopies,
    );

    set({
      document: resolved.document,
      serverBaseline: nextBaseline,
      baselineSignature: nextBaselineSignature,
      partialSave: nextPartialSave,
      sent: nextSent,
      selectedNode: remappedSelection,
      past: [],
      future: [],
      pendingFiles: nextPendingFiles,
      autosaveSavedAt,
    });

    return { applied: true, stale: false };
  },

  commitSaved: (freshServerDoc) => {
    const state = get();
    const userId = getCurrentUserId();
    revokePendingUrls(state.pendingFiles);
    removeAutosave(userId, freshServerDoc.version.versionId);
    if (state.versionId !== null && state.versionId !== freshServerDoc.version.versionId) {
      removeAutosave(userId, state.versionId);
    }

    const remappedSelection = remapSelectedNodeAfterSave(
      state.document,
      freshServerDoc,
      state.selectedNode,
    );

    const sameVersion =
      state.versionId === null || state.versionId === freshServerDoc.version.versionId;

    set({
      versionId: freshServerDoc.version.versionId,
      document: freshServerDoc,
      serverBaseline: freshServerDoc,
      baselineSignature: documentSignature(freshServerDoc),
      reconciliationPending: false,
      partialSave: null,
      sent: createEmptySentSnapshot(),
      // Tras guardar, los pendientes ya conocen los ids reales (se encuentran por id); los que
      // apuntan a un subtest que no existe en el servidor (p. ej. «Descartar cambios») se descartan.
      pendingScaleCopies: sameVersion
        ? pruneOrphanCopies(freshServerDoc, state.pendingScaleCopies)
        : [],
      selectedNode: remappedSelection,
      past: [],
      future: [],
      pendingFiles: {},
      autosaveRestored: false,
      autosaveSavedAt: null,
    });
    // Las copias incompletas sobreviven al guardado: se vuelven a persistir con el documento limpio.
    persistPendingScaleCopies(get());
  },

  reset: () => {
    revokePendingUrls(get().pendingFiles);
    set({
      versionId: null,
      document: null,
      serverBaseline: null,
      baselineSignature: undefined,
      reconciliationPending: false,
      partialSave: null,
      sent: createEmptySentSnapshot(),
      pendingScaleCopies: [],
      selectedNode: DEFAULT_SELECTED_NODE,
      past: [],
      future: [],
      pendingFiles: {},
      autosaveRestored: false,
      autosaveSavedAt: null,
    });
  },
}));

registerAccountReset(() => useBuilderStore.getState().reset());
