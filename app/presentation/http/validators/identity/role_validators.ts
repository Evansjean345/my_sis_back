import vine from '@vinejs/vine'
import { ROLE_NAME_MAX, ROLE_NAME_MIN } from '#domain/identity/custom_role_policy'

/**
 * Rôles personnalisés. Le contenu des permissions (catalogue fermé,
 * non-escalade) est contrôlé par le cas d'usage : ici, seule la forme.
 */
const champs = {
  name: vine.string().trim().minLength(ROLE_NAME_MIN).maxLength(ROLE_NAME_MAX),
  description: vine.string().trim().maxLength(500).nullable().optional(),
  permissions: vine.array(vine.string().trim().maxLength(40)).maxLength(64),
}

/** POST /roles (organisation de l'acteur). */
export const createRoleValidator = vine.compile(vine.object(champs))

/** POST /admin/roles : l'organisation cible est désignée. */
export const createAdminRoleValidator = vine.compile(
  vine.object({ ...champs, organizationId: vine.string().uuid() })
)

/** PATCH /roles/:id et /admin/roles/:id : tous les champs facultatifs. */
export const updateRoleValidator = vine.compile(
  vine.object({
    name: champs.name.clone().optional(),
    description: vine.string().trim().maxLength(500).nullable().optional(),
    permissions: vine.array(vine.string().trim().maxLength(40)).maxLength(64).optional(),
  })
)

/** GET /admin/roles ?organizationId= */
export const listAdminRolesValidator = vine.compile(
  vine.object({ organizationId: vine.string().uuid().optional() })
)
