import redis from '@adonisjs/redis/services/main'
import logger from '@adonisjs/core/services/logger'
import type { GeoPoint, ReverseGeocodeResult, ReverseGeocoder } from '#application/geocoding/ports'
import { coordinateKey } from '#domain/geocoding/address_policy'

export interface GeocodingCacheSettings {
  language: string
  /** Décimales des coordonnées dans la clé (4 ≈ 11 m). */
  precision: number
  /** Durée de vie d'une adresse trouvée. */
  ttlSeconds: number
}

/** « Aucune adresse ici » : retenté au bout d'un jour (la carte OSM évolue). */
const TTL_INTROUVABLE_S = 86_400

/**
 * =========================================================================
 *  CACHE REDIS DU GÉOCODAGE INVERSE
 * =========================================================================
 *
 * Clé `geocode:<langue>:<lat>,<lon>` (préfixe `sisbm:` de la connexion) sur
 * des coordonnées arrondies : un véhicule garé, un dépôt, un client visité
 * chaque jour ne sont géocodés qu'une fois. Partagé entre l'API et le worker.
 *
 * Au mieux : Redis en panne → appel direct au géocodeur, jamais d'erreur.
 * Une panne du géocodeur n'est jamais mise en cache.
 */
export class CachedReverseGeocoder implements ReverseGeocoder {
  constructor(
    private readonly inner: ReverseGeocoder,
    private readonly settings: GeocodingCacheSettings
  ) {}

  async reverse(p: GeoPoint): Promise<ReverseGeocodeResult> {
    const cle = `geocode:${this.settings.language}:${coordinateKey(p.latitude, p.longitude, this.settings.precision)}`
    try {
      const enCache = await redis.get(cle)
      if (enCache) return JSON.parse(enCache) as ReverseGeocodeResult
    } catch (err) {
      logger.warn({ err }, '[geocoding] cache Redis illisible : appel direct')
    }

    const r = await this.inner.reverse(p)
    try {
      await redis.set(
        cle,
        JSON.stringify(r),
        'EX',
        r.status === 'found' ? this.settings.ttlSeconds : TTL_INTROUVABLE_S
      )
    } catch (err) {
      logger.warn({ err }, '[geocoding] écriture du cache Redis impossible')
    }
    return r
  }
}
