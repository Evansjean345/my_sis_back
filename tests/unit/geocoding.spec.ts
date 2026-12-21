import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from '@japa/runner'
import {
  type AddressTarget,
  type AddressTargetKind,
  type AddressTargetRepository,
  GeocoderUnavailableError,
  type GeoPoint,
  type ReverseGeocodeResult,
  type ReverseGeocoder,
} from '#application/geocoding/ports'
import { FillMissingAddresses } from '#application/geocoding/use_cases/fill_missing_addresses'
import { coordinateKey, formatAddressLabel, isGeocodable } from '#domain/geocoding/address_policy'
import { NominatimReverseGeocoder } from '#infrastructure/geocoding/nominatim_reverse_geocoder'

test.group('géocodage · libellé d’adresse', () => {
  test('voie, quartier, commune, ville ; pays omis en Côte d’Ivoire', ({ assert }) => {
    assert.equal(
      formatAddressLabel({
        house_number: '12',
        road: 'Boulevard Latrille',
        neighbourhood: 'Deux Plateaux',
        suburb: 'Cocody',
        city: 'Abidjan',
        country: "Côte d'Ivoire",
        country_code: 'ci',
      }),
      '12 Boulevard Latrille, Deux Plateaux, Cocody, Abidjan'
    )
  })

  test('rue sans nom dans OSM : le libellé commence au quartier', ({ assert }) => {
    assert.equal(
      formatAddressLabel({ suburb: 'Yopougon', city: 'Abidjan', country_code: 'ci' }),
      'Yopougon, Abidjan'
    )
  })

  test('sans doublon ; pays ajouté hors de Côte d’Ivoire ; rien → null', ({ assert }) => {
    assert.equal(formatAddressLabel({ suburb: 'Cocody', city: 'cocody' }), 'Cocody')
    assert.equal(
      formatAddressLabel({ town: 'Kumasi', country: 'Ghana', country_code: 'gh' }),
      'Kumasi, Ghana'
    )
    assert.isNull(formatAddressLabel({}))
  })

  test('clé de cache arrondie et coordonnées géocodables', ({ assert }) => {
    assert.equal(coordinateKey(5.359951, -4.008256, 4), '5.3600,-4.0083')
    assert.equal(coordinateKey(5.35999, -4.00826, 4), coordinateKey(5.36001, -4.00828, 4))
    assert.isTrue(isGeocodable(5.36, -4.0))
    assert.isFalse(isGeocodable(0, 0))
    assert.isFalse(isGeocodable(95, 0))
    assert.isFalse(isGeocodable(Number.NaN, 1))
  })
})

class FakeGeocoder implements ReverseGeocoder {
  appels: GeoPoint[] = []
  constructor(private readonly reponses: Array<ReverseGeocodeResult | 'panne'>) {}
  async reverse(p: GeoPoint): Promise<ReverseGeocodeResult> {
    this.appels.push(p)
    const r = this.reponses[(this.appels.length - 1) % this.reponses.length]
    if (r === 'panne') throw new GeocoderUnavailableError('panne simulée')
    return r
  }
}

class FakeTargets implements AddressTargetRepository {
  saved: Array<{ id: string; label: string | null }> = []
  constructor(private readonly parType: Partial<Record<AddressTargetKind, AddressTarget[]>>) {}
  async pending(kind: AddressTargetKind, limit: number) {
    return (this.parType[kind] ?? []).slice(0, limit)
  }
  async save(t: AddressTarget, label: string | null) {
    this.saved.push({ id: t.id, label })
  }
}

const cible = (
  kind: AddressTargetKind,
  id: string,
  latitude = 5.36,
  longitude = -4.0
): AddressTarget => ({
  kind,
  id,
  latitude,
  longitude,
})
const trouve = (label: string): ReverseGeocodeResult => ({ status: 'found', label, components: {} })

test.group('géocodage · remplissage des adresses', () => {
  test('trouvée → libellé ; introuvable → null ; coordonnées invalides ignorées sans appel', async ({
    assert,
  }) => {
    const geocoder = new FakeGeocoder([trouve('Cocody, Abidjan'), { status: 'not_found' }])
    const cibles = new FakeTargets({
      last_position: [cible('last_position', 'v1')],
      trip_end: [cible('trip_end', 't1')],
      event: [cible('event', 'e0', 0, 0)],
    })
    const r = await new FillMissingAddresses(geocoder, cibles).execute({ limitPerKind: 10 })
    assert.deepEqual(cibles.saved, [
      { id: 'v1', label: 'Cocody, Abidjan' },
      { id: 't1', label: null },
      { id: 'e0', label: null },
    ])
    assert.lengthOf(geocoder.appels, 2)
    assert.deepInclude(r.byKind.event, { skipped: 1 })
    assert.isFalse(r.unavailable)
  })

  test('serveur en panne : rien n’est écrit, passage arrêté après 3 échecs', async ({ assert }) => {
    const geocoder = new FakeGeocoder(['panne'])
    const cibles = new FakeTargets({
      trip_start: ['a', 'b', 'c', 'd', 'e'].map((id) => cible('trip_start', id)),
      event: [cible('event', 'e1')],
    })
    const r = await new FillMissingAddresses(geocoder, cibles).execute({ limitPerKind: 10 })
    assert.isTrue(r.unavailable)
    assert.lengthOf(geocoder.appels, 3)
    assert.lengthOf(cibles.saved, 0)
  })

  test('une panne isolée n’arrête pas le passage', async ({ assert }) => {
    const geocoder = new FakeGeocoder(['panne', trouve('Plateau, Abidjan')])
    const cibles = new FakeTargets({
      trip_start: ['a', 'b', 'c'].map((id) => cible('trip_start', id)),
    })
    const r = await new FillMissingAddresses(geocoder, cibles).execute({ limitPerKind: 10 })
    assert.isFalse(r.unavailable)
    // a : panne (retentée au prochain passage) ; b : trouvée ; c : panne
    assert.deepEqual(cibles.saved, [{ id: 'b', label: 'Plateau, Abidjan' }])
  })
})

test.group('géocodage · adaptateur Nominatim (serveur HTTP simulé)', (group) => {
  let serveur: Server
  let url = ''
  let mode: 'ok' | 'introuvable' | 'erreur' | 'lent' = 'ok'
  let derniereUrl = ''

  group.setup(async () => {
    serveur = createServer((req, res) => {
      derniereUrl = req.url ?? ''
      if (mode === 'erreur') {
        res.writeHead(500).end('boom')
        return
      }
      if (mode === 'lent') return // jamais de réponse : délai dépassé
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify(
          mode === 'introuvable'
            ? { error: 'Unable to geocode' }
            : {
                display_name: 'Boulevard Latrille, Cocody, Abidjan, Côte d’Ivoire',
                address: {
                  road: 'Boulevard Latrille',
                  suburb: 'Cocody',
                  city: 'Abidjan',
                  country_code: 'ci',
                },
              }
        )
      )
    })
    await new Promise<void>((ok) => serveur.listen(0, '127.0.0.1', () => ok()))
    url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`
    return () => new Promise<void>((ok) => serveur.close(() => ok()))
  })

  test('requête /reverse en français et libellé formaté', async ({ assert }) => {
    mode = 'ok'
    const g = new NominatimReverseGeocoder({ url, language: 'fr', timeoutMs: 2000 })
    const r = await g.reverse({ latitude: 5.36, longitude: -4.0 })
    assert.deepInclude(r, { status: 'found', label: 'Boulevard Latrille, Cocody, Abidjan' })
    assert.match(
      derniereUrl,
      /^\/reverse\?format=jsonv2&lat=5\.36&lon=-4&zoom=18&addressdetails=1&accept-language=fr$/
    )
  })

  test('« Unable to geocode » : introuvable, pas une panne', async ({ assert }) => {
    mode = 'introuvable'
    const g = new NominatimReverseGeocoder({ url, language: 'fr', timeoutMs: 2000 })
    assert.deepEqual(await g.reverse({ latitude: 4.9, longitude: -3.5 }), { status: 'not_found' })
  })

  test('HTTP 500 ou délai dépassé : serveur indisponible', async ({ assert }) => {
    mode = 'erreur'
    const g = new NominatimReverseGeocoder({ url, language: 'fr', timeoutMs: 300 })
    await assert.rejects(
      () => g.reverse({ latitude: 5.36, longitude: -4.0 }),
      GeocoderUnavailableError
    )
    mode = 'lent'
    await assert.rejects(
      () => g.reverse({ latitude: 5.36, longitude: -4.0 }),
      GeocoderUnavailableError
    )
  })
})
