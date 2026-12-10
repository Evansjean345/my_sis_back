import { v2 as cloudinary } from 'cloudinary'
import sisbmConfig from '#config/sisbm'
import type { DriverPhotoStorage, StoredDriverPhoto } from '#application/fleet/ports'

/**
 * =========================================================================
 *  CLOUDINARY — photos des conducteurs
 * =========================================================================
 *
 * Chaque photo est rangée dans le dossier `driver` (CLOUDINARY_DRIVER_FOLDER)
 * sous l'identifiant du conducteur : `driver/<id>`. Un nouvel envoi écrase
 * l'ancien (`overwrite`) et invalide le cache CDN (`invalidate`).
 *
 * L'image est recadrée à l'envoi en carré de 400 px centré sur le visage :
 * elle s'affiche telle quelle dans un cercle (supervision, fiche conducteur).
 */
export class CloudinaryDriverPhotoStorage implements DriverPhotoStorage {
  private readonly config = sisbmConfig.cloudinary

  get configured(): boolean {
    return Boolean(this.config.cloudName && this.config.apiKey && this.config.apiSecret)
  }

  private credentials() {
    return {
      cloud_name: this.config.cloudName,
      api_key: this.config.apiKey,
      api_secret: this.config.apiSecret,
      secure: true,
    }
  }

  async upload(driverId: string, filePath: string): Promise<StoredDriverPhoto> {
    const r = await cloudinary.uploader.upload(filePath, {
      ...this.credentials(),
      folder: this.config.driverFolder,
      public_id: driverId,
      overwrite: true,
      invalidate: true,
      resource_type: 'image',
      transformation: [{ width: 400, height: 400, crop: 'fill', gravity: 'face' }],
    })
    return { url: r.secure_url, publicId: r.public_id }
  }

  async remove(publicId: string): Promise<void> {
    await cloudinary.uploader.destroy(publicId, {
      ...this.credentials(),
      resource_type: 'image',
      invalidate: true,
    })
  }
}
