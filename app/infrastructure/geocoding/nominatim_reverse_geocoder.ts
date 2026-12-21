import {
  type GeoPoint,
  GeocoderUnavailableError,
  type ReverseGeocodeResult,
  type ReverseGeocoder,
} from '#application/geocoding/ports'
import { formatAddressLabel } from '#domain/geocoding/address_policy'

export interface NominatimSettings {
  /** URL du serveur, ex. http://nominatim:8080 (service Docker). */
  url: string
  language: string
  timeoutMs: number
}

interface ReponseReverse {
  error?: string
  display_name?: string
  address?: Record<string, string>
}

/**
 * =========================================================================
 *  NOMINATIM — `GET /reverse` (serveur auto-hébergé)
 * =========================================================================
 *
 *   /reverse?format=jsonv2&lat=…&lon=…&zoom=18&addressdetails=1&accept-language=fr
 *
 * `zoom=18` : niveau « bâtiment / rue », le plus précis. Une réponse
 * `{ "error": "Unable to geocode" }` (HTTP 200) signifie « aucune adresse
 * ici » : ce n'est PAS une panne. Toute autre anomalie (réseau, délai,
 * HTTP ≠ 200, JSON illisible) lève `GeocoderUnavailableError`.
 */
export class NominatimReverseGeocoder implements ReverseGeocoder {
  constructor(private readonly settings: NominatimSettings) {}

  async reverse(p: GeoPoint): Promise<ReverseGeocodeResult> {
    const url = new URL(
      'reverse',
      this.settings.url.endsWith('/') ? this.settings.url : `${this.settings.url}/`
    )
    url.search = new URLSearchParams({
      'format': 'jsonv2',
      'lat': String(p.latitude),
      'lon': String(p.longitude),
      'zoom': '18',
      'addressdetails': '1',
      'accept-language': this.settings.language,
    }).toString()

    let reponse: Response
    try {
      reponse = await fetch(url, {
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'SISBM-CORE/1.0 (geocodage inverse)',
        },
        signal: AbortSignal.timeout(this.settings.timeoutMs),
      })
    } catch (err) {
      throw new GeocoderUnavailableError(`Nominatim injoignable : ${(err as Error).message}`)
    }
    if (!reponse.ok) {
      throw new GeocoderUnavailableError(`Nominatim a répondu HTTP ${reponse.status}`)
    }

    let corps: ReponseReverse
    try {
      corps = (await reponse.json()) as ReponseReverse
    } catch {
      throw new GeocoderUnavailableError('Réponse Nominatim illisible')
    }
    if (corps.error || !corps.address) return { status: 'not_found' }

    const label = formatAddressLabel(corps.address) ?? corps.display_name?.trim() ?? null
    return label ? { status: 'found', label, components: corps.address } : { status: 'not_found' }
  }
}
