import { describe, expect, it } from 'vitest'
import { checkParams, renderNotification } from '../../src/app/server/lib/notifications/templates.ts'

// The "access changed" notice names the person by the address the platform sent: an internationalized one as given, and
// an invisible format character written out where it is (lib/notifications/templates.ts), never dropped.

const context = { link: (path: string) => `https://captable.example.test${path}`, contact: null }

const notice = (person: string) => ({ organization: 'Acme Robotics', person, appRole: 'EDITOR', orgRole: null, reason: 'not_listed' })

describe('the access-changed notice', () => {
  it("takes the address as the platform sends it, an internationalized one included, and refuses what the platform never sends", () => {
    for (const person of ['ida@bücher.test', 'ida@xn--bcher-kva.test', 'ïda@example.test', `${'a'.repeat(65)}@example.test`]) {
      expect(checkParams('ops.access_changed', notice(person)).person).toBe(person)
    }
    for (const person of ['ida @bücher.test', 'ida.bücher.test', 'ida@@bücher.test', 'ida@bücher', 'ida@bü\u0007cher.test', `${'a'.repeat(242)}@example.test`]) {
      expect(() => checkParams('ops.access_changed', notice(person)), person).toThrow()
    }
  })

  it('names an internationalized address as it is', () => {
    const mail = renderNotification('ops.access_changed', JSON.stringify(notice('ida@bücher.test')), context)
    expect(mail.text).toContain("ida@bücher.test has Editor access to Cap Table in Acme Robotics, and isn't on the company's approved staff list.")
    expect(mail.html).toContain('ida@bücher.test has Editor access to Cap Table in Acme Robotics')
  })

  it('writes out each invisible format character in the address, in the text and in the HTML, and keeps the rest', () => {
    // A right-to-left override and a zero-width space would reorder or hide part of the address on screen.
    const person = 'ida@bü\u202echer\u200b.test'
    expect(checkParams('ops.access_changed', notice(person)).person).toBe(person)
    const mail = renderNotification('ops.access_changed', JSON.stringify(notice(person)), context)
    for (const body of [mail.text, mail.html]) {
      expect(body).toContain('ida@bü[U+202E]cher[U+200B].test has Editor access')
      expect(body).not.toMatch(/\p{Cf}/u)
    }
    // Outside the plane of most characters too: a tag character is written with its full code point, and the HTML still
    // escapes what the address holds.
    const tagged = renderNotification('ops.access_changed', JSON.stringify(notice('ida\u{E0041}<&>@example.test')), context)
    expect(tagged.text).toContain('ida[U+E0041]<&>@example.test has Editor access')
    expect(tagged.html).toContain('ida[U+E0041]&#60;&#38;&#62;@example.test has Editor access')
    expect(tagged.html).not.toMatch(/\p{Cf}/u)
  })
})
