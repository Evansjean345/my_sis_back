import type { TransactionScope } from '#application/ports'
import type {
  AlertChannel,
  AlertChannelPatch,
  AlertChannelSetting,
  PushPlatform,
} from '#domain/notification/code_legacy/alert/alert_channels'
import type {
  EmailHistoryPage,
  EmailHistoryQuery,
  EmailSenderIdentity,
} from '#domain/notification/code_legacy/email/email_rules'

/**
 * =========================================================================
 *  PORTS DU CONTEXTE NOTIFICATION
 * =========================================================================
 *
 * Trois responsabilités, trois ports — chacun remplaçable seul :
 *
 *   SmsGateway           l'opérateur (Twilio aujourd'hui, un agrégateur local demain)
 *   SmsBalanceLedger     le solde GLOBAL de la plateforme (`sms_balance`, migration 015)
 *   NotificationJournal  le détail par message (`notifications`, canal `sms`)
 *
 * Le journal est la source des rapports de consommation par organisation et
 * par mois (`mv_sms_monthly_usage`, TDR §II.4 et §II.6).
 */

// ---------------------------------------------------------------------------
// Passerelle
// ---------------------------------------------------------------------------

export interface OutgoingSms {
  /** E.164 — `+2250161899990`. */
  to: string
  body: string
}

export type SmsGatewayResult =
  | {
      ok: true
      providerMessageId: string
      /** Statut renvoyé à l'acceptation (`queued`, `accepted`…). */
      providerStatus: string
      /** Segments réellement comptés par l'opérateur, si connus. */
      segments: number | null
    }
  | {
      ok: false
      errorCode: string
      errorMessage: string
      /**
       * Vrai uniquement si le message n'a CERTAINEMENT pas été accepté
       * (429, coupure avant envoi) : un nouvel essai ne crée pas de doublon.
       */
      retryable: boolean
    }

export interface SmsGateway {
  /** Nom stocké dans `notifications.provider` (`twilio`, `log`). */
  readonly provider: string
  send(sms: OutgoingSms): Promise<SmsGatewayResult>
}

// ---------------------------------------------------------------------------
// Passerelle e-mail (Brevo)
// ---------------------------------------------------------------------------

export interface OutgoingEmail {
  to: string
  toName?: string
  subject: string
  html: string
  text: string
  /** Catégories côté prestataire (filtres et statistiques Brevo). */
  tags?: string[]
  /** Référence SISBM du message, transmise en en-tête pour le suivi. */
  reference?: string
  /** Expéditeur choisi (expéditeur Brevo actif) ; absent : `MAIL_FROM_EMAIL`. */
  sender?: { email: string; name: string }
  /** Pièces jointes (rapports PDF / Excel), contenu en base64. */
  attachments?: ReadonlyArray<{ name: string; contentBase64: string }>
}

export type EmailGatewayResult =
  | { ok: true; providerMessageId: string }
  | { ok: false; errorCode: string; errorMessage: string; retryable: boolean }

export interface EmailGateway {
  /** Nom stocké dans `notifications.provider` (`brevo`, `log`). */
  readonly provider: string
  send(email: OutgoingEmail): Promise<EmailGatewayResult>
}

// ---------------------------------------------------------------------------
// Solde global
// ---------------------------------------------------------------------------
/*
Solde global de la plateforme pour le compte Twilio (ou un agrégateur local).
*/
export interface SmsBalanceSnapshot {
  provider: string
  balanceCredits: number
  totalSent: number
  lowBalanceThreshold: number
  lastTopupAt: Date | null
}

/*
Port applicatifs pour le grand livbre de solde SMS
Ports applicatifs et ses fonctions pour le solde SMS
*/
export interface SmsBalanceLedger {
  /**
   * Débit ATOMIQUE de `segments` crédits (UPDATE … WHERE balance >= n).
   * Renvoie le solde restant et le seuil d'alerte, ou `null` si le solde
   * est insuffisant (aucune ligne modifiée : jamais de solde négatif).
   */
  debit(
    segments: number,
    tx?: TransactionScope
  ): Promise<{ balanceCredits: number; lowBalanceThreshold: number } | null>
  /** Recrédite un envoi refusé par l'opérateur. */
  refund(segments: number, tx?: TransactionScope): Promise<void>
  /** Correction après comptage réel de l'opérateur (`delta` > 0 = débit supplémentaire). */
  adjust(delta: number, tx?: TransactionScope): Promise<void>
  read(tx?: TransactionScope): Promise<SmsBalanceSnapshot>
  topUp(credits: number, at: Date, tx?: TransactionScope): Promise<SmsBalanceSnapshot>
}

// ---------------------------------------------------------------------------
// Journal
// ---------------------------------------------------------------------------
/*
Interface de notification pour les sms 
organisation recevant le sms
id de l'utilisateur recevant le sms
adresse du destinataire
code du template utilisé pour le sms
corps du sms archivé sans secret
nombre de segments du sms
fournisseur du sms
clé d'idempotence pour éviter les doublons
payload optionnel pour des données supplémentaires
*/
export interface NewSmsNotification {
  /** Canal de la ligne `notifications` (défaut : `sms`). */
  channel?: 'sms' | 'email' | 'push'
  /** Objet — e-mail uniquement. */
  subject?: string | null
  organizationId: string
  recipientUserId: string | null
  recipientAddress: string
  templateCode: string
  /** Corps ARCHIVÉ — sans secret (le code OTP y est masqué). */
  body: string
  segments: number
  provider: string
  /** Clé d'idempotence : un même événement ne produit jamais deux SMS. */
  dedupKey: string | null
  payload?: Record<string, unknown>
  /** Dossier ou alerte à l'origine du message (colonnes `incident_id`, `alert_id`). */
  incidentId?: string | null
  alertId?: string | null
}

/*
Reseerve pour les sms avant de les envoyer pour éviter les doublons
*/
export interface SmsReservation {
  notificationId: string
  /** Une ligne `failed` existante a été remise en file (nouvel essai). */
  retried: boolean
}

/** Le journal est commun aux canaux : même ligne, `channel` différent. */
export type NewNotification = NewSmsNotification

export type DeliveryStatus = 'sent' | 'delivered' | 'failed'

/*
Notification du journal pour les sms envoyés
*/
export interface NotificationJournal {
  /**
   * Écrit la ligne `queued`. Si `dedupKey` existe déjà :
   *  - ligne `failed`  → remise en file, renvoyée avec `retried: true` ;
   *  - toute autre     → `null` (déjà envoyé, ou envoi en cours : ne rien faire).
   */
  reserve(entry: NewSmsNotification, tx?: TransactionScope): Promise<SmsReservation | null>
  /*
  Methode de marquage pour les sms envoyés avec succès 
  */
  markSent(
    notificationId: string,
    sent: { providerMessageId: string; segments: number; at: Date },
    tx?: TransactionScope
  ): Promise<void>
  /*
  Methode de marquage pour les qui n'ont pas été envoyés
  */
  markFailed(
    notificationId: string,
    failure: { errorCode: string; errorMessage: string; at: Date },
    tx?: TransactionScope
  ): Promise<void>
  /**
   * Accusé de l'opérateur (webhook). Jamais de retour en arrière : un
   * `delivered` n'est pas écrasé par un `sent` arrivé en retard.
   * Renvoie `false` si aucun message ne porte cet identifiant.
   */
  /*
  Accusé un envoi de sms 
  */
  applyDeliveryStatus(
    providerMessageId: string,
    status: DeliveryStatus,
    at: Date,
    error?: { errorCode: string; errorMessage: string }
  ): Promise<boolean>
}

// ---------------------------------------------------------------------------
// Module e-mail du tableau de bord et notifications automatiques
// ---------------------------------------------------------------------------

/** Expéditeurs du compte e-mail (Brevo : GET /v3/senders). */
export interface EmailSenderDirectory {
  readonly provider: string
  listSenders(): Promise<EmailSenderIdentity[]>
}

/** Historique des e-mails (`notifications`, canal `email`). */
export interface EmailHistoryReader {
  list(query: EmailHistoryQuery): Promise<EmailHistoryPage>
}

/** Ce qu'il faut pour annoncer un dossier au client, relu au moment de l'envoi. */
export interface IncidentNotificationContact {
  id: string
  reference: string
  title: string
  status: string
  resolution: string | null
  occurredAt: Date
  vehicleRegistration: string | null
  organizationId: string
  organizationName: string
  organizationContactEmail: string | null
  isPlatformOrganization: boolean
  reporterName: string | null
  reporterContact: string | null
}

/** Ce qu'il faut pour annoncer une alerte à l'équipe SISBM. */
export interface AlertNotificationContact {
  id: string
  label: string
  message: string | null
  severity: string
  triggeredAt: Date
  location: { lat: number; lng: number } | null
  vehicleRegistration: string | null
  organizationId: string
  organizationName: string
  incidentReference: string | null
}

/** Qui prévenir dans une organisation : son contact et ses comptes propriétaires actifs. */
export interface OrganizationAudience {
  contactEmail: string | null
  contactPhone: string | null
  owners: { userId: string; fullName: string; email: string; phone: string | null }[]
}

export interface NotificationContactReader {
  incident(incidentId: string): Promise<IncidentNotificationContact | null>
  alert(alertId: string): Promise<AlertNotificationContact | null>
  /** Organisation plateforme (SISBM) : identifiant et adresse de contact. */
  platform(): Promise<{ id: string; contactEmail: string | null } | null>
  /** Contact et comptes propriétaires (`end_client`, `distributor`) d'une organisation. */
  audience(organizationId: string): Promise<OrganizationAudience>
}

// ---------------------------------------------------------------------------
// Canaux des alertes et notifications push (migration 041)
// ---------------------------------------------------------------------------

/** Réglages par canal (`notification_channel_settings`). */
export interface AlertChannelSettingsRepository {
  list(): Promise<AlertChannelSetting[]>
  update(
    channel: AlertChannel,
    patch: AlertChannelPatch,
    actorId: string | null
  ): Promise<AlertChannelSetting>
}

export interface PushTokenRecord {
  token: string
  userId: string
}

/** Jetons Expo des comptes (`push_tokens`). */
export interface PushTokenRepository {
  register(entry: {
    userId: string
    token: string
    platform: PushPlatform | null
    deviceName: string | null
  }): Promise<void>
  /** Retire un jeton du compte ; `false` s'il n'existait pas pour ce compte. */
  remove(userId: string, token: string): Promise<boolean>
  /** Jeton refusé par Expo (`DeviceNotRegistered`) : supprimé quel que soit le compte. */
  forget(token: string): Promise<void>
  /** Jetons des comptes ACTIFS des organisations données. */
  ofOrganizations(organizationIds: readonly string[]): Promise<PushTokenRecord[]>
  ofUser(userId: string): Promise<PushTokenRecord[]>
  /** Nombre d'appareils enregistrés (tous comptes). */
  count(): Promise<number>
}

export interface OutgoingPush {
  /** Jeton Expo. */
  to: string
  title: string
  body: string
  data?: Record<string, unknown>
}

export type PushGatewayResult =
  | { ok: true; providerMessageId: string }
  | {
      ok: false
      errorCode: string
      errorMessage: string
      retryable: boolean
      /** Le jeton n'est plus valable (application désinstallée) : à oublier. */
      deviceNotRegistered?: boolean
    }

export interface PushGateway {
  /** Nom stocké dans `notifications.provider` (`expo`, `log`). */
  readonly provider: string
  send(push: OutgoingPush): Promise<PushGatewayResult>
}
