// The gateway's e-mails, as plain text and HTML. Names and organization names are user input: the HTML part escapes
// them through the `html` tag, and they never contain line breaks (validate.ts removes control characters).
import { checkOwnerDomain } from '../owner-domain.ts'
import { html, type Html } from '../pages/html.ts'

export interface MailContent {
  subject: string
  text: string
  html: string
}

const PRODUCT = 'Insulin Apps'

function htmlBody(paragraphs: Html[], action?: { label: string; url: string }): string {
  const button = action
    ? html`<p style="margin:24px 0"><a href="${action.url}" style="background:#2f5d8a;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block">${action.label}</a></p>
<p style="font-size:13px;color:#5f6368">If the button doesn't work, copy this address into your browser:<br>${action.url}</p>`
    : ''
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#f7f7f5;color:#1d1d1f;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.5">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #dcdcd7;border-radius:8px;padding:24px">
${paragraphs.map((paragraph) => html`<p>${paragraph}</p>`)}
${button}
<p style="font-size:13px;color:#5f6368;margin-top:24px">${PRODUCT}: open-source apps, hosted for you.</p>
</div></body></html>`.value
}

function textBody(lines: string[]): string {
  return `${lines.join('\n\n')}\n\n-- \n${PRODUCT}: open-source apps, hosted for you.\n`
}

/** One POSIX shell word: in single quotes, each ' inside written as '\''. */
function shellWord(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`
}

export function verifyEmailMail(name: string, link: string): MailContent {
  return {
    subject: `Confirm your email for ${PRODUCT}`,
    text: textBody([
      `Hi ${name},`,
      `Confirm your email address to finish creating your ${PRODUCT} account:`,
      link,
      'The link works once and expires in 24 hours. If you didn\'t create an account, ignore this email: nothing happens unless you confirm.',
    ]),
    html: htmlBody([
      html`Hi ${name},`,
      html`Confirm your email address to finish creating your ${PRODUCT} account.`,
      html`The link works once and expires in 24 hours. If you didn't create an account, ignore this email: nothing happens unless you confirm.`,
    ], { label: 'Confirm my email', url: link }),
  }
}

export function signupExistsMail(loginUrl: string, forgotUrl: string): MailContent {
  return {
    subject: `Someone tried to sign up for ${PRODUCT} with your email`,
    text: textBody([
      `Someone, maybe you, tried to create a ${PRODUCT} account with this email address. You already have an account, so nothing was changed.`,
      `Sign in: ${loginUrl}`,
      `Forgot your password? Reset it: ${forgotUrl}`,
      'If this wasn\'t you, you can ignore this email.',
    ]),
    html: htmlBody([
      html`Someone, maybe you, tried to create a ${PRODUCT} account with this email address. You already have an account, so nothing was changed.`,
      html`Forgot your password? <a href="${forgotUrl}">Reset it here</a>.`,
      html`If this wasn't you, you can ignore this email.`,
    ], { label: 'Sign in', url: loginUrl }),
  }
}

export function resetPasswordMail(name: string, link: string): MailContent {
  return {
    subject: `Reset your ${PRODUCT} password`,
    text: textBody([
      `Hi ${name},`,
      'Someone, hopefully you, asked to reset your password. Choose a new one here:',
      link,
      'The link works once and expires in 1 hour. If you didn\'t ask, ignore this email: your password stays the same.',
    ]),
    html: htmlBody([
      html`Hi ${name},`,
      html`Someone, hopefully you, asked to reset your password.`,
      html`The link works once and expires in 1 hour. If you didn't ask, ignore this email: your password stays the same.`,
    ], { label: 'Choose a new password', url: link }),
  }
}

/** `access` says what joining gives, as accessPhrase() words it: "as Admin", "with access to Cap Table as Editor". */
export function invitationMail(inviter: string, orgName: string, access: string, link: string): MailContent {
  return {
    subject: `${inviter} invited you to ${orgName} on ${PRODUCT}`,
    text: textBody([
      `${inviter} invited you to join the organization "${orgName}" ${access} on ${PRODUCT}.`,
      `Open the invitation: ${link}`,
      'To accept, sign in or create an account with this email address. The invitation expires in 7 days. If you don\'t know the sender, you can ignore this email.',
    ]),
    html: htmlBody([
      html`${inviter} invited you to join the organization <strong>${orgName}</strong> ${access} on ${PRODUCT}.`,
      html`To accept, sign in or create an account with this email address. The invitation expires in 7 days. If you don't know the sender, you can ignore this email.`,
    ], { label: 'Open the invitation', url: link }),
  }
}

/** After two-step sign-in is turned on or off: so the owner of the address notices a change they didn't make. */
export function mfaLockedMail(securityUrl: string): MailContent {
  return {
    subject: `Too many wrong sign-in codes on ${PRODUCT}`,
    text: textBody([
      `Someone entered ten wrong codes from your authenticator app in a row while signing in to ${PRODUCT}, so app codes are paused for an hour.`,
      'If it was you, wait an hour or sign in with a recovery code. If it wasn\'t, someone knows your password: change it and check your security settings.',
      `Security settings: ${securityUrl}`,
    ]),
    html: htmlBody([
      html`Someone entered ten wrong codes from your authenticator app in a row while signing in to ${PRODUCT}, so app codes are paused for an hour.`,
      html`If it was you, wait an hour or sign in with a recovery code. If it wasn't, someone knows your password: change it and check your security settings.`,
    ], { label: 'Open security settings', url: securityUrl }),
  }
}

export function ssoLinkedMail(name: string, orgName: string, accountUrl: string): MailContent {
  return {
    subject: `You signed in to ${PRODUCT} through ${orgName}'s single sign-on`,
    text: textBody([
      `Hi ${name},`,
      `Your ${PRODUCT} account just signed in through the single sign-on of the organization "${orgName}" for the first time. Its owners can now sign you in with their identity provider, as your work address belongs to them.`,
      `If that wasn't you, tell the organization's owners, and check your account: ${accountUrl}`,
    ]),
    html: htmlBody([
      html`Hi ${name},`,
      html`Your ${PRODUCT} account just signed in through the single sign-on of the organization <strong>${orgName}</strong> for the first time. Its owners can now sign you in with their identity provider, as your work address belongs to them.`,
      html`If that wasn't you, tell the organization's owners, and check your account.`,
    ], { label: 'Open your account', url: accountUrl }),
  }
}

export function mfaChangedMail(name: string, enabled: boolean, securityUrl: string): MailContent {
  const what = enabled ? 'turned on' : 'turned off'
  const after = enabled
    ? 'From now on, signing in with your password or Google also asks for a code from your authenticator app.'
    : 'Signing in now needs only your password or Google again.'
  return {
    subject: `Two-step sign-in was ${what} for your ${PRODUCT} account`,
    text: textBody([
      `Hi ${name},`,
      `Two-step sign-in was ${what} for your ${PRODUCT} account. ${after} Your other sessions were signed out.`,
      `If this wasn't you, reset your password and review your account's security: ${securityUrl}`,
    ]),
    html: htmlBody([
      html`Hi ${name},`,
      html`Two-step sign-in was ${what} for your ${PRODUCT} account. ${after} Your other sessions were signed out.`,
      html`If this wasn't you, reset your password and review your account's security.`,
    ], { label: 'Review your account security', url: securityUrl }),
  }
}

/**
 * To Insulin Apps support (ORG_REQUEST_EMAIL): someone whose owner domain has all the organizations it may have asks
 * for more (DESIGN.md §3.1). It goes out with Reply-To set to them, so support answers them directly.
 */
export function orgRequestMail(request: {
  name: string
  email: string
  ownerDomain: string
  count: number
  max: number
  wanted: string
  reason: string
  site: string
}): MailContent {
  const { name, email, ownerDomain, count, max, wanted, reason, site } = request
  // The command names the owner domain only when allow-orgs.mjs would take it exactly as it is, quoted for the shell
  // all the same; anything else (an address someone chose with quotes or $( ) in it) is left for support to check.
  const checked = checkOwnerDomain(ownerDomain)
  const plain = 'ownerDomain' in checked && checked.ownerDomain === ownerDomain
  const command = `node .github/hosting/scripts/allow-orgs.mjs --domain ${plain ? shellWord(ownerDomain) : 'DOMAIN'} --max N --remote`
  const fill = plain
    ? 'with N the number of organizations it may have in all'
    : 'with N the number of organizations it may have in all, and in place of DOMAIN the owner domain after you check it by hand: it has characters the script refuses'
  return {
    subject: `Request for more organizations on ${PRODUCT}: ${ownerDomain}`,
    text: textBody([
      `${name} <${email}> asks for more organizations on ${site}.`,
      `Owner domain: ${ownerDomain}\nOrganizations it has: ${count} (limit ${max})\nName wanted: ${wanted}`,
      `Why: ${reason}`,
      `Reply to this email to answer them. To allow more, run this from the repository (the hosting runbook, "Allow a domain more organizations"), ${fill}: ${command}. They then create the organization themselves.`,
    ]),
    html: htmlBody([
      html`<strong>${name}</strong> &lt;${email}&gt; asks for more organizations on ${site}.`,
      html`Owner domain: ${ownerDomain}<br>Organizations it has: ${count} (limit ${max})<br>Name wanted: ${wanted}`,
      html`Why: ${reason}`,
      html`Reply to this email to answer them. To allow more, run this from the repository (the hosting runbook, &quot;Allow a domain more organizations&quot;), ${fill}: <code>${command}</code>. They then create the organization themselves.`,
    ]),
  }
}

/**
 * Insulin Apps support created an organization for someone past their owner domain's limit (the operator console,
 * DESIGN.md §11.4), usually after they asked for one: it says so, without naming the operator.
 */
export function orgCreatedForYouMail(name: string, orgName: string, link: string): MailContent {
  return {
    subject: `${PRODUCT} created ${orgName} for you`,
    text: textBody([
      `Hi ${name},`,
      `${PRODUCT} support created the organization ${orgName} for you, with you as its owner. Open it here:`,
      link,
      'If you didn\'t ask for it, you can delete it under Settings, Organization.',
    ]),
    html: htmlBody([
      html`Hi ${name},`,
      html`${PRODUCT} support created the organization ${orgName} for you, with you as its owner.`,
      html`If you didn't ask for it, you can delete it under Settings, Organization.`,
    ], { label: `Open ${orgName}`, url: link }),
  }
}

/**
 * To a person, each time an AI agent connects to a personal app as them (DESIGN.md §2.6, §12), so that whoever gets into
 * their account can't add a way in unseen. The agent's self-given name is text, never a link; the person's own address
 * only, with no organization.
 */
export function agentConnectedMail(connected: {
  name: string; clientName: string; appTitle: string; at: number; access: 'VIEWER' | 'EDITOR'; connectAiUrl: string
}): MailContent {
  const when = `${new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(connected.at)} UTC`
  const access = connected.access === 'EDITOR' ? 'Editor' : 'Viewer'
  const { name, clientName, appTitle, connectAiUrl } = connected
  return {
    subject: `An AI agent can now use ${appTitle} as you`,
    text: textBody([
      `Hi ${name},`,
      `${clientName} (the name the agent gave itself) was connected to ${appTitle} as you on ${when}, with ${access} access. It can use ${appTitle} as you for 30 days, unless you disconnect it.`,
      `If this wasn't you, disconnect it now, then change your password: that disconnects every AI agent you connected.`,
      `Open ${appTitle}'s Connect AI page: ${connectAiUrl}`,
    ]),
    html: htmlBody([
      html`Hi ${name},`,
      html`<strong>${clientName}</strong> (the name the agent gave itself) was connected to ${appTitle} as you on ${when}, with ${access} access. It can use ${appTitle} as you for 30 days, unless you disconnect it.`,
      html`If this wasn't you, disconnect it now, then change your password: that disconnects every AI agent you connected.`,
    ], { label: `Open ${appTitle}'s Connect AI page`, url: connectAiUrl }),
  }
}

/** What happened to a person's own API client that the notice is about (DESIGN.md §5.3.2): a new secret, or more power. */
export type ApiClientChange = 'created' | 'new-secret' | 'raised'

/**
 * To a person, each time one of their own API clients in a personal app gets a secret (created, rotated, a new secret)
 * or is raised to Editor (DESIGN.md §5.3.2), so that whoever gets into their account can't add a way in unseen. The
 * client's name is text, never a link; no secret, client id or hash is ever in it; the person's own address only, with
 * no organization.
 */
export function apiClientChangedMail(changed: {
  name: string; clientName: string; appTitle: string; at: number; change: ApiClientChange; access: 'VIEWER' | 'EDITOR'; apiAccessUrl: string
}): MailContent {
  const when = `${new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(changed.at)} UTC`
  const { name, clientName, appTitle, apiAccessUrl } = changed
  const subject = {
    created: `An API client was created in ${appTitle}`,
    'new-secret': `An API client got a new secret in ${appTitle}`,
    raised: `An API client can now change things in ${appTitle}`,
  }[changed.change]
  const what = {
    created: `An API client named "${clientName}" was created for ${appTitle} on ${when}, with ${changed.access === 'EDITOR' ? 'Editor' : 'Viewer'} access.`,
    'new-secret': `The API client "${clientName}" in ${appTitle} got a new secret on ${when}.`,
    raised: `The API client "${clientName}" in ${appTitle} was given Editor access on ${when}: it can now change things, not only read them.`,
  }[changed.change]
  const anyone = `Anyone with its secret can use ${appTitle} as you, with that access, until you delete it.`
  const notYou = 'If this wasn\'t you, delete it now, then change your password: that stops every API client\'s secret.'
  return {
    subject,
    text: textBody([`Hi ${name},`, what, anyone, notYou, `Open ${appTitle}'s API access page: ${apiAccessUrl}`]),
    html: htmlBody([html`Hi ${name},`, html`${what}`, html`${anyone}`, html`${notYou}`], { label: `Open ${appTitle}'s API access page`, url: apiAccessUrl }),
  }
}
