import {
  ADDRESS_TARGET_KINDS,
  type AddressTargetKind,
  type AddressTargetRepository,
  GeocoderUnavailableError,
  type ReverseGeocoder,
} from '#application/geocoding/ports'
import { isGeocodable } from '#domain/geocoding/address_policy'

export interface FillAddressesReport {
  byKind: Record<AddressTargetKind, { found: number; notFound: number; skipped: number }>
  /** Passage arrêté : le serveur Nominatim ne répondait plus. */
  unavailable: boolean
  durationMs: number
}

/** Échecs consécutifs du serveur avant d'abandonner le passage. */
const ECHECS_MAX = 3

/**
 * =========================================================================
 *  REMPLISSAGE DES ADRESSES MANQUANTES (un passage)
 * =========================================================================
 *
 * Ordre : dernières positions (supervision, le plus visible), arrivées puis
 * départs de trajets, événements — `limitPerKind` cibles au plus par type et
 * par passage, les plus récentes d'abord : un historique ancien se rattrape
 * progressivement sans saturer le serveur.
 *
 * Les requêtes sont SÉQUENTIELLES (un serveur Nominatim local répond en
 * quelques millisecondes ; le cache Redis évite les doublons). Si le serveur
 * ne répond plus, le passage s'arrête : rien n'est écrit, tout sera retenté.
 */
export class FillMissingAddresses {
  constructor(
    private readonly geocoder: ReverseGeocoder,
    private readonly targets: AddressTargetRepository
  ) {}

  async execute(input: {
    limitPerKind: number
    kinds?: readonly AddressTargetKind[]
  }): Promise<FillAddressesReport> {
    const debut = Date.now()
    const byKind = Object.fromEntries(
      ADDRESS_TARGET_KINDS.map((k) => [k, { found: 0, notFound: 0, skipped: 0 }])
    ) as FillAddressesReport['byKind']
    let echecs = 0

    for (const kind of input.kinds ?? ADDRESS_TARGET_KINDS) {
      const cibles = await this.targets.pending(kind, input.limitPerKind)
      for (const cible of cibles) {
        if (!isGeocodable(cible.latitude, cible.longitude)) {
          await this.targets.save(cible, null)
          byKind[kind].skipped++
          continue
        }
        try {
          const r = await this.geocoder.reverse(cible)
          echecs = 0
          await this.targets.save(cible, r.status === 'found' ? r.label : null)
          byKind[kind][r.status === 'found' ? 'found' : 'notFound']++
        } catch (err) {
          if (!(err instanceof GeocoderUnavailableError)) throw err
          if (++echecs >= ECHECS_MAX) {
            return { byKind, unavailable: true, durationMs: Date.now() - debut }
          }
        }
      }
    }
    return { byKind, unavailable: false, durationMs: Date.now() - debut }
  }
}
