/**
 * ZONES GÉOGRAPHIQUES — types en dur.
 *
 * Une seule sorte de zone (migration 050) : plus de zone autorisée ou
 * interdite. Toute zone active est surveillée à l'entrée ET à la sortie ; le
 * moteur de règles choisit l'événement (« entrée de zone » / « sortie de zone »)
 * — `geofenceAlerts` dans rule_policy.
 */
/*
Interface definissant la latitude ou la longitude
*/
export interface LatLng {
  lat: number
  lng: number
}

/*
Type de zone pour le geofencing : une seule sorte, `zone` (migration 050 ;
était autorisé ou interdit). Les sites restent `poi` dans la même table.
*/
export const GEOFENCE_KINDS = ['zone'] as const
export type GeofenceKind = (typeof GEOFENCE_KINDS)[number]

/*
Type de geofence soit cercle ou polygon
*/
export const GEOFENCE_SHAPES = ['circle', 'polygon'] as const
export type GeofenceShape = (typeof GEOFENCE_SHAPES)[number]

/** Rayon minimal d'une zone circulaire (mètres). */
//rayon minimal d'une zone circulaire soit 50m
export const MIN_CIRCLE_RADIUS_M = 50

/** Nombre minimal de sommets d'un polygone. */
/*
rayon minimal pour créer un polygon soit 3 points
*/
export const MIN_POLYGON_POINTS = 3

/** Géométrie à contrôler (`geofenceProblem`). */
/*
Interface pour créer un brouillon pour la géometrie
*/
export interface GeofenceDraft {
  name: string
  shape: GeofenceShape
  center: LatLng | null
  radiusM: number | null
  points: readonly LatLng[]
}
