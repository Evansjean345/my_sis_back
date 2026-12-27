import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import RoleModel from '#infrastructure/persistence/models/role_model'
import type { TransactionScope } from '#application/ports'
import type { CustomRoleData, CustomRoleRepository, RoleRecord } from '#application/identity/ports'

/**
 * Persistance des rôles PERSONNALISÉS (`roles.is_system = false`).
 *
 * Pure traduction : les règles (catalogue, non-escalade, lecture seule des
 * rôles système) vivent dans le cas d'usage et le domaine.
 */

const trx = (tx?: TransactionScope) => tx?.raw as TransactionClientContract | undefined

function toRecord(row: RoleModel): RoleRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    code: row.code,
    name: row.name,
    description: row.description ?? null,
    permissions: row.permissions ?? [],
    isSystem: row.isSystem,
  }
}

export class LucidCustomRoleRepository implements CustomRoleRepository {
  async findById(id: string, tx?: TransactionScope): Promise<RoleRecord | null> {
    const row = await RoleModel.query({ client: trx(tx) })
      .where('id', id)
      .first()
    return row ? toRecord(row) : null
  }

  async codeExists(organizationId: string, code: string, tx?: TransactionScope) {
    const row = await RoleModel.query({ client: trx(tx) })
      .where('organization_id', organizationId)
      .where('code', code)
      .select('id')
      .first()
    return !!row
  }

  async nameExists(organizationId: string, name: string, exceptId?: string, tx?: TransactionScope) {
    const query = RoleModel.query({ client: trx(tx) })
      .where((q) => q.where('organization_id', organizationId).orWhereNull('organization_id'))
      .whereRaw('lower(name) = lower(?)', [name])
      .select('id')
    if (exceptId) query.whereNot('id', exceptId)
    return !!(await query.first())
  }

  async insert(id: string, data: CustomRoleData, tx?: TransactionScope): Promise<RoleRecord> {
    const row = await RoleModel.create(
      {
        id,
        organizationId: data.organizationId,
        code: data.code,
        name: data.name,
        description: data.description,
        permissions: data.permissions,
        isSystem: false,
      },
      { client: trx(tx) }
    )
    return toRecord(row)
  }

  async update(
    id: string,
    patch: Partial<Pick<CustomRoleData, 'name' | 'description' | 'permissions'>>,
    tx?: TransactionScope
  ): Promise<RoleRecord> {
    const row = await RoleModel.query({ client: trx(tx) })
      .where('id', id)
      .where('is_system', false)
      .firstOrFail()
    row.merge(patch)
    await row.save()
    return toRecord(row)
  }

  async delete(id: string, tx?: TransactionScope): Promise<void> {
    await RoleModel.query({ client: trx(tx) })
      .where('id', id)
      .where('is_system', false)
      .delete()
  }

  async countUsers(id: string, tx?: TransactionScope): Promise<number> {
    const client = trx(tx) ?? db
    const row = await client
      .from('users')
      .where('role_id', id)
      // Comptes supprimés compris : la clé étrangère `users.role_id` est en
      // ON DELETE RESTRICT, ils bloqueraient la suppression de toute façon.
      .count('* as total')
      .first()
    return Number(row?.total ?? 0)
  }
}
