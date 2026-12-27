import type { EmailRecipient } from '#domain/notification/code_legacy/email/email_rules'

/**
 * =========================================================================
 *  PORTS — contexte Facturation (échéances des souscriptions, migration 040)
 * =========================================================================
 */

/** Souscription en cours (active ou suspendue) dont la date de fin approche ou est passée. */
export interface SubscriptionDeadline {
  id: string
  reference: string
  status: string
  /** Date de fin incluse, `AAAA-MM-JJ`. */
  endDate: string
  organizationId: string
  organizationName: string
  organizationContactEmail: string | null
  /** Distributeur du client final ; `null` = client direct ou distributeur lui-même. */
  distributorId: string | null
  offerName: string
  /** `null` : souscription du compte d'un distributeur. */
  vehicleGroupName: string | null
}

export interface SubscriptionDeadlineRepository {
  /**
   * Souscriptions `active` / `suspended`, non supprimées, dont la date de fin
   * tombe au plus tard `horizonDays` jours après `today` (passées comprises).
   */
  dueWithin(today: string, horizonDays: number): Promise<SubscriptionDeadline[]>
  /**
   * Termine une souscription échue (`terminated`, `ended_reason = expired`).
   * Conditionnel : rien si elle a changé entre-temps (prolongée, résiliée…).
   * Renvoie `true` si CE passage l'a terminée.
   */
  expire(subscriptionId: string, today: string): Promise<boolean>
  /** Comptes propriétaires actifs de l'organisation (`end_client`, `distributor`). */
  owners(organizationId: string): Promise<(EmailRecipient & { userId: string })[]>
  /**
   * TOUS les comptes actifs de l'organisation, quel que soit leur rôle : les
   * échéances de souscription sont annoncées à chaque membre du client.
   */
  members(organizationId: string): Promise<(EmailRecipient & { userId: string })[]>
  /** Contact e-mail et nom d'une organisation (le distributeur d'un client final). */
  contact(organizationId: string): Promise<{ name: string; email: string | null } | null>
}
