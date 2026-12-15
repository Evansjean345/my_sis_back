import { Ok, type DomainError, type Result } from '#domain/kernel'
import type { Clock, UseCase } from '#application/ports'
import type { LiveTrailCache } from '#application/telemetry/ports'
import { LIVE_TRAIL_SECONDS } from '#domain/telemetry/code_legacy/live_trail/live_trail'
import {
  liveTrailSince,
  liveTrailWindow,
  type LiveTrailPoint,
} from '#domain/telemetry/live_trail_policy'

export interface GetVehicleLiveTrailInput {
  /** Véhicule dont l'accès a déjà été vérifié (périmètre de l'appelant). */
  vehicleId: string
}

export interface VehicleLiveTrail {
  vehicleId: string
  /** Durée de la trace (30 s). */
  durationSeconds: number
  /** Heure du serveur : le navigateur aligne l'expiration des points dessus. */
  serverTime: string
  /** Points des 30 dernières secondes, dans l'ordre GPS. */
  points: LiveTrailPoint[]
}

/**
 * =========================================================================
 *  CAS D'USAGE — Trace dynamique d'un véhicule (30 dernières secondes)
 * =========================================================================
 *
 * Lue à la sélection du véhicule en supervision, après une reconnexion du
 * flux temps réel ou un rechargement de la page : la trace s'affiche tout de
 * suite, puis les positions diffusées en direct la prolongent.
 *
 * Lecture du cache temporaire seulement : aucune donnée historique n'est
 * créée ni lue (`positions`, trajets, rapports).
 */
export class GetVehicleLiveTrail implements UseCase<GetVehicleLiveTrailInput, VehicleLiveTrail> {
  constructor(
    private readonly cache: LiveTrailCache,
    private readonly clock: Clock
  ) {}

  async execute(input: GetVehicleLiveTrailInput): Promise<Result<VehicleLiveTrail, DomainError>> {
    const now = this.clock.now()
    const points = await this.cache.read(input.vehicleId, liveTrailSince(now))
    return Ok({
      vehicleId: input.vehicleId,
      durationSeconds: LIVE_TRAIL_SECONDS,
      serverTime: now.toISOString(),
      points: liveTrailWindow(points, now),
    })
  }
}
