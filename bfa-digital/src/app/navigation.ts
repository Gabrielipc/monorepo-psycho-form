import type { LucideIcon } from "lucide-react";
import {
  LayoutDashboard, Users, Activity, FileBarChart,
  Settings2, ShieldCheck, UserCog, Database,
  BookOpen, Layers, Calendar, ClipboardCheck, ClipboardList,
} from "lucide-react";
import { ROUTE_PERMISSIONS } from "../store/routePermissions";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Visible si el usuario tiene AL MENOS UNO. Vacío = cualquier usuario autenticado. */
  permissions: readonly string[];
}

export interface NavGroup {
  group: string;
  icon: LucideIcon;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    group: "General",
    icon: LayoutDashboard,
    items: [
      { to: "/app/dashboard", label: "Inicio", icon: LayoutDashboard, permissions: ROUTE_PERMISSIONS["/app/dashboard"] },
    ],
  },
  {
    group: "Catálogos",
    icon: BookOpen,
    items: [
      { to: "/app/carreras", label: "Carreras", icon: BookOpen, permissions: ROUTE_PERMISSIONS["/app/carreras"] },
      { to: "/app/grupos", label: "Grupos Académicos", icon: Layers, permissions: ROUTE_PERMISSIONS["/app/grupos"] },
      { to: "/app/cohortes", label: "Cohortes", icon: Calendar, permissions: ROUTE_PERMISSIONS["/app/cohortes"] },
      { to: "/app/sexos", label: "Sexos", icon: Users, permissions: ROUTE_PERMISSIONS["/app/sexos"] },
    ],
  },
  {
    group: "Aplicación",
    icon: Activity,
    items: [
      { to: "/app/sesiones", label: "Monitor de sesiones", icon: Activity, permissions: ROUTE_PERMISSIONS["/app/sesiones"] },
      { to: "/app/participantes", label: "Participantes", icon: Users, permissions: ROUTE_PERMISSIONS["/app/participantes"] },
    ],
  },
  {
    group: "Instrumentos",
    icon: Settings2,
    items: [
      { to: "/app/instrumentos", label: "Configuración de pruebas", icon: Settings2, permissions: ROUTE_PERMISSIONS["/app/instrumentos"] },
    ],
  },
  {
    group: "Resultados",
    icon: FileBarChart,
    items: [
      { to: "/app/calificaciones", label: "Calificar intentos", icon: ClipboardCheck, permissions: ROUTE_PERMISSIONS["/app/calificaciones"] },
      { to: "/app/revision-manual", label: "Revisión manual", icon: ClipboardList, permissions: ROUTE_PERMISSIONS["/app/revision-manual"] },
      { to: "/app/resultados", label: "Resultados individuales", icon: FileBarChart, permissions: ROUTE_PERMISSIONS["/app/resultados"] },
      { to: "/app/dashboard-resultados", label: "Resultados agregados", icon: LayoutDashboard, permissions: ROUTE_PERMISSIONS["/app/dashboard-resultados"] },
      { to: "/app/reportes", label: "Centro de reportes", icon: FileBarChart, permissions: ROUTE_PERMISSIONS["/app/reportes"] },
    ],
  },
  {
    group: "Administración",
    icon: ShieldCheck,
    items: [
      { to: "/app/auditoria", label: "Auditoría", icon: ShieldCheck, permissions: ROUTE_PERMISSIONS["/app/auditoria"] },
      { to: "/app/usuarios", label: "Usuarios", icon: UserCog, permissions: ROUTE_PERMISSIONS["/app/usuarios"] },
      { to: "/app/roles", label: "Roles y permisos", icon: UserCog, permissions: ROUTE_PERMISSIONS["/app/roles"] },
      { to: "/app/respaldos", label: "Respaldos", icon: Database, permissions: ROUTE_PERMISSIONS["/app/respaldos"] },
    ],
  },
];

/**
 * Indica si `pathname` coincide con `to` por segmento exacto o prefijo seguido de `/`.
 * Evita falsos positivos entre rutas con prefijo compartido (p. ej. `/app/resultados` y `/app/dashboard-resultados`).
 */
export function isNavPathActive(pathname: string, to: string): boolean {
  const cleanPath = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const cleanTo = to.length > 1 ? to.replace(/\/+$/, "") : to;
  return cleanPath === cleanTo || cleanPath.startsWith(`${cleanTo}/`);
}

/**
 * Entradas del grupo visibles para el usuario: con permisos vacíos, cualquier autenticado; si no, AL MENOS UNO.
 * Cada entrada usa los permisos de su ruta (`ROUTE_PERMISSIONS`), así menú y guardia nunca divergen.
 */
export const visibleNavItems = (
  items: readonly NavItem[],
  hasAnyPermission: (permissions: readonly string[]) => boolean,
): NavItem[] => items.filter((i) => i.permissions.length === 0 || hasAnyPermission(i.permissions));
