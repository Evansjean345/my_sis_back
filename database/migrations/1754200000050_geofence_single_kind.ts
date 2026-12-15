import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  ZONES — une seule sorte de zone (plus d'autorisée / interdite)
 * =========================================================================
 *
 * Une zone n'a plus de type : toute zone active est surveillée à l'ENTRÉE et à
 * la SORTIE. Le moteur de règles choisit l'événement (« entrée de zone » /
 * « sortie de zone ») et l'opérateur (« égale à » / « différente de »).
 *
 * ① Les zones `authorized` et `forbidden` deviennent `zone`, surveillées à
 *   l'entrée et à la sortie (elles apparaissent dans les deux règles).
 * ② Contraintes : `kind` vaut `zone` ou `poi` (sites, inchangés) ; une zone
 *   surveille toujours l'entrée et la sortie.
 * ③ Les règles existantes ne changent pas : elles gardent leurs zones.
 *
 * `down` : les zones redeviennent « autorisées » (sortie seulement) ; l'ancien
 * type interdit n'est pas restauré.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      ALTER TABLE geofences DROP CONSTRAINT IF EXISTS ck_geofences_alert_kind;
      ALTER TABLE geofences DROP CONSTRAINT IF EXISTS ck_geofences_kind;

      UPDATE geofences
         SET kind = 'zone',
             alert_on_entry = true,
             alert_on_exit = true,
             updated_at = now()
       WHERE kind IN ('authorized', 'forbidden');

      ALTER TABLE geofences ALTER COLUMN kind SET DEFAULT 'zone';
      ALTER TABLE geofences
        ADD CONSTRAINT ck_geofences_kind CHECK (kind IN ('zone', 'poi'));
      ALTER TABLE geofences ADD CONSTRAINT ck_geofences_zone_alerts CHECK (
        kind = 'poi' OR (alert_on_entry AND alert_on_exit)
      );
    `)
  }

  async down() {
    this.schema.raw(`
      ALTER TABLE geofences DROP CONSTRAINT IF EXISTS ck_geofences_zone_alerts;
      ALTER TABLE geofences DROP CONSTRAINT IF EXISTS ck_geofences_kind;

      UPDATE geofences
         SET kind = 'authorized',
             alert_on_entry = false,
             alert_on_exit = true,
             updated_at = now()
       WHERE kind = 'zone';

      ALTER TABLE geofences ALTER COLUMN kind SET DEFAULT 'authorized';
      ALTER TABLE geofences
        ADD CONSTRAINT ck_geofences_kind CHECK (kind IN ('authorized', 'forbidden', 'poi'));
      ALTER TABLE geofences ADD CONSTRAINT ck_geofences_alert_kind CHECK (
        kind = 'poi' OR (alert_on_entry = (kind = 'forbidden') AND alert_on_exit = (kind = 'authorized'))
      );
    `)
  }
}
