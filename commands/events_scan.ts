import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * =========================================================================
 *  node ace sisbm:events:scan — SURVEILLANCES DES ÉVÉNEMENTS
 * =========================================================================
 *
 * Ce qu'aucune trame ne peut signaler :
 *   - « Tracker hors ligne » : aucune communication depuis 30 min
 *     (`DEFAULT_EVENT_THRESHOLDS.trackerOfflineMinutes`) ;
 *   - « Abonnement expiré » : abonnement actif dont la date de fin est passée ;
 *   - moteur de règles : coupures moteur en attente de l'arrêt du véhicule,
 *     retentées (véhicule silencieux) ou abandonnées à leur échéance.
 *
 * Chaque constat passe par la chaîne événement → alerte → incident, comme
 * les événements des trames.
 *
 *   node ace sisbm:events:scan --watch   # service : un passage par minute
 *   node ace sisbm:events:scan           # un seul passage (cron, systemd timer)
 *
 * Processus séparé de l'API, comme `sisbm:ingest`. Plusieurs instances ne
 * dupliquent rien : la mémoire du boîtier et les clés d'unicité des
 * événements l'empêchent.
 */
export default class EventsScan extends BaseCommand {
  static commandName = 'sisbm:events:scan'
  static description = 'Surveillances des événements : trackers hors ligne, abonnements expirés'
  static options: CommandOptions = { startApp: true, staysAlive: true }

  @flags.boolean({ description: 'Boucle : un passage par minute' })
  declare watch: boolean

  #arret = false

  async run() {
    const { ScanEventWatchdogs } = await import('#application/event/use_cases/scan_event_watchdogs')
    const scan = await this.app.container.make(ScanEventWatchdogs)
    const { ProcessRuleEngineCuts } =
      await import('#application/policy/use_cases/process_rule_engine_cuts')
    const coupures = await this.app.container.make(ProcessRuleEngineCuts)

    const passage = async () => {
      // Moteur de règles : coupures en attente de l'arrêt (retentées, ou expirées).
      const c = await coupures.execute()
      if (c.issued + c.failed + c.expired > 0) {
        this.logger.info(
          `règles : ${c.issued} coupure(s) émise(s), ${c.failed} refusée(s), ${c.expired} expirée(s), ${c.waiting} en attente`
        )
      }
      const r = await scan.execute()
      if (r.recorded > 0) {
        this.logger.info(
          `${r.offlineTrackers} tracker(s) hors ligne, ${r.expiredSubscriptions} abonnement(s) expiré(s) : ` +
            `${r.recorded} événement(s), ${r.alertsCreated} alerte(s), ${r.incidentsCreated} incident(s)`
        )
      }
    }

    if (!this.watch) {
      await passage()
      return this.terminate()
    }

    const arreter = () => {
      this.#arret = true
    }
    process.once('SIGINT', arreter)
    process.once('SIGTERM', arreter)
    while (!this.#arret) {
      try {
        await passage()
      } catch (err) {
        this.logger.error(`passage en échec : ${(err as Error).message}`)
      }
      await new Promise((resolve) => setTimeout(resolve, 60_000))
    }
    this.logger.info('arrêt demandé : surveillance arrêtée proprement')
    await this.terminate()
  }
}
