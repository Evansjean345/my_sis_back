import { Err, Ok, type Result } from '#domain/kernel'
import type { TransactionScope } from '#application/ports'
import type { RoleCatalog } from '#application/identity/ports'
import {
  canDistributorProvision,
  isRoleAllowedForKind,
  isRoleInScope,
  missingPermissions,
  type AssignableRole,
} from '#domain/identity/role_policy'
import type { OrganizationKind } from '#domain/identity/code_legacy/roles'
import {
  InvalidRoleError,
  RoleEscalationError,
  RoleNotAllowedForKindError,
} from '#domain/identity/errors'

/**
 * Contrôle d'attribution d'un rôle — point UNIQUE de décision.
 *
 * Utilisé à la création d'un compte (cas d'usage) ET au changement de rôle
 * (`PATCH /users/:id`). Deux chemins, une seule règle : c'est ce qui empêche
 * qu'une route oubliée devienne la porte d'escalade.
 */
//Logique métier gérant l'assignation des rôles utilisé à la création d'un user et à la modification
export class RoleAssignment {
  constructor(private readonly roles: RoleCatalog) {}

  async check(input: {
    roleId: string
    targetOrganizationId: string
    actorPermissions: readonly string[]
    /**
     * Type de l'organisation cible : borne les rôles système utilisables
     * (migration 040) et réserve le joker `*` à la plateforme. OBLIGATOIRE :
     * l'omettre désactivait silencieusement ce contrôle.
     */
    targetOrganizationKind: OrganizationKind
    /**
     * Attribution faite par le DISTRIBUTEUR de l'organisation cible : la
     * non-escalade est remplacée par la liste fermée `canDistributorProvision`.
     */
    byDistributor?: boolean
    tx?: TransactionScope
  }): Promise<
    Result<AssignableRole, InvalidRoleError | RoleEscalationError | RoleNotAllowedForKindError>
  > {
    const role = await this.roles.findById(input.roleId, input.tx)

    // Rôle inexistant et rôle d'un autre client : MÊME réponse. Distinguer
    // les deux révélerait l'existence des rôles des autres organisations.
    if (!role || !isRoleInScope(role, input.targetOrganizationId)) {
      return Err(new InvalidRoleError(input.roleId))
    }

    if (input.byDistributor) {
      if (!canDistributorProvision(role)) {
        return Err(new RoleEscalationError(role.code, [...role.permissions]))
      }
    } else {
      const missing = missingPermissions(input.actorPermissions, role)
      if (missing.length > 0) return Err(new RoleEscalationError(role.code, missing))
    }

    // Rôle système hors de son type d'organisation (migration 040), ou rôle
    // portant le joker `*` hors de l'organisation plateforme.
    if (!isRoleAllowedForKind(role, input.targetOrganizationKind)) {
      return Err(new RoleNotAllowedForKindError(role.code, input.targetOrganizationKind))
    }

    return Ok(role)
  }
}
