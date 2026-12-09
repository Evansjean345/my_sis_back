import { EMAIL_HISTORY_STATUSES } from '#domain/notification/code_legacy/email/email_rules'

/**
 * =========================================================================
 *  HISTORIQUE DES SMS — `GET /admin/sms` (lecture seule)
 * =========================================================================
 * Lignes `notifications` du canal `sms` : codes de réinitialisation, comptes
 * créés, mots de passe modifiés, alertes, tests de canal.
 */

/*
statuts d'une ligne notifications (CHECK de la migration 008), communs aux canaux
*/
export const SMS_HISTORY_STATUSES = EMAIL_HISTORY_STATUSES
export type SmsHistoryStatus = (typeof SMS_HISTORY_STATUSES)[number]

export const SMS_HISTORY_DEFAULT_PER_PAGE = 25
export const SMS_HISTORY_MAX_PER_PAGE = 100

export interface SmsHistoryQuery {
  organizationId?: string
  status?: SmsHistoryStatus
  templateCode?: string
  /** Numéro, texte du SMS ou nom du compte destinataire. */
  search?: string
  /** AAAA-MM-JJ, jours inclus. */
  from?: string
  to?: string
  page: number
  perPage: number
}

export interface SmsHistoryEntry {
  id: string
  organization: { id: string; name: string } | null
  recipientAddress: string
  recipientUser: { id: string; fullName: string } | null
  templateCode: string | null
  /** Texte envoyé, tel que journalisé (codes masqués « ****** »). */
  body: string | null
  status: SmsHistoryStatus
  attempts: number
  provider: string | null
  providerMessageId: string | null
  segments: number
  costAmount: number | null
  currency: string | null
  errorMessage: string | null
  incidentId: string | null
  alertId: string | null
  queuedAt: string
  sentAt: string | null
  deliveredAt: string | null
  failedAt: string | null
}

export interface SmsHistoryPage {
  data: SmsHistoryEntry[]
  meta: {
    total: number
    page: number
    perPage: number
    /** Par statut, avec les mêmes filtres hors statut. */
    counts: Record<SmsHistoryStatus, number>
    /** Segments facturés (envoyés ou remis), avec tous les filtres. */
    segments: number
  }
}
