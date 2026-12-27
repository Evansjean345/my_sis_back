/**
 * =========================================================================
 *  RÔLES PERSONNALISÉS — règles pures
 * =========================================================================
 *
 * Un rôle personnalisé appartient à UNE organisation (`organization_id` non
 * nul, `is_system = false`) et n'accorde que des permissions du catalogue
 * (`permission_catalog`). Les rôles système restent en lecture seule.
 */

/** Longueurs admises pour le nom affiché. */
export const ROLE_NAME_MIN = 2
export const ROLE_NAME_MAX = 60

/**
 * Code technique dérivé du nom (`ck_roles_code` : `^[a-z0-9_]{2,40}$`).
 * « Opérateur de supervision » → `operateur_de_supervision`.
 */
export function roleCodeFromName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36)
    .replace(/_+$/g, '')
  return base.length >= 2 ? base : `role_${base}`.slice(0, 36)
}

/** Variante numérotée d'un code déjà pris : `operateur`, `operateur_2`, `operateur_3`… */
export function roleCodeVariant(base: string, attempt: number): string {
  return attempt <= 1 ? base : `${base.slice(0, 36)}_${attempt}`
}

/** Un rôle système (ou global) n'est jamais modifiable depuis l'API. */
export function isEditableRole(role: { isSystem: boolean; organizationId: string | null }) {
  return !role.isSystem && role.organizationId !== null
}
