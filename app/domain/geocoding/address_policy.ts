/**
 * =========================================================================
 *  GÉOCODAGE INVERSE — règles pures (sans réseau)
 * =========================================================================
 *
 * Nominatim (OpenStreetMap) renvoie une adresse découpée en composants
 * (`road`, `suburb`, `city`…). On en tire un libellé court, lisible par un
 * gestionnaire de flotte en Côte d'Ivoire :
 *
 *   « 12 Boulevard Latrille, Deux Plateaux, Cocody, Abidjan »
 *
 *   1. la voie (numéro + nom), si OSM la connaît ;
 *   2. le quartier (le plus précis disponible) ;
 *   3. la commune / l'arrondissement (`city_district`, `suburb`…) ;
 *   4. la ville (ou bourg, village) ;
 *   5. le pays, seulement hors de Côte d'Ivoire.
 *
 * À Abidjan, beaucoup de rues n'ont pas de nom dans OSM : le libellé commence
 * alors au quartier ou à la commune, ce qui reste exploitable.
 */

/** Composants d'adresse Nominatim (`address` d'une réponse `/reverse`). */
export type AddressComponents = Partial<Record<string, string>>

/** Pays par défaut : son nom n'est pas répété dans les libellés. */
export const HOME_COUNTRY_CODE = 'ci'

const VOIES = [
  'road',
  'pedestrian',
  'footway',
  'cycleway',
  'path',
  'track',
  'square',
  'place',
] as const
const QUARTIERS = [
  'neighbourhood',
  'quarter',
  'residential',
  'hamlet',
  'isolated_dwelling',
  'croft',
] as const
const COMMUNES = ['suburb', 'city_district', 'borough', 'district'] as const
const VILLES = [
  'city',
  'town',
  'village',
  'municipality',
  'county',
  'state_district',
  'state',
] as const

const premier = (c: AddressComponents, cles: readonly string[]) => {
  for (const k of cles) {
    const v = c[k]?.trim()
    if (v) return v
  }
  return null
}

/**
 * Libellé court d'une adresse ; `null` si aucun composant exploitable
 * (en mer, zone non cartographiée).
 */
export function formatAddressLabel(c: AddressComponents): string | null {
  const voie = premier(c, VOIES)
  const numero = c.house_number?.trim()
  const parties = [
    voie ? (numero ? `${numero} ${voie}` : voie) : null,
    premier(c, QUARTIERS),
    premier(c, COMMUNES),
    premier(c, VILLES),
    c.country_code && c.country_code.toLowerCase() !== HOME_COUNTRY_CODE
      ? (c.country?.trim() ?? null)
      : null,
  ]
  // Sans doublon (« Cocody, Cocody ») ni vide, dans l'ordre.
  const vues = new Set<string>()
  const libelle = parties.filter((p): p is string => {
    if (!p) return false
    const cle = p.toLocaleLowerCase('fr')
    if (vues.has(cle)) return false
    vues.add(cle)
    return true
  })
  return libelle.length ? libelle.join(', ') : null
}

/** Coordonnées WGS84 valides (latitude ±90, longitude ±180, pas le point 0,0). */
export function isGeocodable(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180 &&
    !(latitude === 0 && longitude === 0)
  )
}

/**
 * Clé de cache : coordonnées arrondies à `decimals` décimales (4 ≈ 11 m,
 * 3 ≈ 110 m à l'équateur). Deux positions voisines partagent la même adresse.
 */
export function coordinateKey(latitude: number, longitude: number, decimals: number): string {
  return `${latitude.toFixed(decimals)},${longitude.toFixed(decimals)}`
}
