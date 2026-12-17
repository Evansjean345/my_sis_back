import { DomainError } from '#domain/kernel'

//tracker inconnue dans la base de donnée(erreur contrainte base de donnée et not found)
export class UnknownDeviceError extends DomainError {
  readonly code = 'E_UNKNOWN_DEVICE'
  readonly httpStatus = 404
  constructor(ident: string) {
    super(
      'Aucun boîtier enregistré pour cet identifiant. La trame est conservée ' +
        "dans le journal d'ingestion et pourra être rejouée après enregistrement.",
      { ident }
    )
  }
}

/** Période de recherche de trajets invalide : début après la fin, ou trop longue. */
export class InvalidTripRangeError extends DomainError {
  readonly code = 'E_INVALID_TRIP_RANGE'
  readonly httpStatus = 422
  constructor(from: string, to: string, maxDays: number) {
    super(`Période invalide (${from} → ${to}) : début avant fin, ${maxDays} jours au plus`, {
      from,
      to,
      maxDays,
    })
  }
}
