import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import SubscriptionModel from '#infrastructure/persistence/models/subscription_model'
import { canChangeOffer } from '#domain/billing/subscription_policy'

export interface Replacement {
  offerId: string
  offerPrice: string
  discount: string
  currency: string
  /** Fin de l'ancienne ET début de la nouvelle, `AAAA-MM-JJ`. */
  startDate: string
  endDate: string
  notes: string | null
  createdBy: string | null
}

/**
 * Changement d'offre (migration 040), dans UNE transaction : l'ancienne
 * souscription se termine (`ended_reason = replaced`), la nouvelle — active,
 * même organisation et même cible — la remplace. Verrou sur l'ancienne : deux
 * changements simultanés ne la terminent pas deux fois. `null` : elle a changé
 * entre-temps (plus en cours, supprimée).
 */
export async function replaceSubscription(
  subscriptionId: string,
  r: Replacement
): Promise<{ ancienne: SubscriptionModel; nouvelle: SubscriptionModel } | null> {
  const issue = await db.transaction(async (trx) => {
    const ancienne = await SubscriptionModel.query({ client: trx })
      .where('id', subscriptionId)
      .whereNull('deleted_at')
      .forUpdate()
      .first()
    if (!ancienne || !canChangeOffer(ancienne.status)) return null

    ancienne.status = 'terminated'
    ancienne.endedReason = 'replaced'
    ancienne.endDate = DateTime.fromISO(r.startDate)
    await ancienne.useTransaction(trx).save()

    const nouvelle = await SubscriptionModel.create(
      {
        organizationId: ancienne.organizationId,
        offerId: r.offerId,
        vehicleGroupId: ancienne.vehicleGroupId,
        offerPrice: r.offerPrice,
        discount: r.discount,
        currency: r.currency,
        status: 'active',
        startDate: DateTime.fromISO(r.startDate),
        endDate: DateTime.fromISO(r.endDate),
        notes: r.notes,
        replacesSubscriptionId: ancienne.id,
        createdBy: r.createdBy,
      },
      { client: trx }
    )
    return { ancienne, nouvelle }
  })
  if (!issue) return null
  await issue.ancienne.refresh()
  await issue.nouvelle.refresh()
  return issue
}
