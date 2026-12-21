/**
 * =========================================================================
 *  GÉOCODAGE INVERSE — ports applicatifs
 * =========================================================================
 *
 * Le géocodeur est un serveur Nominatim auto-hébergé (Docker, données OSM de
 * la Côte d'Ivoire) : aucun appel à flespi ni au serveur public OSM.
 */

export interface GeoPoint {
  latitude: number
  longitude: number
}

export type ReverseGeocodeResult =
  | { status: 'found'; label: string; components: Record<string, string> }
  /** Nominatim a répondu, mais sans adresse (en mer, zone non cartographiée). */
  | { status: 'not_found' }

/** Serveur injoignable, délai dépassé ou réponse inattendue : à retenter plus tard. */
export class GeocoderUnavailableError extends Error {
  readonly code = 'E_GEOCODER_UNAVAILABLE'
}

export interface ReverseGeocoder {
  /** Lève `GeocoderUnavailableError` si le serveur ne répond pas correctement. */
  reverse(point: GeoPoint): Promise<ReverseGeocodeResult>
}

/**
 * Ce qui attend une adresse :
 *   last_position  dernière position d'un véhicule (supervision)
 *   trip_start     départ d'un trajet
 *   trip_end       arrivée d'un trajet terminé
 *   event          lieu d'un événement (excès, entrée de zone…)
 */
export const ADDRESS_TARGET_KINDS = ['last_position', 'trip_end', 'trip_start', 'event'] as const
export type AddressTargetKind = (typeof ADDRESS_TARGET_KINDS)[number]

export interface AddressTarget extends GeoPoint {
  kind: AddressTargetKind
  /** vehicle_id (last_position), trip id ou event id */
  id: string
}

export interface AddressTargetRepository {
  /** Cibles sans adresse, les plus récentes d'abord. */
  pending(kind: AddressTargetKind, limit: number): Promise<AddressTarget[]>
  /**
   * Enregistre l'adresse ; `null` = géocodée sans résultat (stockée comme
   * chaîne vide pour ne pas être retentée à chaque passage).
   */
  save(target: AddressTarget, label: string | null): Promise<void>
}
