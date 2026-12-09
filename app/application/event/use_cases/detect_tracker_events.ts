import type { TelemetryFrame } from '#application/telemetry/dto/telemetry_frame'
import type { TrackerEventSink } from '#application/telemetry/ports'
import type {
  GeofenceLocator,
  RuleEngineSink,
  TrackerEventStateStore,
} from '#application/event/ports'
import type { RecordEvents, RecordEventsOutput } from '#application/event/use_cases/record_events'
import type { EventThresholds } from '#domain/event/code_legacy/event/event_thresholds'
import type {
  GeofenceHit,
  TrackerContext,
  TrackerDetection,
  TrackerEventState,
  TrackerSignals,
} from '#domain/event/code_legacy/event/event_types'
import { locationOf } from '#domain/event/event_policy'
import { detectTrackerEvents } from '#domain/event/tracker_event_policy'

/** Trame normalisée → signaux du domaine (zones et sites : `null` si position invalide). */
/*
Trame normalisée → signaux du domaine (zones et sites : `null` si position invalide) --- IGNORE ---
*/
export function trackerSignalsOf(
  frame: TelemetryFrame,
  geofences: readonly GeofenceHit[] | null
): TrackerSignals {
  return {
    recordedAt: frame.recordedAt,
    receivedAt: frame.receivedAt,
    latitude: frame.latitude,
    longitude: frame.longitude,
    speedKph: Math.max(0, frame.speedKph ?? 0),
    isValidFix: frame.isValidFix,
    ignition: frame.ignition,
    movement: frame.movement ?? frame.alarms?.movement ?? null,
    engineBlocked: frame.engineBlocked,
    batteryPct: frame.batteryPct,
    externalVoltageV: frame.externalVoltageV,
    gsmSignal: frame.gsmSignal,
    alarms: {
      powerCut: frame.alarms?.powerCut ?? null,
      shutdown: frame.alarms?.shutdown ?? null,
      gpsAntennaCut: frame.alarms?.gpsAntennaCut ?? null,
      overspeed: frame.alarms?.overspeed ?? null,
    },
    gsm: frame.gsm ? { mcc: frame.gsm.mcc, cellId: frame.gsm.cellId, lac: frame.gsm.lac } : null,
    geofences,
  }
}

/**
 * =========================================================================
 *  CAS D'USAGE — Événements des trames du boîtier
 * =========================================================================
 *
 * Appelé par l'ingestion (`IngestTelemetryFrames`) pour chaque lot d'un
 * boîtier connu, TOUTES trames comprises (sans fix GPS, en différé…) :
 *
 *   ① zones et sites contenant les positions valides (une requête par lot) ;
 *   ② détection dans le domaine (`detectTrackerEvents`) avec la mémoire du boîtier ;
 *   ③ enregistrement (`RecordEvents`) : alertes, incidents, résolutions ;
 *   ④ nouvelle mémoire enregistrée ;
 *   ⑤ moteur de règles (facultatif) : événements enregistrés, arrêt en
 *     cours du véhicule et vitesse de chaque trame ; les coupures en attente sont retentées une fois les
 *     positions du lot enregistrées (`afterPositions`).
 *
 * Au mieux : une erreur ici est signalée (`onError`) mais n'interrompt jamais
 * l'ingestion des positions.
 */
export class DetectTrackerEvents implements TrackerEventSink {
  constructor(
    private readonly states: TrackerEventStateStore,
    private readonly geofences: GeofenceLocator,
    private readonly recorder: RecordEvents,
    private readonly thresholds: EventThresholds,
    private readonly onError: (err: unknown, deviceId: string) => void = () => {},
    /** Moteur de règles (migration 042) : notifications et coupures des règles du client. */
    private readonly rules?: RuleEngineSink
  ) {}

  /** Positions du lot enregistrées par l'ingestion : coupures des règles retentées. */
  async afterPositions(input: {
    device: { deviceId: string; organizationId: string; vehicleId: string | null }
  }): Promise<void> {
    if (!this.rules || !input.device.vehicleId) return
    try {
      await this.rules.afterPositions({ vehicleId: input.device.vehicleId })
    } catch (err) {
      this.onError(err, input.device.deviceId)
    }
  }

  async onFrames(input: {
    device: { deviceId: string; organizationId: string; vehicleId: string | null }
    frames: readonly TelemetryFrame[]
    positionTrusted?: (frame: TelemetryFrame) => boolean
  }): Promise<void> {
    try {
      await this.execute(input)
    } catch (err) {
      this.onError(err, input.device.deviceId)
    }
  }

  async execute(input: {
    device: { deviceId: string; organizationId: string; vehicleId: string | null }
    frames: readonly TelemetryFrame[]
    /** Position retenue par le filtre qualité ; absent = toute position valide. */
    positionTrusted?: (frame: TelemetryFrame) => boolean
  }): Promise<RecordEventsOutput | null> {
    if (input.frames.length === 0) return null
    const ctx: TrackerContext = {
      organizationId: input.device.organizationId,
      deviceId: input.device.deviceId,
      vehicleId: input.device.vehicleId,
    }

    // ① Zones et sites : positions valides ET retenues par le filtre qualité,
    //   une requête pour le lot.
    const fiable = (f: TelemetryFrame) => f.isValidFix && (input.positionTrusted?.(f) ?? true)
    const valides = input.frames
      .map((frame, index) => ({
        frame,
        index,
        point: fiable(frame) ? locationOf(frame.latitude, frame.longitude) : null,
      }))
      .filter((v): v is typeof v & { point: { lat: number; lng: number } } => v.point !== null)
    const hits = valides.length
      ? await this.geofences.locate(
          ctx.organizationId,
          valides.map((v) => v.point)
        )
      : []
    const parTrame = new Map<number, GeofenceHit[]>()
    valides.forEach((v, i) => parTrame.set(v.index, hits[i] ?? []))

    const signals = input.frames.map((frame, index) =>
      trackerSignalsOf(frame, parTrame.get(index) ?? null)
    )

    // ② Détection pure, ③ enregistrement, ④ mémoire.
    const previous = await this.states.load(ctx.deviceId)
    const detection = detectTrackerEvents(ctx, previous, signals, this.thresholds)
    const out = await this.recorder.execute({
      events: detection.events,
      recoveries: detection.recoveries,
    })
    await this.states.save(ctx, detection.state)
    if (this.rules && ctx.vehicleId) {
      await this.regles(ctx, ctx.vehicleId, previous, detection, out)
      // Vitesse de conduite : chaque trame fiable, avec les zones de sa position (portée « zone »).
      await this.rules.onSpeed({
        organizationId: ctx.organizationId,
        vehicleId: ctx.vehicleId,
        // Trames sans position fiable écartées : leur vitesse ne l'est pas non plus.
        samples: input.frames.flatMap((frame, index) => {
          const zones = parTrame.get(index)
          if (!frame.isValidFix || !zones) return []
          return [
            {
              at: frame.recordedAt,
              speedKph: frame.speedKph,
              zoneIds: zones.filter((z) => z.kind === 'zone').map((z) => z.id),
            },
          ]
        }),
      })
    }
    return out
  }

  /** ⑤ Règles du client : événements tout juste enregistrés, puis arrêt du véhicule. */
  private async regles(
    ctx: TrackerContext,
    vehicleId: string,
    previous: TrackerEventState | null,
    detection: TrackerDetection,
    out: RecordEventsOutput
  ): Promise<void> {
    const enregistres = detection.events.flatMap((event, i) => {
      const eventId = out.outcomes[i]?.eventId
      return eventId ? [{ event, eventId }] : []
    })
    if (enregistres.length > 0) {
      await this.rules!.onEvents({ events: enregistres, source: 'tracker' })
    }

    const derniere = detection.state.lastRecordedAt
    if (!derniere) return
    const at = new Date(derniere)
    const depuis = detection.state.stoppedSince ?? previous?.stoppedSince ?? null
    if (!depuis) return
    const debut = new Date(depuis)
    // Arrêt en cours, ou terminé dans ce lot (le véhicule est reparti).
    const termine = detection.state.stoppedSince === null
    await this.rules!.onStop({
      organizationId: ctx.organizationId,
      vehicleId,
      stoppedSince: debut,
      minutes: Math.max(0, (at.getTime() - debut.getTime()) / 60_000),
      ended: termine,
      at,
    })
  }
}
