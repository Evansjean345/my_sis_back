import { test } from '@japa/runner'
import type { TransactionScope } from '#domain/kernel'
import type {
  IngestMessageRepository,
  PositionRepository,
  TripRepository,
} from '#domain/telemetry/repositories/telemetry_repositories'
import type { NormalizedReading } from '#domain/telemetry/entities/telemetry_reading'
import type { Trip } from '#domain/telemetry/entities/trip'
import type {
  DeviceResolver,
  LiveTrailCache,
  RealtimeBroadcaster,
  TelemetryFrame,
} from '#application/telemetry/ports'
import { IngestTelemetryFrames } from '#application/telemetry/use_cases/ingest_telemetry_frames'
import { GetVehicleLiveTrail } from '#application/telemetry/use_cases/get_vehicle_live_trail'
import { InMemoryLiveTrailCache } from '#infrastructure/realtime/redis_live_trail_cache'
import { LIVE_TRAIL_SECONDS } from '#domain/telemetry/code_legacy/live_trail/live_trail'
import {
  liveTrailPointsOf,
  liveTrailSince,
  liveTrailWindow,
  type LiveTrailPoint,
} from '#domain/telemetry/live_trail_policy'

const ORG = '11111111-1111-4111-8111-111111111111'
const VEHICULE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const BOITIER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const NOW = new Date('2026-12-15T16:00:00.000Z')

/** Instant à `s` secondes de NOW (négatif : passé). */
const t = (s: number) => new Date(NOW.getTime() + s * 1000)

const point = (s: number, lat = 5.3): LiveTrailPoint => ({
  latitude: lat,
  longitude: -4,
  speedKph: 40,
  recordedAt: t(s).toISOString(),
})

test.group('trace dynamique · règles', () => {
  test('la trace dure 30 secondes', ({ assert }) => {
    assert.equal(LIVE_TRAIL_SECONDS, 30)
    assert.equal(liveTrailSince(NOW).toISOString(), t(-30).toISOString())
  })

  test('seules les positions valides, temps réel et récentes entrent dans la trace', ({
    assert,
  }) => {
    const lecture = (s: number, over: Partial<{ isLive: boolean; latitude: number }> = {}) => ({
      isLive: true,
      latitude: 5.3,
      longitude: -4,
      speedKph: 40,
      recordedAt: t(s),
      ...over,
    })
    const points = liveTrailPointsOf(
      [
        lecture(-5),
        lecture(-10),
        lecture(-3, { isLive: false }), // rattrapage ou position invalide
        lecture(-45), // plus de 30 s
        lecture(-2, { latitude: 0 }), // équateur (0, -4) : coordonnée exploitable, gardée
        lecture(60), // horloge du boîtier en avance : écartée
      ],
      NOW
    )
    assert.deepEqual(
      points.map((p) => p.recordedAt),
      [t(-10), t(-5), t(-2)].map((d) => d.toISOString())
    )
  })

  test('aucune position inventée : coordonnées inexploitables écartées', ({ assert }) => {
    const points = liveTrailWindow(
      [
        { ...point(-4), latitude: 0, longitude: 0 },
        { ...point(-3), latitude: Number.NaN },
        { ...point(-2), latitude: 95 },
        point(-1),
      ],
      NOW
    )
    assert.deepEqual(
      points.map((p) => p.recordedAt),
      [t(-1).toISOString()]
    )
  })

  test('ordre GPS, un point par horodatage', ({ assert }) => {
    const points = liveTrailWindow([point(-1), point(-8), point(-1, 6), point(-4)], NOW)
    assert.deepEqual(
      points.map((p) => p.recordedAt),
      [t(-8), t(-4), t(-1)].map((d) => d.toISOString())
    )
  })
})

test.group('trace dynamique · lecture (GetVehicleLiveTrail)', () => {
  test('rend les 30 dernières secondes avec l’heure du serveur', async ({ assert }) => {
    const cache = new InMemoryLiveTrailCache()
    await cache.append(VEHICULE, [point(-50), point(-20), point(-2)], t(-40))
    const r = await new GetVehicleLiveTrail(cache, { now: () => NOW }).execute({
      vehicleId: VEHICULE,
    })
    assert.isTrue(r.ok)
    if (!r.ok) return
    assert.equal(r.value.durationSeconds, 30)
    assert.equal(r.value.serverTime, NOW.toISOString())
    assert.deepEqual(
      r.value.points.map((p) => p.recordedAt),
      [t(-20), t(-2)].map((d) => d.toISOString())
    )
  })

  test('véhicule à l’arrêt depuis plus de 30 s : trace vide', async ({ assert }) => {
    const cache = new InMemoryLiveTrailCache()
    await cache.append(VEHICULE, [point(-40), point(-35)], t(-35))
    const r = await new GetVehicleLiveTrail(cache, { now: () => NOW }).execute({
      vehicleId: VEHICULE,
    })
    assert.deepEqual(r.ok ? r.value.points : null, [])
  })
})

// =========================================================================
//  Ingestion → trace dynamique (diffusion + cache), jamais historisée
// =========================================================================

function trame(seconde: number, over: Partial<TelemetryFrame> = {}): TelemetryFrame {
  return {
    ident: '861234567890001',
    externalId: `lt-${seconde}`,
    recordedAt: t(seconde),
    receivedAt: NOW,
    latitude: 5.3 + seconde * 0.0001,
    longitude: -4,
    altitudeM: null,
    speedKph: 40,
    headingDeg: 0,
    satellites: 9,
    hdop: 0.8,
    isValidFix: true,
    ignition: true,
    movement: true,
    engineBlocked: null,
    gsmSignal: 20,
    batteryPct: 90,
    externalVoltageV: null,
    raw: {},
    ...over,
  }
}

function monter(opts: { cache?: LiveTrailCache; vehicleId?: string | null } = {}) {
  const diffusions: Array<Record<string, unknown>> = []
  const tx: TransactionScope = { raw: null, collect: () => {} }
  const broadcaster: RealtimeBroadcaster = {
    publishPosition: async (_org, payload) => void diffusions.push(payload),
  }
  const resolver: DeviceResolver = {
    resolve: async () => ({
      deviceId: BOITIER,
      organizationId: ORG,
      vehicleId: opts.vehicleId === undefined ? VEHICULE : opts.vehicleId,
      hasRelay: true,
      flespiDeviceId: 1,
    }),
    invalidate: async () => {},
  }
  const journal: IngestMessageRepository = {
    record: async () => {},
    findPending: async () => [],
    markProcessed: async () => {},
    markRejected: async () => {},
  }
  const positions: PositionRepository = {
    insertBatch: async (r: NormalizedReading[]) => r.length,
    findLastValidFix: async () => null,
    attachToTrip: async () => 0,
  }
  let ouvert: Trip | null = null
  const trips: TripRepository = {
    findOpenByVehicle: async () => ouvert,
    save: async (trip: Trip) => {
      ouvert = trip.status === 'open' ? trip : null
    },
    findStale: async () => [],
  }
  let n = 0
  const ingestion = new IngestTelemetryFrames(
    { run: async (h) => h(tx) },
    journal,
    positions,
    { upsert: async () => {} },
    trips,
    resolver,
    broadcaster,
    { now: () => NOW },
    { generate: () => `eeeeeeee-eeee-4eee-8eee-${String(++n).padStart(12, '0')}` },
    {
      maxHdop: 5,
      minSatellites: 4,
      maxPlausibleSpeedKph: 220,
      maxClockSkewSeconds: 300,
      backlogThresholdSeconds: 120,
      tripIdleTimeoutSeconds: 600,
      tripMaxDurationHours: 24,
      tripMinDistanceMeters: 50,
      idleSpeedThresholdKph: 3,
    },
    undefined,
    undefined,
    opts.cache
  )
  return { ingestion, diffusions }
}

test.group('trace dynamique · ingestion', () => {
  test('toutes les positions du lot sont diffusées et mises en cache, pas seulement la dernière', async ({
    assert,
  }) => {
    const cache = new InMemoryLiveTrailCache()
    const { ingestion, diffusions } = monter({ cache })
    await ingestion.execute({ frames: [trame(-6), trame(-4), trame(-2)] })

    assert.lengthOf(diffusions, 1)
    const trace = diffusions[0].trail as LiveTrailPoint[]
    assert.deepEqual(
      trace.map((p) => p.recordedAt),
      [t(-6), t(-4), t(-2)].map((d) => d.toISOString())
    )
    // La position diffusée reste la dernière.
    assert.equal(diffusions[0].recordedAt, t(-2).toISOString())
    assert.lengthOf(cache.points.get(VEHICULE) ?? [], 3)
  })

  test('sans fix GPS ni rattrapage : rien d’inventé dans la trace', async ({ assert }) => {
    const cache = new InMemoryLiveTrailCache()
    const { ingestion, diffusions } = monter({ cache })
    await ingestion.execute({
      frames: [trame(-8), trame(-5, { isValidFix: false, latitude: 0, longitude: 0 }), trame(-3)],
    })
    const trace = (diffusions[0]?.trail ?? []) as LiveTrailPoint[]
    assert.deepEqual(
      trace.map((p) => p.recordedAt),
      [t(-8), t(-3)].map((d) => d.toISOString())
    )

    // Trames en différé (Store & Forward) : pas de trace.
    const cache2 = new InMemoryLiveTrailCache()
    const { ingestion: rattrapage } = monter({ cache: cache2 })
    await rattrapage.execute({ frames: [trame(-600), trame(-590)] })
    assert.isUndefined(cache2.points.get(VEHICULE))
  })

  test('boîtier non rattaché à un véhicule : aucune trace', async ({ assert }) => {
    const cache = new InMemoryLiveTrailCache()
    const { ingestion } = monter({ cache, vehicleId: null })
    await ingestion.execute({ frames: [trame(-3), trame(-1)] })
    assert.equal(cache.points.size, 0)
  })

  test('une panne du cache ne fait jamais échouer l’ingestion', async ({ assert }) => {
    const enPanne: LiveTrailCache = {
      append: async () => {
        throw new Error('Redis indisponible')
      },
      read: async () => [],
    }
    const { ingestion } = monter({ cache: enPanne })
    const r = await ingestion.execute({ frames: [trame(-3), trame(-1)] })
    assert.isTrue(r.ok)
    if (r.ok) assert.equal(r.value.persisted, 2)
  })
})
