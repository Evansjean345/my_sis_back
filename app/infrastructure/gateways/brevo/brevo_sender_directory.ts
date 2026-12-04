import type { EmailSenderDirectory } from '#application/notification/ports'
import type { EmailSenderIdentity } from '#domain/notification/code_legacy/email/email_rules'
import type { BrevoClient } from '#infrastructure/gateways/brevo/brevo_client'

/** GET /v3/senders → { senders: [{ id, name, email, active, ips }] } */
interface BrevoSendersResponse {
  senders?: Array<{ id: number | string; name?: string; email: string; active?: boolean }>
}

/**
 * Expéditeurs du compte Brevo (Senders, Domains & Dedicated IPs). Seul un
 * expéditeur ACTIF peut servir d'adresse d'envoi : Brevo refuse les autres.
 */
export class BrevoSenderDirectory implements EmailSenderDirectory {
  readonly provider = 'brevo'

  constructor(private readonly client: BrevoClient) {}

  async listSenders(): Promise<EmailSenderIdentity[]> {
    const r = await this.client.request<BrevoSendersResponse>('GET', '/v3/senders')
    return (r.senders ?? []).map((s) => ({
      id: String(s.id),
      name: s.name ?? '',
      email: s.email,
      active: s.active !== false,
    }))
  }
}

/**
 * Mode `MAIL_PROVIDER=log` (développement) : un seul expéditeur, celui de la
 * configuration — le module e-mail reste utilisable sans compte Brevo.
 */
export class ConfiguredSenderDirectory implements EmailSenderDirectory {
  readonly provider = 'log'

  constructor(private readonly sender: { email: string; name: string }) {}

  async listSenders(): Promise<EmailSenderIdentity[]> {
    return [{ id: 'config', name: this.sender.name, email: this.sender.email, active: true }]
  }
}
