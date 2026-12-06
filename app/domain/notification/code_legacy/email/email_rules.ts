/**
 * =========================================================================
 *  E-MAILS — constantes et types (module e-mail Brevo et notifications)
 * =========================================================================
 *
 * Trois usages de Brevo, en plus des codes et mots de passe :
 *  - le module e-mail du super administrateur (expéditeurs, envoi, historique) ;
 *  - les rapports PDF / Excel envoyés en pièce jointe depuis le tableau de bord ;
 *  - les notifications automatiques des incidents et des alertes critiques.
 */

/*
limites d'un e-mail envoyé depuis le tableau de bord
*/
export const ADMIN_EMAIL_MAX_RECIPIENTS = 50
export const ADMIN_EMAIL_SUBJECT_MAX_LENGTH = 200
export const ADMIN_EMAIL_MESSAGE_MAX_LENGTH = 20000

/*
pièces jointes : Brevo accepte au plus 10 Mo par e-mail, on garde une marge
*/
export const EMAIL_ATTACHMENT_MAX_COUNT = 5
export const EMAIL_ATTACHMENT_MAX_BYTES = 8 * 1024 * 1024
export const EMAIL_ATTACHMENT_EXTENSIONS = [
  'pdf',
  'xlsx',
  'xls',
  'csv',
  'png',
  'jpg',
  'jpeg',
] as const
export type EmailAttachmentExtension = (typeof EMAIL_ATTACHMENT_EXTENSIONS)[number]

/*
codes de modèle (colonne notifications.template_code, tag Brevo)
*/
export const EMAIL_TEMPLATE_CODES = {
  adminMessage: 'admin.message',
  adminReport: 'admin.report',
  incidentOpened: 'incident.opened',
  incidentResolved: 'incident.resolved',
  incidentClosed: 'incident.closed',
  criticalAlert: 'alert.critical',
  subscriptionReminder: 'billing.subscription_reminder',
  subscriptionEnded: 'billing.subscription_ended',
} as const
export type EmailTemplateCode = (typeof EMAIL_TEMPLATE_CODES)[keyof typeof EMAIL_TEMPLATE_CODES]

/*
sujets outbox écrits par la chaîne événement → alerte → incident et par les dossiers
*/
export const NOTIFICATION_TOPICS = {
  incidentOpened: 'incident.opened',
  incidentStatusChanged: 'incident.status_changed',
  alertRaised: 'alert.raised',
} as const

/*
statuts d'une ligne notifications (CHECK de la migration 008)
*/
export const EMAIL_HISTORY_STATUSES = [
  'queued',
  'sending',
  'sent',
  'delivered',
  'failed',
  'cancelled',
] as const
export type EmailHistoryStatus = (typeof EMAIL_HISTORY_STATUSES)[number]

export const EMAIL_HISTORY_DEFAULT_PER_PAGE = 25
export const EMAIL_HISTORY_MAX_PER_PAGE = 100

/*
interface d'un destinataire
*/
export interface EmailRecipient {
  readonly email: string
  readonly name?: string | null
}

/*
interface d'une pièce jointe reçue du tableau de bord (contenu en base64)
*/
export interface EmailAttachmentInput {
  readonly name: string
  readonly contentBase64: string
}

/*
interface d'un expéditeur Brevo (GET /v3/senders)
*/
export interface EmailSenderIdentity {
  readonly id: string
  readonly name: string
  readonly email: string
  readonly active: boolean
}

/*
interface d'un e-mail du tableau de bord, avant vérification par le domaine
*/
export interface AdminEmailDraft {
  readonly senderEmail: string
  readonly recipients: readonly EmailRecipient[]
  readonly subject: string
  /** Texte saisi (sauts de ligne conservés) — mis en page par le modèle SISBM. */
  readonly message: string
  readonly attachments: readonly EmailAttachmentInput[]
}

/*
interface de recherche dans l'historique des e-mails
*/
export interface EmailHistoryQuery {
  readonly organizationId?: string
  readonly status?: EmailHistoryStatus
  readonly templateCode?: string
  readonly search?: string
  /** AAAA-MM-JJ, jours inclus (date de mise en file). */
  readonly from?: string
  readonly to?: string
  readonly page: number
  readonly perPage: number
}

/*
interface d'une ligne de l'historique
*/
export interface EmailHistoryEntry {
  readonly id: string
  readonly organization: { readonly id: string; readonly name: string } | null
  readonly recipientAddress: string
  readonly recipientUser: { readonly id: string; readonly fullName: string } | null
  readonly subject: string | null
  readonly templateCode: string | null
  readonly status: EmailHistoryStatus
  readonly provider: string | null
  readonly providerMessageId: string | null
  readonly errorMessage: string | null
  readonly incidentId: string | null
  readonly alertId: string | null
  readonly attachments: readonly string[]
  readonly sender: string | null
  readonly queuedAt: string
  readonly sentAt: string | null
  readonly failedAt: string | null
}

export interface EmailHistoryPage {
  readonly data: EmailHistoryEntry[]
  readonly meta: {
    readonly total: number
    readonly page: number
    readonly perPage: number
    /** Par statut, indépendamment du filtre de statut. */
    readonly counts: Readonly<Record<EmailHistoryStatus, number>>
  }
}
