import { Ok, type DomainError, type Result } from '#domain/kernel'
import type { AuditLogger, Clock, UseCase } from '#application/ports'
import type {
  SubscriptionDeadline,
  SubscriptionDeadlineRepository,
} from '#application/billing/ports'
import type { EmailSender } from '#application/notification/services/email_sender'
import { SUBSCRIPTION_REMINDER_DAYS } from '#domain/billing/code_legacy/subscription_lifecycle_rules'
import {
  daysUntil,
  dueReminderStage,
  endedNoticeDedupKey,
  isExpired,
  reminderDedupKey,
} from '#domain/billing/subscription_policy'
import type { EmailRecipient } from '#domain/notification/code_legacy/email/email_rules'
import { subscriptionNoticeRecipients } from '#domain/notification/email_policy'
import { EmailTemplates, type RenderedEmail } from '#domain/notification/email_templates'

export interface SubscriptionDeadlinesConfig {
  brand: string
  /** SUBSCRIPTION_REMINDERS_ENABLED : `false` = ni rappel ni avis de fin (la fin automatique reste). */
  emails: boolean
  /** Fuseau du « jour » de référence (Africa/Abidjan). */
  timezone: string
}

export interface ProcessSubscriptionDeadlinesInput {
  /** Jour de référence `AAAA-MM-JJ` (tests, rattrapage) ; absent : aujourd'hui. */
  today?: string
  /** Simulation : rien n'est terminé ni envoyé, le rapport dit ce qui le serait. */
  dryRun?: boolean
}

export interface DeadlineEntry {
  subscriptionId: string
  reference: string
  organizationName: string
  endDate: string
  daysLeft: number
  action: 'reminder' | 'expired' | 'none'
  stage: number | null
  sent: number
  duplicates: number
  failed: number
}

export interface DeadlinesReport {
  today: string
  dryRun: boolean
  evaluated: number
  expired: number
  remindersSent: number
  endedNoticesSent: number
  failed: number
  entries: DeadlineEntry[]
}

/** Jour calendaire `AAAA-MM-JJ` d'un instant dans un fuseau. */
function isoDate(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}

/**
 * =========================================================================
 *  CAS D'USAGE — Échéances des souscriptions (rappels et fin automatique)
 * =========================================================================
 *
 * Un passage par jour suffit (commande `sisbm:subscriptions:deadlines`) ;
 * plusieurs sont sans danger :
 *
 *   ① date de fin dépassée → la souscription se TERMINE (`ended_reason =
 *      expired`), puis l'avis de fin part au client — et à son distributeur ;
 *   ② sinon, palier atteint (J-30, J-7, J-1) → rappel e-mail.
 *
 * Idempotence : la clé `dedup_key` du journal `notifications` (une par
 * palier, date de fin et adresse) ; un rappel déjà parti n'est pas renvoyé.
 * Une prolongation (nouvelle date de fin) relance les paliers. Un passage
 * manqué ne rattrape que le palier le plus proche (`dueReminderStage`).
 *
 * La fin est conditionnelle (UPDATE … WHERE statut et date) : une souscription
 * prolongée ou résiliée entre la lecture et l'écriture n'est pas touchée.
 */
export class ProcessSubscriptionDeadlines implements UseCase<
  ProcessSubscriptionDeadlinesInput,
  DeadlinesReport
> {
  constructor(
    private readonly deadlines: SubscriptionDeadlineRepository,
    private readonly email: EmailSender,
    private readonly audit: AuditLogger,
    private readonly clock: Clock,
    private readonly config: SubscriptionDeadlinesConfig
  ) {}

  async execute(
    input: ProcessSubscriptionDeadlinesInput = {}
  ): Promise<Result<DeadlinesReport, DomainError>> {
    const today = input.today ?? isoDate(this.clock.now(), this.config.timezone)
    const dryRun = input.dryRun === true
    const horizon = Math.max(...SUBSCRIPTION_REMINDER_DAYS)
    const echeances = await this.deadlines.dueWithin(today, horizon)

    const rapport: DeadlinesReport = {
      today,
      dryRun,
      evaluated: echeances.length,
      expired: 0,
      remindersSent: 0,
      endedNoticesSent: 0,
      failed: 0,
      entries: [],
    }

    for (const s of echeances) {
      const daysLeft = daysUntil(s.endDate, today)
      const entree: DeadlineEntry = {
        subscriptionId: s.id,
        reference: s.reference,
        organizationName: s.organizationName,
        endDate: s.endDate,
        daysLeft,
        action: 'none',
        stage: null,
        sent: 0,
        duplicates: 0,
        failed: 0,
      }

      if (isExpired(s.endDate, today)) {
        entree.action = 'expired'
        if (!dryRun) {
          const terminee = await this.deadlines.expire(s.id, today)
          if (!terminee) continue // changée entre-temps : rien à annoncer
          await this.tracer(s)
          rapport.expired++
          await this.annoncer(
            s,
            entree,
            (pourDistributeur) =>
              EmailTemplates.subscriptionEnded({
                brand: this.config.brand,
                reference: s.reference,
                organizationName: s.organizationName,
                offerName: s.offerName,
                vehicleGroupName: s.vehicleGroupName,
                endDate: s.endDate,
                forDistributor: pourDistributeur,
              }),
            (adresse) => endedNoticeDedupKey(s.id, adresse)
          )
          rapport.endedNoticesSent += entree.sent
        } else {
          rapport.expired++
        }
      } else {
        const palier = dueReminderStage(daysLeft)
        if (palier === null) continue
        entree.action = 'reminder'
        entree.stage = palier
        if (!dryRun) {
          await this.annoncer(
            s,
            entree,
            (pourDistributeur) =>
              EmailTemplates.subscriptionReminder({
                brand: this.config.brand,
                reference: s.reference,
                organizationName: s.organizationName,
                offerName: s.offerName,
                vehicleGroupName: s.vehicleGroupName,
                endDate: s.endDate,
                daysLeft,
                forDistributor: pourDistributeur,
              }),
            (adresse) => reminderDedupKey(s.id, palier, s.endDate, adresse)
          )
          rapport.remindersSent += entree.sent
        }
      }
      rapport.failed += entree.failed
      rapport.entries.push(entree)
    }

    return Ok(rapport)
  }

  /**
   * Envoie l'e-mail au client — son contact et TOUS ses membres actifs, quel
   * que soit leur rôle — et, à part, aux propriétaires de son distributeur.
   */
  private async annoncer(
    s: SubscriptionDeadline,
    entree: DeadlineEntry,
    rendre: (pourDistributeur: boolean) => RenderedEmail,
    cle: (adresse: string) => string
  ) {
    if (!this.config.emails) return

    const membres = await this.deadlines.members(s.organizationId)
    const client = subscriptionNoticeRecipients({
      organizationContactEmail: s.organizationContactEmail,
      organizationName: s.organizationName,
      owners: membres,
    })
    await this.envoyer(s, entree, client, rendre(false), cle, membres)

    if (!s.distributorId) return
    const distributeur = await this.deadlines.contact(s.distributorId)
    const proprietairesDistributeur = await this.deadlines.owners(s.distributorId)
    const vus = new Set(client.map((d) => d.email.toLowerCase()))
    const destinataires = subscriptionNoticeRecipients({
      organizationContactEmail: distributeur?.email ?? null,
      organizationName: distributeur?.name ?? '',
      owners: proprietairesDistributeur,
    }).filter((d) => !vus.has(d.email.toLowerCase()))
    await this.envoyer(s, entree, destinataires, rendre(true), cle, proprietairesDistributeur)
  }

  private async envoyer(
    s: SubscriptionDeadline,
    entree: DeadlineEntry,
    destinataires: readonly EmailRecipient[],
    rendu: RenderedEmail,
    cle: (adresse: string) => string,
    comptes: readonly (EmailRecipient & { userId: string })[]
  ) {
    for (const d of destinataires) {
      const compte = comptes.find((c) => c.email.toLowerCase() === d.email.toLowerCase())
      const issue = await this.email.send({
        organizationId: s.organizationId,
        recipientUserId: compte?.userId ?? null,
        to: d.email,
        toName: d.name ?? undefined,
        subject: rendu.subject,
        html: rendu.html,
        text: rendu.text,
        journalBody: rendu.journalBody,
        templateCode: rendu.templateCode,
        dedupKey: cle(d.email),
        payload: { subscriptionId: s.id, reference: s.reference, endDate: s.endDate },
      })
      if (issue.status === 'sent') entree.sent++
      else if (issue.status === 'duplicate') entree.duplicates++
      else entree.failed++
    }
  }

  /** Trace dans le journal du client : fin automatique, sans acteur humain. */
  private tracer(s: SubscriptionDeadline) {
    return this.audit.record({
      context: { actorId: null, actorType: 'system', organizationId: s.organizationId },
      action: 'billing.subscription.expired',
      resourceType: 'subscription',
      resourceId: s.id,
      before: { status: s.status },
      after: { status: 'terminated', endedReason: 'expired', endDate: s.endDate },
      metadata: { automatic: true },
    })
  }
}
