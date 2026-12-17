import { test } from '@japa/runner'
import { DeviceCommand } from '#domain/security/entities/device_command'
import {
  ActorId,
  CommandId,
  DeviceId,
  Reason,
  Speed,
  VehicleId,
} from '#domain/security/value_objects'

/**
 * =========================================================================
 *  TESTS DU DOMAINE — sans base de données, sans HTTP, sans Redis
 * =========================================================================
 *
 * C'est le bénéfice concret de la Clean Architecture : les règles de sécurité
 * les plus critiques de la plateforme se testent en quelques millisecondes,
 * sans conteneur ni migration.
 *
 * La suite s'exécute avec `node ace test unit`.
 */

const IDS = {
  command: '11111111-1111-4111-8111-111111111111',
  device: '22222222-2222-4222-8222-222222222222',
  vehicle: '33333333-3333-4333-8333-333333333333',
  requester: '44444444-4444-4444-8444-444444444444',
}

const NOW = new Date('2026-08-04T10:00:00.000Z')

function buildRequest(
  overrides: Partial<{ speedKph: number | null; origin: 'manual' | 'schedule' | 'policy' }> = {}
) {
  const reason = Reason.create('Vehicule signale vole par le client')
  if (!reason.ok) throw new Error('fixture invalide')

  // `null` : aucune position connue (vitesse inconnue).
  const speed = overrides.speedKph === null ? null : Speed.fromKph(overrides.speedKph ?? 0)
  if (speed && !speed.ok) throw new Error('fixture invalide')

  const limit = Speed.fromKph(5)
  if (!limit.ok) throw new Error('fixture invalide')

  return DeviceCommand.requestImmobilization({
    id: CommandId.from(IDS.command),
    organizationId: 'org',
    deviceId: DeviceId.from(IDS.device),
    vehicleId: VehicleId.from(IDS.vehicle),
    reason: reason.value,
    origin: overrides.origin ?? 'manual',
    requestedBy: ActorId.from(IDS.requester),
    currentSpeed: speed ? speed.value : null,
    ignition: false,
    safetySpeedLimit: limit.value,
    ttlMinutes: 15,
    now: NOW,
  })
}

test.group('DeviceCommand — garde-fou de vitesse (CM-07)', () => {
  test('refuse la coupure moteur au-dessus du seuil de sécurité', ({ assert }) => {
    const result = buildRequest({ speedKph: 47 })

    assert.isFalse(result.ok)
    if (result.ok) return
    assert.equal(result.error.code, 'E_VEHICLE_IN_MOTION')
    assert.deepInclude(result.error.details, { currentKph: 47, limitKph: 5 })
  })

  test('accepte la coupure véhicule à l’arrêt, prête à être émise', ({ assert }) => {
    const result = buildRequest({ speedKph: 0 })

    assert.isTrue(result.ok)
    if (!result.ok) return
    // Plus de double validation : la commande naît directement `approved`.
    assert.equal(result.value.status, 'approved')
  })

  test('accepte à vitesse résiduelle, exactement au seuil', ({ assert }) => {
    const result = buildRequest({ speedKph: 5 })
    assert.isTrue(result.ok)
  })

  test('refuse juste au-dessus du seuil — la limite est stricte', ({ assert }) => {
    const result = buildRequest({ speedKph: 5.1 })
    assert.isFalse(result.ok)
  })

  test('sans position (vitesse inconnue) : la coupure est acceptée et mise en file', ({
    assert,
  }) => {
    const result = buildRequest({ speedKph: null })
    assert.isTrue(result.ok)
    if (!result.ok) return
    assert.isNull(result.value.snapshot().speedAtRequestKph)
    const enFile = result.value.queue({ currentSpeed: null, now: new Date(NOW.getTime() + 1000) })
    assert.isTrue(enFile.ok)
    assert.equal(result.value.status, 'queued')
  })
})

test.group('DeviceCommand — motif obligatoire (CM-08)', () => {
  test('refuse un motif vide ou insignifiant', ({ assert }) => {
    for (const raw of ['', '   ', 'ok', 'abc ']) {
      const result = Reason.create(raw)
      assert.isFalse(result.ok, `"${raw}" aurait dû être refusé`)
    }
  })

  test('accepte un motif substantiel et le normalise', ({ assert }) => {
    const result = Reason.create('  Vol signale par le client  ')
    assert.isTrue(result.ok)
    if (!result.ok) return
    assert.equal(result.value.text, 'Vol signale par le client')
  })
})

test.group('DeviceCommand — revérification avant émission', () => {
  test('refuse la mise en file si le véhicule a redémarré entre-temps', ({ assert }) => {
    // Scénario réel : demande faite à l'arrêt, le véhicule repart avant
    // que la commande ne parte vers le boîtier.
    const created = buildRequest({ speedKph: 0 })
    if (!created.ok) return

    const speedNow = Speed.fromKph(62)
    if (!speedNow.ok) return

    const result = created.value.queue({
      currentSpeed: speedNow.value,
      now: new Date(NOW.getTime() + 60_000),
    })

    assert.isFalse(result.ok)
    if (result.ok) return
    assert.equal(result.error.code, 'E_VEHICLE_IN_MOTION')
    assert.equal(created.value.status, 'approved', 'le statut ne doit pas bouger')
  })

  test('vitesse actuelle inconnue (aucune position) : la coupure part quand même', ({ assert }) => {
    const created = buildRequest()
    if (!created.ok) return

    const result = created.value.queue({ currentSpeed: null, now: NOW })
    assert.isTrue(result.ok)
    assert.equal(created.value.status, 'queued')
    // La vitesse connue à la demande (0 km/h) est conservée.
    assert.equal(created.value.snapshot().speedAtRequestKph, 0)
  })
})

test.group('DeviceCommand — expiration', () => {
  test('refuse d’émettre une commande expirée', ({ assert }) => {
    const created = buildRequest()
    if (!created.ok) return
    const speed = Speed.fromKph(0)
    if (!speed.ok) return

    const result = created.value.queue({
      currentSpeed: speed.value,
      now: new Date(NOW.getTime() + 16 * 60_000), // TTL = 15 min
    })

    assert.isFalse(result.ok)
    if (result.ok) return
    assert.equal(result.error.code, 'E_COMMAND_EXPIRED')
  })

  test('autorise la clôture d’une commande expirée', ({ assert }) => {
    // Expirer reste possible après l'échéance : c'est une clôture de dossier,
    // pas une action sur le véhicule.
    const created = buildRequest()
    if (!created.ok) return

    const result = created.value.expire(new Date(NOW.getTime() + 60 * 60_000))

    assert.isTrue(result.ok)
    assert.equal(created.value.status, 'expired')
  })
})

test.group('DeviceCommand — machine à états', () => {
  test('refuse une transition non prévue', ({ assert }) => {
    const created = buildRequest()
    if (!created.ok) return

    // approved -> sent est interdit : il faut d'abord mettre en file
    const result = created.value.markSent({ providerCommandId: 'flespi-1', now: NOW })

    assert.isFalse(result.ok)
    if (result.ok) return
    assert.equal(result.error.code, 'E_INVALID_TRANSITION')
  })

  test('déroule le cycle nominal complet', ({ assert }) => {
    const created = buildRequest()
    if (!created.ok) return
    const command = created.value
    const speed = Speed.fromKph(0)
    if (!speed.ok) return

    assert.equal(command.status, 'approved')
    assert.isTrue(command.queue({ currentSpeed: speed.value, now: NOW }).ok)
    assert.equal(command.status, 'queued')
    assert.isTrue(command.markSent({ providerCommandId: 'flespi-42', now: NOW }).ok)
    assert.equal(command.status, 'sent')
    assert.isTrue(command.markAcknowledged(NOW).ok)
    assert.equal(command.status, 'acknowledged')
  })

  test('coupure manuelle : refuse la mise en file si le véhicule roule à nouveau', ({ assert }) => {
    const created = buildRequest()
    if (!created.ok) return
    const speedNow = Speed.fromKph(30)
    if (!speedNow.ok) return

    // Coupure manuelle (relançable plus tard) : vitesse recontrôlée à la mise en file.
    assert.isTrue(created.value.speedCheckedAtDispatch)
    const result = created.value.queue({ currentSpeed: speedNow.value, now: NOW })
    assert.isFalse(result.ok)
  })

  for (const origin of ['schedule', 'policy'] as const) {
    test(`coupure automatique (${origin}) : une seule validation, à la demande`, ({ assert }) => {
      // Validée à la demande (véhicule à l'arrêt)…
      const created = buildRequest({ origin })
      if (!created.ok) return
      assert.isFalse(created.value.speedCheckedAtDispatch)
      // …puis aucune seconde validation à la mise en file.
      const speedNow = Speed.fromKph(30)
      if (!speedNow.ok) return
      assert.isTrue(created.value.queue({ currentSpeed: speedNow.value, now: NOW }).ok)
      assert.equal(created.value.status, 'queued')
    })

    test(`coupure automatique (${origin}) : refusée à la demande si le véhicule roule`, ({
      assert,
    }) => {
      // La validation unique reste le garde-fou CM-07.
      assert.isFalse(buildRequest({ origin, speedKph: 30 }).ok)
    })
  }
})

test.group('DeviceCommand — événements de domaine', () => {
  test('émet un événement à la demande puis à l’émission', ({ assert }) => {
    const created = buildRequest()
    if (!created.ok) return
    const command = created.value

    const afterRequest = command.pullDomainEvents()
    assert.lengthOf(afterRequest, 1)
    assert.equal(afterRequest[0].eventName, 'security.immobilization.requested')

    // Les événements sont vidés après lecture : pas de double publication.
    assert.lengthOf(command.pullDomainEvents(), 0)

    const speed = Speed.fromKph(0)
    if (!speed.ok) return
    command.queue({ currentSpeed: speed.value, now: NOW })
    command.markSent({ providerCommandId: 'flespi-7', now: NOW })

    const afterDispatch = command.pullDomainEvents()
    assert.lengthOf(afterDispatch, 1)
    assert.equal(afterDispatch[0].eventName, 'security.command.dispatched')
  })
})

test.group('Speed — objet-valeur', () => {
  test('rejette les valeurs hors domaine physique', ({ assert }) => {
    for (const kph of [-1, 401, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.isFalse(Speed.fromKph(kph).ok, `${kph} aurait dû être rejeté`)
    }
  })

  test('compare par valeur, pas par référence', ({ assert }) => {
    const a = Speed.fromKph(12)
    const b = Speed.fromKph(12)
    if (!a.ok || !b.ok) return
    assert.isTrue(a.value.equals(b.value))
  })
})
