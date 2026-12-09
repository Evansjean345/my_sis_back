import {
  ALERT_SEVERITIES,
  ALERT_TEMPLATE_CODES,
  EXPO_PUSH_TOKEN_PATTERN,
  MAX_CHANNEL_RECIPIENTS,
  type AlertChannel,
  type AlertChannelSetting,
  type AlertSeverity,
  type PushMessage,
} from '#domain/notification/code_legacy/alert/alert_channels'
import { isEmailAddress } from '#domain/notification/email_message'
import { isE164 } from '#domain/notification/sms_message'

/**
 * =========================================================================
 *  RÈGLES — canaux de notification des alertes (migration 041)
 * =========================================================================
 * Fonctions pures ; constantes dans code_legacy/alert/alert_channels.ts.
 */

/** Une gravité atteint-elle le seuil ? (info < warning < critical) */
export function meetsSeverity(severity: string, minimum: AlertSeverity): boolean {
  const rang = ALERT_SEVERITIES.indexOf(severity as AlertSeverity)
  return rang >= 0 && rang >= ALERT_SEVERITIES.indexOf(minimum)
}

/** Canaux actifs dont le seuil est atteint par cette gravité. */
export function channelsFor(
  settings: readonly AlertChannelSetting[],
  severity: string
): AlertChannelSetting[] {
  return settings.filter((s) => s.enabled && meetsSeverity(severity, s.minSeverity))
}

/** Jeton Expo valide (`ExponentPushToken[…]`). */
export function isExpoPushToken(token: string): boolean {
  return EXPO_PUSH_TOKEN_PATTERN.test(token)
}

/**
 * Destinataires fixes d'un canal, normalisés (espaces, casse des e-mails,
 * doublons). Renvoie les valeurs refusées : e-mail invalide (email), numéro
 * hors E.164 (sms), au-delà de `MAX_CHANNEL_RECIPIENTS`. Push : aucun
 * destinataire fixe (les jetons sont ceux des comptes).
 */
export function normalizeRecipients(
  channel: AlertChannel,
  raw: readonly string[]
): { recipients: string[]; invalid: string[] } {
  if (channel === 'push') {
    return { recipients: [], invalid: raw.filter((r) => r.trim() !== '') }
  }
  const vus = new Set<string>()
  const recipients: string[] = []
  const invalid: string[] = []
  for (const brut of raw) {
    const v = channel === 'email' ? brut.trim().toLowerCase() : brut.replace(/[\s.-]/g, '')
    if (!v) continue
    const valide = channel === 'email' ? isEmailAddress(v) : isE164(v)
    if (!valide) invalid.push(brut)
    else if (!vus.has(v)) {
      vus.add(v)
      recipients.push(v)
    }
  }
  if (recipients.length > MAX_CHANNEL_RECIPIENTS) {
    invalid.push(...recipients.splice(MAX_CHANNEL_RECIPIENTS))
  }
  return { recipients, invalid }
}

/** Libellé de gravité, pour un SMS (GSM-7) ou une notification. */
export function severityLabel(severity: string): string {
  return severity === 'critical' ? 'CRITIQUE' : severity === 'warning' ? 'Avertissement' : 'Info'
}

/** Retire les caractères hors GSM-7 les plus courants (accents circonflexes, guillemets). */
export function gsm7(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̧̂̈]/g, '')
    .normalize('NFC')
    .replace(/[«»“”]/g, '"')
    .replace(/[’‘]/g, "'")
    .replace(/[^\x20-\x7Eàèéùìò\n]/g, '')
}

export interface AlertFacts {
  alertId: string
  label: string
  message: string | null
  severity: string
  organizationName: string
  vehicleRegistration: string | null
  triggeredAt: string
}

/** SMS d'alerte : court (1 à 2 segments), GSM-7. */
export function alertSmsBody(brand: string, a: AlertFacts): string {
  const vehicule = a.vehicleRegistration ? ` ${a.vehicleRegistration}` : ''
  const texte = `${brand} ${severityLabel(a.severity)}: ${a.label}${vehicule} (${a.organizationName}) - ${a.triggeredAt}`
  return gsm7(texte).slice(0, 300)
}

/** Notification push d'alerte. `data` permet à l'application d'ouvrir l'alerte. */
export function alertPushMessage(brand: string, a: AlertFacts): PushMessage {
  const vehicule = a.vehicleRegistration ? ` · ${a.vehicleRegistration}` : ''
  return {
    templateCode: ALERT_TEMPLATE_CODES.push,
    title: `${severityLabel(a.severity)} — ${a.label}`,
    body: `${a.organizationName}${vehicule}${a.message ? ` — ${a.message}` : ''}`.slice(0, 240),
    data: { type: 'alert', alertId: a.alertId, severity: a.severity, brand },
  }
}

/** Message de test d'un canal, envoyé depuis le tableau de bord. */
export function channelTestText(brand: string, channel: AlertChannel): string {
  const nom = channel === 'push' ? 'push' : channel === 'email' ? 'e-mail' : 'SMS'
  return gsm7(
    `${brand} : test du canal ${nom} des alertes. Si vous lisez ce message, le canal fonctionne.`
  )
}
