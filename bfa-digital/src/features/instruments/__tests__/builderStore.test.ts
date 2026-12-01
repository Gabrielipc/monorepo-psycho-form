import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAccountScopedState } from "../../../store/accountReset";
import { useStaffAuth } from "../../../store/staffAuth";
import {
  BUILDER_DRAFT_STORAGE_PREFIX,
  buildPendingScaleCopy,
  getDraftStorageKey,
  findPendingCopyTarget,
  MAX_HISTORY,
  useBuilderStore,
} from "../builderStore";
import { reconcileVersionDocumentThreeWay } from "../document/reconcile";
import { canonicalBaremo, createEmptySentSnapshot, sentKey, uploadSlotKey } from "../document/sent";
import { createCleanDocument } from "../document/__tests__/fixtures";
import type { VersionDocument } from "../document/types";

describe("builderStore", () => {
  let blobCounter = 0;
  let revokedUrls: string[] = [];

  beforeEach(() => {
    blobCounter = 0;
    revokedUrls = [];
    sessionStorage.clear();
    sessionStorage.clear();

    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      blobCounter += 1;
      return `blob:mock-${blobCounter}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url: string) => {
      revokedUrls.push(url);
    });

    useStaffAuth.getState().setSession({
      token: "jwt-1",
      expiresAt: null,
      user: {
        id: "user-1",
        username: "ana",
        roles: ["PSICOLOGO"],
        permissions: ["TEST_CREAR"],
      },
    });
    useBuilderStore.getState().reset();
  });

  afterEach(() => {
    useBuilderStore.getState().reset();
    useStaffAuth.getState().clear();
    vi.restoreAllMocks();
  });

  it("soporta dispatch, undo, redo con tope MAX_HISTORY y preserva previewUrl tras undo de borrado de imagen", () => {
    const serverDoc = createCleanDocument();
    useBuilderStore.getState().initDocument(serverDoc);

    // Registrar archivo local pendiente y adjuntarlo al ítem
    const file = new File(["img"], "nueva.png", { type: "image/png" });
    const pending = useBuilderStore.getState().registerPendingFile(file);
    expect(pending.previewUrl).toBe("blob:mock-1");

    useBuilderStore.getState().dispatch({
      type: "ATTACH_ITEM_IMAGE",
      subtestDraftId: "sub-20",
      itemDraftId: "item-30",
      image: {
        draftId: "img-pending-1",
        pendingFileId: pending.pendingFileId,
        previewUrl: pending.previewUrl,
        fileName: pending.fileName,
        altText: "Nueva figura",
      },
    });

    // El editor avisa de la eliminación antes de aplicar la acción.
    useBuilderStore.getState().removePendingFile(pending.pendingFileId);
    useBuilderStore.getState().dispatch({
      type: "DELETE_ITEM_IMAGE",
      subtestDraftId: "sub-20",
      itemDraftId: "item-30",
      imageDraftId: "img-pending-1",
    });
    expect(revokedUrls).toEqual([]);
    expect(useBuilderStore.getState().document?.subtests[0]?.items[0]?.images).toHaveLength(1);

    useBuilderStore.getState().undo();
    const restoredImages = useBuilderStore.getState().document?.subtests[0]?.items[0]?.images;
    expect(restoredImages).toHaveLength(2);
    expect(restoredImages?.[1]?.previewUrl).toBe("blob:mock-1");
    expect(useBuilderStore.getState().getPendingFilesMap()[pending.pendingFileId]).toBe(file);

    useBuilderStore.getState().redo();
    expect(useBuilderStore.getState().document?.subtests[0]?.items[0]?.images).toHaveLength(1);

    // Límite MAX_HISTORY
    for (let i = 0; i < MAX_HISTORY + 15; i += 1) {
      useBuilderStore.getState().dispatch({
        type: "UPDATE_VERSION_META",
        patch: { instructions: `Inst ${i}` },
      });
    }
    expect(useBuilderStore.getState().past).toHaveLength(MAX_HISTORY);
  });

  it("libera los archivos pendientes que solo quedaban en un rehacer descartado", () => {
    useBuilderStore.getState().initDocument(createCleanDocument());
    const attach = (name: string, draftId: string) => {
      const pending = useBuilderStore.getState().registerPendingFile(new File(["img"], name, { type: "image/png" }));
      useBuilderStore.getState().dispatch({
        type: "ATTACH_ITEM_IMAGE",
        subtestDraftId: "sub-20",
        itemDraftId: "item-30",
        image: {
          draftId,
          pendingFileId: pending.pendingFileId,
          previewUrl: pending.previewUrl,
          fileName: pending.fileName,
          altText: "",
        },
      });
      return pending;
    };

    const kept = attach("a.png", "img-a");
    const discarded = attach("b.png", "img-b");
    useBuilderStore.getState().undo();
    // B sigue recuperable con rehacer.
    expect(useBuilderStore.getState().getPendingFilesMap()[discarded.pendingFileId]).toBeDefined();

    // Una edición nueva descarta el rehacer: B deja de ser alcanzable y se libera; A se conserva.
    useBuilderStore.getState().dispatch({ type: "UPDATE_VERSION_META", patch: { instructions: "Otra" } });
    const files = useBuilderStore.getState().getPendingFilesMap();
    expect(files[discarded.pendingFileId]).toBeUndefined();
    expect(files[kept.pendingFileId]).toBeDefined();
    expect(revokedUrls).toContain(discarded.previewUrl);
    expect(revokedUrls).not.toContain(kept.previewUrl);
  });

  it("bloquea ediciones en versiones no-BORRADOR y limpia autosave previo", () => {
    const key = getDraftStorageKey("user-1", 10);
    const dirtyDraft = createCleanDocument();
    dirtyDraft.version.metaDirty = true;
    sessionStorage.setItem(
      key,
      JSON.stringify({
        versionId: 10,
        userId: "user-1",
        savedAt: "2026-11-25T12:00:00.000Z",
        document: dirtyDraft,
      }),
    );

    const published = createCleanDocument();
    published.version.status = "PUBLICADO";
    useBuilderStore.getState().initDocument(published);

    expect(sessionStorage.getItem(key)).toBeNull();
    expect(useBuilderStore.getState().autosaveRestored).toBe(false);

    useBuilderStore.getState().dispatch({
      type: "UPDATE_VERSION_META",
      patch: { instructions: "No debe aplicar" },
    });
    expect(useBuilderStore.getState().document?.version.instructions).toBe(
      published.version.instructions,
    );
    expect(useBuilderStore.getState().past).toHaveLength(0);
  });

  it("persiste autosave al ensuciar, limpia al volver a limpio y restaura limpiando previewUrl de pendingFileId huérfano", () => {
    const serverDoc = createCleanDocument();
    const key = getDraftStorageKey("user-1", 10);

    useBuilderStore.getState().initDocument(serverDoc);
    expect(sessionStorage.getItem(key)).toBeNull();

    useBuilderStore.getState().dispatch({
      type: "ATTACH_ITEM_IMAGE",
      subtestDraftId: "sub-20",
      itemDraftId: "item-30",
      image: {
        draftId: "img-local",
        pendingFileId: "file-1",
        previewUrl: "blob:mock-old",
        fileName: "local.png",
      },
    });
    expect(sessionStorage.getItem(key)).not.toBeNull();

    // Simular recarga de página reiniciando el store en memoria sin borrar sessionStorage
    useBuilderStore.getState().reset();
    useBuilderStore.getState().initDocument(serverDoc);

    const stateAfterReload = useBuilderStore.getState();
    expect(stateAfterReload.autosaveRestored).toBe(true);
    const restoredImg = stateAfterReload.document?.subtests[0]?.items[0]?.images.find(
      (i) => i.draftId === "img-local",
    );
    expect(restoredImg?.pendingFileId).toBe("file-1");
    expect(restoredImg?.previewUrl).toBeNull();

    // discardAutosave revierte al baseline y limpia sessionStorage
    useBuilderStore.getState().discardAutosave();
    expect(useBuilderStore.getState().autosaveRestored).toBe(false);
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(useBuilderStore.getState().document?.subtests[0]?.items[0]?.images).toHaveLength(1);

    // Si se ensucia y vuelve a quedar limpio con undo, borra la clave de autosave
    useBuilderStore.getState().dispatch({
      type: "UPDATE_VERSION_META",
      patch: { instructions: "Temporal" },
    });
    expect(sessionStorage.getItem(key)).not.toBeNull();
    useBuilderStore.getState().undo();
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it("commitSaved remapea selectedNode por código tras guardar subtest/ítem nuevos y revoca blob URLs", () => {
    const serverDoc = createCleanDocument();
    useBuilderStore.getState().initDocument(serverDoc);

    const pending = useBuilderStore
      .getState()
      .registerPendingFile(new File(["x"], "x.png", { type: "image/png" }));

    useBuilderStore.getState().dispatch({
      type: "ADD_SUBTEST",
      input: { draftId: "sub-temp", code: "ESP", name: "Espacial" },
    });
    useBuilderStore.getState().dispatch({
      type: "ADD_ITEM",
      subtestDraftId: "sub-temp",
      input: { draftId: "item-temp", code: "IT-ESP-1" },
    });
    useBuilderStore.getState().selectNode({
      kind: "item",
      subtestDraftId: "sub-temp",
      itemDraftId: "item-temp",
    });

    const freshServerDoc = createCleanDocument();
    freshServerDoc.subtests.push({
      ...freshServerDoc.subtests[0]!,
      id: 99,
      draftId: "sub-99",
      code: "ESP",
      name: "Espacial",
      order: 2,
      items: [
        {
          ...freshServerDoc.subtests[0]!.items[0]!,
          id: 555,
          draftId: "item-555",
          code: "IT-ESP-1",
          order: 1,
        },
      ],
    });

    useBuilderStore.getState().commitSaved(freshServerDoc);

    expect(revokedUrls).toEqual([pending.previewUrl]);
    expect(useBuilderStore.getState().pendingFiles).toEqual({});
    expect(useBuilderStore.getState().selectedNode).toEqual({
      kind: "item",
      subtestDraftId: "sub-99",
      itemDraftId: "item-555",
    });
    expect(sessionStorage.getItem(getDraftStorageKey("user-1", 10))).toBeNull();
  });

  it("resetAccountScopedState limpia store, revoca URLs, borra claves bfa-instrument-draft:* y preserva claves de participante", () => {
    const serverDoc = createCleanDocument();
    useBuilderStore.getState().initDocument(serverDoc);
    const pending = useBuilderStore
      .getState()
      .registerPendingFile(new File(["y"], "y.png", { type: "image/png" }));

    useBuilderStore.getState().dispatch({
      type: "UPDATE_VERSION_META",
      patch: { instructions: "Draft sucio" },
    });

    sessionStorage.setItem(`${BUILDER_DRAFT_STORAGE_PREFIX}other-user:99`, "{}");
    sessionStorage.setItem("runtime:assignment-42", '{"saved":true}');
    // Residuo de versiones anteriores que guardaban el borrador en localStorage.
    localStorage.setItem(`${BUILDER_DRAFT_STORAGE_PREFIX}legacy-user:7`, "{}");

    resetAccountScopedState();

    expect(localStorage.getItem(`${BUILDER_DRAFT_STORAGE_PREFIX}legacy-user:7`)).toBeNull();

    expect(useBuilderStore.getState().document).toBeNull();
    expect(useBuilderStore.getState().versionId).toBeNull();
    expect(revokedUrls).toEqual([pending.previewUrl]);
    expect(sessionStorage.getItem(getDraftStorageKey("user-1", 10))).toBeNull();
    expect(sessionStorage.getItem(`${BUILDER_DRAFT_STORAGE_PREFIX}other-user:99`)).toBeNull();
    expect(sessionStorage.getItem("runtime:assignment-42")).toBe('{"saved":true}');
  });

  it("el autosave del borrador (contenido confidencial) nunca escribe en localStorage", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    useBuilderStore.getState().initDocument(createCleanDocument());
    useBuilderStore.getState().dispatch({ type: "UPDATE_VERSION_META", patch: { instructions: "Borrador" } });
    const wroteDraftToLocal = setItem.mock.contexts.some(
      (ctx, i) => ctx === localStorage && String(setItem.mock.calls[i]?.[0]).startsWith(BUILDER_DRAFT_STORAGE_PREFIX),
    );
    setItem.mockRestore();
    expect(wroteDraftToLocal).toBe(false);
  });

  it("F3-FIX-4 (MEDIO): persiste y restaura reconciliationPending, serverBaseline y partialSave al reabrir aunque no haya cambios sucios", () => {
    const serverDoc = createCleanDocument();
    useBuilderStore.getState().initDocument(serverDoc);

    const savedDoc = {
      ...serverDoc,
      version: { ...serverDoc.version, instructions: "Ya guardado", metaDirty: false },
      dirtyNodeIds: [],
    };
    useBuilderStore.getState().reconcilePartialSave(savedDoc, savedDoc, undefined, {
      reconciliationPending: true,
      partialSave: {
        message: "No se pudo recargar el estado final.",
        completedSteps: ["metadata"],
        pendingSteps: [],
        reconciliationPending: true,
      },
    });

    const key = getDraftStorageKey("user-1", 10);
    expect(sessionStorage.getItem(key)).not.toBeNull();

    // Simular cierre y reapertura del editor
    useBuilderStore.getState().reset();
    useBuilderStore.getState().initDocument(serverDoc);

    const restored = useBuilderStore.getState();
    expect(restored.reconciliationPending).toBe(true);
    expect(restored.partialSave).toEqual({
      message: "No se pudo recargar el estado final.",
      completedSteps: ["metadata"],
      pendingSteps: [],
      reconciliationPending: true,
    });
    expect(restored.serverBaseline?.version.instructions).toBe("Ya guardado");
    expect(restored.document?.dirtyNodeIds).toEqual([]);
  });

  it("F3-FIX-5: persiste y restaura sentSnapshot junto con partialSave y lo preserva tras dispatch", () => {
    const serverDoc = createCleanDocument({ baremos: [] });
    useBuilderStore.getState().initDocument(serverDoc);

    useBuilderStore.getState().dispatch({
      type: "ADD_BAREMO",
      input: { draftId: "bar-new", code: "BAR-TOT", name: "Nombre enviado" },
    });
    const draftDoc = useBuilderStore.getState().document!;
    const sent = createEmptySentSnapshot();
    sent.nodes[sentKey.baremo("bar-new")] = {
      op: "CREATED",
      sig: canonicalBaremo(draftDoc.baremos[0]!),
    };

    useBuilderStore.getState().reconcilePartialSave(draftDoc, serverDoc, undefined, {
      reconciliationPending: true,
      partialSave: {
        message: "Error temporal",
        completedSteps: [],
        pendingSteps: ["baremos"],
        reconciliationPending: true,
      },
      sent,
    });

    // Editar baremo antes de reintentar debe conservar `sent`
    useBuilderStore.getState().dispatch({
      type: "UPDATE_BAREMO",
      baremoDraftId: "bar-new",
      patch: { name: "Nombre editado" },
    });

    // Simular cierre y reapertura
    useBuilderStore.getState().reset();
    useBuilderStore.getState().initDocument(serverDoc);

    const restored = useBuilderStore.getState();
    expect(restored.sent.nodes[sentKey.baremo("bar-new")]).toEqual(
      sent.nodes[sentKey.baremo("bar-new")],
    );
    expect(restored.document?.baremos[0]?.name).toBe("Nombre editado");
  });

  it("F3-FIX-8 (ALTO 2): resolveUncertainImageConflict en el store rechaza resolución obsoleta, pide resincronizar y nunca retira un File distinto al del snapshot", () => {
    const serverDoc = createCleanDocument({ baremos: [] });
    useBuilderStore.getState().initDocument(serverDoc);

    const oldFile = new File(["old"], "vieja.png", { type: "image/png" });
    const oldPending = useBuilderStore.getState().registerPendingFile(oldFile);

    useBuilderStore.getState().dispatch({
      type: "ATTACH_ITEM_IMAGE",
      subtestDraftId: "sub-20",
      itemDraftId: "item-30",
      image: {
        draftId: "img-old",
        pendingFileId: oldPending.pendingFileId,
        previewUrl: oldPending.previewUrl,
        order: 2,
        fileName: "vieja.png",
        altText: "Vieja",
        role: "ENUNCIADO",
      },
    });

    // POST incierto falla con 503 y el usuario elimina la imagen local antes de reconciliar
    const sent = createEmptySentSnapshot();
    const slotKey = uploadSlotKey({
      subtestDraftId: "sub-20",
      itemDraftId: "item-30",
      optionDraftId: null,
      order: 2,
    });
    sent.uploads[slotKey] = {
      subtestDraftId: "sub-20",
      itemDraftId: "item-30",
      optionDraftId: null,
      order: 2,
      pendingFileId: oldPending.pendingFileId,
      fileName: "vieja.png",
      altText: "Vieja",
      role: "ENUNCIADO",
    };

    useBuilderStore.getState().dispatch({
      type: "DELETE_ITEM_IMAGE",
      subtestDraftId: "sub-20",
      itemDraftId: "item-30",
      imageDraftId: "img-old",
    });

    const theirs = structuredClone(serverDoc);
    theirs.subtests[0]!.items[0]!.images.push({
      id: 88,
      draftId: "img-88",
      sourceId: null,
      resourceId: 905,
      pendingFileId: null,
      previewUrl: "/items/images/resources/905",
      status: "EXISTING",
      order: 2,
      altText: "Vieja",
      role: "ENUNCIADO",
      fileName: null,
      storagePath: "test-config/items/30/550e8400-e29b-41d4-a716-446655440000-vieja.png",
    });

    useBuilderStore.getState().reconcilePartialSave(
      useBuilderStore.getState().document!,
      serverDoc,
      undefined,
      { reconciliationPending: false, sent },
    );

    const reconcileRes = reconcileVersionDocumentThreeWay({
      base: serverDoc,
      mine: useBuilderStore.getState().document!,
      theirs,
      sent,
    });
    expect(reconcileRes.conflicts).toHaveLength(1);
    const oldResolution = reconcileRes.conflicts[0]!.resolution!;

    // El usuario adjunta un nuevo archivo en la posición libre (#2) después de detectarse el conflicto
    const newFile = new File(["new"], "nueva.png", { type: "image/png" });
    const newPending = useBuilderStore.getState().registerPendingFile(newFile);
    useBuilderStore.getState().dispatch({
      type: "ATTACH_ITEM_IMAGE",
      subtestDraftId: "sub-20",
      itemDraftId: "item-30",
      image: {
        draftId: "img-new",
        pendingFileId: newPending.pendingFileId,
        previewUrl: newPending.previewUrl,
        order: 2,
        fileName: "nueva.png",
        altText: "Nueva",
        role: "ENUNCIADO",
      },
    });

    const staleOutcome = useBuilderStore
      .getState()
      .resolveUncertainImageConflict(oldResolution, "keep_server");

    expect(staleOutcome.stale).toBe(true);
    expect(staleOutcome.applied).toBe(false);
    const stateAfterStale = useBuilderStore.getState();
    expect(stateAfterStale.reconciliationPending).toBe(true);
    expect(stateAfterStale.partialSave?.reconciliationPending).toBe(true);
    expect(stateAfterStale.getPendingFilesMap()[newPending.pendingFileId]).toBe(newFile);
    expect(stateAfterStale.document?.subtests[0]?.items[0]?.images.find((i) => i.order === 2)).toMatchObject({
      draftId: "img-new",
      pendingFileId: newPending.pendingFileId,
      status: "CREATED",
    });

    // Ahora probar que al resolver un conflicto vigente de img-new (keep_server) solo se retira el File del snapshot
    const otherFile = new File(["other"], "otro.png", { type: "image/png" });
    const otherPending = useBuilderStore.getState().registerPendingFile(otherFile);
    const freshReconcile = reconcileVersionDocumentThreeWay({
      base: serverDoc,
      mine: useBuilderStore.getState().document!,
      theirs,
      sent,
      pendingFiles: useBuilderStore.getState().getPendingFilesMap(),
    });
    const freshOutcome = useBuilderStore
      .getState()
      .resolveUncertainImageConflict(freshReconcile.conflicts[0]!.resolution!, "keep_server");

    expect(freshOutcome.stale).toBe(false);
    expect(freshOutcome.applied).toBe(true);
    expect(useBuilderStore.getState().getPendingFilesMap()[newPending.pendingFileId]).toBeUndefined();
    expect(useBuilderStore.getState().getPendingFilesMap()[otherPending.pendingFileId]).toBe(otherFile);
  });

  describe("copias pendientes de escalas (reutilizar subtest)", () => {
    const template = {
      sourceSubtestId: 77,
      code: "REUSED",
      name: "Inventario",
      description: null,
      instructions: null,
      order: 1,
      timeLimitSeconds: null,
      randomizeItems: false,
      randomizeOptions: false,
      required: true,
      strategyId: null,
      estado: "ACTIVO" as const,
      items: [
        {
          sourceItemId: 701,
          code: "IT-1",
          itemType: "SOLO_TEXTO" as const,
          responseType: "OPCION_UNICA" as const,
          prompt: "P",
          instruction: null,
          order: 1,
          baseScore: 1,
          timeLimitSeconds: null,
          required: true,
          confidential: true,
          estado: "ACTIVO" as const,
          images: [],
          options: [
            { sourceOptionId: 7001, code: "A", text: "A", order: 1, ordinalValue: null, estado: "ACTIVO" as const, images: [] },
            { sourceOptionId: 7002, code: "B", text: "B", order: 2, ordinalValue: null, estado: "ACTIVO" as const, images: [] },
          ],
          answerKey: null,
        },
      ],
    } as unknown as Parameters<typeof buildPendingScaleCopy>[1];
    const source = { versionId: 5, subtestId: 77 };

    /** Importa la plantilla al borrador y devuelve el subtest creado y su pendiente. */
    function importTemplate() {
      const doc = createCleanDocument();
      useBuilderStore.getState().initDocument(doc);
      useBuilderStore.getState().dispatch({ type: "IMPORT_SUBTEST_CLONE", template });
      const imported = useBuilderStore.getState().document!.subtests.at(-1)!;
      const entry = buildPendingScaleCopy(imported, template, source);
      useBuilderStore.getState().addPendingScaleCopy(entry);
      return { imported, entry };
    }

    /**
     * Documento recargado del servidor tras guardar: el subtest importado con id real, los draftIds
     * regenerados (`sub-21`, `item-31`, `opt-41`…) y los códigos que se enviaron. `omitOption`
     * simula un nodo que no aparece en la recarga.
     */
    function reloadedDocument(
      imported: ReturnType<typeof importTemplate>["imported"],
      ids: { subtest: number; item: number; options: number[]; omitOption?: number },
    ): VersionDocument {
      const doc = useBuilderStore.getState().document!;
      return {
        ...doc,
        dirtyNodeIds: [],
        subtests: doc.subtests.map((subtest) =>
          subtest.draftId !== imported.draftId
            ? subtest
            : {
                ...subtest,
                id: ids.subtest,
                draftId: `sub-${ids.subtest}`,
                status: "EXISTING" as const,
                items: subtest.items.map((item) => ({
                  ...item,
                  id: ids.item,
                  draftId: `item-${ids.item}`,
                  status: "EXISTING" as const,
                  options: item.options
                    .map((option, index) => ({
                      ...option,
                      id: ids.options[index]!,
                      draftId: `opt-${ids.options[index]}`,
                      status: "EXISTING" as const,
                    }))
                    .filter((_, index) => index !== ids.omitOption),
                })),
              },
        ),
      };
    }

    it("buildPendingScaleCopy mapea por identidad (sourceId), no por código, antes de editar", () => {
      const { imported, entry } = importTemplate();
      expect(entry).toMatchObject({
        targetSubtestDraftId: imported.draftId,
        targetSubtestId: null,
        targetSubtestCode: null,
        sourceSubtestId: 77,
        sourceVersionId: 5,
      });
      expect(entry.itemMap).toEqual([
        { sourceItemId: 701, targetItemDraftId: imported.items[0]!.draftId, targetItemId: null, targetItemCode: null, removed: false },
      ]);
      expect(entry.optionMap).toEqual([
        { sourceOptionId: 7001, targetOptionDraftId: imported.items[0]!.options[0]!.draftId, targetOptionId: null, targetOptionCode: null, targetOptionItemCode: null, removed: false },
        { sourceOptionId: 7002, targetOptionDraftId: imported.items[0]!.options[1]!.draftId, targetOptionId: null, targetOptionCode: null, targetOptionItemCode: null, removed: false },
      ]);
    });

    it("H2: renombrar A→C y B→A tras importar no cambia a qué opción apunta cada fila de origen", () => {
      const { imported } = importTemplate();
      const item = imported.items[0]!;
      const store = useBuilderStore.getState();
      store.dispatch({ type: "UPDATE_OPTION", subtestDraftId: imported.draftId, itemDraftId: item.draftId, optionDraftId: item.options[0]!.draftId, patch: { code: "C" } });
      store.dispatch({ type: "UPDATE_OPTION", subtestDraftId: imported.draftId, itemDraftId: item.draftId, optionDraftId: item.options[1]!.draftId, patch: { code: "A" } });
      store.dispatch({ type: "UPDATE_ITEM", subtestDraftId: imported.draftId, itemDraftId: item.draftId, patch: { code: " IT-9 " } });

      // Antes de guardar: se anotan los códigos actuales (trim) sobre el documento que se envía.
      useBuilderStore.getState().annotatePendingScaleCopyCodes(useBuilderStore.getState().document!);
      const annotated = useBuilderStore.getState().pendingScaleCopies[0]!;
      expect(annotated.targetSubtestCode).toBe("REUSED");
      expect(annotated.itemMap[0]!.targetItemCode).toBe("IT-9");
      expect(annotated.optionMap.map((o) => [o.sourceOptionId, o.targetOptionCode, o.targetOptionItemCode])).toEqual([
        [7001, "C", "IT-9"],
        [7002, "A", "IT-9"],
      ]);
      // Persistido con el autoguardado.
      expect(JSON.parse(sessionStorage.getItem(getDraftStorageKey("user-1", 10))!).pendingScaleCopies[0].targetSubtestCode).toBe("REUSED");

      // Tras guardar: el documento recargado trae ids y códigos; los draftIds del cliente ya no existen.
      useBuilderStore.getState().resolvePendingScaleCopyIds(reloadedDocument(imported, { subtest: 21, item: 31, options: [41, 42] }));

      const [entry] = useBuilderStore.getState().pendingScaleCopies;
      expect(entry!.targetSubtestId).toBe(21);
      expect(entry!.itemMap[0]).toMatchObject({ sourceItemId: 701, targetItemId: 31 });
      // El origen A (7001) sigue yendo a la opción que era A (ahora «C», id 41).
      expect(entry!.optionMap.map((o) => [o.sourceOptionId, o.targetOptionId])).toEqual([[7001, 41], [7002, 42]]);
    });

    it("resolvePendingScaleCopyIds deja sin id lo que no aparece en la recarga y lo completa en un segundo intento", () => {
      const { imported } = importTemplate();
      useBuilderStore.getState().annotatePendingScaleCopyCodes(useBuilderStore.getState().document!);

      useBuilderStore
        .getState()
        .resolvePendingScaleCopyIds(reloadedDocument(imported, { subtest: 21, item: 31, options: [41, 42], omitOption: 1 }));
      const [partial] = useBuilderStore.getState().pendingScaleCopies;
      expect(partial!.optionMap.map((o) => [o.sourceOptionId, o.targetOptionId, o.removed])).toEqual([
        [7001, 41, false],
        [7002, null, false],
      ]);

      useBuilderStore.getState().resolvePendingScaleCopyIds(reloadedDocument(imported, { subtest: 21, item: 31, options: [41, 42] }));
      expect(useBuilderStore.getState().pendingScaleCopies[0]!.optionMap.map((o) => o.targetOptionId)).toEqual([41, 42]);
    });

    it("sin códigos anotados no se resuelve nada por código (no hay respaldo por código de origen)", () => {
      const { imported } = importTemplate();
      useBuilderStore.getState().resolvePendingScaleCopyIds(reloadedDocument(imported, { subtest: 21, item: 31, options: [41, 42] }));
      const [entry] = useBuilderStore.getState().pendingScaleCopies;
      expect(entry!.targetSubtestId).toBeNull();
      expect(entry!.optionMap.every((o) => o.targetOptionId === null)).toBe(true);
    });

    it("capturePendingScaleCopyIds conserva el id del subtest de un snapshot de guardado parcial", () => {
      const { imported } = importTemplate();
      const doc = useBuilderStore.getState().document!;
      useBuilderStore.getState().capturePendingScaleCopyIds({
        ...doc,
        subtests: doc.subtests.map((subtest) =>
          subtest.draftId === imported.draftId ? { ...subtest, id: 21, status: "EXISTING" as const } : subtest,
        ),
      });
      expect(useBuilderStore.getState().pendingScaleCopies[0]!.targetSubtestId).toBe(21);
    });

    it("reconcilePendingScaleCopies marca como eliminados los nodos quitados del borrador (omisión intencional)", () => {
      const { imported } = importTemplate();
      const item = imported.items[0]!;
      useBuilderStore.getState().dispatch({
        type: "DELETE_OPTION",
        subtestDraftId: imported.draftId,
        itemDraftId: item.draftId,
        optionDraftId: item.options[1]!.draftId,
      });

      useBuilderStore.getState().reconcilePendingScaleCopies(useBuilderStore.getState().document!);

      const [entry] = useBuilderStore.getState().pendingScaleCopies;
      expect(entry!.optionMap.map((o) => [o.sourceOptionId, o.removed])).toEqual([[7001, false], [7002, true]]);
      expect(entry!.itemMap[0]!.removed).toBe(false);

      // Con el subtest eliminado el pendiente se descarta.
      useBuilderStore.getState().dispatch({ type: "DELETE_SUBTEST", subtestDraftId: imported.draftId });
      useBuilderStore.getState().reconcilePendingScaleCopies(useBuilderStore.getState().document!);
      expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]);
    });

    it("R4: la marca removed se recalcula desde el documento (deshacer la vuelve a normal) y no toca lo ya resuelto", () => {
      const { imported } = importTemplate();
      const item = imported.items[0]!;
      const before = useBuilderStore.getState().document!;
      useBuilderStore.getState().dispatch({
        type: "DELETE_OPTION",
        subtestDraftId: imported.draftId,
        itemDraftId: item.draftId,
        optionDraftId: item.options[1]!.draftId,
      });
      // Calcular la marca no escribe nada por sí solo: solo la acción explícita (tras guardar con éxito).
      expect(useBuilderStore.getState().pendingScaleCopies[0]!.optionMap.every((o) => !o.removed)).toBe(true);
      useBuilderStore.getState().reconcilePendingScaleCopies(useBuilderStore.getState().document!);
      expect(useBuilderStore.getState().pendingScaleCopies[0]!.optionMap.map((o) => o.removed)).toEqual([false, true]);

      // Un documento donde la opción existe de nuevo (deshacer) devuelve la entrada a normal.
      useBuilderStore.getState().reconcilePendingScaleCopies(before);
      expect(useBuilderStore.getState().pendingScaleCopies[0]!.optionMap.map((o) => o.removed)).toEqual([false, false]);

      // Una entrada ya resuelta (id real) se recalcula por id contra el documento enviado.
      useBuilderStore.getState().undo();
      useBuilderStore.getState().annotatePendingScaleCopyCodes(useBuilderStore.getState().document!);
      const saved = reloadedDocument(imported, { subtest: 21, item: 31, options: [41, 42] });
      useBuilderStore.getState().resolvePendingScaleCopyIds(saved);
      useBuilderStore.getState().reconcilePendingScaleCopies(saved);
      expect(useBuilderStore.getState().pendingScaleCopies[0]!.optionMap.map((o) => [o.targetOptionId, o.removed])).toEqual([
        [41, false],
        [42, false],
      ]);

      // Eliminar después una opción YA GUARDADA también la marca (no se reenvía su id a la matriz).
      const withoutSecond = reloadedDocument(imported, { subtest: 21, item: 31, options: [41, 42], omitOption: 1 });
      useBuilderStore.getState().reconcilePendingScaleCopies(withoutSecond);
      expect(useBuilderStore.getState().pendingScaleCopies[0]!.optionMap.map((o) => [o.targetOptionId, o.removed])).toEqual([
        [41, false],
        [42, true],
      ]);
    });

    it("agrega (con reemplazo por draftId) y quita entradas", () => {
      const { entry } = importTemplate();
      useBuilderStore.getState().addPendingScaleCopy({ ...entry, sourceSubtestId: 88 });
      useBuilderStore.getState().addPendingScaleCopy({ ...entry, targetSubtestDraftId: "sub-otro" });
      expect(useBuilderStore.getState().pendingScaleCopies.map((e) => [e.targetSubtestDraftId, e.sourceSubtestId])).toEqual([
        [entry.targetSubtestDraftId, 88],
        ["sub-otro", 77],
      ]);

      useBuilderStore.getState().removePendingScaleCopy(entry.targetSubtestDraftId);
      expect(useBuilderStore.getState().pendingScaleCopies.map((e) => e.targetSubtestDraftId)).toEqual(["sub-otro"]);
    });

    it("H3: el pendiente se persiste con el autoguardado y se restaura con el documento", () => {
      const { imported, entry } = importTemplate();
      const key = getDraftStorageKey("user-1", 10);
      const persisted = JSON.parse(sessionStorage.getItem(key)!);
      expect(persisted.pendingScaleCopies).toEqual([entry]);

      // Nueva sesión del builder: se restaura el documento sucio y sus pendientes.
      const server = createCleanDocument();
      useBuilderStore.getState().reset();
      useBuilderStore.getState().initDocument(server);
      const state = useBuilderStore.getState();
      expect(state.autosaveRestored).toBe(true);
      expect(state.document!.subtests.map((s) => s.draftId)).toContain(imported.draftId);
      expect(state.pendingScaleCopies).toEqual([entry]);
    });

    it("H3: un pendiente cuyo subtest ya no existe en el documento restaurado se descarta", () => {
      const { imported, entry } = importTemplate();
      const key = getDraftStorageKey("user-1", 10);
      const persisted = JSON.parse(sessionStorage.getItem(key)!);
      // El documento persistido solo conserva un cambio de metadatos: el subtest importado ya no está.
      const base = createCleanDocument();
      persisted.document = { ...base, version: { ...base.version, number: "2.0", metaDirty: true } };
      persisted.pendingScaleCopies = [entry, { ...entry, targetSubtestDraftId: "sub-fantasma" }];
      sessionStorage.setItem(key, JSON.stringify(persisted));
      expect(imported.draftId).not.toBe("sub-fantasma");

      useBuilderStore.getState().reset();
      useBuilderStore.getState().initDocument(createCleanDocument());
      expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]);
    });

    it("H3: con el documento ya guardado y limpio, la copia incompleta persiste y se restaura sin restaurar el documento", () => {
      const { imported } = importTemplate();
      useBuilderStore.getState().annotatePendingScaleCopyCodes(useBuilderStore.getState().document!);
      const serverDoc = reloadedDocument(imported, { subtest: 21, item: 31, options: [41, 42] });
      useBuilderStore.getState().resolvePendingScaleCopyIds(serverDoc);

      useBuilderStore.getState().commitSaved(serverDoc);
      const key = getDraftStorageKey("user-1", 10);
      expect(JSON.parse(sessionStorage.getItem(key)!).pendingScaleCopies).toHaveLength(1);
      // El pendiente sigue encontrando su subtest por id real aunque los draftIds cambiaron.
      expect(findPendingCopyTarget(serverDoc, useBuilderStore.getState().pendingScaleCopies[0]!)?.id).toBe(21);

      useBuilderStore.getState().reset();
      useBuilderStore.getState().initDocument(serverDoc);
      const state = useBuilderStore.getState();
      expect(state.autosaveRestored).toBe(false);
      expect(state.pendingScaleCopies).toHaveLength(1);
      expect(state.pendingScaleCopies[0]!.targetSubtestId).toBe(21);

      // Al retirar el pendiente se borra la entrada de autosave.
      useBuilderStore.getState().removePendingScaleCopy(state.pendingScaleCopies[0]!.targetSubtestDraftId);
      expect(sessionStorage.getItem(key)).toBeNull();
    });

    it("commitSaved descarta pendientes sin subtest en el servidor y se limpia al reiniciar o cambiar de versión", () => {
      const { entry } = importTemplate();
      const server = createCleanDocument();

      // Sin id real y sin subtest en el servidor (p. ej. «Descartar cambios»): se descarta.
      useBuilderStore.getState().commitSaved(server);
      expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]);

      useBuilderStore.getState().addPendingScaleCopy({ ...entry, targetSubtestDraftId: "sub-20" });
      useBuilderStore.getState().commitSaved({ ...server, version: { ...server.version, versionId: 11 } });
      expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]);

      useBuilderStore.getState().addPendingScaleCopy({ ...entry, targetSubtestDraftId: "sub-20" });
      useBuilderStore.getState().reset();
      expect(useBuilderStore.getState().pendingScaleCopies).toEqual([]);
    });

    it("findPendingCopyTarget busca por draftId y por id real, solo entre subtests activos", () => {
      const { entry } = importTemplate();
      const doc = createCleanDocument();
      const subtest = doc.subtests[0]!;
      expect(findPendingCopyTarget(doc, { ...entry, targetSubtestDraftId: subtest.draftId })).toBe(subtest);
      expect(findPendingCopyTarget(doc, { ...entry, targetSubtestDraftId: "otro", targetSubtestId: 20 })).toBe(subtest);
      // Ya no hay respaldo por código.
      expect(findPendingCopyTarget(doc, { ...entry, targetSubtestDraftId: "otro" })).toBeUndefined();
      const deleted = { ...doc, subtests: [{ ...subtest, status: "DELETED" as const }] };
      expect(findPendingCopyTarget(deleted, { ...entry, targetSubtestDraftId: subtest.draftId })).toBeUndefined();
    });
  });
});
