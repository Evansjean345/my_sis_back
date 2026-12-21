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
 *   node ace sisbm:partitions:ensure --watch         # service : un passage toutes les 24 h
 *   node ace sisbm:partitions:ensure --watch --interval-hours=6
 *
 * En production : service `partitions` de docker/docker-compose.yml (--watch).
 * `sisbm:ingest` les vérifie aussi au démarrage puis toutes les 6 h, et
 * répare à la volée ; le service dédié garantit la création même si
 * l'ingestion est arrêtée (l'API écrit aussi dans `audit_logs`).
 *
 * Plusieurs instances concurrentes sont sans danger : la création est
 * idempotente (« relation already exists » ignoré).
 */
export default class PartitionsEnsure extends BaseCommand {
  static commandName = 'sisbm:partitions:ensure'
  static description =
    'Crée les partitions mensuelles manquantes (ingest_messages, positions, audit_logs)'
  static options: CommandOptions = { startApp: true, staysAlive: true }

  @flags.number({ description: 'Mois à anticiper (défaut 12)' })
  declare ahead: number

  @flags.number({ description: 'Mois à rattraper en arrière (défaut 1)' })
  declare back: number

  @flags.boolean({ description: 'Boucle : un passage toutes les --interval-hours heures' })
  declare watch: boolean

  @flags.number({ description: 'Heures entre deux passages en mode --watch (défaut 24)' })
  declare intervalHours: number

  #arret = false
  #minuterie: NodeJS.Timeout | undefined

  async run() {
    const { ensureMonthlyPartitions } =
      await import('#infrastructure/persistence/partition_maintenance')

    const passage = async () => {
      const creees = await ensureMonthlyPartitions({
        monthsBack: this.back ?? 1,
        monthsAhead: this.ahead ?? 12,
      })
      if (creees.length === 0) this.logger.success('toutes les partitions existent déjà')
      else this.logger.success(`${creees.length} partition(s) créée(s) : ${creees.join(', ')}`)
    }

    const arreter = async () => {
      if (this.#arret) return
      this.#arret = true
      clearTimeout(this.#minuterie)
      if (this.watch) this.logger.info('maintenance des partitions arrêtée')
      await this.terminate()
    }

    if (!this.watch) {
      await passage().catch((err) => {
        this.logger.error(`partitions : ${(err as Error).message}`)
        this.exitCode = 1
      })
      return arreter()
    }

    process.on('SIGINT', () => void arreter())
    process.on('SIGTERM', () => void arreter())

    const heures = this.intervalHours && this.intervalHours > 0 ? this.intervalHours : 24
    this.logger.info(
      `maintenance des partitions démarrée : un passage toutes les ${heures} h ` +
        `(${this.ahead ?? 12} mois d'avance)`
    )
    while (!this.#arret) {
      // Une erreur (base momentanément injoignable) n'arrête pas le service :
      // nouvel essai au passage suivant, ou dans 5 min si le passage a échoué.
      const ok = await passage().then(
        () => true,
        (err) => {
          this.logger.error(`partitions : ${(err as Error).message} — nouvel essai dans 5 min`)
          return false
        }
      )
      if (this.#arret) break
      await new Promise<void>((r) => {
        this.#minuterie = setTimeout(r, ok ? heures * 3600_000 : 5 * 60_000)
      })
    }
  }
}
