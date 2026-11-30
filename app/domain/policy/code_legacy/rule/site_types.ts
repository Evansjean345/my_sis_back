import type { LatLng } from '#domain/policy/code_legacy/rule/geofence_types'

/**
 * SITES (POINTS D'INTÉRÊT) — types en dur.
 *
 * Un site est un point placé sur la carte (écran « Zones géographiques »,
 * bouton « Nouveau point d'intérêt »). Il sert aux règles « entrée de site »
 * et « sortie de site ».
 *
 * Stockage : table `geofences`, `kind = 'poi'` (déjà prévu par la migration
 * 005), en cercle autour du point : un véhicule « entre » dans le site quand
 * il passe à moins de `SITE_RADIUS_M` mètres.
 */

/*
rayon de détection d'un site par défaut soit 100m
*/
export const SITE_RADIUS_M = 100

/** Bornes du rayon de détection d'un site (mètres). */
export const SITE_RADIUS_MIN_M = 20
export const SITE_RADIUS_MAX_M = 5_000

/** Couleur d'affichage d'un site sur la carte. */
export const SITE_COLOR = '#dc2626'

/** Site à contrôler (`siteProblem`). */
export interface SiteDraft {
  name: string
  position: LatLng | null
  radiusM: number
}
