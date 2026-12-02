import type { CatalogType } from "../../api/schemas/academic";

/**
 * Permisos reales del backend por catálogo (`CatalogPermissionEvaluator` + `SecurityPermissions`):
 * `{RECURSO}_{LEER|CREAR|MODIFICAR|ELIMINAR}`. /auth/me los devuelve sin el prefijo `PERM_`.
 */
export interface CatalogPermissionSet {
  read: string;
  create: string;
  update: string;
  delete: string;
}

export const CATALOG_PERMISSIONS: Record<CatalogType, CatalogPermissionSet> = {
  sexos: {
    read: "CATALOGO_SEXO_LEER",
    create: "CATALOGO_SEXO_CREAR",
    update: "CATALOGO_SEXO_MODIFICAR",
    delete: "CATALOGO_SEXO_ELIMINAR",
  },
  carreras: {
    read: "CARRERA_LEER",
    create: "CARRERA_CREAR",
    update: "CARRERA_MODIFICAR",
    delete: "CARRERA_ELIMINAR",
  },
  cohortes: {
    read: "COHORTE_LEER",
    create: "COHORTE_CREAR",
    update: "COHORTE_MODIFICAR",
    delete: "COHORTE_ELIMINAR",
  },
  "grupos-academicos": {
    read: "GRUPO_ACADEMICO_LEER",
    create: "GRUPO_ACADEMICO_CREAR",
    update: "GRUPO_ACADEMICO_MODIFICAR",
    delete: "GRUPO_ACADEMICO_ELIMINAR",
  },
};

/** Nombre legible (plural) de cada catálogo para mensajes. */
export const CATALOG_LABELS: Record<CatalogType, string> = {
  sexos: "sexos",
  carreras: "carreras",
  cohortes: "cohortes",
  "grupos-academicos": "grupos académicos",
};
