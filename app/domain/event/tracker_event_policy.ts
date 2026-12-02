/*
codes des évènements
*/
import type { EventCode } from '#domain/event/code_legacy/event/event_codes'
/*
seuils de détection
*/
import type { EventThresholds } from '#domain/event/code_legacy/event/event_thresholds'
/*
interfaces des évènements
*/
import type {
  DetectedEvent,
  EventRecovery,
  EventSubject,
  GeofenceHit,
  TrackerContext,
  TrackerDetection,
  TrackerEventState,
  TrackerSignals,
} from '#domain/event/code_legacy/event/event_types'
/*
point GPS d'un évènement
*/
import { locationOf } from '#domain/event/event_policy'

/**
 * =========================================================================
 *  DÉTECTION DES ÉVÉNEMENTS SUR LES TRAMES DU BOÎTIER — fonctions pures
 * =========================================================================
 *
 * Entrée : la mémoire du boîtier (`TrackerEventState`) et ses trames,
 * normalisées (`TrackerSignals` : aucun nom de champ flespi ici). Sortie :
 * les événements constatés, les retours à la normale et la nouvelle mémoire.
 *
 * Un ÉTAT ne fait un événement qu'au moment où il APPARAÎT : une antenne
 * coupée sur 300 trames = un événement, pas 300. Sa disparition est un
 * « retour à la normale » qui résout l'alerte automatiquement.
 *
 * Correspondance avec la trame flespi (cf. `FlespiFrameParser`) :
 *   power.cut.alarm            → coupure de l'alimentation principale
 *   shutdown.alarm             → déconnexion du tracker GPS
 *   overspeeding.event / vitesse > limitation générale → excès de vitesse
 *   engine.ignition.status     → contact ON / OFF ; + mouvement → démarrage moteur
 *   vehicle.state.bitmask      → coupure moteur (relais)
 *   position.valid = false     → perte du signal GPS (prolongée : GPS indisponible)
 *   gnss/gps.antenna.cut       → antenne GPS déconnectée
 *   gsm.signal.level = 0, gsm.mcc = 0, trame reçue en différé → perte GSM
 *   external.powersource.voltage / battery.level → batterie faible, tension anormale
 *   horodatage dans le futur, coordonnées hors limites → erreur de transmission
 *   position + zones / sites   → entrée / sortie de zone, arrivée / départ d'un site
 *   vitesse nulle prolongée    → stationnement prolongé
 */

/** Mémoire d'un boîtier jamais vu. */
/*
fonction de traitement pour initialiser l'état d'un boîtier jamais vu
*/
export function initialTrackerState(): TrackerEventState {
  return {
    lastRecordedAt: null,
    ignition: null,
    engineBlocked: null,
    running: false,
    powerCut: false,
    shutdown: false,
    gpsAntennaCut: false,
    overspeed: false,
    gpsLostSince: null,
    gpsUnavailable: false,
    gsmLost: false,
    batteryLow: false,
    voltageAbnormal: false,
    stoppedSince: null,
    stopReported: false,
    offline: false,
    inside: [],
  }
}

/** Sujet des événements d'un boîtier : son véhicule, à défaut le boîtier. */
/*
sujet d'évènement d'un boîtier : son véhicule, à défaut le boîtier
*/
function subjectOf(ctx: TrackerContext): EventSubject {
  return ctx.vehicleId
    ? { type: 'vehicle', id: ctx.vehicleId }
    : { type: 'device', id: ctx.deviceId }
}

const MINUTE = 60_000

/**
 * Analyse les trames d'un boîtier, dans l'ordre chronologique. Les trames
 * antérieures ou égales à la dernière trame analysée sont ignorées (rejeu
 * Store & Forward déjà vu).
 */
export function detectTrackerEvents(
  ctx: TrackerContext,
  previous: TrackerEventState | null,
  frames: readonly TrackerSignals[],
  thresholds: EventThresholds
): TrackerDetection {
  let state: TrackerEventState = previous ?? initialTrackerState()
  const events: DetectedEvent[] = []
  const recoveries: EventRecovery[] = []
  const subject = subjectOf(ctx)

  const ordered = [...frames].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime())

  for (const f of ordered) {
    const at = f.recordedAt
    const location = f.isValidFix ? locationOf(f.latitude, f.longitude) : null
    const emit = (
      code: EventCode,
      extra: Partial<
        Pick<DetectedEvent, 'thresholdValue' | 'actualValue' | 'detail' | 'geofenceId' | 'payload'>
      > = {}
    ) => {
      events.push({
        code,
        organizationId: ctx.organizationId,
        vehicleId: ctx.vehicleId,
        deviceId: ctx.deviceId,
        geofenceId: extra.geofenceId ?? null,
        occurredAt: at,
        location,
        speedKph: f.speedKph,
        thresholdValue: extra.thresholdValue ?? null,
        actualValue: extra.actualValue ?? null,
        subject,
        detail: extra.detail ?? null,
        payload: extra.payload ?? {},
        dedupKey: [code, ctx.deviceId, at.getTime(), extra.geofenceId ?? ''].join(':'),
      })
    }
    const recover = (code: EventCode) =>
      recoveries.push({ code, organizationId: ctx.organizationId, subject, at })

    // ---- Erreur de transmission : trame inexploitable, rien d'autre n'en est tiré.
    const avanceMs = at.getTime() - f.receivedAt.getTime()
    const horsLimites = Math.abs(f.latitude) > 90 || Math.abs(f.longitude) > 180
    if (avanceMs > thresholds.maxClockAheadSeconds * 1000 || horsLimites) {
      emit('transmission_error', {
        detail: horsLimites ? 'coordonnées hors limites' : 'horodatage dans le futur',
        payload: { recordedAt: at.toISOString(), receivedAt: f.receivedAt.toISOString() },
      })
      continue
    }

    // ---- Déjà analysée (rejeu) : ignorée.
    if (state.lastRecordedAt && at.getTime() <= new Date(state.lastRecordedAt).getTime()) continue

    const next: { -readonly [K in keyof TrackerEventState]: TrackerEventState[K] } = {
      ...state,
      lastRecordedAt: at.toISOString(),
    }

    // ---- Le boîtier parle : il n'est plus hors ligne.
    if (state.offline) {
      recover('tracker_offline')
      next.offline = false
    }

    // ---- Alarmes du boîtier (front montant = événement, retombée = retour à la normale).
    const alarme = (
      valeur: boolean | null,
      cle: 'powerCut' | 'shutdown' | 'gpsAntennaCut',
      code: EventCode
    ) => {
      if (valeur === true && !state[cle]) {
        emit(code)
        next[cle] = true
      } else if (valeur === false && state[cle]) {
        recover(code)
        next[cle] = false
      }
    }
    alarme(f.alarms.powerCut, 'powerCut', 'power_cut')
    alarme(f.alarms.shutdown, 'shutdown', 'tracker_disconnected')
    alarme(f.alarms.gpsAntennaCut, 'gpsAntennaCut', 'gps_antenna_disconnected')

    // ---- Excès de vitesse : signalé par le boîtier ou vitesse > limitation générale.
    const exces = f.alarms.overspeed === true || f.speedKph > thresholds.overspeedKph
    if (exces && !state.overspeed) {
      emit('overspeed', { thresholdValue: thresholds.overspeedKph, actualValue: f.speedKph })
      next.overspeed = true
    } else if (!exces && state.overspeed) {
      recover('overspeed')
      next.overspeed = false
    }

    // ---- Contact ON / OFF : seulement un CHANGEMENT d'un état connu.
    if (f.ignition !== null) {
      if (state.ignition !== null && f.ignition !== state.ignition) {
        emit(f.ignition ? 'ignition_on' : 'ignition_off')
      }
      next.ignition = f.ignition
    }

    // ---- Démarrage moteur : contact mis ET véhicule en mouvement (pas sur la
    //      toute première trame : l'état précédent est inconnu).
    const contact = f.ignition ?? state.ignition
    const roule = contact === true && (f.speedKph > thresholds.idleSpeedKph || f.movement === true)
    if (roule && !state.running && state.lastRecordedAt !== null) emit('engine_start')
    next.running = contact === true ? roule || state.running : false

    // ---- Coupure moteur : relais qui passe en position coupée.
    if (f.engineBlocked !== null) {
      if (f.engineBlocked && state.engineBlocked === false) emit('engine_cut')
      next.engineBlocked = f.engineBlocked
    }

    // ---- GPS : perte du signal, puis indisponibilité prolongée.
    if (!f.isValidFix) {
      const depuis = state.gpsLostSince ?? at.toISOString()
      if (!state.gpsLostSince) emit('gps_signal_lost')
      next.gpsLostSince = depuis
      const minutes = (at.getTime() - new Date(depuis).getTime()) / MINUTE
      if (!state.gpsUnavailable && minutes >= thresholds.gpsUnavailableMinutes) {
        emit('gps_unavailable', {
          thresholdValue: thresholds.gpsUnavailableMinutes,
          actualValue: Math.round(minutes),
        })
        next.gpsUnavailable = true
      }
    } else if (state.gpsLostSince) {
      recover('gps_signal_lost')
      if (state.gpsUnavailable) recover('gps_unavailable')
      next.gpsLostSince = null
      next.gpsUnavailable = false
    }

    // ---- GSM : signal nul, aucun opérateur, ou trame stockée puis envoyée en différé.
    const retardS = (f.receivedAt.getTime() - at.getTime()) / 1000
    const gsmPerdu = f.gsmSignal === 0 || f.gsm?.mcc === 0 || retardS > thresholds.gsmBacklogSeconds
    if (gsmPerdu && !state.gsmLost) {
      emit('gsm_lost', {
        detail:
          retardS > thresholds.gsmBacklogSeconds
            ? `trame reçue avec ${Math.round(retardS)} s de retard`
            : null,
        actualValue: Math.round(retardS),
      })
      next.gsmLost = true
    } else if (!gsmPerdu && state.gsmLost) {
      recover('gsm_lost')
      next.gsmLost = false
    }

    // ---- Alimentation : tension anormale, batterie faible.
    const v = f.externalVoltageV
    if (v !== null) {
      const anormale = v < thresholds.minSupplyVolts || v > thresholds.maxSupplyVolts
      if (anormale && !state.voltageAbnormal) {
        emit('abnormal_voltage', { actualValue: v })
        next.voltageAbnormal = true
      } else if (!anormale && state.voltageAbnormal) {
        recover('abnormal_voltage')
        next.voltageAbnormal = false
      }
    }
    const faible =
      v !== null
        ? v >= thresholds.minSupplyVolts && v < thresholds.vehicleBatteryLowVolts
        : f.batteryPct !== null
          ? f.batteryPct <= thresholds.trackerBatteryLowPct
          : null
    if (faible === true && !state.batteryLow) {
      emit('vehicle_battery_low', {
        thresholdValue:
          v !== null ? thresholds.vehicleBatteryLowVolts : thresholds.trackerBatteryLowPct,
        actualValue: v ?? f.batteryPct,
      })
      next.batteryLow = true
    } else if (faible === false && state.batteryLow) {
      recover('vehicle_battery_low')
      next.batteryLow = false
    }

    // ---- Stationnement prolongé.
    if (f.speedKph <= thresholds.idleSpeedKph) {
      const depuis = state.stoppedSince ?? at.toISOString()
      next.stoppedSince = depuis
      const minutes = (at.getTime() - new Date(depuis).getTime()) / MINUTE
      if (!state.stopReported && minutes >= thresholds.prolongedStopMinutes) {
        emit('parking_duration', {
          thresholdValue: thresholds.prolongedStopMinutes,
          actualValue: Math.round(minutes),
        })
        next.stopReported = true
      }
    } else {
      if (state.stopReported) recover('parking_duration')
      next.stoppedSince = null
      next.stopReported = false
    }

    // ---- Zones et sites : seulement sur une position valide.
    if (f.geofences) {
      const avant = new Map(state.inside.map((g) => [g.id, g]))
      const apres = new Map(f.geofences.map((g) => [g.id, g]))
      for (const g of f.geofences) {
        if (!avant.has(g.id)) {
          emit(g.kind === 'site' ? 'site_entry' : 'geofence_entry', {
            geofenceId: g.id,
            detail: g.name,
          })
        }
      }
      for (const g of state.inside) {
        if (!apres.has(g.id)) {
          emit(g.kind === 'site' ? 'site_exit' : 'geofence_exit', {
            geofenceId: g.id,
            detail: g.name,
          })
        }
      }
      next.inside = f.geofences.map((g): GeofenceHit => ({ id: g.id, name: g.name, kind: g.kind }))
    }

    state = next
  }

  return { events, recoveries, state }
}

/**
 * Tracker hors ligne : aucune trame depuis `trackerOfflineMinutes`. Un seul
 * événement par silence ; la prochaine trame le résout (`detectTrackerEvents`).
 */
export function detectOfflineTracker(
  ctx: TrackerContext,
  previous: TrackerEventState | null,
  lastSeenAt: Date | null,
  now: Date,
  thresholds: EventThresholds
): { event: DetectedEvent | null; state: TrackerEventState } {
  const state = previous ?? initialTrackerState()
  if (!lastSeenAt || state.offline) return { event: null, state }
  const minutes = (now.getTime() - lastSeenAt.getTime()) / MINUTE
  if (minutes < thresholds.trackerOfflineMinutes) return { event: null, state }
  return {
    event: {
      code: 'tracker_offline',
      organizationId: ctx.organizationId,
      vehicleId: ctx.vehicleId,
      deviceId: ctx.deviceId,
      geofenceId: null,
      occurredAt: now,
      location: null,
      speedKph: null,
      thresholdValue: thresholds.trackerOfflineMinutes,
      actualValue: Math.round(minutes),
      subject: subjectOf(ctx),
      detail: `aucune trame depuis ${Math.round(minutes)} min`,
      payload: { lastSeenAt: lastSeenAt.toISOString() },
      dedupKey: `tracker_offline:${ctx.deviceId}:${lastSeenAt.getTime()}`,
    },
    state: { ...state, offline: true },
  }
}
