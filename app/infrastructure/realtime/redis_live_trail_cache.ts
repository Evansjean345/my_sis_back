import redis from '@adonisjs/redis/services/main'
import logger from '@adonisjs/core/services/logger'
import type { LiveTrailCache } from '#application/telemetry/ports'
import {
  LIVE_TRAIL_SECONDS,
  LIVE_TRAIL_TTL_SECONDS,
} from '#domain/telemetry/code_legacy/live_trail/live_trail'
import type { LiveTrailPoint } from '#domain/telemetry/live_trail_policy'

/** Clé Redis d'un véhicule (connexion `main`, préfixe `sisbm:`). */
const cle = (vehicleId: string) => `live_trail:${vehicleId}`

/**
 * =========================================================================
 *  TRACE DYNAMIQUE — cache Redis temporaire
 * =========================================================================
 *
 * Un ensemble trié par véhicule, score = horodatage GPS (ms) :
 *
 *   ZADD             nouveaux points
 *   ZREMRANGEBYSCORE points de plus de 30 s retirés à chaque écriture
 *   EXPIRE 60 s      un véhicule qui n'émet plus : la clé disparaît seule
 *
 * Redis plutôt que la mémoire d'un processus : l'ingestion (`sisbm:ingest`)
 * écrit, l'API lit, ce sont deux processus. Aucune table, aucun historique.
 *
 * Au mieux : une panne de Redis n'interrompt jamais l'ingestion (écriture
 * ignorée) et la lecture rend une trace vide.
 */
export class RedisLiveTrailCache implements LiveTrailCache {
  async append(vehicleId: string, points: readonly LiveTrailPoint[], now: Date): Promise<void> {
    if (points.length === 0) return
    const key = cle(vehicleId)
    const membres = points.flatMap((p) => [Date.parse(p.recordedAt), JSON.stringify(p)])
    try {
      await redis
        .multi()
        .zadd(key, ...membres)
        .zremrangebyscore(key, '-inf', `(${now.getTime() - LIVE_TRAIL_SECONDS * 1000}`)
        .expire(key, LIVE_TRAIL_TTL_SECONDS)
        .exec()
    } catch (err) {
      logger.warn({ err, vehicleId }, '[live-trail] écriture du cache en échec — sans incidence')
    }
  }

  async read(vehicleId: string, since: Date): Promise<LiveTrailPoint[]> {
    try {
      const bruts = await redis.zrangebyscore(cle(vehicleId), since.getTime(), '+inf')
      return bruts.flatMap((brut) => {
        try {
          return [JSON.parse(brut) as LiveTrailPoint]
        } catch {
          return []
        }
      })
    } catch (err) {
      logger.warn({ err, vehicleId }, '[live-trail] lecture du cache en échec — trace vide')
      return []
    }
  }
}

/** Cache en mémoire, pour les tests. */
export class InMemoryLiveTrailCache implements LiveTrailCache {
  readonly points = new Map<string, LiveTrailPoint[]>()

  async append(vehicleId: string, points: readonly LiveTrailPoint[], now: Date): Promise<void> {
    const debut = now.getTime() - LIVE_TRAIL_SECONDS * 1000
    const tous = [...(this.points.get(vehicleId) ?? []), ...points].filter(
      (p) => Date.parse(p.recordedAt) >= debut
    )
    this.points.set(vehicleId, tous)
  }

  async read(vehicleId: string, since: Date): Promise<LiveTrailPoint[]> {
    return (this.points.get(vehicleId) ?? []).filter(
      (p) => Date.parse(p.recordedAt) >= since.getTime()
    )
  }
}
