import { describe, expect, it } from "vitest";

import { createCleanDocument } from "../../document/__tests__/fixtures";
import type { VersionDocument } from "../../document";
import {
  buildEditorSequence,
  getEditorNavigation,
  getSubtestOuterNavigation,
} from "../editorNavigation";

function makeTwoSubtestsDoc(): VersionDocument {
  const base = createCleanDocument();
  const first = base.subtests[0]!;
  return {
    ...base,
    subtests: [
      { ...first, draftId: "sub-2", code: "ESP", name: "Espacial", order: 2 },
      { ...first, draftId: "sub-1", code: "MEM", name: "Memoria Visual", order: 1 },
      {
        ...first,
        draftId: "sub-del",
        code: "DEL",
        name: "Eliminado",
        order: 0,
        status: "DELETED",
      },
    ],
  };
}

describe("editorNavigation", () => {
  it("construye secuencia lineal sin subtests activos: versión → escalas → baremos → publicación", () => {
    const doc = createCleanDocument({ subtests: [] });
    const steps = buildEditorSequence(doc);

    expect(steps.map((s) => s.id)).toEqual([
      "version",
      "dimensions",
      "baremos",
      "publish",
    ]);

    const versionNav = getEditorNavigation(doc, { kind: "version" });
    expect(versionNav.back).toBeUndefined();
    expect(versionNav.next).toEqual({
      label: "Escalas",
      node: { kind: "dimensions" },
    });

    const dimNav = getEditorNavigation(doc, { kind: "dimensions" });
    expect(dimNav.back).toEqual({
      label: "Datos de versión",
      node: { kind: "version" },
    });
    expect(dimNav.next).toEqual({
      label: "Baremos",
      node: { kind: "baremos" },
    });

    const publishNav = getEditorNavigation(doc, { kind: "publish" });
    expect(publishNav.back).toEqual({
      label: "Baremos",
      node: { kind: "baremos" },
    });
    expect(publishNav.next).toBeUndefined();
  });

  it("ordena subtests activos, omite DELETED y encadena General → Ítems → Calificación", () => {
    const doc = makeTwoSubtestsDoc();
    const steps = buildEditorSequence(doc);

    expect(steps.map((s) => s.id)).toEqual([
      "version",
      "subtest:sub-1:general",
      "subtest:sub-1:items",
      "subtest:sub-1:scoring",
      "subtest:sub-2:general",
      "subtest:sub-2:items",
      "subtest:sub-2:scoring",
      "dimensions",
      "baremos",
      "publish",
    ]);

    expect(getEditorNavigation(doc, { kind: "version" }).next).toEqual({
      label: "Memoria Visual",
      node: { kind: "subtest", subtestDraftId: "sub-1" },
      subtestTab: "general",
    });

    // Un ítem seleccionado navega como la pestaña «items» de su subtest
    const itemNav = getEditorNavigation(
      doc,
      { kind: "item", subtestDraftId: "sub-1", itemDraftId: "item-30" },
      "general",
    );
    expect(itemNav.back).toEqual({
      label: "Memoria Visual",
      node: { kind: "subtest", subtestDraftId: "sub-1" },
      subtestTab: "general",
    });
    expect(itemNav.next).toEqual({
      label: "Memoria Visual · Calificación",
      node: { kind: "subtest", subtestDraftId: "sub-1" },
      subtestTab: "scoring",
    });

    expect(getEditorNavigation(doc, { kind: "dimensions" }).back).toEqual({
      label: "Espacial · Calificación",
      node: { kind: "subtest", subtestDraftId: "sub-2" },
      subtestTab: "scoring",
    });
  });

  it("calcula navegación externa de cada subtest para SubtestPanel", () => {
    const doc = makeTwoSubtestsDoc();

    expect(getSubtestOuterNavigation(doc, "sub-1")).toEqual({
      back: { label: "Datos de versión", node: { kind: "version" } },
      next: {
        label: "Espacial",
        node: { kind: "subtest", subtestDraftId: "sub-2" },
        subtestTab: "general",
      },
    });

    expect(getSubtestOuterNavigation(doc, "sub-2")).toEqual({
      back: {
        label: "Memoria Visual · Calificación",
        node: { kind: "subtest", subtestDraftId: "sub-1" },
        subtestTab: "scoring",
      },
      next: { label: "Escalas", node: { kind: "dimensions" } },
    });
  });
});
