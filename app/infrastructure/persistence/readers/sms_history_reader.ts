import db from '@adonisjs/lucid/services/db'
import {
  SMS_HISTORY_STATUSES,
  type SmsHistoryEntry,
  type SmsHistoryPage,
  type SmsHistoryQuery,
  type SmsHistoryStatus,
} from '#domain/notification/code_legacy/sms/sms_history'

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null)

/**
 * Historique des SMS : `notifications` canal `sms` (lecture seule), même
 * forme que l'historique des e-mails.
 */
export class LucidSmsHistoryReader {
  async list(q: SmsHistoryQuery): Promise<SmsHistoryPage> {
    const conditions: string[] = ["n.channel = 'sms'"]
    const liaisons: unknown[] = []
    const ajouter = (sql: string, ...v: unknown[]) => {
      conditions.push(sql)
      liaisons.push(...v)
    }
    if (q.organizationId) ajouter('n.organization_id = ?', q.organizationId)
    if (q.templateCode) ajouter('n.template_code = ?', q.templateCode)
    if (q.search) {
      const motif = `%${q.search}%`
      ajouter(
        '(n.recipient_address ILIKE ? OR n.body ILIKE ? OR u.full_name ILIKE ?)',
        motif,
        motif,
        motif
      )
    }
    if (q.from) ajouter('n.queued_at >= CAST(? AS date)', q.from)
    if (q.to) ajouter("n.queued_at < CAST(? AS date) + interval '1 day'", q.to)
    // Compteurs par statut : sans le filtre de statut.
    const sansStatut = conditions.join(' AND ')
    const liaisonsSansStatut = [...liaisons]
    if (q.status) ajouter('n.status = ?', q.status)
    const where = conditions.join(' AND ')

    const [lignes, parStatut, facture] = await Promise.all([
      db.rawQuery(
        `SELECT n.id, n.organization_id, o.name AS organization_name, n.recipient_address,
                n.recipient_user_id, u.full_name AS recipient_name, n.template_code, n.body,
                n.status, n.attempts, n.provider, n.provider_message_id, n.segments,
                n.cost_amount, n.currency, n.error_message, n.incident_id, n.alert_id,
                n.queued_at, n.sent_at, n.delivered_at, n.failed_at,
                count(*) OVER () AS total
           FROM notifications n
           LEFT JOIN organizations o ON o.id = n.organization_id
           LEFT JOIN users u ON u.id = n.recipient_user_id
          WHERE ${where}
          ORDER BY n.queued_at DESC, n.id
          LIMIT ? OFFSET ?`,
        [...liaisons, q.perPage, (q.page - 1) * q.perPage] as any[]
      ),
      db.rawQuery(
        `SELECT n.status, count(*)::int AS n
           FROM notifications n
           LEFT JOIN users u ON u.id = n.recipient_user_id
          WHERE ${sansStatut}
          GROUP BY n.status`,
        liaisonsSansStatut as any[]
      ),
      db.rawQuery(
        `SELECT coalesce(sum(n.segments), 0)::int AS segments
           FROM notifications n
           LEFT JOIN users u ON u.id = n.recipient_user_id
          WHERE ${where} AND n.status IN ('sent', 'delivered')`,
        liaisons as any[]
      ),
    ])

    const counts = Object.fromEntries(SMS_HISTORY_STATUSES.map((s) => [s, 0])) as Record<
      SmsHistoryStatus,
      number
    >
    for (const l of parStatut.rows) {
      if (l.status in counts) counts[l.status as SmsHistoryStatus] = Number(l.n)
    }
    const rows = lignes.rows as Record<string, any>[]
    return {
      data: rows.map((r): SmsHistoryEntry => ({
        id: String(r.id),
        organization: r.organization_id
          ? { id: String(r.organization_id), name: String(r.organization_name ?? '') }
          : null,
        recipientAddress: String(r.recipient_address),
        recipientUser: r.recipient_user_id
          ? { id: String(r.recipient_user_id), fullName: String(r.recipient_name ?? '') }
          : null,
        templateCode: r.template_code ?? null,
        body: r.body ?? null,
        status: r.status as SmsHistoryStatus,
        attempts: Number(r.attempts ?? 0),
        provider: r.provider ?? null,
        providerMessageId: r.provider_message_id ?? null,
        segments: Number(r.segments ?? 0),
        costAmount:
          r.cost_amount === null || r.cost_amount === undefined ? null : Number(r.cost_amount),
        currency: r.currency ?? null,
        errorMessage: r.error_message ?? null,
        incidentId: r.incident_id ?? null,
        alertId: r.alert_id ?? null,
        queuedAt: iso(r.queued_at)!,
        sentAt: iso(r.sent_at),
        deliveredAt: iso(r.delivered_at),
        failedAt: iso(r.failed_at),
      })),
      meta: {
        total: Number(rows[0]?.total ?? 0),
        page: q.page,
        perPage: q.perPage,
        counts,
        segments: Number(facture.rows[0]?.segments ?? 0),
      },
    }
  }
}
