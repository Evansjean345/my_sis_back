import { test } from '@japa/runner'
import { missingPartitionOf } from '#infrastructure/persistence/partition_maintenance'
import { MqttTelemetryTransport } from '#infrastructure/gateways/flespi/mqtt_transport'

/** L'erreur PostgreSQL relevée le 1er décembre 2026 (journal de `sisbm:ingest`). */
function erreurPartition(table: string, cle: string, valeur: string) {
  return Object.assign(
    new Error(`INSERT INTO ${table} … - no partition of relation "${table}" found for row`),
    {
      code: '23514',
      table,
      detail: `Partition key of the failing row contains (${cle}) = (${valeur}).`,
    }
  )
}

const config = {
  host: 'localhost',
  port: 1883,
  tls: false,
  clientId: 'test',
  topics: ['t'],
  qos: 1 as const,
  reconnectPeriodMs: 1000,
  connectTimeoutMs: 1000,
  receiveMaximum: 10,
  sessionExpirySeconds: 60,
  maxAttempts: 2,
}

test.group('Partitions mensuelles — erreur « no partition »', () => {
  test('table et mois lus dans l’erreur PostgreSQL', ({ assert }) => {
    const r = missingPartitionOf(
      erreurPartition('ingest_messages', 'received_at', '2026-12-01 09:13:32.008+00')
    )
    assert.equal(r?.table, 'ingest_messages')
    assert.equal(r?.at.toISOString(), '2026-12-01T00:00:00.000Z')
    assert.equal(
      missingPartitionOf(erreurPartition('positions', 'recorded_at', '2025-05-14 22:01:00+00'))
        ?.table,
      'positions'
    )
  })

  test('autres erreurs : pas une partition manquante', ({ assert }) => {
    assert.isNull(
      missingPartitionOf(Object.assign(new Error('check violation'), { code: '23514' }))
    )
    assert.isNull(missingPartitionOf(Object.assign(new Error('duplicate'), { code: '23505' })))
    assert.isNull(
      missingPartitionOf(erreurPartition('events', 'occurred_at', '2026-12-01 00:00:00+00'))
    )
    assert.isNull(missingPartitionOf(null))
  })
})

test.group('Transport MQTT — réparation avant quarantaine', () => {
  const traiter = (t: MqttTelemetryTransport, handler: () => Promise<void>) =>
    new Promise<string>((resolve) => {
      ;(t as any).traiter(handler, 'flespi/message/gw/devices/1', '{}', (e?: Error) =>
        resolve(e ? `erreur:${e.message}` : 'acquitté')
      )
    })

  test('partition manquante : réparée, trame retraitée puis acquittée', async ({ assert }) => {
    let appels = 0
    let reparations = 0
    const t = new MqttTelemetryTransport({
      ...config,
      repair: async () => {
        reparations += 1
        return true
      },
    })
    const issue = await traiter(t, async () => {
      appels += 1
      if (appels === 1)
        throw erreurPartition('ingest_messages', 'received_at', '2026-12-01 09:13:32+00')
    })
    assert.equal(issue, 'acquitté')
    assert.equal(appels, 2)
    assert.equal(reparations, 1)
  })

  test('erreur non réparable : quarantaine inchangée', async ({ assert }) => {
    let appels = 0
    const t = new MqttTelemetryTransport({ ...config, repair: async () => false })
    const issue = await traiter(t, async () => {
      appels += 1
      throw Object.assign(new Error('valeur invalide'), { code: '22P02' })
    })
    assert.equal(issue, 'acquitté') // quarantaine = acquittée sans retraitement
    assert.equal(appels, 1)
  })

  test('réparation sans effet : 3 essais au plus, puis quarantaine', async ({ assert }) => {
    let appels = 0
    const t = new MqttTelemetryTransport({ ...config, repair: async () => true })
    await traiter(t, async () => {
      appels += 1
      throw erreurPartition('ingest_messages', 'received_at', '2026-12-01 09:13:32+00')
    })
    assert.equal(appels, 4)
  })
})
