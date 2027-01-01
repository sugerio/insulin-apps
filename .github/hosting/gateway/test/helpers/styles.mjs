// What the served stylesheet does to one link of a served page, without a browser: the link's ancestors from the page's
// markup, and the rules Tailwind writes for links inside an element (`[&_a]:x` and `[&>a]:x` write `.<class> a…` and
// `.<class>>a…`), each checked against the link itself. The markup is React's: it escapes `&`, `<`, `>`, `"` and `'`
// in text and attributes (so no `>` is left inside a tag) and writes no other entities, so a scan of its tags is enough.
import assert from 'node:assert/strict'

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'", '&#39;': "'" }
const decode = (text) => text.replace(/&(?:amp|lt|gt|quot|#x27|#39);/g, (entity) => ENTITIES[entity])
const classesOf = (attrs) => (attrs.class ?? '').split(/\s+/).filter(Boolean)
/** User actions and link states a button link may or may not be in: a rule that waits for one, or for its absence, reaches it. */
const STATES = new Set([':hover', ':focus', ':focus-visible', ':focus-within', ':active', ':visited', ':link', ':any-link'])

/** The gateway's one stylesheet, as it serves it. */
export async function stylesheet(harness) {
  const response = await harness.client().get(harness.url('auth', '/__insulin/gateway.css'))
  assert.equal(response.status, 200)
  return response.text
}

function attributes(source) {
  const attrs = {}
  for (const [, name, value = ''] of source.matchAll(/([^\s=/]+)(?:="([^"]*)")?/g)) attrs[name] = decode(value)
  return attrs
}

/**
 * The first tag that `pattern` matches (its whole opening tag): its attributes, and every element it is in, outermost
 * first, each as `{ name, attrs }` (`linkIn` gives the attributes alone).
 */
export function tagIn(html, pattern) {
  const matches = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''))
  const open = []
  for (const tag of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [whole, closing, name, rest] = tag
    if (closing) {
      const at = open.findLastIndex((element) => element.name === name)
      if (at >= 0) open.length = at
      continue
    }
    const attrs = attributes(rest)
    if (matches.test(whole)) return { attrs, ancestors: open }
    if (!VOID.has(name) && !rest.endsWith('/')) open.push({ name, attrs })
  }
  return null
}

/**
 * The media blocks of the stylesheet whose condition is exactly one of `conditions`, with where each starts and its
 * rules. For the minified utilities Tailwind writes: a block of plain rules, with no nested block, comment or brace in
 * a string.
 */
export function mediaRules(css, conditions) {
  return [...css.matchAll(/@media\s*([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\}/g)]
    .filter(([, condition]) => conditions.includes(condition.trim()))
    .map((block) => ({ at: block.index, rules: block[2] }))
}

export { classesOf }

/** The link whose text is `label`: its attributes, and those of every element it is in, outermost first. */
export function linkIn(html, label) {
  const open = []
  for (const tag of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [whole, closing, name, rest] = tag
    if (closing) {
      const at = open.findLastIndex((element) => element.name === name)
      if (at >= 0) open.length = at
      continue
    }
    const attrs = attributes(rest)
    if (name === 'a') {
      const start = tag.index + whole.length
      const text = decode(html.slice(start, html.indexOf('</a>', start)).replace(/<[^>]*>/g, '')).trim()
      if (text === label) return { attrs, ancestors: open.map((element) => element.attrs) }
    }
    if (!VOID.has(name) && !rest.endsWith('/')) open.push({ name, attrs })
  }
  return null
}

/** Splits at `separator` where it is outside brackets and parentheses and not escaped. */
function splitTop(text, separator) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (char === '\\') i += 1
    else if (char === '(' || char === '[') depth += 1
    else if (char === ')' || char === ']') depth -= 1
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  parts.push(text.slice(start))
  return parts.map((part) => part.trim()).filter(Boolean)
}

const unescape = (name) => name.replace(/\\([0-9a-fA-F]{1,6}\s?|[^0-9a-fA-F])/g, (_, char) => (
  /^[0-9a-fA-F]/.test(char) ? String.fromCodePoint(parseInt(char, 16)) : char
))

/** Every selector of the stylesheet with its declarations (the minifier lists the selectors of equal rules together). */
function* selectorsOf(css) {
  // Innermost blocks only (an at-rule's block holds rules, not declarations); a statement before a rule ends at `;`.
  for (const [, prelude, declarations] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const selector of splitTop(prelude.slice(prelude.lastIndexOf(';') + 1), ',')) yield { selector, declarations }
  }
}

/** Whether the stylesheet has a rule for the class `name` alone. */
const hasClassRule = (css, name) => [...selectorsOf(css)].some(({ selector }) => /^\.(?:\\.|[\w-])+$/.test(selector) && unescape(selector.slice(1)) === name)

/**
 * Every selector of the stylesheet that styles links inside an element of one class: the class, whether the link must
 * be its child (`>`) or may be any descendant, what follows `a`, and the declarations.
 */
export function containerLinkRules(css) {
  const rules = []
  for (const { selector, declarations } of selectorsOf(css)) {
    const match = /^\.((?:\\.|[^\s>+~.:#[\\])+)(\s*>\s*|\s+)a(?![\w-])(.*)$/s.exec(selector)
    if (match) rules.push({ selector, container: unescape(match[1]), child: match[2].includes('>'), subject: match[3], declarations })
  }
  return rules
}

/**
 * Whether the simple selectors after `a` (`:not(…)`, attributes, classes, states) can hold for the link. A state can
 * hold or not, so it counts as holding wherever it stands: `states` flips inside each `:not(…)`.
 */
function holds(subject, attrs, states = true) {
  const parts = subject.match(/:not\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\]|:[\w-]+|\.(?:\\.|[\w-])+/g) ?? []
  assert.equal(parts.join(''), subject, `styles.mjs can't read the selector part ${subject}`)
  return parts.every((part) => {
    if (part.startsWith(':not(')) return !splitTop(part.slice(5, -1), ',').some((inner) => holds(inner, attrs, !states))
    if (part.startsWith('[')) {
      const [, name, value] = /^\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]$/.exec(part)
      return value === undefined ? name in attrs : attrs[name] === value
    }
    if (part.startsWith('.')) return classesOf(attrs).includes(unescape(part.slice(1)))
    assert.ok(STATES.has(part), `styles.mjs can't read the selector part ${part}`)
    return states
  })
}

/** Each variant's colours, from the link's own classes: an outline button sets its text colour, or takes the text's. */
const VARIANTS = {
  primary: ['bg-primary', 'text-primary-foreground'],
  outline: ['border', 'bg-background', 'text-foreground'],
}

/**
 * The link labelled `label` on `page` is a button of `variant` (buttonVariants' classes) and keeps that button's
 * colours: the text it sits in styles its links (an ordinary link there would get a colour), and no rule the
 * stylesheet writes for links inside an element (the text's colour, weight and underline) reaches the button.
 */
export function assertButtonLink(page, css, label, variant = 'primary') {
  const link = linkIn(page.text, label)
  assert.ok(link, `a link labelled ${label}`)
  const own = classesOf(link.attrs)
  for (const name of ['inline-flex', 'rounded-md', ...VARIANTS[variant]]) assert.ok(own.includes(name), `${label}: ${name}, of the ${variant} button`)
  for (const name of VARIANTS[variant]) assert.ok(hasClassRule(css, name), `${label}: the stylesheet has .${name}`)

  const parent = new Set(classesOf(link.ancestors.at(-1) ?? {}))
  const around = new Set(link.ancestors.flatMap(classesOf))
  const anchored = containerLinkRules(css).filter((rule) => (rule.child ? parent : around).has(rule.container))
  assert.ok(anchored.some((rule) => !rule.child && holds(rule.subject, {}) && /(^|;)color:/.test(rule.declarations)), `${label}: the text around it colours its links`)
  const reaching = anchored.filter((rule) => holds(rule.subject, link.attrs))
  assert.deepEqual(reaching.map((rule) => `${rule.selector}{${rule.declarations}}`), [], `${label}: rules for the links around it reach the button`)
}
