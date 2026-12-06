import { escapeHtml, isEmailAddress } from '#domain/notification/email_message'
import {
  ADMIN_EMAIL_MAX_RECIPIENTS,
  ADMIN_EMAIL_MESSAGE_MAX_LENGTH,
  ADMIN_EMAIL_SUBJECT_MAX_LENGTH,
  EMAIL_ATTACHMENT_EXTENSIONS,
  EMAIL_ATTACHMENT_MAX_BYTES,
  EMAIL_ATTACHMENT_MAX_COUNT,
  type AdminEmailDraft,
  type EmailAttachmentInput,
  type EmailRecipient,
  type EmailSenderIdentity,
} from '#domain/notification/code_legacy/email/email_rules'

/**
 * =========================================================================
 *  E-MAILS — règles pures (module e-mail, rapports, notifications)
 * =========================================================================
 */

/** Taille réelle (octets) d'un contenu base64. */
export function base64Bytes(contentBase64: string): number {
  const propre = contentBase64.replace(/\s/g, '')
  const remplissage = propre.endsWith('==') ? 2 : propre.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((propre.length * 3) / 4) - remplissage)
}

/** Premier problème des pièces jointes, ou `null`. */
export function attachmentsProblem(attachments: readonly EmailAttachmentInput[]): string | null {
  if (attachments.length > EMAIL_ATTACHMENT_MAX_COUNT) {
    return `Au plus ${EMAIL_ATTACHMENT_MAX_COUNT} pièces jointes par e-mail.`
  }
  let total = 0
  for (const a of attachments) {
    const extension = a.name.split('.').pop()?.toLowerCase() ?? ''
    if (!(EMAIL_ATTACHMENT_EXTENSIONS as readonly string[]).includes(extension)) {
      return `Pièce jointe « ${a.name} » refusée : formats acceptés ${EMAIL_ATTACHMENT_EXTENSIONS.join(', ')}.`
    }
    if (!/^[A-Za-z0-9+/=\s]+$/.test(a.contentBase64)) {
      return `Pièce jointe « ${a.name} » illisible (base64 attendu).`
    }
    total += base64Bytes(a.contentBase64)
  }
  if (total > EMAIL_ATTACHMENT_MAX_BYTES) {
    return `Les pièces jointes dépassent ${Math.round(EMAIL_ATTACHMENT_MAX_BYTES / 1024 / 1024)} Mo.`
  }
  return null
}

/** Destinataires dédoublonnés (casse ignorée), dans l'ordre de saisie. */
export function uniqueRecipients(recipients: readonly EmailRecipient[]): EmailRecipient[] {
  const vus = new Set<string>()
  const out: EmailRecipient[] = []
  for (const r of recipients) {
    const cle = r.email.trim().toLowerCase()
    if (!cle || vus.has(cle)) continue
    vus.add(cle)
    out.push({ email: r.email.trim(), name: r.name?.trim() || null })
  }
  return out
}

/**
 * Premier problème d'un e-mail du tableau de bord, ou `null`. L'expéditeur
 * doit être un expéditeur ACTIF du compte Brevo : sinon Brevo refuse l'envoi.
 */
export function adminEmailProblem(
  draft: AdminEmailDraft,
  senders: readonly EmailSenderIdentity[]
): string | null {
  const expediteur = senders.find(
    (s) => s.email.toLowerCase() === draft.senderEmail.trim().toLowerCase()
  )
  if (!expediteur) return "Cet expéditeur n'existe pas dans le compte Brevo."
  if (!expediteur.active) return "Cet expéditeur n'est pas activé dans Brevo."

  const destinataires = uniqueRecipients(draft.recipients)
  if (destinataires.length === 0) return 'Indiquez au moins un destinataire.'
  if (destinataires.length > ADMIN_EMAIL_MAX_RECIPIENTS) {
    return `Au plus ${ADMIN_EMAIL_MAX_RECIPIENTS} destinataires par envoi.`
  }
  const invalide = destinataires.find((r) => !isEmailAddress(r.email))
  if (invalide) return `Adresse invalide : ${invalide.email}`

  const objet = draft.subject.trim()
  if (objet.length === 0) return "L'objet est obligatoire."
  if (objet.length > ADMIN_EMAIL_SUBJECT_MAX_LENGTH) {
    return `L'objet dépasse ${ADMIN_EMAIL_SUBJECT_MAX_LENGTH} caractères.`
  }
  const message = draft.message.trim()
  if (message.length === 0 && draft.attachments.length === 0) {
    return 'Le message est vide.'
  }
  if (message.length > ADMIN_EMAIL_MESSAGE_MAX_LENGTH) {
    return `Le message dépasse ${ADMIN_EMAIL_MESSAGE_MAX_LENGTH} caractères.`
  }
  return attachmentsProblem(draft.attachments)
}

/** Texte saisi → paragraphes HTML échappés (aucune balise du rédacteur ne passe). */
export function textToHtml(text: string): string {
  return text
    .trim()
    .split(/\n{2,}/)
    .filter((p) => p.trim().length > 0)
    .map((p) => `<p style="margin:0 0 16px">${escapeHtml(p.trim()).replaceAll('\n', '<br>')}</p>`)
    .join('\n')
}

// --------------------------------------------------------- notifications auto

/**
 * Destinataires d'un e-mail de dossier : le contact du client (sauf pour
 * l'organisation plateforme, qui reçoit ses propres événements système) et le
 * déclarant quand il a laissé une adresse e-mail.
 */
export function incidentEmailRecipients(p: {
  readonly organizationContactEmail: string | null
  readonly organizationName: string
  readonly isPlatformOrganization: boolean
  readonly reporterName: string | null
  readonly reporterContact: string | null
}): EmailRecipient[] {
  const liste: EmailRecipient[] = []
  if (
    !p.isPlatformOrganization &&
    p.organizationContactEmail &&
    isEmailAddress(p.organizationContactEmail)
  ) {
    liste.push({ email: p.organizationContactEmail, name: p.organizationName })
  }
  if (p.reporterContact && isEmailAddress(p.reporterContact.trim())) {
    liste.push({ email: p.reporterContact.trim(), name: p.reporterName })
  }
  return uniqueRecipients(liste)
}

/** Seules la résolution et la clôture d'un dossier sont annoncées au client. */
export function isNotifiedIncidentStatus(status: string): status is 'resolved' | 'closed' {
  return status === 'resolved' || status === 'closed'
}

/**
 * Destinataires d'une alerte critique : la liste configurée
 * (`ALERT_EMAIL_RECIPIENTS`), sinon le contact de l'organisation plateforme.
 */
export function criticalAlertRecipients(
  configured: readonly string[],
  platformContactEmail: string | null
): EmailRecipient[] {
  const liste = configured.map((email) => ({ email }))
  if (liste.length === 0 && platformContactEmail) liste.push({ email: platformContactEmail })
  return uniqueRecipients(liste).filter((r) => isEmailAddress(r.email))
}

/**
 * Destinataires d'un rappel ou d'un avis de fin de souscription (migration 040) :
 * le contact de l'organisation et ses comptes propriétaires (end_client ou
 * distributor), dédoublonnés, adresses invalides écartées. Le distributeur
 * d'un client final est prévenu À PART (`forDistributor`), avec son propre libellé.
 */
export function subscriptionNoticeRecipients(p: {
  organizationContactEmail: string | null
  organizationName: string
  owners: readonly EmailRecipient[]
}): EmailRecipient[] {
  const liste: EmailRecipient[] = []
  if (p.organizationContactEmail) {
    liste.push({ email: p.organizationContactEmail, name: p.organizationName })
  }
  liste.push(...p.owners)
  return uniqueRecipients(liste.filter((r) => isEmailAddress(r.email)))
}
