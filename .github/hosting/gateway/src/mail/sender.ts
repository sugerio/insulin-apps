// Pure parts of the apps' mail relay (relay.ts): the address and name a message is sent under, and an attachment's
// file name.
import { cleanText } from '../validate.ts'

/** The longest organization name the sender's name shows. */
const SENDER_ORG_MAX = 60
const FILENAME_MAX = 150

/**
 * The address an app's mail is sent from: its own local part (`insulin.mailSender`, DESIGN.md §8.2) at the domain of
 * EMAIL_FROM's address, or that address for an app without one. The address only sends: replies go to the app's
 * Reply-To.
 */
export function senderAddress(gatewayAddress: string, mailSender: string | null): string {
  return mailSender ? `${mailSender}@${gatewayAddress.slice(gatewayAddress.lastIndexOf('@') + 1)}` : gatewayAddress
}

/**
 * The name an app's mail is sent under: "<organization> via <app title>" (an Esign envelope from Acme is "Acme via
 * Esign"), so that a recipient recognizes who it is from. The organization's name loses control, format and
 * bidirectional characters, quotes, angle brackets, backslashes and `@` (nothing that could pass for an address or a
 * second name), and is cut to SENDER_ORG_MAX characters. "<app title> via Insulin Apps" for a personal app, an
 * organization without a name, or one with no letter or digit left to show.
 */
export function senderName(appTitle: string, orgName: string | null | undefined): string {
  const fallback = `${appTitle} via Insulin Apps`
  if (!orgName) return fallback
  const cleaned = cleanText(orgName).replace(/[\p{Cf}"<>\\@]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  const shown = [...cleaned].slice(0, SENDER_ORG_MAX).join('').trim()
  return /[\p{L}\p{N}]/u.test(shown) ? `${shown} via ${appTitle}` : fallback
}

/**
 * An attachment's file name as mail clients save it: no control, format or bidirectional characters, nothing a file
 * system refuses (`\ / : * ? " < > |`), no leading dots, at most FILENAME_MAX characters, keeping its `.pdf`. Null when
 * nothing is left before the `.pdf`, or it doesn't name a PDF.
 */
export function attachmentFilename(input: unknown): string | null {
  const cleaned = cleanText(input).replace(/[\p{Cf}\\/:*?"<>|]+/gu, ' ').replace(/\s+/gu, ' ').trim().replace(/^\.+/, '').trim()
  if (!/^.+\.pdf$/i.test(cleaned) || !/[^.\s]/.test(cleaned.slice(0, -4))) return null
  const chars = [...cleaned]
  if (chars.length <= FILENAME_MAX) return cleaned
  const base = chars.slice(0, FILENAME_MAX - 4).join('').trim()
  return base ? `${base}.pdf` : null
}
