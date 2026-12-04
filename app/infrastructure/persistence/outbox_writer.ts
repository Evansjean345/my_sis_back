import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

/**
 * Écrit un message `outbox_messages` DANS la transaction en cours : le message
 * n'existe que si l'écriture métier (alerte, dossier) est validée, et le
 * dispatcher (`node ace sisbm:outbox:dispatch`) le traite après le COMMIT.
 */
export async function writeOutbox(
  trx: TransactionClientContract,
  topic: string,
  aggregateId: string,
  payload: Record<string, unknown>
): Promise<void> {
  await trx.table('outbox_messages').insert({
    aggregate_type: topic.split('.')[0],
    aggregate_id: aggregateId,
    topic,
    payload: JSON.stringify({ eventName: topic, aggregateId, ...payload }),
    status: 'pending',
    available_at: DateTime.now().toSQL(),
  })
}
