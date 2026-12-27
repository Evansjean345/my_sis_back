import db from '@adonisjs/lucid/services/db'
import type { PermissionReader } from '#application/ports'
import type { OrganizationKind } from '#domain/identity/code_legacy/roles'
import { effectivePermissions } from '#domain/identity/role_policy'

/**
 * Lecture des permissions portées par le rôle (`roles.permissions text[]`).
 *
 * Le RBAC est plat par conception : une seule lecture suffit, et le résultat
 * est mis en cache pour la durée de la requête par l'appelant.
 *
 * Les permissions renvoyées sont les permissions EFFECTIVES du compte
 * (`effectivePermissions`) : le joker `*` ne vaut que dans l'organisation
 * plateforme, et un rôle personnalisé de SISBM reçoit l'accès « plateforme »
 * borné à ses ressources.
 */

export class LucidPermissionReader implements PermissionReader {
  async readPermissions(roleId: string, organizationId: string): Promise<string[]> {
    const [role, organisation] = await Promise.all([
      db.from('roles').where('id', roleId).select('permissions', 'organization_id').first(),
      db.from('organizations').where('id', organizationId).select('kind').first(),
    ])
    if (!role) return []
    return effectivePermissions((role.permissions as string[]) ?? [], {
      organizationKind: (organisation?.kind as OrganizationKind | undefined) ?? null,
      roleIsCustom: role.organization_id !== null,
    })
  }
}
