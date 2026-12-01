import { test } from '@japa/runner'
import { EVENT_CATALOGUE } from '#domain/event/code_legacy/event/event_catalogue'
import { EVENT_CODES, type EventCode } from '#domain/event/code_legacy/event/event_codes'
import { EVENT_FAMILIES } from '#domain/event/code_legacy/event/event_families'
import { DEFAULT_EVENT_THRESHOLDS } from '#domain/event/code_legacy/event/event_thresholds'
import type { GeofenceHit, TrackerSignals } from '#domain/event/code_legacy/event/event_types'
import { RULE_TRIGGERS } from '#domain/policy/code_legacy/rule/rule_event_types'
import {
  alertStatusProblem,
  eventCodesOf,
  planEvent,
  remoteCommandFailedEvent,
  scheduleViolationEvent,
  subscriptionExpiredEvent,
  systemEvent,
  systemEventOfAuditAction,
} from '#domain/event/event_policy'
import {
  detectOfflineTracker,
  detectTrackerEvents,
  initialTrackerState,
} from '#domain/event/tracker_event_policy'
import { trackerSignalsOf } from '#application/event/use_cases/detect_tracker_events'
import { FlespiFrameParser } from '#infrastructure/gateways/flespi/flespi_frame_parser'

const ctx = {
  organizationId: '11111111-1111-4111-8111-111111111111',
  deviceId: '22222222-2222-4222-8222-222222222222',
  vehicleId: '33333333-3333-4333-8333-333333333333',
}
const T = DEFAULT_EVENT_THRESHOLDS
const codes = (events: { code: EventCode }[]) => events.map((e) => e.code)

/** Trame normalisée de base : boîtier en ligne, tout est normal. */
function trame(minutes: number, champs: Partial<TrackerSignals> = {}): TrackerSignals {
  const recordedAt = new Date(Date.UTC(2026, 11, 1, 8, 0) + minutes * 60_000)
  return {
    recordedAt,
    receivedAt: new Date(recordedAt.getTime() + 2000),
    latitude: 5.37,
    longitude: -3.96,
    speedKph: 40,
    isValidFix: true,
    ignition: true,
    movement: true,
    engineBlocked: false,
    batteryPct: 100,
    externalVoltageV: 12.6,
    gsmSignal: 20,
    alarms: { powerCut: false, shutdown: false, gpsAntennaCut: false, overspeed: false },
    gsm: { mcc: 612, cellId: 0, lac: 0 },
    geofences: [],
    ...champs,
  }
}

/** La trame d'exemple transmise (flespi, MV730). */
const TRAME_EXEMPLE = {
  'battery.level': 100,
  'channel.id': 1442013,
  'defense.active.status': true,
  'device.id': 8965965,
  'device.name': 'Véhicule AB-123-CD',
  'device.type.id': 1198,
  'engine.ignition.status': false,
  'gsm.cellid': 0,
  'gsm.lac': 0,
  'gsm.mcc': 612,
  'gsm.mnc': 5,
  'ident': '7301151405',
  'message.type': 'V1',
  'movement.event': true,
  'overspeeding.event': true,
  'peer': '196.192.123.211:59438',
  'position.direction': 131,
  'position.latitude': 5.37047,
  'position.longitude': -3.963057,
  'position.speed': 0,
  'position.valid': false,
  'power.cut.alarm': true,
  'protocol.id': 325,
  'server.timestamp': 1789334344.23777,
  'shutdown.alarm': true,
  'timestamp': 1789330539,
  'vehicle.state': 'FFFFFBFF',
  'vehicle.state.bitmask': 4294966271,
  'vendor.code': 'HQ',
  'vibration.alarm': true,
}

test.group('Événements — catalogue (fichier Excel du 29/11)', () => {
  test('36 événements, 5 familles, dans l’ordre du fichier', ({ assert }) => {
    assert.lengthOf(EVENT_CODES, 36)
    assert.deepEqual(
      EVENT_FAMILIES.map((f) => eventCodesOf(f).length),
      [2, 7, 4, 9, 14]
    )
    assert.deepEqual(Object.keys(EVENT_CATALOGUE), [...EVENT_CODES])
  })

  test('colonne « Alerte » : tous les événements', ({ assert }) => {
    assert.isTrue(EVENT_CODES.every((c) => EVENT_CATALOGUE[c].alert))
  })

  test('colonne « Moteur de règles » : les 7 événements de conduite = les 7 règles', ({
    assert,
  }) => {
    const moteur = EVENT_CODES.filter((c) => EVENT_CATALOGUE[c].ruleEngine)
    assert.deepEqual(moteur, eventCodesOf('driving'))
    assert.sameMembers(moteur, [...RULE_TRIGGERS])
  })

  test('colonne « Gestion incident » : sécurité, techniques (sauf batterie) et système', ({
    assert,
  }) => {
    const incident = EVENT_CODES.filter((c) => EVENT_CATALOGUE[c].incident)
    // « Batterie véhicule faible » : alerte seule dans le fichier.
    assert.sameMembers(incident, [
      ...eventCodesOf('security'),
      ...eventCodesOf('technical').filter((c) => c !== 'vehicle_battery_low'),
      ...eventCodesOf('system'),
    ])
    assert.lengthOf(incident, 24)
    assert.isTrue(incident.every((c) => EVENT_CATALOGUE[c].incidentCategory !== null))
    assert.isTrue(eventCodesOf('engine').every((c) => EVENT_CATALOGUE[c].incidentCategory === null))
  })

  test('intitulés et descriptions du fichier', ({ assert }) => {
    assert.equal(EVENT_CATALOGUE.tracker_disconnected.label, 'Déconnexion du tracker GPS')
    assert.equal(
      EVENT_CATALOGUE.gsm_lost.description,
      'Le tracker ne peut plus communiquer avec le réseau mobile.'
    )
    assert.equal(EVENT_CATALOGUE.subscription_expired.label, 'Abonnement expiré')
  })
})

test.group('Événements — alerte et incident automatiques', () => {
  test('conduite : alerte seule ; technique : alerte + incident', ({ assert }) => {
    const [exces, gps] = detectTrackerEvents(
      ctx,
      initialTrackerState(),
      [trame(0, { speedKph: 120, isValidFix: false })],
      T
    ).events.map(planEvent)
    assert.equal(exces.event.code, 'overspeed')
    assert.isNotNull(exces.alert)
    assert.isNull(exces.incident)
    assert.equal(gps.event.code, 'gps_signal_lost')
    assert.equal(gps.incident?.category, 'device_issue')
    assert.equal(gps.alert?.subjectKey, `vehicle:${ctx.vehicleId}`)
  })

  test('zones : une alerte par zone (clé de regroupement)', ({ assert }) => {
    const zone: GeofenceHit = { id: 'z1', name: 'Dépôt', kind: 'zone' }
    const r = detectTrackerEvents(ctx, initialTrackerState(), [trame(0, { geofences: [zone] })], T)
    assert.equal(planEvent(r.events[0]).alert?.subjectKey, `vehicle:${ctx.vehicleId}/geofence:z1`)
    assert.equal(planEvent(r.events[0]).alert?.title, 'Entrée dans une zone — Dépôt')
  })

  test('système : sujet = l’utilisateur, incident catégorie « other »', ({ assert }) => {
    const e = systemEvent({
      code: 'platform_login',
      organizationId: ctx.organizationId,
      actorId: '44444444-4444-4444-8444-444444444444',
      at: new Date(),
    })
    const plan = planEvent(e)
    assert.equal(plan.alert?.subjectKey, 'user:44444444-4444-4444-8444-444444444444')
    assert.equal(plan.incident?.category, 'other')
  })

  test('statuts d’une alerte', ({ assert }) => {
    assert.isNull(alertStatusProblem('new', 'acknowledged'))
    assert.isNull(alertStatusProblem('acknowledged', 'false_positive'))
    assert.match(alertStatusProblem('closed', 'new')!, /ne peut pas/)
    assert.match(alertStatusProblem('new', 'new')!, /déjà/)
  })
})

test.group('Événements — trame d’exemple flespi', () => {
  const [frame] = new FlespiFrameParser().parse(JSON.stringify(TRAME_EXEMPLE))

  test('le parseur lit les alarmes et le réseau GSM', ({ assert }) => {
    assert.deepEqual(frame.alarms, {
      powerCut: true,
      shutdown: true,
      overspeed: true,
      gpsAntennaCut: null,
      vibration: true,
      movement: true,
    })
    assert.deepEqual(frame.gsm, { mcc: 612, mnc: 5, cellId: 0, lac: 0 })
    assert.isFalse(frame.isValidFix)
  })

  test('événements détectés sur la trame', ({ assert }) => {
    const r = detectTrackerEvents(ctx, null, [trackerSignalsOf(frame, null)], T)
    assert.deepEqual(codes(r.events), [
      'power_cut',
      'tracker_disconnected',
      'overspeed',
      'gps_signal_lost',
      'gsm_lost',
    ])
    // trame reçue 3805 s après son horodatage : stockée pendant une coupure réseau
    assert.equal(r.events.find((e) => e.code === 'gsm_lost')?.actualValue, 3805)
    // contact OFF : état précédent inconnu, pas de « Contact OFF » inventé
    assert.notInclude(codes(r.events), 'ignition_off')
    assert.isTrue(r.state.powerCut && r.state.shutdown && r.state.gsmLost)
  })

  test('trame suivante normale : retours à la normale', ({ assert }) => {
    const r1 = detectTrackerEvents(ctx, null, [trackerSignalsOf(frame, null)], T)
    const suivante = trame(0, {
      recordedAt: new Date(frame.recordedAt.getTime() + 60_000),
      receivedAt: new Date(frame.recordedAt.getTime() + 61_000),
      speedKph: 0,
      ignition: false,
      movement: false,
      geofences: null,
    })
    const r2 = detectTrackerEvents(ctx, r1.state, [suivante], T)
    assert.deepEqual(codes(r2.events), [])
    assert.sameMembers(
      r2.recoveries.map((r) => r.code),
      ['power_cut', 'tracker_disconnected', 'overspeed', 'gps_signal_lost', 'gsm_lost']
    )
  })
})

test.group('Événements — détecteurs du boîtier', () => {
  test('une alarme fait UN événement, tant qu’elle dure', ({ assert }) => {
    const alarme = { powerCut: true, shutdown: false, gpsAntennaCut: false, overspeed: false }
    const r = detectTrackerEvents(
      ctx,
      null,
      [trame(0, { alarms: alarme }), trame(1, { alarms: alarme }), trame(2, { alarms: alarme })],
      T
    )
    assert.deepEqual(codes(r.events), ['power_cut'])
  })

  test('contact ON / OFF, démarrage moteur, coupure moteur', ({ assert }) => {
    const r = detectTrackerEvents(
      ctx,
      null,
      [
        trame(0, { ignition: false, speedKph: 0, movement: false }),
        trame(1, { ignition: true, speedKph: 0, movement: false }),
        trame(2, { ignition: true, speedKph: 30 }),
        trame(3, { ignition: false, speedKph: 0, movement: false }),
        trame(4, { ignition: false, speedKph: 0, movement: false, engineBlocked: true }),
      ],
      T
    )
    assert.deepEqual(codes(r.events), ['ignition_on', 'engine_start', 'ignition_off', 'engine_cut'])
  })

  test('GPS : perte du signal puis indisponible après 30 min', ({ assert }) => {
    const r = detectTrackerEvents(
      ctx,
      null,
      [
        trame(0, { isValidFix: false }),
        trame(10, { isValidFix: false }),
        trame(31, { isValidFix: false }),
      ],
      T
    )
    assert.deepEqual(codes(r.events), ['gps_signal_lost', 'gps_unavailable'])
  })

  test('stationnement prolongé après 60 min, résolu au départ', ({ assert }) => {
    const r = detectTrackerEvents(
      ctx,
      null,
      [
        trame(0, { speedKph: 0 }),
        trame(59, { speedKph: 0 }),
        trame(61, { speedKph: 0 }),
        trame(70),
      ],
      T
    )
    assert.deepEqual(codes(r.events), ['parking_duration'])
    assert.equal(r.events[0].actualValue, 61)
    assert.deepEqual(
      r.recoveries.map((x) => x.code),
      ['parking_duration']
    )
  })

  test('entrée / sortie de zone, arrivée / départ d’un site', ({ assert }) => {
    const zone: GeofenceHit = { id: 'z1', name: 'Dépôt', kind: 'zone' }
    const site: GeofenceHit = { id: 's1', name: 'Agence', kind: 'site' }
    const r = detectTrackerEvents(
      ctx,
      null,
      [
        trame(0, { geofences: [zone] }),
        trame(1, { geofences: [zone, site] }),
        trame(2, { geofences: null, isValidFix: false }), // position invalide : rien
        trame(3, { geofences: [] }),
      ],
      T
    )
    assert.includeMembers(codes(r.events), [
      'geofence_entry',
      'site_entry',
      'site_exit',
      'geofence_exit',
    ])
    assert.deepEqual(
      r.events.filter((e) => e.geofenceId).map((e) => `${e.code}:${e.detail}`),
      ['geofence_entry:Dépôt', 'site_entry:Agence', 'geofence_exit:Dépôt', 'site_exit:Agence']
    )
  })

  test('batterie faible, tension anormale', ({ assert }) => {
    const r = detectTrackerEvents(
      ctx,
      null,
      [trame(0, { externalVoltageV: 11.2 }), trame(1, { externalVoltageV: 36 }), trame(2)],
      T
    )
    assert.deepEqual(codes(r.events), ['vehicle_battery_low', 'abnormal_voltage'])
    assert.sameMembers(
      r.recoveries.map((x) => x.code),
      ['vehicle_battery_low', 'abnormal_voltage']
    )
  })

  test('erreur de transmission : horodatage dans le futur, mémoire inchangée', ({ assert }) => {
    const futur = trame(0)
    const r = detectTrackerEvents(
      ctx,
      null,
      [{ ...futur, receivedAt: new Date(futur.recordedAt.getTime() - 3600_000) }],
      T
    )
    assert.deepEqual(codes(r.events), ['transmission_error'])
    assert.isNull(r.state.lastRecordedAt)
  })

  test('rejeu Store & Forward : trames déjà vues ignorées', ({ assert }) => {
    const r1 = detectTrackerEvents(ctx, null, [trame(5, { isValidFix: false })], T)
    const r2 = detectTrackerEvents(ctx, r1.state, [trame(5, { isValidFix: false }), trame(1)], T)
    assert.deepEqual(codes(r2.events), [])
    assert.deepEqual(r2.recoveries, [])
  })

  test('tracker hors ligne : un événement par silence, résolu par la trame suivante', ({
    assert,
  }) => {
    const vu = new Date(Date.UTC(2026, 11, 1, 8, 0))
    const plusTard = new Date(vu.getTime() + 45 * 60_000)
    const r = detectOfflineTracker(ctx, null, vu, plusTard, T)
    assert.equal(r.event?.code, 'tracker_offline')
    assert.equal(r.event?.actualValue, 45)
    assert.isNull(detectOfflineTracker(ctx, r.state, vu, plusTard, T).event)
    const retour = detectTrackerEvents(ctx, r.state, [trame(60)], T)
    assert.deepEqual(
      retour.recoveries.map((x) => x.code),
      ['tracker_offline']
    )
  })
})

test.group('Événements — autres sources', () => {
  test('audit → événement système', ({ assert }) => {
    assert.equal(systemEventOfAuditAction('identity.user.created'), 'account_created')
    assert.equal(systemEventOfAuditAction('identity.organization.created'), 'account_created')
    assert.equal(systemEventOfAuditAction('rules.site.created'), 'settings_modified')
    assert.equal(systemEventOfAuditAction('scheduling.usage_schedule.updated'), 'settings_modified')
    assert.equal(
      systemEventOfAuditAction('security.immobilization.requested'),
      'remote_command_requested'
    )
    assert.equal(systemEventOfAuditAction('incident.opened'), 'incident_declared')
    assert.equal(systemEventOfAuditAction('incident.in_progress'), 'incident_qualified')
    assert.equal(systemEventOfAuditAction('incident.closed'), 'incident_closed')
    assert.isNull(systemEventOfAuditAction('security.engine_cut.failed'))
    assert.isNull(systemEventOfAuditAction('scheduling.enforcement.dispatch'))
  })

  test('commande échouée, conduite hors horaires, abonnement expiré', ({ assert }) => {
    const at = new Date(Date.UTC(2026, 11, 1, 22, 5, 30))
    const commande = remoteCommandFailedEvent({
      commandId: 'c1',
      organizationId: ctx.organizationId,
      deviceId: ctx.deviceId,
      vehicleId: ctx.vehicleId,
      commandType: 'engine_cut',
      errorMessage: 'timeout',
      at,
    })
    assert.equal(commande.dedupKey, 'remote_command_failed:c1')
    assert.equal(commande.detail, 'engine_cut : timeout')
    const horaires = scheduleViolationEvent({
      organizationId: ctx.organizationId,
      vehicleId: ctx.vehicleId,
      scheduleId: 's1',
      scheduleName: 'Service jour',
      reason: 'E_VEHICLE_IN_MOTION',
      at,
    })
    // une occurrence par minute au plus
    assert.equal(
      horaires.dedupKey,
      scheduleViolationEvent({
        ...horaires,
        scheduleId: 's1',
        scheduleName: null,
        reason: 'x',
        vehicleId: ctx.vehicleId,
        at: new Date(at.getTime() + 20_000),
      }).dedupKey
    )
    const abonnement = subscriptionExpiredEvent({
      subscriptionId: 'sub1',
      reference: 'SUB-2026-00001',
      organizationId: ctx.organizationId,
      endDate: '2026-11-30',
      at,
    })
    assert.equal(abonnement.subject.type, 'subscription')
    assert.equal(planEvent(abonnement).incident?.category, 'other')
  })
})
