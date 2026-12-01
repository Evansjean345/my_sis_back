import db from '@adonisjs/lucid/services/db'
import logger from '@adonisjs/core/services/logger'

/**
 * =========================================================================
 *  PARTITIONS MENSUELLES — création anticipée et réparation automatique
 * =========================================================================
 *
 * Trois tables sont partitionnées par mois (migrations 004 et 010) :
 *
 *   ingest_messages  par received_at   (journal des trames brutes)
 *   positions        par recorded_at   (horodatage du BOÎTIER)
 *   audit_logs       par occurred_at   (journal d'audit)
 *
 * Les migrations n'en créaient que pour « mois précédent → 3 mois plus
 * tard » au moment où elles tournaient ; la « tâche planifiée mensuelle »
 * annoncée dans la migration 001 n'existait pas. Passé ce délai, PostgreSQL
 * refuse toute ligne : `no partition of relation … found for row`
 * (SQLSTATE 23514) — trames mises en quarantaine, audit en échec.
 *
 * Deux protections :
 *   ① `ensureMonthlyPartitions` : partitions créées D'AVANCE (migration 038,
 *     démarrage et toutes les 6 h de `sisbm:ingest`, `sisbm:partitions:ensure`) ;
 *   ② `repairMissingPartition` : sur l'erreur, la partition du mois de la
 *     ligne refusée est créée et l'écriture rejouée. Couvre aussi le passé
 *     (Store & Forward d'un boîtier resté longtemps hors réseau : `positions`
 *     est partitionnée par l'horodatage du boîtier).
 *
 * `sisbm_ensure_month_partition` (migration 001) est idempotente.
 */

/** Tables partitionnées par mois que l'application sait réparer. */
export const MONTHLY_PARTITIONED_TABLES = ['ingest_messages', 'positions', 'audit_logs'] as const
export type MonthlyPartitionedTable = (typeof MONTHLY_PARTITIONED_TABLES)[number]

const isTable = (v: unknown): v is MonthlyPartitionedTable =>
  (MONTHLY_PARTITIONED_TABLES as readonly unknown[]).includes(v)

/** `2026-12-15T…` → `2026-12-01` (UTC). */
const debutDeMois = (d: Date): string =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`

const nomPartition = (table: string, mois: string) =>
  `${table}_${mois.slice(0, 7).replace('-', '')}`

/**
 * Crée la partition `table_AAAAMM` si elle manque. Renvoie `true` si elle
 * vient d'être créée. Deux processus concurrents : le perdant reçoit
 * « relation already exists » (42P07), ignoré.
 */
export async function ensureMonthPartition(
  table: MonthlyPartitionedTable,
  month: Date
): Promise<boolean> {
  const mois = debutDeMois(month)
  const existe = await db.rawQuery('SELECT to_regclass(?) IS NOT NULL AS ok', [
    nomPartition(table, mois),
  ])
  if (existe.rows[0]?.ok) return false
  try {
    await db.rawQuery('SELECT sisbm_ensure_month_partition(?, ?::date)', [table, mois])
    return true
  } catch (err) {
    if ((err as { code?: string }).code === '42P07') return false
    throw err
  }
}

/**
 * Partitions des trois tables de `monthsBack` mois avant à `monthsAhead` mois
 * après le mois de `from`. Renvoie les partitions créées (`positions_202612`…).
 */
export async function ensureMonthlyPartitions(
  options: { from?: Date; monthsBack?: number; monthsAhead?: number } = {}
): Promise<string[]> {
  const from = options.from ?? new Date()
  const creees: string[] = []
  for (let i = -(options.monthsBack ?? 1); i <= (options.monthsAhead ?? 3); i += 1) {
    const mois = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1))
    for (const table of MONTHLY_PARTITIONED_TABLES) {
      if (await ensureMonthPartition(table, mois))
        creees.push(nomPartition(table, debutDeMois(mois)))
    }
  }
  return creees
}

/**
 * Erreur « aucune partition pour cette ligne » : table et date de la ligne
 * refusée (lues dans `table` et `detail` de l'erreur PostgreSQL), ou `null`.
 *
 *   detail : Partition key of the failing row contains (received_at) = (2026-12-01 09:13:32.008+00).
 */
export function missingPartitionOf(
  err: unknown
): { table: MonthlyPartitionedTable; at: Date } | null {
  if (typeof err !== 'object' || err === null) return null
  const e = err as { code?: unknown; message?: unknown; table?: unknown; detail?: unknown }
  const message = String(e.message ?? '')
  if (String(e.code ?? '') !== '23514' || !message.includes('no partition of relation')) return null
  const table = e.table ?? /no partition of relation "([^"]+)"/.exec(message)?.[1]
  if (!isTable(table)) return null
  const date = /\((\d{4}-\d{2}-\d{2})[ T]/.exec(String(e.detail ?? ''))?.[1]
  if (!date) return null
  return { table, at: new Date(`${date}T00:00:00Z`) }
}

/**
 * Répare une erreur de partition manquante : crée la partition du mois de la
 * ligne refusée. `true` = réparé, l'écriture peut être rejouée ; `false` = ce
 * n'est pas cette erreur (rien n'est fait).
 */
export async function repairMissingPartition(err: unknown): Promise<boolean> {
  const manque = missingPartitionOf(err)
  if (!manque) return false
  const creee = await ensureMonthPartition(manque.table, manque.at)
  logger.warn(
    { table: manque.table, mois: debutDeMois(manque.at), creee },
    `[partitions] partition manquante ${nomPartition(manque.table, debutDeMois(manque.at))} ` +
      (creee ? 'créée — écriture rejouée' : 'déjà créée par un autre processus — écriture rejouée')
  )
  return true
}
