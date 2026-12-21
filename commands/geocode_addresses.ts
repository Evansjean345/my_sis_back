import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * =========================================================================
 *  node ace sisbm:geocode:addresses — ADRESSES DES POSITIONS
 * =========================================================================
 *
 * Remplit en arrière-plan les adresses manquantes à partir du serveur
 * Nominatim AUTO-HÉBERGÉ (service Docker `nominatim`, NOMINATIM_URL) :
 *
 *   - dernière position de chaque véhicule (supervision) ;
 *   - départ et arrivée des trajets ;
 *   - lieu des événements (excès de vitesse, zones, points d'intérêt…).
 *
 *   node ace sisbm:geocode:addresses --watch             # service : un passage toutes les 30 s
 *   node ace sisbm:geocode:addresses                     # un seul passage
 *   node ace sisbm:geocode:addresses --kind=trip_start   # un seul type de cible
 *
 * PROCESSUS SÉPARÉ de l'ingestion : une panne ou une lenteur de Nominatim
 * ne retarde jamais l'enregistrement des positions. Une seule instance agit
 * à la fois (verrou Redis). Aucun appel à flespi.
 */
export default class GeocodeAddresses extends BaseCommand {
  static commandName = 'sisbm:geocode:addresses'
  static description =
    'Géocodage inverse des positions (Nominatim auto-hébergé) : trajets, événements, supervision'

  static options: CommandOptions = { startApp: true, staysAlive: true }

  @flags.boolean({ description: 'Boucle : un passage toutes les GEOCODING_INTERVAL_SECONDS' })
  declare watch: boolean

  @flags.string({ description: 'Un seul type : last_position, trip_start, trip_end ou event' })
  declare kind: string

  #arret = false
  #jeton = `${process.pid}-${Math.random().toString(36).slice(2)}`

  async run() {
    const { default: sisbmConfig } = await import('#config/sisbm')
    const { FillMissingAddresses } =
      await import('#application/geocoding/use_cases/fill_missing_addresses')
    const { ADDRESS_TARGET_KINDS } = await import('#application/geocoding/ports')
    const { default: redis } = await import('@adonisjs/redis/services/main')
    const geo = sisbmConfig.geocoding

    if (!geo.url) {
      this.logger.error(
        'NOMINATIM_URL absent : géocodage désactivé (voir docker/docker-compose.yml, service nominatim)'
      )
      this.exitCode = 1
      return this.terminate()
    }
    const kinds = this.kind ? [this.kind] : undefined
    if (kinds && !(ADDRESS_TARGET_KINDS as readonly string[]).includes(kinds[0])) {
      this.logger.error(`--kind inconnu : ${this.kind} (${ADDRESS_TARGET_KINDS.join(', ')})`)
      this.exitCode = 1
      return this.terminate()
    }

    const remplir = await this.app.container.make(FillMissingAddresses)
    const cleVerrou = 'sisbm:geocode:addresses:lock'
    const dureeVerrouMs = Math.max(geo.intervalSeconds * 4, 120) * 1000

    const passage = async () => {
      if (!(await this.prendreVerrou(redis, cleVerrou, dureeVerrouMs))) {
        this.logger.warning('une autre instance détient le verrou : passage ignoré')
        return
      }
      const r = await remplir.execute({
        limitPerKind: geo.batchSize,
        kinds: kinds as (typeof ADDRESS_TARGET_KINDS)[number][] | undefined,
      })
      const detail = Object.entries(r.byKind)
        .filter(([, c]) => c.found + c.notFound + c.skipped > 0)
        .map(
          ([k, c]) => `${k} ${c.found}✓ ${c.notFound}∅${c.skipped ? ` ${c.skipped} ignoré(s)` : ''}`
        )
        .join(' · ')
      if (r.unavailable) {
        this.logger.warning(
          `Nominatim ne répond pas (${geo.url}) : passage interrompu, nouvel essai au prochain`
        )
      }
      if (detail) this.logger.info(`${detail} — ${r.durationMs} ms`)
    }

    const arreter = async () => {
      if (this.#arret) return
      this.#arret = true
      await this.libererVerrou(redis, cleVerrou).catch(() => undefined)
      this.logger.info('géocodage arrêté')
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
      `géocodage démarré (${geo.url}) : un passage toutes les ${geo.intervalSeconds} s`
    )
    while (!this.#arret) {
      await passage().catch((err) =>
        this.logger.error(`passage interrompu : ${(err as Error).message}`)
      )
      await new Promise((r) => setTimeout(r, geo.intervalSeconds * 1000))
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
    if ((await redis.set(cle, this.#jeton, 'PX', dureeMs, 'NX')) === 'OK') return true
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
