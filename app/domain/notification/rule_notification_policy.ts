import type { PushMessage } from '#domain/notification/code_legacy/alert/alert_channels'
import { RULE_TEMPLATE_CODES } from '#domain/policy/code_legacy/rule/rule_execution'
import { gsm7 } from '#domain/notification/alert_channel_policy'
import { isEmailAddress } from '#domain/notification/email_message'
import { isE164 } from '#domain/notification/sms_message'

/**
 * =========================================================================
 *  RÈGLES — contenu des notifications d'une règle déclenchée (fonctions pures)
 * =========================================================================
 */

/** Faits d'une exécution, prêts à être écrits. */
export interface RuleNotificationFacts {
  executionId: string
  ruleId: string
  ruleName: string
  severity: string
  eventLabel: string
  detail: string | null
  organizationName: string
  vehicleRegistration: string | null
  occurredAt: string
  location: { lat: number; lng: number } | null
}

/** Libellé de gravité d'une règle (critique / haute / moyenne / faible). */
export function ruleSeverityLabel(severity: string): string {
  switch (severity) {
    case 'critical':
      return 'CRITIQUE'
    case 'high':
      return 'Important'
    case 'low':
      return 'Info'
    default:
      return 'Alerte'
  }
}

/** SMS d'une règle : court (1 à 2 segments), GSM-7. */
export function ruleSmsBody(brand: string, f: RuleNotificationFacts): string {
  const vehicule = f.vehicleRegistration ? ` ${f.vehicleRegistration}` : ''
  const detail = f.detail ? ` (${f.detail})` : ''
  const texte = `${brand} ${ruleSeverityLabel(f.severity)}: ${f.eventLabel}${detail}${vehicule} - regle "${f.ruleName}" - ${f.occurredAt}`
  // « ≥ » / « ≤ » (vitesse de conduite) n'existent pas en GSM-7.
  return gsm7(texte.replaceAll('≥', '>=').replaceAll('≤', '<=')).slice(0, 300)
}

/** Notification push d'une règle ; `data` permet à l'application d'ouvrir l'historique. */
export function rulePushMessage(brand: string, f: RuleNotificationFacts): PushMessage {
  const vehicule = f.vehicleRegistration ? ` · ${f.vehicleRegistration}` : ''
  return {
    templateCode: RULE_TEMPLATE_CODES.push,
    title: `${ruleSeverityLabel(f.severity)} — ${f.eventLabel}${vehicule}`.slice(0, 120),
    body: `Règle « ${f.ruleName} »${f.detail ? ` — ${f.detail}` : ''} · ${f.occurredAt}`.slice(
      0,
      240
    ),
    data: {
      type: 'rule',
      executionId: f.executionId,
      ruleId: f.ruleId,
      severity: f.severity,
      brand,
    },
  }
}

/**
 * Destinataires d'une règle, dédoublonnés : contact du client puis comptes
 * actifs. E-mails et numéros invalides écartés (un numéro hors E.164 ferait
 * échouer l'envoi Twilio).
 */
export function ruleRecipients(audience: {
  contactEmail: string | null
  contactPhone: string | null
  users: readonly { userId: string; fullName: string; email: string | null; phone: string | null }[]
}): {
  emails: { email: string; name: string | null; userId: string | null }[]
  phones: { phone: string; userId: string | null }[]
} {
  const emails = new Map<string, { email: string; name: string | null; userId: string | null }>()
  const phones = new Map<string, { phone: string; userId: string | null }>()
  const ajouterEmail = (email: string | null, name: string | null, userId: string | null) => {
    const e = email?.trim().toLowerCase()
    if (e && isEmailAddress(e) && !emails.has(e)) emails.set(e, { email: e, name, userId })
  }
  const ajouterTel = (phone: string | null, userId: string | null) => {
    const p = phone?.replace(/[\s.-]/g, '')
    if (p && isE164(p) && !phones.has(p)) phones.set(p, { phone: p, userId })
  }
  ajouterEmail(audience.contactEmail, null, null)
  ajouterTel(audience.contactPhone, null)
  for (const u of audience.users) {
    ajouterEmail(u.email, u.fullName, u.userId)
    ajouterTel(u.phone, u.userId)
  }
  return { emails: [...emails.values()], phones: [...phones.values()] }
}
