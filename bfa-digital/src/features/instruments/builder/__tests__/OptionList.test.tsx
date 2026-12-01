import { useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";

import { collectPendingImageUploads, createDocumentReducer, type DocumentAction } from "../../document";
import { createCleanDocument, makeDeterministicDraftIdFactory } from "../../document/__tests__/fixtures";
import { ImageField, MAX_IMAGE_FILE_SIZE_BYTES } from "../ImageField";
import { OptionList } from "../OptionList";

describe("OptionList — campo Valor ordinal (F8b)", () => {
  it("renderiza el campo Valor ordinal con etiqueta accesible y despacha UPDATE_OPTION con patch.ordinalValue", () => {
    const doc = createCleanDocument();
    const subtest = doc.subtests[0]!;
    const item = subtest.items[0]!;
    const dispatched: DocumentAction[] = [];

    render(
      <OptionList
        subtestDraftId={subtest.draftId}
        subtestDefaultRuleId={subtest.defaultRuleId}
        item={item}
        readOnly={false}
        canEdit={true}
        canConfigureScoring={true}
        onDispatch={(action) => dispatched.push(action)}
        onRegisterPendingFile={() => ({
          pendingFileId: "p1",
          previewUrl: "blob:p1",
          fileName: "a.png",
        })}
        onRemovePendingFile={vi.fn()}
      />,
    );

    const ordinalInputs = screen.getAllByLabelText("Valor ordinal");
    expect(ordinalInputs).toHaveLength(2);
    expect(ordinalInputs[0]).toHaveValue(1);
    expect(ordinalInputs[1]).toHaveValue(2);

    fireEvent.change(ordinalInputs[0]!, { target: { value: "5" } });
    expect(dispatched).toContainEqual({
      type: "UPDATE_OPTION",
      subtestDraftId: subtest.draftId,
      itemDraftId: item.draftId,
      optionDraftId: item.options[0]!.draftId,
      patch: { ordinalValue: 5 },
    });

    fireEvent.change(ordinalInputs[1]!, { target: { value: "" } });
    expect(dispatched).toContainEqual({
      type: "UPDATE_OPTION",
      subtestDraftId: subtest.draftId,
      itemDraftId: item.draftId,
      optionDraftId: item.options[1]!.draftId,
      patch: { ordinalValue: null },
    });
  });

  it("respeta readOnly deshabilitando el campo Valor ordinal", () => {
    const doc = createCleanDocument();
    const subtest = doc.subtests[0]!;
    const item = subtest.items[0]!;

    render(
      <OptionList
        subtestDraftId={subtest.draftId}
        subtestDefaultRuleId={subtest.defaultRuleId}
        item={item}
        readOnly={true}
        canEdit={true}
        canConfigureScoring={true}
        onDispatch={vi.fn()}
        onRegisterPendingFile={() => ({
          pendingFileId: "p1",
          previewUrl: "blob:p1",
          fileName: "a.png",
        })}
        onRemovePendingFile={vi.fn()}
      />,
    );

    for (const input of screen.getAllByLabelText("Valor ordinal")) {
      expect(input).toBeDisabled();
    }
  });
});

describe("OptionList — opciones inactivas en la clave", () => {
  it("rotula «(inactiva)» y no permite elegir como correcta una opción inactiva", () => {
    const doc = createCleanDocument();
    const subtest = doc.subtests[0]!;
    const item = {
      ...subtest.items[0]!,
      options: [
        subtest.items[0]!.options[0]!,
        { ...subtest.items[0]!.options[1]!, persistedInactive: true },
      ],
    };
    const dispatched: DocumentAction[] = [];

    render(
      <OptionList
        subtestDraftId={subtest.draftId}
        subtestDefaultRuleId={subtest.defaultRuleId}
        item={item}
        readOnly={false}
        canEdit={true}
        canConfigureScoring={true}
        onDispatch={(action) => dispatched.push(action)}
        onRegisterPendingFile={() => ({
          pendingFileId: "p1",
          previewUrl: "blob:p1",
          fileName: "a.png",
        })}
        onRemovePendingFile={vi.fn()}
      />,
    );

    expect(screen.getAllByText("(inactiva)")).toHaveLength(1);
    const activeRadio = screen.getByRole("radio", { name: "Marcar opción A como correcta" });
    const inactiveRadio = screen.getByRole("radio", { name: "Marcar opción B como correcta" });
    expect(activeRadio).toBeEnabled();
    expect(inactiveRadio).toBeDisabled();

    fireEvent.click(inactiveRadio);
    expect(dispatched.filter((action) => action.type === "SET_CORRECT_OPTION")).toEqual([]);

    fireEvent.click(activeRadio);
    expect(dispatched).toContainEqual({
      type: "SET_CORRECT_OPTION",
      subtestDraftId: subtest.draftId,
      itemDraftId: item.draftId,
      optionDraftId: item.options[0]!.draftId,
    });
  });
});

describe("OptionList — layout inline de imágenes de opción", () => {
  it("muestra miniatura a la derecha, alt compacto en la fila, y permite reemplazar o quitar validando tipo y tamaño", () => {
    const initialDoc = createCleanDocument();
    const reducer = createDocumentReducer(makeDeterministicDraftIdFactory(300));
    const dispatched: DocumentAction[] = [];
    let seq = 1;
    const registerPendingFile = vi.fn((file: File) => {
      const id = `opt-pending-${seq++}`;
      return {
        pendingFileId: id,
        previewUrl: `blob:local-${id}`,
        fileName: file.name,
      };
    });
    const removePendingFile = vi.fn();

    function Harness() {
      const [doc, setDoc] = useState(initialDoc);
      const subtest = doc.subtests[0]!;
      const item = subtest.items[0]!;

      return (
        <OptionList
          subtestDraftId={subtest.draftId}
          subtestDefaultRuleId={subtest.defaultRuleId}
          item={item}
          readOnly={false}
          canEdit={true}
          canConfigureScoring={true}
          onDispatch={(action) => {
            dispatched.push(action);
            setDoc((prev) => reducer(prev, action));
          }}
          onRegisterPendingFile={registerPendingFile}
          onRemovePendingFile={removePendingFile}
        />
      );
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    render(<Harness />, { wrapper: Wrapper });

    const rows = document.querySelectorAll('[data-slot="option-row"]');
    const firstRow = rows[0] as HTMLElement;

    // Sin imagen: botón pequeño "Adjuntar imagen"
    expect(within(firstRow).getByRole("button", { name: "Adjuntar imagen" })).toBeInTheDocument();

    // Rechaza GIF y > 25 MB (26 MB) sin registrar archivo
    const fileInput = within(firstRow).getByLabelText("Seleccionar archivo de imagen");
    const gifFile = new File(["gif"], "anim.gif", { type: "image/gif" });
    fireEvent.change(fileInput, { target: { files: [gifFile] } });
    expect(
      within(firstRow).getByText(
        "El archivo seleccionado debe ser una imagen válida (PNG, JPG o WebP).",
      ),
    ).toBeInTheDocument();
    expect(registerPendingFile).not.toHaveBeenCalled();

    const hugeFile = new File(["huge"], "huge.webp", { type: "image/webp" });
    Object.defineProperty(hugeFile, "size", { value: 26 * 1024 * 1024 });
    expect(hugeFile.size).toBeGreaterThan(MAX_IMAGE_FILE_SIZE_BYTES);
    fireEvent.change(fileInput, { target: { files: [hugeFile] } });
    expect(
      within(firstRow).getByText("La imagen supera el tamaño máximo permitido de 25 MB."),
    ).toBeInTheDocument();
    expect(registerPendingFile).not.toHaveBeenCalled();

    // Adjuntar WebP válido de 6 MB -> aceptado, muestra miniatura, alt compacto, botones Reemplazar / Eliminar y mantiene "Adjuntar imagen" (H4)
    const webpFile = new File(["webp"], "figura-a.webp", { type: "image/webp" });
    Object.defineProperty(webpFile, "size", { value: 6 * 1024 * 1024 });
    fireEvent.change(fileInput, { target: { files: [webpFile] } });
    expect(registerPendingFile).toHaveBeenCalledTimes(1);
    expect(within(firstRow).queryByText(/Imagen 1/i)).not.toBeInTheDocument();
    expect(within(firstRow).getByLabelText("Texto alternativo (alt)")).toBeInTheDocument();
    expect(within(firstRow).getByRole("button", { name: "Reemplazar imagen" })).toBeInTheDocument();
    expect(within(firstRow).getByRole("button", { name: "Eliminar imagen" })).toBeInTheDocument();
    expect(within(firstRow).getByRole("button", { name: "Adjuntar imagen" })).toBeInTheDocument();

    // Editar texto alternativo compacto
    fireEvent.change(within(firstRow).getByLabelText("Texto alternativo (alt)"), {
      target: { value: "Triángulo azul" },
    });
    expect(dispatched).toContainEqual({
      type: "UPDATE_OPTION_IMAGE",
      subtestDraftId: "sub-20",
      itemDraftId: "item-30",
      optionDraftId: "opt-40",
      imageDraftId: "img-300",
      patch: { altText: "Triángulo azul" },
    });

    // H3: Reemplazar imagen por JPEG válido usa UPDATE_OPTION_IMAGE conservando draftId, orden y alt
    fireEvent.click(within(firstRow).getByRole("button", { name: "Reemplazar imagen" }));
    const jpgFile = new File(["jpg"], "figura-a2.jpg", { type: "image/jpeg" });
    fireEvent.change(within(firstRow).getByLabelText("Seleccionar archivo de imagen"), {
      target: { files: [jpgFile] },
    });
    expect(removePendingFile).toHaveBeenCalledWith("opt-pending-1");
    expect(registerPendingFile).toHaveBeenCalledWith(jpgFile);
    expect(dispatched).toContainEqual({
      type: "UPDATE_OPTION_IMAGE",
      subtestDraftId: "sub-20",
      itemDraftId: "item-30",
      optionDraftId: "opt-40",
      imageDraftId: "img-300",
      patch: {
        resourceId: null,
        pendingFileId: "opt-pending-2",
        previewUrl: "blob:local-opt-pending-2",
        fileName: "figura-a2.jpg",
      },
    });
    expect(dispatched.some((a) => a.type === "DELETE_OPTION_IMAGE")).toBe(false);
    expect(within(firstRow).getByLabelText("Texto alternativo (alt)")).toHaveValue("Triángulo azul");

    // H4: Con una imagen sigue visible "Adjuntar imagen" y se puede añadir una segunda
    fireEvent.click(within(firstRow).getByRole("button", { name: "Adjuntar imagen" }));
    const pngFile2 = new File(["png2"], "figura-a-segunda.png", { type: "image/png" });
    fireEvent.change(within(firstRow).getByLabelText("Seleccionar archivo de imagen"), {
      target: { files: [pngFile2] },
    });
    expect(firstRow.querySelectorAll('[data-slot="image-field-item"]')).toHaveLength(2);
    expect(within(firstRow).getByRole("button", { name: "Adjuntar imagen" })).toBeInTheDocument();

    // Eliminar ambas imágenes vuelve al estado sin miniaturas con el botón Adjuntar imagen
    const deleteButtons = within(firstRow).getAllByRole("button", { name: "Eliminar imagen" });
    fireEvent.click(deleteButtons[0]!);
    expect(removePendingFile).toHaveBeenCalledWith("opt-pending-2");
    fireEvent.click(within(firstRow).getByRole("button", { name: "Eliminar imagen" }));
    expect(removePendingFile).toHaveBeenCalledWith("opt-pending-3");
    expect(firstRow.querySelectorAll('[data-slot="image-field-item"]')).toHaveLength(0);
    expect(within(firstRow).getByRole("button", { name: "Adjuntar imagen" })).toBeInTheDocument();
  });

  it("H3: reemplazar una imagen persistida conserva id, draftId, orden y altText activando replaceByOrder", () => {
    const initialDoc = createCleanDocument();
    initialDoc.subtests[0]!.items[0]!.options[0]!.images = [
      {
        id: 55,
        draftId: "img-55",
        sourceId: null,
        resourceId: 901,
        pendingFileId: null,
        previewUrl: "/items/images/resources/901",
        status: "EXISTING",
        order: 2,
        altText: "Estímulo guardado",
        role: null,
        fileName: "guardada.png",
      },
    ];
    const reducer = createDocumentReducer(makeDeterministicDraftIdFactory(400));
    const dispatched: DocumentAction[] = [];
    let latestDoc = initialDoc;
    const registerPendingFile = vi.fn((file: File) => ({
      pendingFileId: "opt-replace-1",
      previewUrl: "blob:opt-replace-1",
      fileName: file.name,
    }));
    const removePendingFile = vi.fn();

    function Harness() {
      const [doc, setDoc] = useState(initialDoc);
      const subtest = doc.subtests[0]!;
      const item = subtest.items[0]!;
      return (
        <OptionList
          subtestDraftId={subtest.draftId}
          subtestDefaultRuleId={subtest.defaultRuleId}
          item={item}
          readOnly={false}
          canEdit={true}
          canConfigureScoring={true}
          onDispatch={(action) => {
            dispatched.push(action);
            setDoc((prev) => {
              const next = reducer(prev, action);
              latestDoc = next;
              return next;
            });
          }}
          onRegisterPendingFile={registerPendingFile}
          onRemovePendingFile={removePendingFile}
        />
      );
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>,
    );

    const firstRow = document.querySelectorAll('[data-slot="option-row"]')[0] as HTMLElement;
    fireEvent.click(within(firstRow).getByRole("button", { name: "Reemplazar imagen" }));
    const replacement = new File(["new"], "reemplazo.png", { type: "image/png" });
    fireEvent.change(within(firstRow).getByLabelText("Seleccionar archivo de imagen"), {
      target: { files: [replacement] },
    });

    expect(dispatched).toEqual([
      {
        type: "UPDATE_OPTION_IMAGE",
        subtestDraftId: "sub-20",
        itemDraftId: "item-30",
        optionDraftId: "opt-40",
        imageDraftId: "img-55",
        patch: {
          resourceId: null,
          pendingFileId: "opt-replace-1",
          previewUrl: "blob:opt-replace-1",
          fileName: "reemplazo.png",
        },
      },
    ]);
    expect(removePendingFile).not.toHaveBeenCalled();

    const updatedImg = latestDoc.subtests[0]!.items[0]!.options[0]!.images[0]!;
    expect(updatedImg).toMatchObject({
      id: 55,
      draftId: "img-55",
      order: 2,
      altText: "Estímulo guardado",
      resourceId: null,
      pendingFileId: "opt-replace-1",
      status: "UPDATED",
    });

    const pendingUploads = collectPendingImageUploads(latestDoc);
    expect(pendingUploads).toHaveLength(1);
    expect(pendingUploads[0]).toMatchObject({
      ownerKind: "option",
      imageDraftId: "img-55",
      replaceByOrder: true,
      order: 2,
      altText: "Estímulo guardado",
    });
  });

  it("H4: ImageField inline respeta maxImages ocultando Adjuntar imagen al alcanzar el límite", () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const baseImage = {
      id: null,
      draftId: "img-1",
      sourceId: null,
      resourceId: null,
      pendingFileId: "pf-1",
      previewUrl: "blob:1",
      status: "CREATED" as const,
      order: 1,
      altText: "Primera",
      role: null,
      fileName: "uno.png",
    };

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <ImageField
          kind="option"
          variant="inline"
          hideAltText
          maxImages={2}
          images={[baseImage]}
          readOnly={false}
          canEdit={true}
          onAttachFile={vi.fn()}
          onReplaceFile={vi.fn()}
          onUpdateImage={vi.fn()}
          onDeleteImage={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByRole("button", { name: "Adjuntar imagen" })).toBeInTheDocument();

    rerender(
      <QueryClientProvider client={queryClient}>
        <ImageField
          kind="option"
          variant="inline"
          hideAltText
          maxImages={2}
          images={[
            baseImage,
            { ...baseImage, draftId: "img-2", pendingFileId: "pf-2", order: 2, altText: "Segunda" },
          ]}
          readOnly={false}
          canEdit={true}
          onAttachFile={vi.fn()}
          onReplaceFile={vi.fn()}
          onUpdateImage={vi.fn()}
          onDeleteImage={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(document.querySelectorAll('[data-slot="image-field-item"]')).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Adjuntar imagen" })).not.toBeInTheDocument();
  });
});

