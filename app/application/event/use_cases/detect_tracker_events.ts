import type { TelemetryFrame } from '#application/telemetry/dto/telemetry_frame'
import type { TrackerEventSink } from '#application/telemetry/ports'
import type { GeofenceLocator, TrackerEventStateStore } from '#application/event/ports'
import type { RecordEvents, RecordEventsOutput } from '#application/event/use_cases/record_events'
import type { EventThresholds } from '#domain/event/code_legacy/event/event_thresholds'
import type {
  GeofenceHit,
  TrackerContext,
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
 *   ④ nouvelle mémoire enregistrée.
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
    private readonly onError: (err: unknown, deviceId: string) => void = () => {}
  ) {}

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
    return out
  }
}
