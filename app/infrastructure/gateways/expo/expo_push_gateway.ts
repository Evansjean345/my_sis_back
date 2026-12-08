import type { OutgoingPush, PushGateway, PushGatewayResult } from '#application/notification/ports'

export interface ExpoPushConfig {
  /** `https://exp.host` */
  baseUrl: string
  /** EXPO_ACCESS_TOKEN — facultatif, exigé si la « sécurité push renforcée » est active sur le projet Expo. */
  accessToken: string
  timeoutMs: number
}

interface ExpoTicket {
  status: 'ok' | 'error'
  id?: string
  message?: string
  details?: { error?: string }
}

/**
 * Passerelle push Expo (`POST /--/api/v2/push/send`). Expo renvoie un
 * « ticket » par message : `ok` + identifiant, ou `error` + motif.
 * `DeviceNotRegistered` : le jeton n'est plus valable, il sera oublié.
 */
export class ExpoPushGateway implements PushGateway {
  readonly provider = 'expo'

  constructor(private readonly config: ExpoPushConfig) {}

  get configured(): boolean {
    return Boolean(this.config.baseUrl)
  }

  async send(push: OutgoingPush): Promise<PushGatewayResult> {
    const controle = new AbortController()
    const minuterie = setTimeout(() => controle.abort(), this.config.timeoutMs)
    let reponse: Response
    try {
      reponse = await fetch(`${this.config.baseUrl.replace(/\/+$/, '')}/--/api/v2/push/send`, {
        method: 'POST',
        signal: controle.signal,
        headers: {
          'accept': 'application/json',
          'accept-encoding': 'gzip, deflate',
          'content-type': 'application/json',
          ...(this.config.accessToken
            ? { authorization: `Bearer ${this.config.accessToken}` }
            : {}),
        },
        body: JSON.stringify({
          to: push.to,
          title: push.title,
          body: push.body,
          data: push.data ?? {},
          sound: 'default',
          priority: 'high',
          channelId: 'alerts',
        }),
      })
    } catch (err) {
      // Coupure AVANT réponse : Expo n'a pas forcément reçu le message, mais un
      // doublon de notification push est sans coût ; on laisse l'outbox réessayer.
      return {
        ok: false,
        errorCode: 'E_PUSH_NETWORK',
        errorMessage: `expo:network : ${(err as Error).message}`,
        retryable: true,
      }
    } finally {
      clearTimeout(minuterie)
    }

    const corps = (await reponse.json().catch(() => null)) as {
      data?: ExpoTicket | ExpoTicket[]
      errors?: { code?: string; message?: string }[]
    } | null

    if (!reponse.ok) {
      const e = corps?.errors?.[0]
      return {
        ok: false,
        errorCode: `E_PUSH_HTTP_${reponse.status}`,
        errorMessage: `expo:${e?.code ?? reponse.status} : ${e?.message ?? reponse.statusText}`,
        retryable: reponse.status === 429 || reponse.status >= 500,
      }
    }

    const ticket = Array.isArray(corps?.data) ? corps?.data[0] : corps?.data
    if (ticket?.status === 'ok' && ticket.id) return { ok: true, providerMessageId: ticket.id }
    const erreur = ticket?.details?.error ?? 'Unknown'
    return {
      ok: false,
      errorCode: `E_PUSH_${erreur
        .replace(/[A-Z]/g, (c) => `_${c}`)
        .toUpperCase()
        .replace(/^_/, '')}`,
      errorMessage: `expo:${erreur} : ${ticket?.message ?? 'ticket invalide'}`,
      retryable: erreur === 'MessageRateExceeded',
      deviceNotRegistered: erreur === 'DeviceNotRegistered',
    }
  }
}
