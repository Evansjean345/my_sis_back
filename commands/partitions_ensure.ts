import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * =========================================================================
 *  node ace sisbm:partitions:ensure — PARTITIONS MENSUELLES
 * =========================================================================
 *
 * Crée les partitions manquantes de `ingest_messages`, `positions` et
 * `audit_logs` (idempotent).
 *
 *   node ace sisbm:partitions:ensure                 # mois précédent → 12 mois plus tard
 *   node ace sisbm:partitions:ensure --ahead=24      # plus loin
 *   node ace sisbm:partitions:ensure --back=6        # rattrapage d'un Store & Forward ancien
 *
 * À planifier une fois par mois (cron, systemd timer). `sisbm:ingest` les
 * vérifie aussi au démarrage puis toutes les 6 h, et répare à la volée.
 */
export default class PartitionsEnsure extends BaseCommand {
  static commandName = 'sisbm:partitions:ensure'
  static description =
    'Crée les partitions mensuelles manquantes (ingest_messages, positions, audit_logs)'
  static options: CommandOptions = { startApp: true }

  @flags.number({ description: 'Mois à anticiper (défaut 12)' })
  declare ahead: number

  @flags.number({ description: 'Mois à rattraper en arrière (défaut 1)' })
  declare back: number

  async run() {
    const { ensureMonthlyPartitions } =
      await import('#infrastructure/persistence/partition_maintenance')
    const creees = await ensureMonthlyPartitions({
      monthsBack: this.back ?? 1,
      monthsAhead: this.ahead ?? 12,
    })
    if (creees.length === 0) this.logger.success('toutes les partitions existent déjà')
    else this.logger.success(`${creees.length} partition(s) créée(s) : ${creees.join(', ')}`)
  }
}
