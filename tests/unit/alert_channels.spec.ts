import { test } from '@japa/runner'
import {
  alertPushMessage,
  alertSmsBody,
  channelsFor,
  isExpoPushToken,
  meetsSeverity,
  normalizeRecipients,
} from '#domain/notification/alert_channel_policy'
import type { AlertChannelSetting } from '#domain/notification/code_legacy/alert/alert_channels'
import { isGsm7 } from '#domain/notification/sms_message'

const reglage = (over: Partial<AlertChannelSetting>): AlertChannelSetting => ({
  channel: 'email',
  enabled: true,
  minSeverity: 'critical',
  recipients: [],
  notifyOrganization: false,
  updatedAt: new Date(),
  updatedBy: null,
  ...over,
})

const faits = {
  alertId: 'a1',
  label: 'Coupure de l’alimentation « principale »',
  message: 'Tension à 0 V',
  severity: 'critical',
  organizationName: 'Transports Koné & Fils',
  vehicleRegistration: '1001 KN 01',
  triggeredAt: '4 décembre 2026 à 12:04',
}

test.group('Canaux des alertes — règles', () => {
  test('seuil de gravité : info < warning < critical', ({ assert }) => {
    assert.isTrue(meetsSeverity('critical', 'warning'))
    assert.isTrue(meetsSeverity('warning', 'warning'))
    assert.isFalse(meetsSeverity('info', 'warning'))
    assert.isFalse(meetsSeverity('inconnue', 'info'))
  })

  test('canaux retenus : actifs et seuil atteint', ({ assert }) => {
    const r = channelsFor(
      [
        reglage({ channel: 'email' }),
        reglage({ channel: 'sms', minSeverity: 'warning' }),
        reglage({ channel: 'push', enabled: false, minSeverity: 'info' }),
      ],
      'warning'
    )
    assert.deepEqual(
      r.map((c) => c.channel),
      ['sms']
    )
  })

  test('destinataires normalisés, doublons retirés, invalides signalés', ({ assert }) => {
    assert.deepEqual(normalizeRecipients('email', [' Ops@SISBM.ci', 'ops@sisbm.ci', 'x@']), {
      recipients: ['ops@sisbm.ci'],
      invalid: ['x@'],
    })
    assert.deepEqual(normalizeRecipients('sms', ['+225 07 00-00.00.09', '0700000009']), {
      recipients: ['+2250700000009'],
      invalid: ['0700000009'],
    })
    assert.deepEqual(normalizeRecipients('push', ['a']).invalid, ['a'])
    const trop = Array.from({ length: 22 }, (_, i) => `a${i}@sisbm.ci`)
    assert.lengthOf(normalizeRecipients('email', trop).invalid, 2)
  })

  test('jeton Expo', ({ assert }) => {
    assert.isTrue(isExpoPushToken('ExponentPushToken[xXx-12_a]'))
    assert.isFalse(isExpoPushToken('fcm:abc'))
  })

  test('SMS d’alerte en GSM-7, push avec l’identifiant de l’alerte', ({ assert }) => {
    const sms = alertSmsBody('SISBM', faits)
    assert.isTrue(isGsm7(sms), sms)
    assert.include(sms, 'CRITIQUE')
    const push = alertPushMessage('SISBM', faits)
    assert.equal(push.data.alertId, 'a1')
    assert.include(push.title, 'CRITIQUE')
  })
})
