import db from '@adonisjs/lucid/services/db'
import type { EmailHistoryReader } from '#application/notification/ports'
import {
  EMAIL_HISTORY_STATUSES,
  type EmailHistoryEntry,
  type EmailHistoryPage,
  type EmailHistoryQuery,
  type EmailHistoryStatus,
} from '#domain/notification/code_legacy/email/email_rules'

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null)

/**
 * Historique des e-mails : `notifications` canal `email` — codes, mots de
 * passe, module e-mail, rapports et notifications automatiques.
 */
export class LucidEmailHistoryReader implements EmailHistoryReader {
  async list(q: EmailHistoryQuery): Promise<EmailHistoryPage> {
    const conditions: string[] = ["n.channel = 'email'"]
    const liaisons: unknown[] = []
    const ajouter = (sql: string, ...v: unknown[]) => {
      conditions.push(sql)
      liaisons.push(...v)
    }
    if (q.organizationId) ajouter('n.organization_id = ?', q.organizationId)
    if (q.templateCode) ajouter('n.template_code = ?', q.templateCode)
    if (q.search) {
      const motif = `%${q.search}%`
      ajouter('(n.recipient_address ILIKE ? OR n.subject ILIKE ?)', motif, motif)
    }
    if (q.from) ajouter('n.queued_at >= CAST(? AS date)', q.from)
    if (q.to) ajouter("n.queued_at < CAST(? AS date) + interval '1 day'", q.to)
    // Compteurs par statut : sans le filtre de statut.
    const sansStatut = conditions.join(' AND ')
    const liaisonsSansStatut = [...liaisons]
    if (q.status) ajouter('n.status = ?', q.status)
    const where = conditions.join(' AND ')

    const [lignes, parStatut] = await Promise.all([
      db.rawQuery(
        `SELECT n.id, n.organization_id, o.name AS organization_name, n.recipient_address,
                n.recipient_user_id, u.full_name AS recipient_name, n.subject, n.template_code,
                n.status, n.provider, n.provider_message_id, n.error_message, n.incident_id,
                n.alert_id, n.payload, n.queued_at, n.sent_at, n.failed_at,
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
        `SELECT n.status, count(*)::int AS n FROM notifications n WHERE ${sansStatut} GROUP BY n.status`,
        liaisonsSansStatut as any[]
      ),
    ])

    const counts = Object.fromEntries(EMAIL_HISTORY_STATUSES.map((s) => [s, 0])) as Record<
      EmailHistoryStatus,
      number
    >
    for (const l of parStatut.rows) {
      if (l.status in counts) counts[l.status as EmailHistoryStatus] = Number(l.n)
    }
    const rows = lignes.rows as Record<string, any>[]
    return {
      data: rows.map((r): EmailHistoryEntry => {
        const payload = (typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload) ?? {}
        return {
          id: String(r.id),
          organization: r.organization_id
            ? { id: String(r.organization_id), name: String(r.organization_name ?? '') }
            : null,
          recipientAddress: String(r.recipient_address),
          recipientUser: r.recipient_user_id
            ? { id: String(r.recipient_user_id), fullName: String(r.recipient_name ?? '') }
            : null,
          subject: r.subject ?? null,
          templateCode: r.template_code ?? null,
          status: r.status as EmailHistoryStatus,
          provider: r.provider ?? null,
          providerMessageId: r.provider_message_id ?? null,
          errorMessage: r.error_message ?? null,
          incidentId: r.incident_id ?? null,
          alertId: r.alert_id ?? null,
          attachments: Array.isArray(payload.attachments) ? payload.attachments.map(String) : [],
          sender: typeof payload.sender === 'string' ? payload.sender : null,
          queuedAt: iso(r.queued_at)!,
          sentAt: iso(r.sent_at),
          failedAt: iso(r.failed_at),
        }
      }),
      meta: { total: Number(rows[0]?.total ?? 0), page: q.page, perPage: q.perPage, counts },
    }
  }
}
