import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authKeys } from "../api/authService";
import { routeTree } from "../routeTree.gen";
import { PERMISSIONS } from "../store/permissions";
import { useStaffAuth } from "../store/staffAuth";
import { server } from "../test/msw/server";

vi.mock("./components/ui/sonner", () => ({ Toaster: () => null }));

const SIDEBAR_STORAGE_KEY = "bfa.sidebarCollapsed";

async function renderAppShell(
  initialPath = "/app/dashboard",
  permissions: readonly string[] = [PERMISSIONS.TEST_CREAR, PERMISSIONS.SESION_CREAR],
) {
  server.use(
    http.get(/\/(sesiones|reports)(\?|$)/, () => HttpResponse.json({ success: true, data: [] })),
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = {
    id: "staff-1",
    username: "Ana García",
    roles: ["ROLE_ADMINISTRADOR"],
    permissions: [...permissions],
  };

  useStaffAuth.getState().setSession({ token: "staff-token", expiresAt: null, user });
  queryClient.setQueryData(authKeys.me(useStaffAuth.getState().sessionId), user);

  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialPath] }),
    context: { queryClient },
  });

  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  await screen.findByRole("navigation", { name: "Navegación principal" });
  return { ...view, queryClient, router };
}

describe("AppLayout", () => {
  afterEach(() => {
    window.localStorage.removeItem(SIDEBAR_STORAGE_KEY);
    document.documentElement.style.overflow = "";
    document.body.style.overflow = "";
    useStaffAuth.getState().clear();
    vi.restoreAllMocks();
  });

  it("elimina la cabecera dinámica de sección y aplica contención de scroll en el shell", async () => {
    document.documentElement.style.overflow = "auto";
    document.body.style.overflow = "scroll";

    const { container, unmount, queryClient } = await renderAppShell("/app/dashboard");
    await screen.findByText("Bienvenido, Ana García");

    // No existe la cabecera dinámica eliminada ("Resumen general de su actividad")
    expect(screen.queryByText("Resumen general de su actividad")).not.toBeInTheDocument();
    expect(screen.queryByText("Tests, versiones, subtests, ítems y claves")).not.toBeInTheDocument();

    const main = container.querySelector("main");
    expect(main).not.toBeNull();
    expect(main).toHaveClass("relative", "overflow-y-auto", "overflow-x-hidden", "min-h-0", "min-w-0");

    const mainColumn = main?.parentElement;
    expect(mainColumn).toHaveClass("relative", "overflow-clip", "min-h-0", "min-w-0");

    const shellRoot = mainColumn?.parentElement;
    expect(shellRoot).toHaveClass("relative", "h-dvh", "w-full", "overflow-clip", "min-h-0", "min-w-0");
    expect(shellRoot).not.toHaveClass("h-screen", "w-screen", "overflow-hidden");

    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.body.style.overflow).toBe("hidden");

    unmount();
    expect(document.documentElement.style.overflow).toBe("auto");
    expect(document.body.style.overflow).toBe("scroll");
    queryClient.clear();
  });

  it("permite contraer y expandir el menú lateral persistiendo en localStorage", async () => {
    const { container, unmount, queryClient } = await renderAppShell("/app/dashboard");

    const aside = container.querySelector("aside");
    const header = container.querySelector("header");
    expect(aside).not.toBeNull();
    expect(aside).toHaveAttribute("id", "app-sidebar");
    expect(aside).toHaveClass("w-68", "transition-[width]");
    expect(header).not.toBeNull();

    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    expect(within(nav).getByText("General")).toBeInTheDocument();
    expect(within(nav).getByText("Instrumentos")).toBeInTheDocument();
    expect(within(aside!).getByText("Ana García")).toBeInTheDocument();

    const toggleBtn = within(aside!).getByRole("button", { name: "Contraer menú" });
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    expect(toggleBtn).toHaveAttribute("aria-controls", "app-sidebar");
    expect(toggleBtn.closest("#app-sidebar")).toBe(aside);
    expect(within(header!).queryByRole("button", { name: /Contraer menú|Expandir menú/i })).not.toBeInTheDocument();

    fireEvent.click(toggleBtn);

    expect(aside).toHaveClass("w-16");
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("true");

    const expandBtn = within(aside!).getByRole("button", { name: "Expandir menú" });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
    expect(expandBtn).toHaveAttribute("aria-controls", "app-sidebar");
    expect(expandBtn.closest("#app-sidebar")).toBe(aside);
    expect(within(header!).queryByRole("button", { name: /Contraer menú|Expandir menú/i })).not.toBeInTheDocument();

    // Encabezados de grupo y datos textuales del perfil se ocultan; iconos mantienen label accesible por grupo
    expect(within(nav).queryByText("General")).not.toBeInTheDocument();
    expect(within(nav).queryByText("Instrumentos")).not.toBeInTheDocument();
    expect(within(aside!).queryByText("Ana García")).not.toBeInTheDocument();
    expect(within(aside!).getByRole("button", { name: "Cerrar sesión" })).toBeInTheDocument();

    const instrumentsLink = within(nav).getByRole("link", { name: "Instrumentos" });
    expect(instrumentsLink).toHaveAttribute("title", "Instrumentos");
    expect(instrumentsLink).toHaveAttribute("aria-label", "Instrumentos");

    // Al volver a expandir
    fireEvent.click(expandBtn);
    expect(aside).toHaveClass("w-68");
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("false");
    expect(within(nav).getByText("General")).toBeInTheDocument();
    expect(within(aside!).getByText("Ana García")).toBeInTheDocument();

    unmount();
    queryClient.clear();
  });

  it("en modo contraído agrupa por sección, usa Link directo si hay un ítem y DropdownMenu si hay varios", async () => {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, "true");
    const { unmount, queryClient, router } = await renderAppShell("/app/dashboard", Object.values(PERMISSIONS));

    const nav = screen.getByRole("navigation", { name: "Navegación principal" });

    // Un único control por grupo visible (2 grupos con 1 ítem + 4 grupos con varios ítems)
    const links = within(nav).getAllByRole("link");
    const buttons = within(nav).getAllByRole("button");
    expect(links).toHaveLength(2);
    expect(buttons).toHaveLength(4);

    // Grupos de un único ítem son Link directo sin menú
    expect(within(nav).getByRole("link", { name: "General" })).toHaveAttribute("href", "/app/dashboard");
    expect(within(nav).getByRole("link", { name: "Instrumentos" })).toHaveAttribute("href", "/app/instrumentos");
    expect(within(nav).queryByRole("link", { name: "Carreras" })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Resultados individuales" })).not.toBeInTheDocument();

    // Abrir grupo con varios ítems (Resultados)
    const resultsTrigger = within(nav).getByRole("button", { name: "Resultados" });
    expect(resultsTrigger).toHaveAttribute("title", "Resultados");
    fireEvent.pointerDown(resultsTrigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(resultsTrigger);

    const menu = await waitFor(() => screen.getByRole("menu"));
    expect(within(menu).getByText("Resultados")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Calificar intentos" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Revisión manual" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Resultados individuales" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Resultados agregados" })).toBeInTheDocument();
    const reportsItem = within(menu).getByRole("menuitem", { name: "Centro de reportes" });
    expect(reportsItem).toBeInTheDocument();

    // Elegir un ítem navega y cierra el menú
    fireEvent.click(reportsItem);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/app/reportes");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    unmount();
    queryClient.clear();
  });

  it("marca como activo solo el grupo de la ruta actual sin colisiones de prefijo", async () => {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, "true");
    const { unmount, queryClient } = await renderAppShell("/app/dashboard-resultados", Object.values(PERMISSIONS));

    const nav = screen.getByRole("navigation", { name: "Navegación principal" });

    const resultsTrigger = within(nav).getByRole("button", { name: "Resultados" });
    expect(resultsTrigger).toHaveAttribute("aria-current", "true");
    expect(resultsTrigger).toHaveClass("bg-sidebar-accent", "text-sidebar-accent-foreground");

    const generalLink = within(nav).getByRole("link", { name: "General" });
    expect(generalLink).not.toHaveAttribute("aria-current", "page");
    expect(generalLink).not.toHaveClass("bg-sidebar-accent");

    // Dentro del menú desplegable de Resultados, solo "Resultados agregados" está activo (no "/app/resultados")
    fireEvent.pointerDown(resultsTrigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(resultsTrigger);

    const menu = await waitFor(() => screen.getByRole("menu"));
    expect(within(menu).getByRole("menuitem", { name: "Resultados agregados" })).toHaveClass("bg-sidebar-accent");
    expect(within(menu).getByRole("menuitem", { name: "Resultados individuales" })).not.toHaveClass("bg-sidebar-accent");

    unmount();
    queryClient.clear();
  });

  it("restaura el estado colapsado desde localStorage al montar", async () => {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, "true");
    const { container, unmount, queryClient } = await renderAppShell("/app/dashboard");

    const aside = container.querySelector("aside");
    expect(aside).toHaveClass("w-16");
    expect(within(aside!).getByRole("button", { name: "Expandir menú" })).toHaveAttribute("aria-expanded", "false");

    unmount();
    queryClient.clear();
  });

  it("usa estado expandido por defecto si localStorage lanza error al leer o escribir", async () => {
    const origGetItem = Storage.prototype.getItem;
    const origSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key: string) {
      if (key === SIDEBAR_STORAGE_KEY) throw new Error("Storage blocked");
      return origGetItem.call(this, key);
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === SIDEBAR_STORAGE_KEY) throw new Error("Storage quota exceeded");
      return origSetItem.call(this, key, value);
    });

    const { container, unmount, queryClient } = await renderAppShell("/app/dashboard");

    const aside = container.querySelector("aside");
    expect(aside).toHaveClass("w-68");
    const toggleBtn = screen.getByRole("button", { name: "Contraer menú" });
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");

    // No debe lanzar excepción al guardar preferencia
    fireEvent.click(toggleBtn);
    expect(aside).toHaveClass("w-16");

    unmount();
    queryClient.clear();
  });
});
