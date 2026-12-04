import { DomainError } from '#domain/kernel'

/** Le prestataire d'e-mail (Brevo) ne répond pas ou refuse la clé : 502. */
export class EmailProviderUnavailableError extends DomainError {
  readonly code = 'E_EMAIL_PROVIDER_UNAVAILABLE'
  readonly httpStatus = 502

  constructor(message: string, details: Record<string, unknown> = {}) {
    super(`Service e-mail indisponible : ${message}`, details)
  }
}
