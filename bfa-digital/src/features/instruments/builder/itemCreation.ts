import {
  isActiveDraftNode,
  type DocumentAction,
  type DocumentItem,
  type DocumentSubtest,
  type ItemTemplateId,
} from "../document";

export type NewItemKind = "multiple_choice" | "true_false" | "numeric" | "blank";

export interface NewItemKindOption {
  kind: NewItemKind;
  label: string;
  description: string;
}

export const NEW_ITEM_KINDS: readonly NewItemKindOption[] = [
  {
    kind: "multiple_choice",
    label: "Opción múltiple",
    description: "Texto con 4 opciones (A–D) y respuesta única.",
  },
  {
    kind: "true_false",
    label: "Verdadero / Falso",
    description: "Ítem dicotómico con opciones V (Verdadero) y F (Falso).",
  },
  {
    kind: "numeric",
    label: "Numérica",
    description: "Respuesta numérica exacta o con tolerancia.",
  },
  {
    kind: "blank",
    label: "En blanco",
    description: "Configuración vacía desde cero.",
  },
];

const KIND_TEMPLATE_CONFIG: Record<
  NewItemKind,
  { templateId?: ItemTemplateId; overrideItemType?: DocumentItem["itemType"] }
> = {
  multiple_choice: {
    templateId: "razonamiento_verbal",
    overrideItemType: "SOLO_TEXTO",
  },
  true_false: { templateId: "verdadero_falso" },
  numeric: { templateId: "numerica" },
  blank: {},
};

/**
 * Calcula el tiempo por ítem predeterminado vigente en el subtest:
 * la moda de `timeLimitSeconds` no nulo entre los ítems activos; en empate
 * prevalece el del ítem activo con mayor `order`. Si ninguno tiene tiempo, `null`.
 */
export function defaultItemTimeLimit(subtest: DocumentSubtest): number | null {
  const statsByValue = new Map<number, { count: number; maxOrder: number }>();

  for (const item of subtest.items) {
    if (!isActiveDraftNode(item)) continue;
    if (typeof item.timeLimitSeconds !== "number") continue;

    const existing = statsByValue.get(item.timeLimitSeconds);
    if (existing) {
      existing.count += 1;
      if (item.order > existing.maxOrder) {
        existing.maxOrder = item.order;
      }
    } else {
      statsByValue.set(item.timeLimitSeconds, { count: 1, maxOrder: item.order });
    }
  }

  let bestValue: number | null = null;
  let bestCount = -1;
  let bestMaxOrder = -Infinity;

  for (const [value, stats] of statsByValue.entries()) {
    if (
      stats.count > bestCount ||
      (stats.count === bestCount && stats.maxOrder > bestMaxOrder)
    ) {
      bestValue = value;
      bestCount = stats.count;
      bestMaxOrder = stats.maxOrder;
    }
  }

  return bestValue;
}

/**
 * Construye las acciones necesarias para crear un ítem del tipo indicado
 * heredando el tiempo límite predeterminado vigente del subtest.
 */
export function buildAddItemActions(
  subtest: DocumentSubtest,
  kind: NewItemKind,
  itemDraftId: string,
): DocumentAction[] {
  const config = KIND_TEMPLATE_CONFIG[kind];
  const addAction: DocumentAction = config.templateId
    ? {
        type: "ADD_ITEM",
        subtestDraftId: subtest.draftId,
        templateId: config.templateId,
        input: { draftId: itemDraftId },
      }
    : {
        type: "ADD_ITEM",
        subtestDraftId: subtest.draftId,
        input: { draftId: itemDraftId },
      };

  const patch: Extract<DocumentAction, { type: "UPDATE_ITEM" }>["patch"] = {};
  if (config.overrideItemType) {
    patch.itemType = config.overrideItemType;
  }

  const inheritedTime = defaultItemTimeLimit(subtest);
  if (inheritedTime !== null) {
    patch.timeLimitSeconds = inheritedTime;
  }

  if (Object.keys(patch).length === 0) {
    return [addAction];
  }

  return [
    addAction,
    {
      type: "UPDATE_ITEM",
      subtestDraftId: subtest.draftId,
      itemDraftId,
      patch,
    },
  ];
}
