import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Photo des conducteurs (Cloudinary, dossier `driver`).
 *
 *   photo_url        URL HTTPS de l'image affichée (fiche, supervision) ;
 *   photo_public_id  identifiant Cloudinary (`driver/<id>`), pour la remplacer
 *                    ou la supprimer.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      ALTER TABLE drivers
        ADD COLUMN IF NOT EXISTS photo_url text,
        ADD COLUMN IF NOT EXISTS photo_public_id text;
    `)
  }

  async down() {
    this.schema.raw(`
      ALTER TABLE drivers
        DROP COLUMN IF EXISTS photo_public_id,
        DROP COLUMN IF EXISTS photo_url;
    `)
  }
}
