import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import sisbmConfig from '#config/sisbm'
import { GeocoderUnavailableError } from '#application/geocoding/ports'
import { isGeocodable } from '#domain/geocoding/address_policy'
import { CachedReverseGeocoder } from '#infrastructure/geocoding/cached_reverse_geocoder'
import { reverseGeocodeValidator } from '#presentation/http/validators/telemetry/geocoding_validators'
import { authorize } from '#presentation/http/support/authorize'

/**
 * GÉOCODAGE À LA DEMANDE — `GET [/admin]/geocoding/reverse?lat=&lon=`
 *
 * Adresse d'un point quelconque (clic sur la carte, point d'un historique)
 * via le serveur Nominatim auto-hébergé, avec le même cache Redis que le
 * worker `sisbm:geocode:addresses`. Les trajets, événements et dernières
 * positions ont déjà leur adresse en base : inutile de passer par ici.
 *
 *   200 { data: { label, components, latitude, longitude } }
 *   404 E_ADDRESS_NOT_FOUND      point hors de la carte (mer, zone non cartographiée)
 *   503 E_GEOCODING_DISABLED     NOMINATIM_URL absent
 *   503 E_GEOCODER_UNAVAILABLE   serveur Nominatim injoignable
 */
@inject()
export default class GeocodingController {
  constructor(private readonly geocoder: CachedReverseGeocoder) {}

  async reverse(ctx: HttpContext) {
    await authorize(ctx, 'viewVehicles')
    const { lat, lon } = await ctx.request.validateUsing(reverseGeocodeValidator)
    if (!sisbmConfig.geocoding.url) {
      return ctx.response.serviceUnavailable({
        error: {
          code: 'E_GEOCODING_DISABLED',
          message: 'Géocodage non configuré (NOMINATIM_URL)',
          details: {},
        },
      })
    }
    if (!isGeocodable(lat, lon)) {
      return ctx.response.notFound({
        error: {
          code: 'E_ADDRESS_NOT_FOUND',
          message: 'Aucune adresse pour ce point',
          details: { lat, lon },
        },
      })
    }
    try {
      const r = await this.geocoder.reverse({ latitude: lat, longitude: lon })
      if (r.status === 'not_found') {
        return ctx.response.notFound({
          error: {
            code: 'E_ADDRESS_NOT_FOUND',
            message: 'Aucune adresse pour ce point',
            details: { lat, lon },
          },
        })
      }
      return ctx.response.ok({
        data: { label: r.label, components: r.components, latitude: lat, longitude: lon },
      })
    } catch (err) {
      if (!(err instanceof GeocoderUnavailableError)) throw err
      return ctx.response.serviceUnavailable({
        error: {
          code: err.code,
          message: 'Service d’adresses momentanément indisponible',
          details: {},
        },
      })
    }
  }
}
