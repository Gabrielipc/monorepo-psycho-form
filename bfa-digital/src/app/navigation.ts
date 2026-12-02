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
  description: string;
  icon: LucideIcon;
  /** Visible si el usuario tiene AL MENOS UNO. Vacío = cualquier usuario autenticado. */
  permissions: readonly string[];
}

export interface NavGroup {
  group: string;
  slug: string;
  description: string;
  icon: LucideIcon;
  items: NavItem[];
  /** Sin hub de cards: el sidebar y `/app/secciones/<slug>` llevan directo a su primer módulo visible (p. ej. General → Inicio). */
  direct?: boolean;
}

export const NAV_GROUPS: NavGroup[] = [
  {
    group: "General",
    slug: "general",
    description: "Página de inicio y resumen operativo.",
    icon: LayoutDashboard,
    direct: true,
    items: [
      { to: "/app/dashboard", label: "Inicio", description: "Resumen operativo y accesos habilitados para tu rol.", icon: LayoutDashboard, permissions: ROUTE_PERMISSIONS["/app/dashboard"] },
    ],
  },
  {
    group: "Catálogos",
    slug: "catalogos",
    description: "Catálogos académicos usados en el registro de participantes.",
    icon: BookOpen,
    items: [
      { to: "/app/carreras", label: "Carreras", description: "Catálogo académico de carreras.", icon: BookOpen, permissions: ROUTE_PERMISSIONS["/app/carreras"] },
      { to: "/app/grupos", label: "Grupos Académicos", description: "Catálogo de grupos por carrera.", icon: Layers, permissions: ROUTE_PERMISSIONS["/app/grupos"] },
      { to: "/app/cohortes", label: "Cohortes", description: "Catálogo de cohortes por período.", icon: Calendar, permissions: ROUTE_PERMISSIONS["/app/cohortes"] },
      { to: "/app/sexos", label: "Sexos", description: "Catálogo de sexos para el registro de participantes.", icon: Users, permissions: ROUTE_PERMISSIONS["/app/sexos"] },
    ],
  },
  {
    group: "Aplicación",
    slug: "aplicacion",
    description: "Programación de sesiones y gestión de participantes.",
    icon: Activity,
    items: [
      { to: "/app/sesiones", label: "Monitor de sesiones", description: "Programación, apertura y seguimiento en tiempo real.", icon: Activity, permissions: ROUTE_PERMISSIONS["/app/sesiones"] },
      { to: "/app/participantes", label: "Participantes", description: "Registro y gestión de evaluados.", icon: Users, permissions: ROUTE_PERMISSIONS["/app/participantes"] },
    ],
  },
  {
    group: "Instrumentos",
    slug: "instrumentos",
    description: "Configuración de tests, versiones, ítems y baremos.",
    icon: Settings2,
    items: [
      { to: "/app/instrumentos", label: "Configuración de pruebas", description: "Tests, versiones, ítems, claves y baremos.", icon: Settings2, permissions: ROUTE_PERMISSIONS["/app/instrumentos"] },
    ],
  },
  {
    group: "Resultados",
    slug: "resultados",
    description: "Calificación, revisión y consulta de resultados y reportes.",
    icon: FileBarChart,
    items: [
      { to: "/app/calificaciones", label: "Calificar intentos", description: "Ejecución de calificación de intentos pendientes.", icon: ClipboardCheck, permissions: ROUTE_PERMISSIONS["/app/calificaciones"] },
      { to: "/app/revision-manual", label: "Revisión manual", description: "Bandeja de respuestas que requieren revisión manual.", icon: ClipboardList, permissions: ROUTE_PERMISSIONS["/app/revision-manual"] },
      { to: "/app/resultados", label: "Resultados individuales", description: "Consulta detallada de resultados por participante.", icon: FileBarChart, permissions: ROUTE_PERMISSIONS["/app/resultados"] },
      { to: "/app/dashboard-resultados", label: "Resultados agregados", description: "Estadísticas y promedios por dimensión.", icon: LayoutDashboard, permissions: ROUTE_PERMISSIONS["/app/dashboard-resultados"] },
      { to: "/app/reportes", label: "Centro de reportes", description: "Historial y registro de reportes individuales y agregados.", icon: FileBarChart, permissions: ROUTE_PERMISSIONS["/app/reportes"] },
    ],
  },
  {
    group: "Administración",
    slug: "administracion",
    description: "Usuarios, permisos, auditoría y respaldos.",
    icon: ShieldCheck,
    items: [
      { to: "/app/auditoria", label: "Auditoría", description: "Bitácora de eventos y operaciones sensibles.", icon: ShieldCheck, permissions: ROUTE_PERMISSIONS["/app/auditoria"] },
      { to: "/app/usuarios", label: "Usuarios", description: "Cuentas de staff, estados y roles asignados.", icon: UserCog, permissions: ROUTE_PERMISSIONS["/app/usuarios"] },
      { to: "/app/roles", label: "Roles y permisos", description: "Matriz de privilegios por rol.", icon: UserCog, permissions: ROUTE_PERMISSIONS["/app/roles"] },
      { to: "/app/respaldos", label: "Respaldos", description: "Generación, descarga y solicitudes de restauración.", icon: Database, permissions: ROUTE_PERMISSIONS["/app/respaldos"] },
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

/** Indica si `pathname` es exactamente `to` (ignorando barras finales). */
export function isNavPathExact(pathname: string, to: string): boolean {
  const clean = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p);
  return clean(pathname) === clean(to);
}

/**
 * Entradas del grupo visibles para el usuario: con permisos vacíos, cualquier autenticado; si no, AL MENOS UNO.
 * Cada entrada usa los permisos de su ruta (`ROUTE_PERMISSIONS`), así menú y guardia nunca divergen.
 */
export const visibleNavItems = (
  items: readonly NavItem[],
  hasAnyPermission: (permissions: readonly string[]) => boolean,
): NavItem[] => items.filter((i) => i.permissions.length === 0 || hasAnyPermission(i.permissions));

export const sectionPath = (slug: string): string => `/app/secciones/${slug}`;

export const findNavGroupBySlug = (slug: string): NavGroup | undefined =>
  NAV_GROUPS.find((g) => g.slug === slug);

/** Activo si la ruta es el hub de la sección o cualquiera de sus módulos. */
export const isNavGroupActive = (pathname: string, group: NavGroup): boolean =>
  isNavPathActive(pathname, sectionPath(group.slug)) ||
  group.items.some((item) => isNavPathActive(pathname, item.to));

/**
 * Destino del sidebar: el hub de la sección (aunque tenga una sola card), salvo en grupos `direct`,
 * que van a su primer módulo visible. `items` ya filtrados por permisos.
 */
export const navGroupTarget = (items: readonly NavItem[], group: NavGroup): string =>
  group.direct && items[0] ? items[0].to : sectionPath(group.slug);

export interface SectionBreadcrumbItem {
  label: string;
  to?: string;
}

/**
 * Construye los breadcrumbs estándar para un módulo (o subpágina) dentro de una sección:
 * `Inicio > <Sección> > ...trail`.
 */
export function sectionBreadcrumbs(
  slug: string,
  ...trail: (string | SectionBreadcrumbItem)[]
): SectionBreadcrumbItem[] {
  const group = findNavGroupBySlug(slug);
  const base: SectionBreadcrumbItem[] = [{ label: "Inicio", to: "/app/dashboard" }];
  if (group && !group.direct) {
    base.push({ label: group.group, to: sectionPath(group.slug) });
  }
  return [
    ...base,
    ...trail.map((entry) => (typeof entry === "string" ? { label: entry } : entry)),
  ];
}
