import { describe, expect, it } from "vitest";

import { documentReducer, type DocumentItem, type DocumentSubtest } from "../../document";
import { createCleanDocument } from "../../document/__tests__/fixtures";
import {
  buildAddItemActions,
  defaultItemTimeLimit,
  NEW_ITEM_KINDS,
} from "../itemCreation";

function makeItem(overrides: Partial<DocumentItem> = {}): DocumentItem {
  const base = createCleanDocument().subtests[0]!.items[0]!;
  return {
    ...base,
    ...overrides,
  };
}

function makeSubtest(items: DocumentItem[]): DocumentSubtest {
  const base = createCleanDocument().subtests[0]!;
  return {
    ...base,
    items,
  };
}

describe("itemCreation", () => {
  it("expone las cuatro variantes esperadas en NEW_ITEM_KINDS", () => {
    expect(NEW_ITEM_KINDS.map((entry) => [entry.kind, entry.label])).toEqual([
      ["multiple_choice", "Opción múltiple"],
      ["true_false", "Verdadero / Falso"],
      ["numeric", "Numérica"],
      ["blank", "En blanco"],
    ]);
    for (const entry of NEW_ITEM_KINDS) {
      expect(entry.description.trim().length).toBeGreaterThan(0);
    }
  });

  describe("defaultItemTimeLimit", () => {
    it("retorna null si no hay ítems activos o ninguno tiene tiempo límite", () => {
      expect(defaultItemTimeLimit(makeSubtest([]))).toBeNull();
      expect(
        defaultItemTimeLimit(
          makeSubtest([
            makeItem({ draftId: "i1", order: 1, timeLimitSeconds: null }),
            makeItem({ draftId: "i2", order: 2, status: "DELETED", timeLimitSeconds: 45 }),
          ]),
        ),
      ).toBeNull();
    });

    it("retorna la moda de timeLimitSeconds entre ítems activos ignorando nulos y eliminados", () => {
      const subtest = makeSubtest([
        makeItem({ draftId: "i1", order: 1, timeLimitSeconds: 60 }),
        makeItem({ draftId: "i2", order: 2, timeLimitSeconds: 90 }),
        makeItem({ draftId: "i3", order: 3, timeLimitSeconds: 60 }),
        makeItem({ draftId: "i4", order: 4, timeLimitSeconds: null }),
        makeItem({ draftId: "i5", order: 5, status: "DELETED", timeLimitSeconds: 90 }),
        makeItem({ draftId: "i6", order: 6, status: "DELETED", timeLimitSeconds: 90 }),
      ]);

      expect(defaultItemTimeLimit(subtest)).toBe(60);
    });

    it("en empate de frecuencia elige el valor cuyo ítem activo tenga mayor order", () => {
      const subtest = makeSubtest([
        makeItem({ draftId: "i1", order: 1, timeLimitSeconds: 90 }),
        makeItem({ draftId: "i2", order: 2, timeLimitSeconds: 60 }),
        makeItem({ draftId: "i3", order: 3, timeLimitSeconds: 60 }),
        makeItem({ draftId: "i4", order: 4, timeLimitSeconds: 90 }),
      ]);

      expect(defaultItemTimeLimit(subtest)).toBe(90);
    });
  });

  describe("buildAddItemActions", () => {
    it("construye ADD_ITEM y UPDATE_ITEM con itemType SOLO_TEXTO para multiple_choice sin tiempo", () => {
      const subtest = makeSubtest([
        makeItem({ draftId: "i1", order: 1, timeLimitSeconds: null }),
      ]);

      expect(buildAddItemActions(subtest, "multiple_choice", "item-new")).toEqual([
        {
          type: "ADD_ITEM",
          subtestDraftId: subtest.draftId,
          templateId: "razonamiento_verbal",
          input: { draftId: "item-new" },
        },
        {
          type: "UPDATE_ITEM",
          subtestDraftId: subtest.draftId,
          itemDraftId: "item-new",
          patch: { itemType: "SOLO_TEXTO" },
        },
      ]);
    });

    it("hereda la moda de timeLimitSeconds en las acciones generadas para cada tipo", () => {
      const subtest = makeSubtest([
        makeItem({ draftId: "i1", order: 1, timeLimitSeconds: 60 }),
        makeItem({ draftId: "i2", order: 2, timeLimitSeconds: 60 }),
        makeItem({ draftId: "i3", order: 3, timeLimitSeconds: 90 }),
      ]);

      expect(buildAddItemActions(subtest, "multiple_choice", "item-mc")).toEqual([
        {
          type: "ADD_ITEM",
          subtestDraftId: subtest.draftId,
          templateId: "razonamiento_verbal",
          input: { draftId: "item-mc" },
        },
        {
          type: "UPDATE_ITEM",
          subtestDraftId: subtest.draftId,
          itemDraftId: "item-mc",
          patch: { itemType: "SOLO_TEXTO", timeLimitSeconds: 60 },
        },
      ]);

      expect(buildAddItemActions(subtest, "true_false", "item-tf")).toEqual([
        {
          type: "ADD_ITEM",
          subtestDraftId: subtest.draftId,
          templateId: "verdadero_falso",
          input: { draftId: "item-tf" },
        },
        {
          type: "UPDATE_ITEM",
          subtestDraftId: subtest.draftId,
          itemDraftId: "item-tf",
          patch: { timeLimitSeconds: 60 },
        },
      ]);

      expect(buildAddItemActions(subtest, "numeric", "item-num")).toEqual([
        {
          type: "ADD_ITEM",
          subtestDraftId: subtest.draftId,
          templateId: "numerica",
          input: { draftId: "item-num" },
        },
        {
          type: "UPDATE_ITEM",
          subtestDraftId: subtest.draftId,
          itemDraftId: "item-num",
          patch: { timeLimitSeconds: 60 },
        },
      ]);

      expect(buildAddItemActions(subtest, "blank", "item-blank")).toEqual([
        {
          type: "ADD_ITEM",
          subtestDraftId: subtest.draftId,
          input: { draftId: "item-blank" },
        },
        {
          type: "UPDATE_ITEM",
          subtestDraftId: subtest.draftId,
          itemDraftId: "item-blank",
          patch: { timeLimitSeconds: 60 },
        },
      ]);
    });

    it("omite UPDATE_ITEM cuando no hay itemType override ni tiempo heredable", () => {
      const subtest = makeSubtest([]);

      expect(buildAddItemActions(subtest, "true_false", "item-tf")).toEqual([
        {
          type: "ADD_ITEM",
          subtestDraftId: subtest.draftId,
          templateId: "verdadero_falso",
          input: { draftId: "item-tf" },
        },
      ]);
      expect(buildAddItemActions(subtest, "numeric", "item-num")).toEqual([
        {
          type: "ADD_ITEM",
          subtestDraftId: subtest.draftId,
          templateId: "numerica",
          input: { draftId: "item-num" },
        },
      ]);
      expect(buildAddItemActions(subtest, "blank", "item-blank")).toEqual([
        {
          type: "ADD_ITEM",
          subtestDraftId: subtest.draftId,
          input: { draftId: "item-blank" },
        },
      ]);
    });

    it("al aplicarse en documentReducer crea el ítem con el tipo y tiempo esperados", () => {
      let doc = createCleanDocument();
      doc = {
        ...doc,
        subtests: [
          {
            ...doc.subtests[0]!,
            items: [{ ...doc.subtests[0]!.items[0]!, timeLimitSeconds: 45 }],
          },
        ],
      };

      for (const action of buildAddItemActions(doc.subtests[0]!, "multiple_choice", "item-mc")) {
        doc = documentReducer(doc, action);
      }

      const created = doc.subtests[0]!.items.find((item) => item.draftId === "item-mc");
      expect(created).toBeDefined();
      expect(created?.itemType).toBe("SOLO_TEXTO");
      expect(created?.responseType).toBe("OPCION_UNICA");
      expect(created?.options).toHaveLength(4);
      expect(created?.timeLimitSeconds).toBe(45);
    });
  });
});
