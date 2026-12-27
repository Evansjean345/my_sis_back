import { Err, Ok, type Result } from '#domain/kernel'
import type {
  AuditLogger,
  ExecutionContext,
  IdGenerator,
  UnitOfWork,
  UseCase,
} from '#application/ports'
import type {
  CustomRoleRepository,
  OrganizationRepository,
  RoleRecord,
} from '#application/identity/ports'
import { normalizeCustomPermissions } from '#domain/identity/permission_catalog'
import { missingPermissions } from '#domain/identity/role_policy'
import {
  isEditableRole,
  roleCodeFromName,
  roleCodeVariant,
} from '#domain/identity/custom_role_policy'
import {
  EmptyRolePermissionsError,
  InvalidRolePermissionsError,
  InvalidRoleError,
  OrganizationNotFoundError,
  RoleEscalationError,
  RoleInUseError,
  RoleNameTakenError,
  SystemRoleReadOnlyError,
} from '#domain/identity/errors'
import type { DomainError } from '#domain/kernel'

/**
 * =========================================================================
 *  CAS D'USAGE — Rôles personnalisés (créer, modifier, supprimer)
 * =========================================================================
 *
 * Un rôle personnalisé appartient à une organisation et n'accorde que des
 * permissions CRUD du catalogue (véhicules, trackers, utilisateurs, zones,
 * politiques, alertes, incidents, rapports, commandes, journal d'audit).
 *
 * Trois garde-fous, communs aux trois cas d'usage :
 *   ① catalogue fermé — ni joker `*`, ni `subscription:*`, ni `distributor:*` ;
 *   ② non-escalade — l'acteur ne crée pas un rôle plus puissant que le sien
 *      (même règle `missingPermissions` qu'à l'attribution d'un rôle) ;
 *   ③ rôles système en lecture seule.
 *
 * Le périmètre (`scopeOrganizationId`) est fourni par la présentation :
 * l'organisation de l'acteur côté client, `null` (toutes) côté plateforme.
 * Un rôle hors périmètre répond « introuvable », comme un rôle inexistant.
 */

const MAX_CODE_ATTEMPTS = 50

export interface CustomRoleInput {
  name: string
  description?: string | null
  permissions: string[]
}

function normaliser(
  permissions: readonly string[]
): Result<string[], InvalidRolePermissionsError | EmptyRolePermissionsError> {
  const r = normalizeCustomPermissions(permissions)
  if (!r.ok) return Err(new InvalidRolePermissionsError(r.invalid))
  if (r.permissions.length === 0) return Err(new EmptyRolePermissionsError())
  return Ok(r.permissions)
}

function nonEscalade(
  actorPermissions: readonly string[],
  code: string,
  permissions: string[]
): RoleEscalationError | null {
  const missing = missingPermissions(actorPermissions, {
    id: '',
    code,
    organizationId: null,
    permissions,
  })
  return missing.length > 0 ? new RoleEscalationError(code, missing) : null
}

function enClair(role: RoleRecord) {
  return {
    name: role.name,
    description: role.description,
    permissions: role.permissions,
  }
}

// ---------------------------------------------------------------------------
// Créer
// ---------------------------------------------------------------------------

export interface CreateCustomRoleInput {
  context: ExecutionContext
  actorPermissions: readonly string[]
  organizationId: string
  role: CustomRoleInput
}

export class CreateCustomRole implements UseCase<CreateCustomRoleInput, RoleRecord> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly organizations: OrganizationRepository,
    private readonly roles: CustomRoleRepository,
    private readonly ids: IdGenerator,
    private readonly audit: AuditLogger
  ) {}

  async execute(input: CreateCustomRoleInput): Promise<Result<RoleRecord, DomainError>> {
    const organization = await this.organizations.findById(input.organizationId)
    if (!organization) return Err(new OrganizationNotFoundError(input.organizationId))

    const permissions = normaliser(input.role.permissions)
    if (!permissions.ok) return permissions

    const name = input.role.name.trim()
    const base = roleCodeFromName(name)
    const escalade = nonEscalade(input.actorPermissions, base, permissions.value)
    if (escalade) return Err(escalade)

    const created = await this.unitOfWork.run(async (tx) => {
      if (await this.roles.nameExists(organization.id, name, undefined, tx)) return null

      let code = base
      for (let i = 1; i <= MAX_CODE_ATTEMPTS; i++) {
        code = roleCodeVariant(base, i)
        if (!(await this.roles.codeExists(organization.id, code, tx))) break
      }

      return this.roles.insert(
        this.ids.generate(),
        {
          organizationId: organization.id,
          code,
          name,
          description: input.role.description?.trim() || null,
          permissions: permissions.value,
        },
        tx
      )
    })
    if (!created) return Err(new RoleNameTakenError(name))

    await this.audit.record({
      context: { ...input.context, organizationId: organization.id },
      action: 'identity.role.created',
      resourceType: 'role',
      resourceId: created.id,
      after: { code: created.code, ...enClair(created) },
      metadata: { actorOrganizationId: input.context.organizationId },
    })
    return Ok(created)
  }
}

// ---------------------------------------------------------------------------
// Modifier
// ---------------------------------------------------------------------------

export interface UpdateCustomRoleInput {
  context: ExecutionContext
  actorPermissions: readonly string[]
  /** Organisation de l'acteur (client) ou `null` (plateforme : toutes). */
  scopeOrganizationId: string | null
  roleId: string
  patch: Partial<CustomRoleInput>
}

export class UpdateCustomRole implements UseCase<UpdateCustomRoleInput, RoleRecord> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly roles: CustomRoleRepository,
    private readonly audit: AuditLogger
  ) {}

  async execute(input: UpdateCustomRoleInput): Promise<Result<RoleRecord, DomainError>> {
    const role = await trouver(this.roles, input.roleId, input.scopeOrganizationId)
    if (!role.ok) return role
    const avant = role.value

    const patch: { name?: string; description?: string | null; permissions?: string[] } = {}
    if (input.patch.name !== undefined) patch.name = input.patch.name.trim()
    if (input.patch.description !== undefined) {
      patch.description = input.patch.description?.trim() || null
    }
    if (input.patch.permissions !== undefined) {
      const permissions = normaliser(input.patch.permissions)
      if (!permissions.ok) return permissions
      const escalade = nonEscalade(input.actorPermissions, avant.code, permissions.value)
      if (escalade) return Err(escalade)
      patch.permissions = permissions.value
    }

    const updated = await this.unitOfWork.run(async (tx) => {
      if (
        patch.name &&
        (await this.roles.nameExists(avant.organizationId!, patch.name, avant.id, tx))
      ) {
        return null
      }
      return this.roles.update(avant.id, patch, tx)
    })
    if (!updated) return Err(new RoleNameTakenError(patch.name!))

    await this.audit.record({
      context: { ...input.context, organizationId: avant.organizationId! },
      action: 'identity.role.updated',
      resourceType: 'role',
      resourceId: avant.id,
      before: enClair(avant),
      after: enClair(updated),
      metadata: { actorOrganizationId: input.context.organizationId },
    })
    return Ok(updated)
  }
}

// ---------------------------------------------------------------------------
// Supprimer
// ---------------------------------------------------------------------------

export interface DeleteCustomRoleInput {
  context: ExecutionContext
  actorPermissions: readonly string[]
  scopeOrganizationId: string | null
  roleId: string
}

export class DeleteCustomRole implements UseCase<DeleteCustomRoleInput, { deleted: true }> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly roles: CustomRoleRepository,
    private readonly audit: AuditLogger
  ) {}

  async execute(input: DeleteCustomRoleInput): Promise<Result<{ deleted: true }, DomainError>> {
    const role = await trouver(this.roles, input.roleId, input.scopeOrganizationId)
    if (!role.ok) return role
    const cible = role.value

    // Supprimer un rôle plus puissant que le sien reviendrait à retirer des
    // droits que l'on ne détient pas : même règle que pour le modifier.
    const escalade = nonEscalade(input.actorPermissions, cible.code, cible.permissions)
    if (escalade) return Err(escalade)

    const enUsage = await this.unitOfWork.run(async (tx) => {
      const users = await this.roles.countUsers(cible.id, tx)
      if (users > 0) return users
      await this.roles.delete(cible.id, tx)
      return 0
    })
    if (enUsage > 0) return Err(new RoleInUseError(cible.code, enUsage))

    await this.audit.record({
      context: { ...input.context, organizationId: cible.organizationId! },
      action: 'identity.role.deleted',
      resourceType: 'role',
      resourceId: cible.id,
      before: { code: cible.code, ...enClair(cible) },
      metadata: { actorOrganizationId: input.context.organizationId },
    })
    return Ok({ deleted: true })
  }
}

/** Rôle personnalisé DANS le périmètre ; système → lecture seule. */
async function trouver(
  roles: CustomRoleRepository,
  roleId: string,
  scopeOrganizationId: string | null
): Promise<Result<RoleRecord, InvalidRoleError | SystemRoleReadOnlyError>> {
  const role = await roles.findById(roleId)
  if (!role) return Err(new InvalidRoleError(roleId))
  if (!isEditableRole(role)) return Err(new SystemRoleReadOnlyError(role.code))
  if (scopeOrganizationId !== null && role.organizationId !== scopeOrganizationId) {
    return Err(new InvalidRoleError(roleId))
  }
  return Ok(role)
}
