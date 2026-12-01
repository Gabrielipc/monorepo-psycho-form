import {
  isActiveDraftNode,
  type DocumentNodeRef,
  type VersionDocument,
} from "../document";

export type EditorSubtestTab = "general" | "items" | "scoring";

export interface EditorStep {
  id: string;
  label: string;
  node: DocumentNodeRef;
  subtestTab?: EditorSubtestTab;
}

export interface EditorStepTarget {
  label: string;
  node: DocumentNodeRef;
  subtestTab?: EditorSubtestTab;
}

export interface EditorStepNavigation {
  back?: EditorStepTarget;
  next?: EditorStepTarget;
}

function getSubtestLabel(subtest: VersionDocument["subtests"][number]): string {
  const name = subtest.name.trim();
  if (name !== "") return name;
  const code = subtest.code.trim();
  if (code !== "") return code;
  return `Subtest ${subtest.order}`;
}

function toStepTarget(step: EditorStep): EditorStepTarget {
  return {
    label: step.label,
    node: step.node,
    ...(step.subtestTab ? { subtestTab: step.subtestTab } : {}),
  };
}

/**
 * Construye la secuencia lineal completa de pasos del editor:
 * Datos de versión → (por cada subtest activo ordenado: General → Ítems → Calificación)
 * → Escalas → Baremos → Revisión y publicación.
 */
export function buildEditorSequence(document: VersionDocument): EditorStep[] {
  const steps: EditorStep[] = [
    {
      id: "version",
      label: "Datos de versión",
      node: { kind: "version" },
    },
  ];

  const activeSubtests = [...document.subtests]
    .filter(isActiveDraftNode)
    .sort((a, b) => a.order - b.order);

  for (const subtest of activeSubtests) {
    const title = getSubtestLabel(subtest);
    const node: DocumentNodeRef = { kind: "subtest", subtestDraftId: subtest.draftId };

    steps.push(
      {
        id: `subtest:${subtest.draftId}:general`,
        label: title,
        node,
        subtestTab: "general",
      },
      {
        id: `subtest:${subtest.draftId}:items`,
        label: `${title} · Ítems`,
        node,
        subtestTab: "items",
      },
      {
        id: `subtest:${subtest.draftId}:scoring`,
        label: `${title} · Calificación`,
        node,
        subtestTab: "scoring",
      },
    );
  }

  steps.push(
    {
      id: "dimensions",
      label: "Escalas",
      node: { kind: "dimensions" },
    },
    {
      id: "baremos",
      label: "Baremos",
      node: { kind: "baremos" },
    },
    {
      id: "publish",
      label: "Revisión y publicación",
      node: { kind: "publish" },
    },
  );

  return steps;
}

/**
 * Localiza el índice del paso actual en la secuencia lineal.
 * Un nodo `item` se mapea a la pestaña `items` de su subtest contenedor.
 */
export function findEditorStepIndex(
  steps: readonly EditorStep[],
  selectedNode: DocumentNodeRef,
  subtestTab: EditorSubtestTab = "general",
): number {
  switch (selectedNode.kind) {
    case "version":
    case "dimensions":
    case "baremos":
    case "publish":
      return steps.findIndex((step) => step.node.kind === selectedNode.kind);

    case "subtest":
      return steps.findIndex(
        (step) =>
          step.node.kind === "subtest" &&
          step.node.subtestDraftId === selectedNode.subtestDraftId &&
          step.subtestTab === subtestTab,
      );

    case "item":
      return steps.findIndex(
        (step) =>
          step.node.kind === "subtest" &&
          step.node.subtestDraftId === selectedNode.subtestDraftId &&
          step.subtestTab === "items",
      );
  }
}

/**
 * Calcula los destinos «Atrás» y «Siguiente» para el paso actual del editor.
 */
export function getEditorNavigation(
  document: VersionDocument,
  selectedNode: DocumentNodeRef,
  subtestTab: EditorSubtestTab = "general",
): EditorStepNavigation {
  const steps = buildEditorSequence(document);
  const index = findEditorStepIndex(steps, selectedNode, subtestTab);
  if (index < 0) return {};

  const prev = index > 0 ? steps[index - 1] : undefined;
  const next = index < steps.length - 1 ? steps[index + 1] : undefined;

  return {
    ...(prev ? { back: toStepTarget(prev) } : {}),
    ...(next ? { next: toStepTarget(next) } : {}),
  };
}

/**
 * Calcula los destinos externos de un subtest: lo anterior a «General» y lo siguiente a
 * «Calificación», para que `SubtestPanel` navegue hacia fuera en sus pestañas extremas.
 */
export function getSubtestOuterNavigation(
  document: VersionDocument,
  subtestDraftId: string,
): EditorStepNavigation {
  const steps = buildEditorSequence(document);
  const generalIndex = findEditorStepIndex(
    steps,
    { kind: "subtest", subtestDraftId },
    "general",
  );
  const scoringIndex = findEditorStepIndex(
    steps,
    { kind: "subtest", subtestDraftId },
    "scoring",
  );

  const prev = generalIndex > 0 ? steps[generalIndex - 1] : undefined;
  const next =
    scoringIndex >= 0 && scoringIndex < steps.length - 1
      ? steps[scoringIndex + 1]
      : undefined;

  return {
    ...(prev ? { back: toStepTarget(prev) } : {}),
    ...(next ? { next: toStepTarget(next) } : {}),
  };
}
