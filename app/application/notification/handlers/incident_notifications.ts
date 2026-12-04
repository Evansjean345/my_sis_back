import type { OutboxHandler, OutboxHandlingResult, OutboxMessage } from '#application/ports'
import type { NotificationContactReader } from '#application/notification/ports'
import type { EmailOutcome, EmailSender } from '#application/notification/services/email_sender'
import {
  NOTIFICATION_TOPICS,
  type EmailRecipient,
} from '#domain/notification/code_legacy/email/email_rules'
import {
  criticalAlertRecipients,
  incidentEmailRecipients,
  isNotifiedIncidentStatus,
} from '#domain/notification/email_policy'
import { EmailTemplates, type RenderedEmail } from '#domain/notification/email_templates'

export interface IncidentNotificationsConfig {
  brand: string
  incidentEmails: boolean
  criticalAlertEmails: boolean
  /** `ALERT_EMAIL_RECIPIENTS` ; vide = contact de l'organisation plateforme. */
  alertRecipients: readonly string[]
}

/** Date lisible dans un e-mail (heure d'Abidjan, UTC+0). */
function dateFr(d: Date): string {
  return new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Africa/Abidjan',
  }).format(d)
}

/**
 * =========================================================================
 *  HANDLER OUTBOX — e-mails automatiques des incidents et des alertes
 * =========================================================================
 *
 *   incident.opened          → client (contact + déclarant) : dossier ouvert
 *   incident.status_changed  → client : dossier résolu ou clôturé (le reste est ignoré)
 *   alert.raised             → équipe SISBM, alertes CRITIQUES seulement
 *
 * Aucune validation : la chaîne est automatique (double validation supprimée,
 * l'opérateur n'intervient pas). Dossier et alerte sont RELUS au moment de
 * l'envoi. Idempotence : `dedupKey = <topic>:<id outbox>:<adresse>`.
 */
export class IncidentNotifications implements OutboxHandler {
  readonly name = 'incident-notifications'
  readonly topics = [
    NOTIFICATION_TOPICS.incidentOpened,
    NOTIFICATION_TOPICS.incidentStatusChanged,
    NOTIFICATION_TOPICS.alertRaised,
  ] as const

  constructor(
    private readonly contacts: NotificationContactReader,
    private readonly email: EmailSender,
    private readonly config: IncidentNotificationsConfig
  ) {}

  async handle(message: OutboxMessage): Promise<OutboxHandlingResult> {
    switch (message.topic) {
      case NOTIFICATION_TOPICS.incidentOpened:
      case NOTIFICATION_TOPICS.incidentStatusChanged:
        return this.incident(message)
      case NOTIFICATION_TOPICS.alertRaised:
        return this.alerte(message)
      default:
        return { status: 'done' }
    }
  }

  private async incident(message: OutboxMessage): Promise<OutboxHandlingResult> {
    if (!this.config.incidentEmails) return { status: 'done' }
    const id = String(message.payload.incidentId ?? message.aggregateId ?? '')
    const dossier = id ? await this.contacts.incident(id) : null
    if (!dossier) return { status: 'done' }

    let rendu: RenderedEmail
    if (message.topic === NOTIFICATION_TOPICS.incidentOpened) {
      rendu = EmailTemplates.incidentOpened({
        brand: this.config.brand,
        reference: dossier.reference,
        title: dossier.title,
        organizationName: dossier.organizationName,
        vehicleRegistration: dossier.vehicleRegistration,
        occurredAt: dateFr(dossier.occurredAt),
        declared: dossier.reporterContact !== null,
      })
    } else {
      const statut = String(message.payload.status ?? '')
      // Le dossier a encore changé depuis : seul l'état annoncé et toujours vrai part.
      if (!isNotifiedIncidentStatus(statut) || dossier.status !== statut) return { status: 'done' }
      rendu = EmailTemplates.incidentStatusChanged({
        brand: this.config.brand,
        reference: dossier.reference,
        title: dossier.title,
        status: statut,
        resolution: dossier.resolution,
      })
    }

    const destinataires = incidentEmailRecipients({
      organizationContactEmail: dossier.organizationContactEmail,
      organizationName: dossier.organizationName,
      isPlatformOrganization: dossier.isPlatformOrganization,
      reporterName: dossier.reporterName,
      reporterContact: dossier.reporterContact,
    })
    return this.envoyer(message, destinataires, rendu, {
      organizationId: dossier.organizationId,
      incidentId: dossier.id,
    })
  }

  private async alerte(message: OutboxMessage): Promise<OutboxHandlingResult> {
    if (!this.config.criticalAlertEmails) return { status: 'done' }
    if (message.payload.severity !== 'critical') return { status: 'done' }
    const id = String(message.payload.alertId ?? message.aggregateId ?? '')
    const alerte = id ? await this.contacts.alert(id) : null
    if (!alerte || alerte.severity !== 'critical') return { status: 'done' }

    const plateforme = await this.contacts.platform()
    const destinataires = criticalAlertRecipients(
      this.config.alertRecipients,
      plateforme?.contactEmail ?? null
    )
    const rendu = EmailTemplates.criticalAlert({
      brand: this.config.brand,
      label: alerte.label,
      message: alerte.message,
      organizationName: alerte.organizationName,
      vehicleRegistration: alerte.vehicleRegistration,
      triggeredAt: dateFr(alerte.triggeredAt),
      location: alerte.location,
      incidentReference: alerte.incidentReference,
    })
    return this.envoyer(message, destinataires, rendu, {
      organizationId: alerte.organizationId,
      alertId: alerte.id,
    })
  }

  private async envoyer(
    message: OutboxMessage,
    destinataires: readonly EmailRecipient[],
    rendu: RenderedEmail,
    lien: { organizationId: string; incidentId?: string; alertId?: string }
  ): Promise<OutboxHandlingResult> {
    const reessayer: string[] = []
    for (const d of destinataires) {
      const issue: EmailOutcome = await this.email.send({
        organizationId: lien.organizationId,
        recipientUserId: null,
        to: d.email,
        toName: d.name ?? undefined,
        subject: rendu.subject,
        html: rendu.html,
        text: rendu.text,
        journalBody: rendu.journalBody,
        templateCode: rendu.templateCode,
        dedupKey: `${message.topic}:${message.id}:${d.email.toLowerCase()}`,
        incidentId: lien.incidentId ?? null,
        alertId: lien.alertId ?? null,
        payload: { outboxId: message.id, topic: message.topic },
      })
      if (issue.status === 'failed' && issue.retryable) {
        reessayer.push(`${issue.errorCode} : ${issue.errorMessage}`)
      }
    }
    // Les envois réussis ne repartent pas au nouvel essai (dedupKey par adresse).
    return reessayer.length > 0 ? { status: 'retry', reason: reessayer[0] } : { status: 'done' }
  }
}
