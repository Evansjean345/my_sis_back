import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  IMEI FACULTATIF À LA CRÉATION D'UN TRACKER
 * =========================================================================
 *
 * Certains boîtiers ne sont pas reconnus par leur IMEI : un Micodus émet son
 * ID constructeur (`terminalId`), d'autres un ident flespi propre. Un tracker
 * peut aussi être saisi en stock avant que l'IMEI soit relevé.
 *
 * `devices.imei` devient donc NULLABLE. Rien d'autre ne change :
 *   - `ck_devices_imei` (chiffres uniquement) laisse passer NULL ;
 *   - `uq_devices_imei` (unicité hors boîtiers supprimés) admet plusieurs NULL,
 *     un IMEI renseigné reste unique ;
 *   - le résolveur d'ingestion reconnaît toujours un boîtier par son IMEI OU
 *     son ident flespi.
 *
 * `down()` échoue tant qu'un tracker actif n'a pas d'IMEI : il faut le
 * compléter (PATCH /devices/:id { imei }) avant de revenir en arrière.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`ALTER TABLE devices ALTER COLUMN imei DROP NOT NULL`)
  }

  async down() {
    this.schema.raw(`ALTER TABLE devices ALTER COLUMN imei SET NOT NULL`)
  }
}
