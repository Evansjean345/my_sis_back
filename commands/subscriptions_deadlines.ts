import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * =========================================================================
 *  node ace sisbm:subscriptions:deadlines — ÉCHÉANCES DES SOUSCRIPTIONS
 * =========================================================================
 *
 * Rappels e-mail automatiques avant la fin d'une souscription (J-30, J-7,
 * J-1), puis, la date de fin passée, FIN AUTOMATIQUE (`terminated`,
 * `ended_reason = expired`) et avis de fin. Le client final est prévenu, et
 * son distributeur aussi s'il en a un (migration 040).
 *
 *   node ace sisbm:subscriptions:deadlines                 # un passage (cron quotidien)
 *   node ace sisbm:subscriptions:deadlines --watch         # service : un passage par heure
 *   node ace sisbm:subscriptions:deadlines --dry-run       # simulation, rien n'est écrit ni envoyé
 *   node ace sisbm:subscriptions:deadlines --date=2026-12-31
 *
 * Rejouer un passage est sans danger : chaque rappel a sa clé d'idempotence.
 * Une SEULE instance agit à la fois (verrou Redis, comme le moteur planifié).
 */
export default class SubscriptionsDeadlines extends BaseCommand {
  static commandName = 'sisbm:subscriptions:deadlines'
  static description =
    'Échéances des souscriptions : rappels J-30 / J-7 / J-1, fin automatique et avis de fin'
  static options: CommandOptions = { startApp: true, staysAlive: true }

  @flags.boolean({
    description: 'Boucle : un passage toutes les SUBSCRIPTION_DEADLINES_INTERVAL_SECONDS',
  })
  declare watch: boolean

  @flags.boolean({ description: "Simulation : n'écrit rien et n'envoie rien" })
  declare dryRun: boolean

  @flags.string({ description: 'Jour de référence AAAA-MM-JJ (rattrapage, recette)' })
  declare date: string

  #arret = false
  #jeton = `${process.pid}-${Math.random().toString(36).slice(2)}`

  async run() {
    const { default: sisbmConfig } = await import('#config/sisbm')
    const { ProcessSubscriptionDeadlines } =
      await import('#application/billing/use_cases/process_subscription_deadlines')
    const { default: redis } = await import('@adonisjs/redis/services/main')

    if (this.date && !/^\d{4}-\d{2}-\d{2}$/.test(this.date)) {
      this.logger.error('--date attend une date AAAA-MM-JJ')
      this.exitCode = 1
      return this.terminate()
    }

    const config = sisbmConfig.subscriptions
    if (!config.reminderEmails) {
      this.logger.warning(
        'SUBSCRIPTION_REMINDERS_ENABLED=false : fin automatique seulement, aucun e-mail'
      )
    }
    const traitement = await this.app.container.make(ProcessSubscriptionDeadlines)
    const cleVerrou = 'sisbm:subscriptions:deadlines:lock'
    const dureeVerrouMs = Math.max(config.watchIntervalSeconds * 2, 600) * 1000

    const passage = async () => {
      if (!this.dryRun && !(await this.prendreVerrou(redis, cleVerrou, dureeVerrouMs))) {
        this.logger.warning('une autre instance détient le verrou : passage ignoré')
        return
      }
      const debut = Date.now()
      const r = await traitement.execute({ today: this.date || undefined, dryRun: this.dryRun })
      if (!r.ok) {
        this.logger.error(`${r.error.code} : ${r.error.message}`)
        return
      }
      const rapport = r.value
      for (const e of rapport.entries) {
        if (e.action === 'none') continue
        const quoi =
          e.action === 'expired'
            ? 'terminée (échue)'
            : `rappel J-${e.stage} (${e.daysLeft} j restants)`
        this.logger.info(
          `${e.reference} — ${e.organizationName} — fin ${e.endDate} : ${quoi}` +
            (rapport.dryRun
              ? ' [simulation]'
              : ` · ${e.sent} envoyé(s), ${e.duplicates} déjà parti(s), ${e.failed} échec(s)`)
        )
      }
      this.logger.info(
        `${rapport.today} : ${rapport.evaluated} échéance(s) examinée(s), ${rapport.expired} terminée(s), ` +
          `${rapport.remindersSent} rappel(s) et ${rapport.endedNoticesSent} avis de fin envoyé(s), ` +
          `${rapport.failed} échec(s) — ${Date.now() - debut} ms${rapport.dryRun ? ' [simulation]' : ''}`
      )
    }

    const arreter = async () => {
      if (this.#arret) return
      this.#arret = true
      await this.libererVerrou(redis, cleVerrou).catch(() => undefined)
      await this.terminate()
    }
    process.on('SIGINT', () => void arreter())
    process.on('SIGTERM', () => void arreter())

    if (!this.watch) {
      await passage().catch((err) => {
        this.logger.error(`passage interrompu : ${(err as Error).message}`)
        this.exitCode = 1
      })
      return arreter()
    }

    this.logger.info(
      `échéances surveillées : un passage toutes les ${config.watchIntervalSeconds} s`
    )
    while (!this.#arret) {
      await passage().catch((err) =>
        this.logger.error(`passage interrompu : ${(err as Error).message}`)
      )
      await new Promise((r) => setTimeout(r, config.watchIntervalSeconds * 1000))
    }
  }

  /** SET NX PX, renouvelé à chaque passage par son détenteur. */
  private async prendreVerrou(
    redis: {
      set: (...args: any[]) => Promise<unknown>
      get: (k: string) => Promise<string | null>
      pexpire: (k: string, ms: number) => Promise<unknown>
    },
    cle: string,
    dureeMs: number
  ): Promise<boolean> {
    const pris = await redis.set(cle, this.#jeton, 'PX', dureeMs, 'NX')
    if (pris === 'OK') return true
    if ((await redis.get(cle)) === this.#jeton) {
      await redis.pexpire(cle, dureeMs)
      return true
    }
    return false
  }

  private async libererVerrou(
    redis: { get: (k: string) => Promise<string | null>; del: (k: string) => Promise<unknown> },
    cle: string
  ) {
    if ((await redis.get(cle)) === this.#jeton) await redis.del(cle)
  }
}
