import { escapeHtml } from '#domain/notification/email_message'
import {
  formaterDateFr,
  lienCarte,
  localisationTexte,
  profilsPourEmail,
  type DrivingAlertFacts,
} from '#domain/notification/rule_alert_message'

/**
 * =========================================================================
 *  MODÈLES D'E-MAIL — contenu métier, sans I/O
 * =========================================================================
 *
 * Chaque e-mail a DEUX corps : HTML (affichage) et texte (clients sans HTML,
 * filtres anti-spam — un e-mail sans version texte est plus souvent classé
 * indésirable). Le journal (`notifications.body`) reçoit la version texte,
 * code OTP masqué.
 *
 * HTML volontairement sobre, styles en ligne : les clients de messagerie
 * ignorent la plupart des feuilles de style.
 */

export interface RenderedEmail {
  templateCode: string
  subject: string
  html: string
  text: string
  /** Version archivée dans `notifications.body` — sans secret. */
  journalBody: string
}

type Locale = 'fr' | 'en'
const locale = (l: string | null | undefined): Locale => (l === 'en' ? 'en' : 'fr')

function gabarit(brand: string, titre: string, contenu: string, pied: string): string {
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(titre)}</title></head>
<body style="margin:0;padding:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2933">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 0">
<tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:8px;overflow:hidden">
<tr><td style="background:#0b3d63;color:#ffffff;padding:18px 28px;font-size:18px;font-weight:bold">${escapeHtml(brand)}</td></tr>
<tr><td style="padding:28px">${contenu}</td></tr>
<tr><td style="padding:16px 28px;background:#f9fafb;color:#6b7280;font-size:12px">${pied}</td></tr>
</table>
</td></tr>
</table>
</body></html>`
}

export const EmailTemplates = {
  passwordResetCode(p: {
    brand: string
    fullName: string
    code: string
    ttlMinutes: number
    locale?: string | null
  }): RenderedEmail {
    const en = locale(p.locale) === 'en'
    const nom = escapeHtml(p.fullName)
    const subject = en
      ? `${p.brand} - Your password reset code`
      : `${p.brand} - Votre code de réinitialisation`

    const texte = (code: string) =>
      en
        ? `Hello ${p.fullName},\n\nYour password reset code is: ${code}\nIt is valid for ${p.ttlMinutes} minutes.\n\nIf you did not request it, ignore this email: your password stays unchanged. Never share this code.\n\n${p.brand}`
        : `Bonjour ${p.fullName},\n\nVotre code de réinitialisation est : ${code}\nIl est valable ${p.ttlMinutes} minutes.\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail : votre mot de passe reste inchangé. Ne communiquez jamais ce code.\n\n${p.brand}`

    const contenu = en
      ? `<p style="margin:0 0 16px">Hello ${nom},</p>
<p style="margin:0 0 16px">Use this code to reset your password:</p>
<p style="margin:0 0 16px;font-size:32px;letter-spacing:8px;font-weight:bold;color:#0b3d63">${escapeHtml(p.code)}</p>
<p style="margin:0 0 16px">It is valid for <strong>${p.ttlMinutes} minutes</strong>.</p>
<p style="margin:0;color:#6b7280">If you did not request it, ignore this email: your password stays unchanged.</p>`
      : `<p style="margin:0 0 16px">Bonjour ${nom},</p>
<p style="margin:0 0 16px">Saisissez ce code pour réinitialiser votre mot de passe :</p>
<p style="margin:0 0 16px;font-size:32px;letter-spacing:8px;font-weight:bold;color:#0b3d63">${escapeHtml(p.code)}</p>
<p style="margin:0 0 16px">Il est valable <strong>${p.ttlMinutes} minutes</strong>.</p>
<p style="margin:0;color:#6b7280">Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail : votre mot de passe reste inchangé.</p>`

    const pied = en
      ? 'Never share this code. Our team will never ask you for it.'
      : 'Ne communiquez jamais ce code. Notre équipe ne vous le demandera jamais.'

    return {
      templateCode: 'identity.password_reset_code',
      subject,
      html: gabarit(p.brand, subject, contenu, pied),
      text: texte(p.code),
      journalBody: texte('*'.repeat(p.code.length)),
    }
  },

  passwordChanged(p: { brand: string; fullName: string; locale?: string | null }): RenderedEmail {
    const en = locale(p.locale) === 'en'
    const nom = escapeHtml(p.fullName)
    const subject = en
      ? `${p.brand} - Your password has been changed`
      : `${p.brand} - Votre mot de passe a été modifié`
    const text = en
      ? `Hello ${p.fullName},\n\nThe password of your account has just been changed and all your sessions have been signed out.\n\nIf this was not you, contact your administrator immediately.\n\n${p.brand}`
      : `Bonjour ${p.fullName},\n\nLe mot de passe de votre compte vient d'être modifié et toutes vos sessions ont été fermées.\n\nSi vous n'êtes pas à l'origine de cette action, contactez immédiatement votre administrateur.\n\n${p.brand}`
    const contenu = en
      ? `<p style="margin:0 0 16px">Hello ${nom},</p>
<p style="margin:0 0 16px">The password of your account has just been changed and all your sessions have been signed out.</p>
<p style="margin:0;font-weight:bold;color:#b42318">If this was not you, contact your administrator immediately.</p>`
      : `<p style="margin:0 0 16px">Bonjour ${nom},</p>
<p style="margin:0 0 16px">Le mot de passe de votre compte vient d'être modifié et toutes vos sessions ont été fermées.</p>
<p style="margin:0;font-weight:bold;color:#b42318">Si vous n'êtes pas à l'origine de cette action, contactez immédiatement votre administrateur.</p>`
    const pied = en ? 'Security notification.' : 'Notification de sécurité.'
    return {
      templateCode: 'identity.password_changed',
      subject,
      html: gabarit(p.brand, subject, contenu, pied),
      text,
      journalBody: text,
    }
  },

  /** E-mail rédigé dans le module e-mail (ou envoi d'un rapport) du tableau de bord. */
  adminMessage(p: {
    brand: string
    subject: string
    /** Corps déjà converti en HTML échappé (`textToHtml`). */
    messageHtml: string
    messageText: string
    attachmentNames: readonly string[]
    report: boolean
  }): RenderedEmail {
    const pieces =
      p.attachmentNames.length > 0
        ? `<p style="margin:16px 0 0;color:#6b7280">Pièce${p.attachmentNames.length > 1 ? 's' : ''} jointe${p.attachmentNames.length > 1 ? 's' : ''} : ${p.attachmentNames.map(escapeHtml).join(', ')}</p>`
        : ''
    const texte = `${p.messageText.trim()}${p.attachmentNames.length ? `\n\nPièces jointes : ${p.attachmentNames.join(', ')}` : ''}\n\n${p.brand}`
    return {
      templateCode: p.report ? 'admin.report' : 'admin.message',
      subject: p.subject.trim(),
      html: gabarit(
        p.brand,
        p.subject,
        `${p.messageHtml}${pieces}`,
        `Message envoyé depuis la plateforme ${escapeHtml(p.brand)}.`
      ),
      text: texte,
      journalBody: texte,
    }
  },

  /** Dossier d'incident ouvert (automatiquement, à la main ou sur déclaration). */
  incidentOpened(p: {
    brand: string
    reference: string
    title: string
    organizationName: string
    vehicleRegistration: string | null
    occurredAt: string
    declared: boolean
  }): RenderedEmail {
    const subject = `${p.brand} - Incident ${p.reference} ouvert`
    const vehicule = p.vehicleRegistration ? ` (véhicule ${p.vehicleRegistration})` : ''
    const origine = p.declared
      ? 'Votre déclaration a bien été enregistrée.'
      : 'Un incident a été ouvert sur votre flotte.'
    const text = `Bonjour,\n\n${origine}\n\nRéférence : ${p.reference}\nObjet : ${p.title}${vehicule}\nConstaté le : ${p.occurredAt}\n\nL'équipe ${p.brand} le prend en charge et vous informera de sa résolution.\n\n${p.brand}`
    const contenu = `<p style="margin:0 0 16px">Bonjour,</p>
<p style="margin:0 0 16px">${escapeHtml(origine)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px;font-size:14px">
<tr><td style="padding:4px 16px 4px 0;color:#6b7280">Référence</td><td style="padding:4px 0;font-weight:bold">${escapeHtml(p.reference)}</td></tr>
<tr><td style="padding:4px 16px 4px 0;color:#6b7280">Objet</td><td style="padding:4px 0">${escapeHtml(p.title)}${escapeHtml(vehicule)}</td></tr>
<tr><td style="padding:4px 16px 4px 0;color:#6b7280">Client</td><td style="padding:4px 0">${escapeHtml(p.organizationName)}</td></tr>
<tr><td style="padding:4px 16px 4px 0;color:#6b7280">Constaté le</td><td style="padding:4px 0">${escapeHtml(p.occurredAt)}</td></tr>
</table>
<p style="margin:0">L'équipe ${escapeHtml(p.brand)} le prend en charge et vous informera de sa résolution.</p>`
    return {
      templateCode: 'incident.opened',
      subject,
      html: gabarit(
        p.brand,
        subject,
        contenu,
        'Notification automatique — merci de ne pas répondre à cet e-mail.'
      ),
      text,
      journalBody: text,
    }
  },

  /** Dossier résolu ou clôturé : la résolution est communiquée au client. */
  incidentStatusChanged(p: {
    brand: string
    reference: string
    title: string
    status: 'resolved' | 'closed'
    resolution: string | null
  }): RenderedEmail {
    const etat = p.status === 'resolved' ? 'résolu' : 'clôturé'
    const subject = `${p.brand} - Incident ${p.reference} ${etat}`
    const text = `Bonjour,\n\nL'incident ${p.reference} (${p.title}) est ${etat}.${p.resolution ? `\n\nCompte rendu : ${p.resolution}` : ''}\n\n${p.brand}`
    const contenu = `<p style="margin:0 0 16px">Bonjour,</p>
<p style="margin:0 0 16px">L'incident <strong>${escapeHtml(p.reference)}</strong> (${escapeHtml(p.title)}) est <strong>${etat}</strong>.</p>
${p.resolution ? `<div style="margin:0;padding:12px 16px;background:#f0fdf4;border-left:4px solid #16a34a;font-size:14px"><strong>Compte rendu</strong><br>${escapeHtml(p.resolution).replaceAll('\n', '<br>')}</div>` : ''}`
    return {
      templateCode: p.status === 'resolved' ? 'incident.resolved' : 'incident.closed',
      subject,
      html: gabarit(
        p.brand,
        subject,
        contenu,
        'Notification automatique — merci de ne pas répondre à cet e-mail.'
      ),
      text,
      journalBody: text,
    }
  },

  /**
   * ALERTE DE CONDUITE — règle du moteur de règles déclenchée, envoyée à tous
   * les membres actifs de l'organisation (migration 042).
   *
   *   SISBM CORE – ALERTE DE CONDUITE
   *   · Nom de l'alerte · Référence · Niveau de criticité · Nature de l'événement
   *   · Profil concerné · Client · Immatriculation · Conducteur
   *   · Date et heure (JJ/MM/AAAA à HH:mm) · Localisation
   */
  ruleTriggered(p: DrivingAlertFacts & { engineCut: boolean }): RenderedEmail {
    const titre = `${p.brand} – ALERTE DE CONDUITE`
    const subject = `${titre} – ${p.reference} ${p.nature}${p.vehicleRegistration ? ` (${p.vehicleRegistration})` : ''}`
    const carte = lienCarte(p.location)
    const lieu = localisationTexte(p.address, p.location)
    const date = formaterDateFr(p.occurredAt)
    const profil = profilsPourEmail(p.profiles)
    const nonRenseigne = 'Non renseigné'
    const coupure =
      "La règle demande aussi la coupure du moteur : elle n'est envoyée qu'une fois le véhicule à l'arrêt."

    const lignes: [string, string | null][] = [
      ["Nom de l'alerte", p.ruleName],
      ['Référence', p.reference],
      ['Niveau de criticité', p.severityLabel],
      ["Nature de l'événement", p.nature],
      ['Profil concerné', profil],
      ['Client', p.organizationName],
      ['Immatriculation', p.vehicleRegistration],
      ['Conducteur', p.driverName],
      ['Date et heure', date],
      ['Localisation', lieu],
    ]

    const text = `${titre}\n\n${lignes
      .map(([l, v]) => `· ${l} : ${v ?? nonRenseigne}`)
      .join(
        '\n'
      )}${carte ? `\n  Voir sur la carte : ${carte}` : ''}${p.engineCut ? `\n\n${coupure}` : ''}\n\n${p.brand}`

    const ligne = (l: string, v: string) =>
      `<tr><td style="padding:6px 16px 6px 0;color:#6b7280;vertical-align:top;white-space:nowrap">· ${escapeHtml(l)}</td><td style="padding:6px 0;font-weight:bold">${v}</td></tr>`
    const valeur = (v: string | null) =>
      v ? escapeHtml(v) : `<span style="color:#9ca3af;font-weight:normal">${nonRenseigne}</span>`
    const corps = lignes
      .map(([l, v]) => {
        if (l === 'Localisation' && carte) {
          return ligne(
            l,
            `${valeur(v)}<br><a href="${carte}" style="color:#0b3d63;font-weight:normal">Voir sur la carte</a>`
          )
        }
        return ligne(l, valeur(v))
      })
      .join('\n')
    const couleur = p.severityLabel === 'Critique' ? '#b42318' : '#0b3d63'
    const contenu = `<p style="margin:0 0 16px;font-size:16px;font-weight:bold;letter-spacing:.3px;color:${couleur}">${escapeHtml(titre)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px;font-size:14px">
${corps}
</table>
${p.engineCut ? `<p style="margin:0;padding:12px;background:#fef3f2;border-radius:6px;color:#b42318">${escapeHtml(coupure)}</p>` : ''}`

    return {
      templateCode: 'rule.email',
      subject,
      html: gabarit(
        p.brand,
        subject,
        contenu,
        'Message envoyé automatiquement par le moteur de règles de votre espace.'
      ),
      text,
      journalBody: text,
    }
  },

  /** Alerte critique, pour l'équipe SISBM. */
  criticalAlert(p: {
    brand: string
    label: string
    message: string | null
    organizationName: string
    vehicleRegistration: string | null
    triggeredAt: string
    location: { lat: number; lng: number } | null
    incidentReference: string | null
    /** Gravité (migration 041 : le canal e-mail peut descendre sous « critique »). Défaut : critical. */
    severity?: string
  }): RenderedEmail {
    const gravite = p.severity ?? 'critical'
    const intitule =
      gravite === 'critical'
        ? 'Alerte critique'
        : gravite === 'warning'
          ? 'Alerte (avertissement)'
          : 'Alerte (information)'
    const subject = `${p.brand} - ${intitule} : ${p.label}${p.vehicleRegistration ? ` (${p.vehicleRegistration})` : ''}`
    const carte = p.location
      ? `https://www.openstreetmap.org/?mlat=${p.location.lat}&mlon=${p.location.lng}#map=16/${p.location.lat}/${p.location.lng}`
      : null
    const text = `${intitule} : ${p.label}\nClient : ${p.organizationName}${p.vehicleRegistration ? `\nVéhicule : ${p.vehicleRegistration}` : ''}\nDéclenchée le : ${p.triggeredAt}${p.message ? `\n\n${p.message}` : ''}${carte ? `\n\nPosition : ${carte}` : ''}${p.incidentReference ? `\nIncident : ${p.incidentReference}` : ''}\n\n${p.brand}`
    const ligne = (l: string, v: string) =>
      `<tr><td style="padding:4px 16px 4px 0;color:#6b7280">${l}</td><td style="padding:4px 0">${v}</td></tr>`
    const contenu = `<p style="margin:0 0 16px;font-weight:bold;color:${gravite === 'critical' ? '#b42318' : '#b54708'}">${intitule} : ${escapeHtml(p.label)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px;font-size:14px">
${ligne('Client', escapeHtml(p.organizationName))}
${p.vehicleRegistration ? ligne('Véhicule', escapeHtml(p.vehicleRegistration)) : ''}
${ligne('Déclenchée le', escapeHtml(p.triggeredAt))}
${p.incidentReference ? ligne('Incident', escapeHtml(p.incidentReference)) : ''}
${carte ? ligne('Position', `<a href="${carte}" style="color:#0b3d63">Voir sur la carte</a>`) : ''}
</table>
${p.message ? `<p style="margin:0">${escapeHtml(p.message)}</p>` : ''}`
    return {
      templateCode: gravite === 'critical' ? 'alert.critical' : `alert.${gravite}`,
      subject,
      html: gabarit(
        p.brand,
        subject,
        contenu,
        'Alerte traitée automatiquement — aucune validation requise.'
      ),
      text,
      journalBody: text,
    }
  },

  /**
   * Rappel d'échéance d'une souscription (J-30, J-7, J-1 — migration 040).
   * `daysLeft` : jours restants ; 0 = dernier jour.
   */
  subscriptionReminder(p: {
    brand: string
    reference: string
    organizationName: string
    offerName: string
    vehicleGroupName: string | null
    endDate: string
    daysLeft: number
    /** Envoyé au distributeur pour un de ses clients. */
    forDistributor?: boolean
  }): RenderedEmail {
    const delai =
      p.daysLeft <= 0 ? "aujourd'hui" : p.daysLeft === 1 ? 'demain' : `dans ${p.daysLeft} jours`
    const cible = p.vehicleGroupName ? ` (flotte « ${p.vehicleGroupName} »)` : ''
    const sujetClient = p.forDistributor ? ` de ${p.organizationName}` : ''
    const subject = `${p.brand} - L'offre ${p.offerName}${sujetClient} se termine ${delai}`
    const text = `Bonjour,\n\nLa souscription ${p.reference} à l'offre ${p.offerName}${cible} de ${p.organizationName} se termine ${delai}, le ${p.endDate}.\n\nPour conserver l'accès à vos pages sans interruption, renouvelez-la ou changez d'offre avant cette date. Passé ce jour, la souscription prend fin automatiquement.\n\n${p.brand}`
    const ligne = (l: string, v: string) =>
      `<tr><td style="padding:4px 16px 4px 0;color:#6b7280">${l}</td><td style="padding:4px 0">${v}</td></tr>`
    const contenu = `<p style="margin:0 0 16px">Bonjour,</p>
<p style="margin:0 0 16px">La souscription <strong>${escapeHtml(p.reference)}</strong> se termine <strong>${escapeHtml(delai)}</strong>.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px;font-size:14px">
${ligne('Client', escapeHtml(p.organizationName))}
${ligne('Offre', escapeHtml(p.offerName))}
${p.vehicleGroupName ? ligne('Flotte', escapeHtml(p.vehicleGroupName)) : ''}
${ligne('Date de fin', escapeHtml(p.endDate))}
</table>
<p style="margin:0">Pour conserver l'accès sans interruption, renouvelez la souscription ou changez d'offre avant cette date. Passé ce jour, elle prend fin automatiquement.</p>`
    return {
      templateCode: 'billing.subscription_reminder',
      subject,
      html: gabarit(
        p.brand,
        subject,
        contenu,
        'Rappel automatique — merci de ne pas répondre à cet e-mail.'
      ),
      text,
      journalBody: text,
    }
  },

  /** Souscription arrivée à échéance, terminée automatiquement (migration 040). */
  subscriptionEnded(p: {
    brand: string
    reference: string
    organizationName: string
    offerName: string
    vehicleGroupName: string | null
    endDate: string
    forDistributor?: boolean
  }): RenderedEmail {
    const cible = p.vehicleGroupName ? ` (flotte « ${p.vehicleGroupName} »)` : ''
    const sujetClient = p.forDistributor ? ` de ${p.organizationName}` : ''
    const subject = `${p.brand} - L'offre ${p.offerName}${sujetClient} est terminée`
    const text = `Bonjour,\n\nLa souscription ${p.reference} à l'offre ${p.offerName}${cible} de ${p.organizationName} est arrivée à échéance le ${p.endDate} : elle est terminée et les pages qu'elle ouvrait ne sont plus accessibles.\n\nPour retrouver l'accès, souscrivez de nouveau une offre.\n\n${p.brand}`
    const contenu = `<p style="margin:0 0 16px">Bonjour,</p>
<p style="margin:0 0 16px">La souscription <strong>${escapeHtml(p.reference)}</strong> à l'offre <strong>${escapeHtml(p.offerName)}</strong>${escapeHtml(cible)} de ${escapeHtml(p.organizationName)} est arrivée à échéance le <strong>${escapeHtml(p.endDate)}</strong>.</p>
<p style="margin:0 0 16px;font-weight:bold;color:#b42318">Elle est terminée : les pages qu'elle ouvrait ne sont plus accessibles.</p>
<p style="margin:0">Pour retrouver l'accès, souscrivez de nouveau une offre.</p>`
    return {
      templateCode: 'billing.subscription_ended',
      subject,
      html: gabarit(
        p.brand,
        subject,
        contenu,
        'Notification automatique — merci de ne pas répondre à cet e-mail.'
      ),
      text,
      journalBody: text,
    }
  },
} as const
