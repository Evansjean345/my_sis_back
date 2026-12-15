import {
  LIVE_TRAIL_MAX_FUTURE_SECONDS,
  LIVE_TRAIL_SECONDS,
} from '#domain/telemetry/code_legacy/live_trail/live_trail'

/**
 * =========================================================================
 *  TRACE DYNAMIQUE — règles (fonctions pures)
 * =========================================================================
 *
 *   - seules les positions VALIDES et TEMPS RÉEL (pas de rattrapage Store &
 *     Forward) entrent dans la trace ;
 *   - la trace ne garde que les 30 dernières secondes (horodatage GPS) ;
 *   - aucune position n'est inventée : pas d'interpolation, une coordonnée
 *     inexploitable est écartée.
 */

/** Point de la trace dynamique, tel que diffusé et renvoyé par l'API. */
export interface LiveTrailPoint {
  latitude: number
  longitude: number
  speedKph: number | null
  /** ISO 8601 — horodatage GPS. */
  recordedAt: string
}

/** Lecture de télémétrie, vue par la trace (sous-ensemble de `TelemetryReading`). */
export interface LiveTrailReading {
  isLive: boolean
  latitude: number
  longitude: number
  speedKph: number | null
  recordedAt: Date
}

/** Début de la fenêtre de la trace. */
export function liveTrailSince(now: Date): Date {
  return new Date(now.getTime() - LIVE_TRAIL_SECONDS * 1000)
}

function coordonneesExploitables(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  )
}

function dansLaFenetre(recordedAt: number, now: Date): boolean {
  return (
    Number.isFinite(recordedAt) &&
    recordedAt >= liveTrailSince(now).getTime() &&
    recordedAt <= now.getTime() + LIVE_TRAIL_MAX_FUTURE_SECONDS * 1000
  )
}

/** Points de trace d'un lot de lectures : valides, temps réel, des 30 dernières secondes. */
export function liveTrailPointsOf(
  readings: readonly LiveTrailReading[],
  now: Date
): LiveTrailPoint[] {
  return liveTrailWindow(
    readings
      .filter((r) => r.isLive && coordonneesExploitables(r.latitude, r.longitude))
      .map((r) => ({
        latitude: r.latitude,
        longitude: r.longitude,
        speedKph: r.speedKph,
        recordedAt: r.recordedAt.toISOString(),
      })),
    now
  )
}

/**
 * Trace à afficher : points des 30 dernières secondes, dans l'ordre GPS, un
 * seul point par horodatage.
 */
export function liveTrailWindow(points: readonly LiveTrailPoint[], now: Date): LiveTrailPoint[] {
  const vus = new Set<number>()
  return points
    .map((p) => ({ p, t: Date.parse(p.recordedAt) }))
    .filter(({ p, t }) => dansLaFenetre(t, now) && coordonneesExploitables(p.latitude, p.longitude))
    .sort((a, b) => a.t - b.t)
    .filter(({ t }) => (vus.has(t) ? false : (vus.add(t), true)))
    .map(({ p }) => p)
}
