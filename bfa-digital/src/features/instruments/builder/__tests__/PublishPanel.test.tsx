import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { validateVersionDocument } from "../../document";
import { createCleanDocument } from "../../document/__tests__/fixtures";
import type { DeepCheckReport } from "../../document/deepCheck";
import { PublishPanel } from "../PublishPanel";

const OK_REPORT: DeepCheckReport = {
  checkedAt: "2026-11-30T20:00:00.000Z",
  signature: "sig-1",
  passed: true,
  items: [],
  okItems: [
    {
      id: "ok-1",
      category: "estado",
      status: "ok",
      message: "Sin cambios locales.",
      node: { kind: "version" },
    },
  ],
  errors: [],
  warnings: [
    {
      id: "warn-1",
      category: "claves",
      status: "warning",
      message: "Un ítem requerirá revisión manual.",
      node: { kind: "item", subtestDraftId: "sub-20", itemDraftId: "item-30" },
      subtestTab: "items",
    },
  ],
};

describe("PublishPanel", () => {
  it("muestra resumen, exige verificación explícita antes de publicar y navega al pulsar resultados", () => {
    const doc = createCleanDocument();
    const validation = validateVersionDocument(doc);
    const onVerify = vi.fn();
    const onPublish = vi.fn();
    const onNavigateToNode = vi.fn();

    const { rerender } = render(
      <PublishPanel
        document={doc}
        validation={validation}
        canTransition={true}
        canPublish={false}
        hasUnsavedChanges={false}
        pending={false}
        verifying={false}
        verification={null}
        verificationStale={false}
        onVerify={onVerify}
        onPublish={onPublish}
        onNavigateToNode={onNavigateToNode}
      />,
    );

    expect(screen.getByText(/1 subtest\(s\) · 1 ítem\(s\) · 1 baremo\(s\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeDisabled();
    // R4: sin informe global ni ProblemsPanel antes de pulsar «Verificar versión»
    expect(screen.queryByRole("region", { name: "Problemas de la versión" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Identidad de versión y estrategia/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Verificar versión" }));
    expect(onVerify).toHaveBeenCalledTimes(1);

    rerender(
      <PublishPanel
        document={doc}
        validation={validation}
        canTransition={true}
        canPublish={true}
        hasUnsavedChanges={false}
        pending={false}
        verifying={false}
        verification={OK_REPORT}
        verificationStale={false}
        onVerify={onVerify}
        onPublish={onPublish}
        onNavigateToNode={onNavigateToNode}
      />,
    );

    expect(screen.getByText("Verificado hace un momento")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeEnabled();
    expect(screen.getByRole("region", { name: "Problemas de la versión" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Un ítem requerirá revisión manual/i }));
    expect(onNavigateToNode).toHaveBeenCalledWith(
      { kind: "item", subtestDraftId: "sub-20", itemDraftId: "item-30" },
      "items",
    );

    fireEvent.click(screen.getByRole("button", { name: "Publicar versión" }));
    expect(onPublish).toHaveBeenCalledTimes(1);
  });

  it("marca el resultado como obsoleto cuando verificationStale es true y deshabilita Publicar versión", () => {
    const doc = createCleanDocument();
    const validation = validateVersionDocument(doc);

    render(
      <PublishPanel
        document={doc}
        validation={validation}
        canTransition={true}
        canPublish={false}
        hasUnsavedChanges={false}
        pending={false}
        verifying={false}
        verification={OK_REPORT}
        verificationStale={true}
        onVerify={vi.fn()}
        onPublish={vi.fn()}
        onNavigateToNode={vi.fn()}
      />,
    );

    expect(screen.getByText("Resultado obsoleto")).toBeInTheDocument();
    expect(screen.getByText(/Verificación desactualizada/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publicar versión" })).toBeDisabled();
  });
});
