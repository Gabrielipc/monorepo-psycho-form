import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { validateVersionDocument } from "../../document";
import { createCleanDocument } from "../../document/__tests__/fixtures";
import { ProblemsPanel } from "../ProblemsPanel";
import { PublishDialog } from "../PublishDialog";

function numericDocWithExpectedValue() {
  const doc = createCleanDocument();
  const item = doc.subtests[0]!.items[0]!;
  item.responseType = "NUMERICA";
  item.options = [];
  item.answerKey = {
    id: null,
    draftId: "key-num",
    sourceId: null,
    status: "CREATED",
    ruleId: 80,
    correctOptionDraftId: null,
    correctOptionId: null,
    expectedText: null,
    expectedNumber: 42,
    numericTolerance: null,
    score: 1,
    requiresManualReview: false,
  };
  return doc;
}

function renderDialog(
  error?: string,
  status: "BORRADOR" | "APROBADO" = "BORRADOR",
  canConfirm = true,
) {
  const doc = createCleanDocument();
  doc.version.status = status;
  return render(
    <PublishDialog
      document={doc}
      validation={validateVersionDocument(doc)}
      canConfirm={canConfirm}
      pending={false}
      error={error}
      onClose={vi.fn()}
      onConfirm={vi.fn()}
    />,
  );
}

describe("PublishDialog — claves", () => {
  it("permite publicar una clave numérica con valor esperado", () => {
    const doc = numericDocWithExpectedValue();
    const validation = validateVersionDocument(doc);
    const onConfirm = vi.fn();

    render(
      <PublishDialog
        document={doc}
        validation={validation}
        canConfirm={true}
        pending={false}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Publicar versión" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("muestra descripción adaptada cuando la versión ya está aprobada", () => {
    renderDialog(undefined, "APROBADO");

    expect(
      screen.getByText(/La versión ya está aprobada y quedará disponible/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeEnabled();
  });

  it("deshabilita Publicar versión y lista el problema cuando falta el texto esperado", () => {
    const doc = createCleanDocument();
    const item = doc.subtests[0]!.items[0]!;
    item.responseType = "TEXTO_ABIERTO";
    item.options = [];
    item.answerKey = {
      id: null,
      draftId: "key-txt",
      sourceId: null,
      status: "CREATED",
      ruleId: 80,
      correctOptionDraftId: null,
      correctOptionId: null,
      expectedText: null,
      expectedNumber: 5,
      numericTolerance: null,
      score: 1,
      requiresManualReview: false,
    };
    const validation = validateVersionDocument(doc);
    const onConfirm = vi.fn();

    render(
      <>
        <ProblemsPanel report={validation} defaultOpen onSelect={vi.fn()} />
        <PublishDialog
          document={doc}
          validation={validation}
          pending={false}
          onClose={vi.fn()}
          onConfirm={onConfirm}
        />
      </>,
    );

    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Publicar versión" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getAllByText(/requieren un texto esperado/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Pendiente · Opciones y claves de respuesta válidas/)).toBeInTheDocument();
  });
});

describe("PublishDialog — errores 409 del backend", () => {
  it("muestra el encabezado y una lista con cada problema separado por ';' al aprobar", () => {
    renderDialog(
      "La version no se puede aprobar: Subtest MEM: el item IT-1 no tiene clave de respuesta; Subtest MEM: el item IT-2 es NUMERICA y su clave no tiene valor numerico esperado;  ; ",
    );

    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("La version no se puede aprobar:")).toBeInTheDocument();
    const items = within(alert).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      "Subtest MEM: el item IT-1 no tiene clave de respuesta",
      "Subtest MEM: el item IT-2 es NUMERICA y su clave no tiene valor numerico esperado",
    ]);
  });

  it("reconoce 'publicar' y 'versión' con tilde", () => {
    renderDialog("La versión no se puede publicar: problema uno; problema dos", "APROBADO");

    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("La versión no se puede publicar:")).toBeInTheDocument();
    expect(within(alert).getAllByRole("listitem")).toHaveLength(2);
  });

  it("muestra otros errores como texto plano, sin lista", () => {
    renderDialog("Error inesperado; reintenta más tarde");

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Error inesperado; reintenta más tarde");
    expect(within(alert).queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("no usa lista si el encabezado no trae problemas", () => {
    renderDialog("La version no se puede aprobar:");

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("La version no se puede aprobar:");
    expect(within(alert).queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("muestra errores adicionales de re-verificación (extraErrors) dentro de la alerta", () => {
    const doc = createCleanDocument();
    render(
      <PublishDialog
        document={doc}
        validation={validateVersionDocument(doc)}
        canConfirm={false}
        extraErrors={[
          "El subtest «MEM» no tiene reglas de calificación activas.",
          "La escala «Memoria» (MEM) debe tener al menos un baremo activo.",
        ]}
        pending={false}
        error="La verificación previa detectó errores y se canceló la publicación."
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "La verificación previa detectó errores y se canceló la publicación.",
    );
    expect(within(alert).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeDisabled();
  });
});
