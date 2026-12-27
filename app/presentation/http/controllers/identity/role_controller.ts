import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import RoleModel from '#infrastructure/persistence/models/role_model'
import UserModel from '#infrastructure/persistence/models/user_model'
import OrganizationModel from '#infrastructure/persistence/models/organization_model'
import {
  CreateCustomRole,
  DeleteCustomRole,
  UpdateCustomRole,
} from '#application/identity/use_cases/manage_custom_roles'
import { permissionCatalog } from '#domain/identity/permission_catalog'
import { isEditableRole } from '#domain/identity/custom_role_policy'
import { isRoleAllowedForKind, missingPermissions } from '#domain/identity/role_policy'
import type { OrganizationKind } from '#domain/identity/code_legacy/roles'
import type { DomainError, Result } from '#domain/kernel'
import { authorize, permissionsOf } from '#presentation/http/support/authorize'
import { toExecutionContext } from '#presentation/http/support/execution_context'
import { authorizePlatform, organizationsOf } from '#presentation/http/support/platform_scope'
import {
  createAdminRoleValidator,
  createRoleValidator,
  listAdminRolesValidator,
  updateRoleValidator,
} from '#presentation/http/validators/identity/role_validators'

/**
 * =========================================================================
 *  RÔLES — catalogue des permissions et rôles personnalisés
 * =========================================================================
 *
 *   Client (organisation de l'acteur) :
 *     GET    /api/v1/roles/catalog
 *     POST   /api/v1/roles
 *     PATCH  /api/v1/roles/:id
 *     DELETE /api/v1/roles/:id
 *   (la liste reste `GET /api/v1/roles`, UserController.roles)
 *
 *   Plateforme (toutes les organisations) :
 *     GET    /api/v1/admin/roles/catalog
 *     GET    /api/v1/admin/roles ?organizationId=
 *     GET    /api/v1/admin/roles/:id
 *     POST   /api/v1/admin/roles          { organizationId, name, description, permissions }
 *     PATCH  /api/v1/admin/roles/:id
 *     DELETE /api/v1/admin/roles/:id
 *
 * Gérer les rôles relève de la ressource « utilisateurs » : consulter
 * (`user:read`), créer (`user:create`), modifier (`user:update`), supprimer
 * (`user:delete`). Les règles métier sont dans les cas d'usage.
 */
@inject()
export default class RoleController {
  constructor(
    private readonly createCustomRole: CreateCustomRole,
    private readonly updateCustomRole: UpdateCustomRole,
    private readonly deleteCustomRole: DeleteCustomRole
  ) {}

  // =========================================================================
  //  CLIENT
  // =========================================================================

  async catalog(ctx: HttpContext) {
    await authorize(ctx, 'viewUsers')
    return ctx.response.ok({ data: permissionCatalog() })
  }

  async store(ctx: HttpContext) {
    await authorize(ctx, 'manageUsers')
    const payload = await ctx.request.validateUsing(createRoleValidator)
    const context = toExecutionContext(ctx)
    return this.repondre(
      ctx,
      await this.createCustomRole.execute({
        context,
        actorPermissions: await permissionsOf(ctx),
        organizationId: context.organizationId,
        role: payload,
      }),
      201
    )
  }

  async update(ctx: HttpContext) {
    await authorize(ctx, 'manageUsers')
    return this.modifier(ctx, toExecutionContext(ctx).organizationId)
  }

  async destroy(ctx: HttpContext) {
    await authorize(ctx, 'manageUsers')
    return this.supprimer(ctx, toExecutionContext(ctx).organizationId)
  }

  // =========================================================================
  //  PLATEFORME
  // =========================================================================

  async catalogAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    return ctx.response.ok({ data: permissionCatalog() })
  }

  /**
   * Rôles d'une organisation (système + personnalisés), ou, sans
   * `organizationId`, rôles système + rôles personnalisés de toutes les
   * organisations. Chaque ligne porte `usersCount`, `editable` et, si une
   * organisation est désignée, `assignable` (même règle qu'à l'écriture).
   */
  async indexAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const { organizationId } = await ctx.request.validateUsing(listAdminRolesValidator, {
      data: ctx.request.qs(),
    })

    let kind: OrganizationKind | null = null
    if (organizationId) {
      const organisation = await OrganizationModel.find(organizationId)
      if (!organisation) {
        return ctx.response.notFound({
          error: { code: 'E_ORGANIZATION_NOT_FOUND', message: 'Organisation introuvable' },
        })
      }
      kind = organisation.kind
    }

    const query = RoleModel.query().orderBy('is_system', 'desc').orderBy('name')
    if (organizationId) {
      query.where((q) => q.where('organization_id', organizationId).orWhereNull('organization_id'))
    }
    const lignes = await query
    return ctx.response.ok({ data: await this.serialiser(ctx, lignes, kind) })
  }

  async showAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const role = await RoleModel.find(ctx.params.id)
    if (!role) return this.introuvable(ctx)
    const kind = await this.typeDe(role.organizationId)
    const [ligne] = await this.serialiser(ctx, [role], kind)
    return ctx.response.ok({ data: ligne })
  }

  async storeAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const { organizationId, ...role } = await ctx.request.validateUsing(createAdminRoleValidator)
    return this.repondre(
      ctx,
      await this.createCustomRole.execute({
        context: toExecutionContext(ctx),
        actorPermissions: await permissionsOf(ctx),
        organizationId,
        role,
      }),
      201
    )
  }

  async updateAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    return this.modifier(ctx, null)
  }

  async destroyAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    return this.supprimer(ctx, null)
  }

  // -------------------------------------------------------------------------

  private async modifier(ctx: HttpContext, scopeOrganizationId: string | null) {
    const patch = await ctx.request.validateUsing(updateRoleValidator)
    return this.repondre(
      ctx,
      await this.updateCustomRole.execute({
        context: toExecutionContext(ctx),
        actorPermissions: await permissionsOf(ctx),
        scopeOrganizationId,
        roleId: ctx.params.id,
        patch,
      })
    )
  }

  private async supprimer(ctx: HttpContext, scopeOrganizationId: string | null) {
    const result = await this.deleteCustomRole.execute({
      context: toExecutionContext(ctx),
      actorPermissions: await permissionsOf(ctx),
      scopeOrganizationId,
      roleId: ctx.params.id,
    })
    if (!result.ok) {
      return ctx.response.status(result.error.httpStatus).send({ error: result.error.toJSON() })
    }
    return ctx.response.noContent()
  }

  private async repondre(
    ctx: HttpContext,
    result: Result<{ id: string }, DomainError>,
    status = 200
  ) {
    if (!result.ok) {
      return ctx.response.status(result.error.httpStatus).send({ error: result.error.toJSON() })
    }
    const role = await RoleModel.findOrFail(result.value.id)
    const kind = await this.typeDe(role.organizationId)
    const [ligne] = await this.serialiser(ctx, [role], kind)
    return ctx.response.status(status).send({ data: ligne })
  }

  /** Lignes de rôles enrichies : comptes, organisation, modifiable, attribuable. */
  private async serialiser(ctx: HttpContext, lignes: RoleModel[], kind: OrganizationKind | null) {
    const granted = await permissionsOf(ctx)
    const ids = lignes.map((r) => r.id)
    const comptes = ids.length
      ? await UserModel.query()
          .whereIn('role_id', ids)
          .whereNull('deleted_at')
          .groupBy('role_id')
          .select('role_id')
          .count('* as total')
      : []
    const parRole = new Map(comptes.map((c) => [c.roleId, Number(c.$extras.total ?? 0)]))
    const organisations = await organizationsOf(
      lignes.map((r) => r.organizationId).filter((id): id is string => !!id)
    )

    return lignes.map((r) => {
      const assignable = {
        id: r.id,
        code: r.code,
        organizationId: r.organizationId,
        permissions: r.permissions ?? [],
      }
      return {
        id: r.id,
        code: r.code,
        name: r.name,
        description: r.description,
        permissions: r.permissions ?? [],
        isSystem: r.isSystem,
        organizationId: r.organizationId,
        organization: r.organizationId ? (organisations[r.organizationId] ?? null) : null,
        usersCount: parRole.get(r.id) ?? 0,
        editable: isEditableRole(r),
        assignable:
          kind === null
            ? null
            : missingPermissions(granted, assignable).length === 0 &&
              isRoleAllowedForKind(assignable, kind),
        createdAt: r.createdAt?.toISO() ?? null,
        updatedAt: r.updatedAt?.toISO() ?? null,
      }
    })
  }

  private async typeDe(organizationId: string | null): Promise<OrganizationKind | null> {
    if (!organizationId) return null
    const organisation = await OrganizationModel.find(organizationId)
    return organisation?.kind ?? null
  }

  private introuvable(ctx: HttpContext) {
    return ctx.response.notFound({
      error: { code: 'E_ROLE_NOT_FOUND', message: 'Rôle introuvable' },
    })
  }
}
