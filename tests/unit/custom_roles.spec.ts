import { test } from '@japa/runner'
import type { TransactionScope } from '#domain/kernel'
import type { AuditLogger, ExecutionContext, IdGenerator, UnitOfWork } from '#application/ports'
import type {
  CustomRoleRepository,
  OrganizationRecord,
  OrganizationRepository,
  RoleCatalog,
  RoleRecord,
} from '#application/identity/ports'
import { RoleAssignment } from '#application/identity/services/role_assignment'
import {
  CreateCustomRole,
  DeleteCustomRole,
  UpdateCustomRole,
} from '#application/identity/use_cases/manage_custom_roles'
import {
  CATALOG_PERMISSIONS,
  normalizeCustomPermissions,
  platformPermissionFor,
  PLATFORM_REACH,
  writeActionOf,
} from '#domain/identity/permission_catalog'
import {
  canDistributorProvision,
  covers,
  effectivePermissions,
  isPlatformOperator,
  isRoleAllowedForKind,
  isSuperAdmin,
  type AssignableRole,
} from '#domain/identity/role_policy'
import { roleCodeFromName, roleCodeVariant } from '#domain/identity/custom_role_policy'

/**
 * =========================================================================
 *  RÔLES — super_admin réservé à SISBM, rôles personnalisés CRUD
 * =========================================================================
 */

const ORG_SISBM = '11111111-1111-4111-8111-111111111111'
const ORG_CLIENT = '22222222-2222-4222-8222-222222222222'
const ORG_DISTRIBUTEUR = '44444444-4444-4444-8444-444444444444'

const END_CLIENT = [
  'vehicle:*',
  'user:*',
  'geofence:*',
  'policy:*',
  'alert:*',
  'incident:*',
  'report:*',
  'command:immobilize',
  'audit:read',
  'subscription:*',
]

const SUPER: AssignableRole = {
  id: 'r-super',
  code: 'super_admin',
  organizationId: null,
  permissions: ['*'],
}
const CLIENT: AssignableRole = {
  id: 'r-client',
  code: 'end_client',
  organizationId: null,
  permissions: END_CLIENT,
}
const DISTRIB: AssignableRole = {
  id: 'r-distrib',
  code: 'distributor',
  organizationId: null,
  permissions: [...END_CLIENT, 'distributor:*'],
}
/** Rôle personnalisé forgé à la main en base avec le joker : jamais attribuable chez un client. */
const FORGE: AssignableRole = {
  id: 'r-forge',
  code: 'faux_super',
  organizationId: ORG_CLIENT,
  permissions: ['*'],
}

// ---------------------------------------------------------------- catalogue

test.group('Rôles — catalogue des permissions', () => {
  test('ajoute « consulter » à toute écriture et trie dans l’ordre du catalogue', ({ assert }) => {
    const r = normalizeCustomPermissions(['incident:update', 'vehicle:create', 'vehicle:create'])
    assert.isTrue(r.ok)
    if (r.ok) {
      assert.deepEqual(r.permissions, [
        'vehicle:read',
        'vehicle:create',
        'incident:read',
        'incident:update',
      ])
    }
  })

  test('refuse le joker, les abonnements, le distributeur et l’écriture du journal', ({
    assert,
  }) => {
    const r = normalizeCustomPermissions([
      '*',
      'vehicle:*',
      'subscription:read',
      'distributor:write',
      'audit:delete',
      'vehicle:read',
    ])
    assert.isFalse(r.ok)
    if (!r.ok) {
      assert.sameMembers(r.invalid, [
        '*',
        'vehicle:*',
        'subscription:read',
        'distributor:write',
        'audit:delete',
      ])
    }
  })

  test('les dix ressources demandées sont présentes', ({ assert }) => {
    for (const ressource of [
      'vehicle',
      'device',
      'user',
      'geofence',
      'policy',
      'alert',
      'incident',
      'report',
      'command',
      'audit',
    ]) {
      assert.include(CATALOG_PERMISSIONS, `${ressource}:read`)
    }
    assert.notInclude(CATALOG_PERMISSIONS, 'audit:create')
  })
})

// ---------------------------------------------------------------- couverture

test.group('Rôles — couverture CRUD', () => {
  test('`x:write` historique exige les trois actions d’écriture', ({ assert }) => {
    assert.isFalse(covers(['vehicle:read', 'vehicle:create'], 'vehicle:write'))
    assert.isTrue(covers(['vehicle:create', 'vehicle:update', 'vehicle:delete'], 'vehicle:write'))
    assert.isTrue(covers(['vehicle:write'], 'vehicle:delete'))
  })

  test('envoyer une commande couvre la coupure moteur, qui couvre le journal', ({ assert }) => {
    assert.isTrue(covers(['command:create'], 'command:immobilize'))
    assert.isTrue(covers(['command:immobilize'], 'command:read'))
    assert.isFalse(covers(['command:read'], 'command:immobilize'))
    assert.isFalse(covers(['command:create'], 'command:sensitive'))
  })

  test('action d’écriture déduite de la route', ({ assert }) => {
    assert.equal(writeActionOf('POST', '/api/v1/vehicles'), 'create')
    assert.equal(writeActionOf('POST', '/api/v1/geofences/:id/toggle'), 'update')
    assert.equal(writeActionOf('PATCH', '/api/v1/vehicles/:id'), 'update')
    assert.equal(writeActionOf('DELETE', '/api/v1/vehicles/:id'), 'delete')
    assert.equal(writeActionOf('POST', '/api/v1/organizations/:id/users'), 'create')
  })

  test('routes plateforme : ressource et action exigées d’un rôle personnalisé', ({ assert }) => {
    assert.equal(platformPermissionFor('GET', '/api/v1/admin/vehicles'), 'vehicle:read')
    assert.equal(platformPermissionFor('POST', '/api/v1/admin/drivers'), 'vehicle:create')
    assert.equal(platformPermissionFor('DELETE', '/api/v1/admin/users/:id'), 'user:delete')
    assert.equal(platformPermissionFor('GET', '/api/v1/admin/audit-logs'), 'audit:read')
    assert.equal(
      platformPermissionFor('POST', '/api/v1/admin/devices/:id/commands/send'),
      'command:create'
    )
    assert.equal(
      platformPermissionFor('DELETE', '/api/v1/admin/devices/:id/commands/:commandId'),
      'command:delete'
    )
    assert.equal(
      platformPermissionFor('POST', '/api/v1/admin/reports/events/preview'),
      'report:read'
    )
    assert.equal(
      platformPermissionFor('POST', '/api/v1/admin/reports/events/export'),
      'report:create'
    )
    assert.equal(platformPermissionFor('GET', '/api/v1/admin/organizations'), 'organization:read')
    assert.equal(
      platformPermissionFor('POST', '/api/v1/admin/organizations/:id/users'),
      'user:create'
    )
    // Réservé au super_admin : organisations (écriture), offres, souscriptions, réglages.
    assert.isNull(platformPermissionFor('POST', '/api/v1/admin/organizations'))
    assert.isNull(platformPermissionFor('GET', '/api/v1/admin/offers'))
    assert.isNull(platformPermissionFor('GET', '/api/v1/admin/subscriptions'))
    assert.isNull(platformPermissionFor('GET', '/api/v1/admin/notifications/channels'))
  })
})

// ---------------------------------------------------------------- super_admin

test.group('Rôles — super_admin réservé à l’organisation SISBM', () => {
  test('le joker n’est attribuable que dans l’organisation plateforme', ({ assert }) => {
    assert.isTrue(isRoleAllowedForKind(SUPER, 'platform'))
    assert.isFalse(isRoleAllowedForKind(SUPER, 'end_client'))
    assert.isFalse(isRoleAllowedForKind(SUPER, 'distributor'))
    assert.isFalse(isRoleAllowedForKind(FORGE, 'end_client'))
  })

  test('un distributeur ne provisionne jamais super_admin', ({ assert }) => {
    assert.isFalse(canDistributorProvision(SUPER))
    assert.isTrue(canDistributorProvision(CLIENT))
  })

  test('le joker est ignoré hors de la plateforme (donnée forgée en base)', ({ assert }) => {
    const p = effectivePermissions(['*'], { organizationKind: 'end_client', roleIsCustom: false })
    assert.deepEqual(p, [])
    assert.isFalse(isPlatformOperator(p))
  })

  test('un rôle personnalisé SISBM atteint la plateforme, borné à ses ressources', ({ assert }) => {
    const p = effectivePermissions(['vehicle:read'], {
      organizationKind: 'platform',
      roleIsCustom: true,
    })
    assert.include(p, PLATFORM_REACH)
    assert.include(p, 'organization:read')
    assert.isTrue(isPlatformOperator(p))
    assert.isFalse(isSuperAdmin(p))
    assert.isFalse(covers(p, 'user:read'))
  })

  test('un rôle personnalisé client n’atteint jamais la plateforme', ({ assert }) => {
    const p = effectivePermissions(['vehicle:read', PLATFORM_REACH], {
      organizationKind: 'end_client',
      roleIsCustom: true,
    })
    assert.deepEqual(p, ['vehicle:read'])
  })

  test('RoleAssignment : un distributeur ne donne pas super_admin à son client', async ({
    assert,
  }) => {
    const catalogue: RoleCatalog = {
      findById: async (id) => [SUPER, CLIENT, DISTRIB, FORGE].find((r) => r.id === id) ?? null,
      findSystemRole: async (code) => [SUPER, CLIENT, DISTRIB].find((r) => r.code === code) ?? null,
    }
    const assignment = new RoleAssignment(catalogue)

    const parListeFermee = await assignment.check({
      roleId: 'r-super',
      targetOrganizationId: ORG_CLIENT,
      targetOrganizationKind: 'end_client',
      actorPermissions: DISTRIB.permissions,
      byDistributor: true,
    })
    assert.isFalse(parListeFermee.ok)

    // Même avec des habilitations complètes (donnée corrompue), le type l'interdit.
    const parType = await assignment.check({
      roleId: 'r-super',
      targetOrganizationId: ORG_DISTRIBUTEUR,
      targetOrganizationKind: 'distributor',
      actorPermissions: ['*'],
    })
    assert.isFalse(parType.ok)
    if (!parType.ok) assert.equal(parType.error.code, 'E_ROLE_NOT_ALLOWED_FOR_KIND')

    const forge = await assignment.check({
      roleId: 'r-forge',
      targetOrganizationId: ORG_CLIENT,
      targetOrganizationKind: 'end_client',
      actorPermissions: ['*'],
    })
    assert.isFalse(forge.ok)

    const sisbm = await assignment.check({
      roleId: 'r-super',
      targetOrganizationId: ORG_SISBM,
      targetOrganizationKind: 'platform',
      actorPermissions: ['*'],
    })
    assert.isTrue(sisbm.ok)
  })
})

// ---------------------------------------------------------------- cas d'usage

const CONTEXTE: ExecutionContext = {
  actorId: '55555555-5555-4555-8555-555555555555',
  actorType: 'user',
  organizationId: ORG_CLIENT,
}

function organisation(id: string, kind: OrganizationRecord['kind']): OrganizationRecord {
  return {
    id,
    code: `org-${id.slice(0, 4)}`,
    name: 'Organisation',
    kind,
    distributorId: null,
    contactEmail: null,
    contactPhone: null,
    countryCode: 'CI',
    timezone: 'Africa/Abidjan',
    isActive: true,
    settings: {},
    createdAt: new Date(),
  }
}

function monde(initial: RoleRecord[] = [], comptesParRole: Record<string, number> = {}) {
  const roles = new Map(initial.map((r) => [r.id, { ...r }]))
  const audit: string[] = []
  let sequence = 0

  const organizations: OrganizationRepository = {
    codeExists: async () => false,
    findById: async (id) =>
      id === ORG_CLIENT
        ? organisation(id, 'end_client')
        : id === ORG_SISBM
          ? organisation(id, 'platform')
          : null,
    insert: async () => {
      throw new Error('non utilisé')
    },
  }

  const repo: CustomRoleRepository = {
    findById: async (id) => roles.get(id) ?? null,
    codeExists: async (org, code) =>
      [...roles.values()].some((r) => r.organizationId === org && r.code === code),
    nameExists: async (org, name, exceptId) =>
      [...roles.values()].some(
        (r) =>
          (r.organizationId === org || r.organizationId === null) &&
          r.name.toLowerCase() === name.toLowerCase() &&
          r.id !== exceptId
      ),
    insert: async (id, data) => {
      const r: RoleRecord = { id, isSystem: false, ...data }
      roles.set(id, r)
      return r
    },
    update: async (id, patch) => {
      const r = { ...roles.get(id)!, ...patch }
      roles.set(id, r)
      return r
    },
    delete: async (id) => {
      roles.delete(id)
    },
    countUsers: async (id) => comptesParRole[id] ?? 0,
  }

  const uow: UnitOfWork = {
    run: async (handler) =>
      handler({ raw: null, collect: () => undefined } as unknown as TransactionScope),
  }
  const ids: IdGenerator = {
    generate: () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`,
  }
  const auditLogger: AuditLogger = {
    record: async (e) => {
      audit.push(e.action)
    },
  }

  return {
    roles,
    audit,
    create: new CreateCustomRole(uow, organizations, repo, ids, auditLogger),
    update: new UpdateCustomRole(uow, repo, auditLogger),
    remove: new DeleteCustomRole(uow, repo, auditLogger),
  }
}

const SYSTEME: RoleRecord = {
  id: 'r-client',
  organizationId: null,
  code: 'end_client',
  name: 'Client final',
  description: null,
  permissions: END_CLIENT,
  isSystem: true,
}
const OPERATEUR: RoleRecord = {
  id: 'r-op',
  organizationId: ORG_CLIENT,
  code: 'operateur',
  name: 'Opérateur',
  description: null,
  permissions: ['vehicle:read', 'alert:read'],
  isSystem: false,
}

test.group('Rôles personnalisés — créer, modifier, supprimer', () => {
  test('code technique dérivé du nom', ({ assert }) => {
    assert.equal(roleCodeFromName('Opérateur de supervision'), 'operateur_de_supervision')
    assert.equal(roleCodeFromName('É'), 'role_e')
    assert.equal(roleCodeVariant('operateur', 3), 'operateur_3')
  })

  test('crée un rôle non système dans l’organisation, permissions normalisées', async ({
    assert,
  }) => {
    const m = monde([OPERATEUR])
    const r = await m.create.execute({
      context: CONTEXTE,
      actorPermissions: END_CLIENT,
      organizationId: ORG_CLIENT,
      role: { name: 'Opérateur ', permissions: ['incident:update'] },
    })
    // « Opérateur » existe déjà (même nom, casse comprise).
    assert.isFalse(r.ok)
    if (!r.ok) assert.equal(r.error.code, 'E_ROLE_NAME_TAKEN')

    const ok = await m.create.execute({
      context: CONTEXTE,
      actorPermissions: END_CLIENT,
      organizationId: ORG_CLIENT,
      role: { name: 'Opérateur nuit', permissions: ['incident:update'] },
    })
    assert.isTrue(ok.ok)
    if (ok.ok) {
      assert.isFalse(ok.value.isSystem)
      assert.equal(ok.value.organizationId, ORG_CLIENT)
      assert.equal(ok.value.code, 'operateur_nuit')
      assert.deepEqual(ok.value.permissions, ['incident:read', 'incident:update'])
    }
    assert.include(m.audit, 'identity.role.created')
  })

  test('NON-ESCALADE — un client ne crée pas de rôle « trackers »', async ({ assert }) => {
    const m = monde()
    const r = await m.create.execute({
      context: CONTEXTE,
      actorPermissions: END_CLIENT,
      organizationId: ORG_CLIENT,
      role: { name: 'Technicien', permissions: ['device:read'] },
    })
    assert.isFalse(r.ok)
    if (!r.ok) assert.equal(r.error.code, 'E_ROLE_ESCALATION')
  })

  test('refuse une permission hors catalogue et un rôle vide', async ({ assert }) => {
    const m = monde()
    const joker = await m.create.execute({
      context: CONTEXTE,
      actorPermissions: ['*'],
      organizationId: ORG_SISBM,
      role: { name: 'Presque super', permissions: ['*'] },
    })
    assert.isFalse(joker.ok)
    if (!joker.ok) assert.equal(joker.error.code, 'E_INVALID_ROLE_PERMISSIONS')

    const vide = await m.create.execute({
      context: CONTEXTE,
      actorPermissions: ['*'],
      organizationId: ORG_SISBM,
      role: { name: 'Vide', permissions: [] },
    })
    assert.isFalse(vide.ok)
    if (!vide.ok) assert.equal(vide.error.code, 'E_EMPTY_ROLE_PERMISSIONS')
  })

  test('les rôles système sont en lecture seule', async ({ assert }) => {
    const m = monde([SYSTEME])
    const r = await m.update.execute({
      context: CONTEXTE,
      actorPermissions: ['*'],
      scopeOrganizationId: null,
      roleId: 'r-client',
      patch: { name: 'Autre' },
    })
    assert.isFalse(r.ok)
    if (!r.ok) assert.equal(r.error.code, 'E_SYSTEM_ROLE_READ_ONLY')
  })

  test('CLOISONNEMENT — le rôle d’un autre client est introuvable', async ({ assert }) => {
    const m = monde([OPERATEUR])
    const r = await m.update.execute({
      context: CONTEXTE,
      actorPermissions: END_CLIENT,
      scopeOrganizationId: '99999999-9999-4999-8999-999999999999',
      roleId: 'r-op',
      patch: { permissions: ['vehicle:read'] },
    })
    assert.isFalse(r.ok)
    if (!r.ok) assert.equal(r.error.code, 'E_INVALID_ROLE')
  })

  test('modifie les permissions (plateforme) et journalise avant / après', async ({ assert }) => {
    const m = monde([OPERATEUR])
    const r = await m.update.execute({
      context: CONTEXTE,
      actorPermissions: ['*'],
      scopeOrganizationId: null,
      roleId: 'r-op',
      patch: { permissions: ['vehicle:update', 'report:create'] },
    })
    assert.isTrue(r.ok)
    assert.deepEqual(m.roles.get('r-op')!.permissions, [
      'vehicle:read',
      'vehicle:update',
      'report:read',
      'report:create',
    ])
    assert.include(m.audit, 'identity.role.updated')
  })

  test('refuse de supprimer un rôle encore attribué', async ({ assert }) => {
    const m = monde([OPERATEUR], { 'r-op': 2 })
    const r = await m.remove.execute({
      context: CONTEXTE,
      actorPermissions: END_CLIENT,
      scopeOrganizationId: ORG_CLIENT,
      roleId: 'r-op',
    })
    assert.isFalse(r.ok)
    if (!r.ok) assert.equal(r.error.code, 'E_ROLE_IN_USE')
    assert.isTrue(m.roles.has('r-op'))

    const libre = monde([OPERATEUR])
    const ok = await libre.remove.execute({
      context: CONTEXTE,
      actorPermissions: END_CLIENT,
      scopeOrganizationId: ORG_CLIENT,
      roleId: 'r-op',
    })
    assert.isTrue(ok.ok)
    assert.isFalse(libre.roles.has('r-op'))
  })
})
