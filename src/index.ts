// A Wechaty plugin on Datacircle's open API: find the best GTM APIs. The API needs no key: https://api.datacircle.dev/v1
// (its spec: https://api.datacircle.dev/v1/openapi.json). More at https://datacircle.dev
//
// One plugin for Wechaty 1 (bot.use) and Wechaty 2 (bot.useScoped). It imports nothing from wechaty, so it works on any puppet.

/** The API's address. */
export const BASE_URL = 'https://api.datacircle.dev/v1'

/** This package's version, sent in each call's User-Agent. */
export const VERSION = '0.1.0'

/** The parts of a contact the plugin reads. */
export interface ContactLike {
  id: string
  name(): string
}

/** The parts of a room the plugin reads. */
export interface RoomLike {
  id: string
  topic(): Promise<string>
}

/** The parts of a message the plugin reads. */
export interface MessageLike {
  text(): string
  type(): number
  self(): boolean
  talker(): ContactLike
  room(): undefined | RoomLike
  mentionSelf(): Promise<boolean>
  mentionText(): Promise<string>
  say(text: string): Promise<unknown>
}

/** The parts of a bot the plugin uses: on and off on Wechaty 1, addEventListener on Wechaty 2. */
export interface BotLike {
  on?(event: any, listener: (...args: any[]) => any): unknown
  off?(event: any, listener: (...args: any[]) => any): unknown
  addEventListener?(type: any, listener: any): void
  removeEventListener?(type: any, listener: any): void
}

/** true: every contact; a string: a contact's id; a RegExp: tested on the contact's name; a function: its answer. */
export type ContactMatcher = boolean | string | RegExp | ((contact: ContactLike) => boolean | Promise<boolean>)
/** true: every room; a string: a room's id; a RegExp: tested on the room's topic; a function: its answer. */
export type RoomMatcher = boolean | string | RegExp | ((room: RoomLike) => boolean | Promise<boolean>)

export interface DatacircleConfig {
  /** The contacts whose direct messages get answers. Default true: every contact. */
  contact?: ContactMatcher | ContactMatcher[]
  /** The rooms whose messages get answers. Default true: every room. */
  room?: RoomMatcher | RoomMatcher[]
  /** In a room, answer only a message that mentions the bot. Default false. */
  mention?: boolean
  /** Answer the commands the bot's own account sends. Default true. */
  self?: boolean
  /** The first word of each command. Default datacircle. */
  prefix?: string
  /** How many lines a reply gives when the command gives no -l. Default 5. */
  limit?: number
  /** The API's address. Change it only to call a copy of the API. */
  endpoint?: string
}

/** An answer of 4xx or a network fault: its words are the reply. */
export class DatacircleError extends Error {
  constructor(readonly status: number, message: string, readonly answer: Answer = {}) {
    super(message)
    this.name = 'DatacircleError'
  }
}

export type Answer = Record<string, any>

type Query = Record<string, string | number | undefined>

/** The API's rule for a slug: the name in lowercase letters and digits, the rest a hyphen. */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** A plan's price of 1,000 items in dollars, as a reply shows it. */
export function dollars(perThousand: unknown): string | undefined {
  if (typeof perThousand !== 'number') return undefined
  const shown = perThousand === 0 || perThousand >= 0.01
    ? perThousand.toFixed(2).replace(/\.00$/, '')
    : String(Number(perThousand.toPrecision(2)))
  return `$${shown} per 1,000`
}

/** A plan's name and the call of the provider's API the plan prices, as one provider's plans of one API differ by their call. */
function named(plan: Answer): string {
  return plan.call ? `${plan.plan} (${plan.call})` : String(plan.plan)
}

/** A plan's score and price, the parts the API gives. */
function worth(plan: Answer): string {
  const parts: string[] = []
  parts.push(typeof plan.score === 'number' ? `${plan.score}/100` : 'no score yet')
  const price = dollars(plan.perThousand)
  if (price) parts.push(price)
  return parts.join(', ')
}

/** A count as a reply shows it, like 4,556. */
const count = (n: unknown) => (typeof n === 'number' ? n.toLocaleString('en-US') : String(n))

function words(text: string): string[] {
  return text.toLowerCase().replace(/-/g, ' ').split(/\s+/).filter(Boolean)
}

/** A command's words and its options: -a or --api, -s or --sort, -l or --limit, each with the word after it. */
export function parse(rest: string): { text: string, api?: string, sort?: string, limit?: number } {
  const tokens = rest.split(/\s+/).filter(Boolean)
  const kept: string[] = []
  const found: { api?: string, sort?: string, limit?: number } = {}
  for (let i = 0; i < tokens.length; i++) {
    const option = { '-a': 'api', '--api': 'api', '-s': 'sort', '--sort': 'sort', '-l': 'limit', '--limit': 'limit' }[tokens[i].toLowerCase()]
    if (option && i + 1 < tokens.length) {
      const value = tokens[++i]
      if (option === 'limit') {
        const n = Number.parseInt(value, 10)
        if (n > 0) found.limit = n
      } else {
        found[option as 'api' | 'sort'] = value
      }
    } else {
      kept.push(tokens[i])
    }
  }
  return { text: kept.join(' '), ...found }
}

/** A matcher's options as one function, as wechaty-plugin-contrib's matchers read them. */
function matcher<T>(options: undefined | boolean | string | RegExp | Function | Array<any>, read: (one: T) => string | Promise<string>) {
  const list = options === undefined ? [true] : Array.isArray(options) ? options : [options]
  return async (one: T & { id: string }): Promise<boolean> => {
    for (const option of list) {
      if (typeof option === 'boolean' ? option
        : typeof option === 'string' ? option === one.id
          : option instanceof RegExp ? option.test(await read(one))
            : typeof option === 'function' ? await option(one)
              : false) return true
    }
    return false
  }
}

/** Calls the API. Each call is one HTTPS GET. A 429 of a few seconds is waited for once. */
export function client(endpoint: string = BASE_URL) {
  const base = endpoint.replace(/\/+$/, '')

  async function get(path: string, query: Query = {}): Promise<any> {
    const url = new URL(base + path)
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
    }
    for (let attempt = 0; ; attempt++) {
      let response: Response
      try {
        response = await fetch(url, {
          headers: { Accept: 'application/json', 'User-Agent': `datacircle-wechaty/${VERSION}` },
          signal: AbortSignal.timeout(20_000),
        })
      } catch (error) {
        throw new DatacircleError(0, `Datacircle's API did not answer: ${(error as Error).message}`)
      }
      if (response.status === 429) {
        const wait = Number.parseInt(response.headers.get('Retry-After') ?? '', 10) || 60
        if (attempt === 0 && wait <= 10) {
          await new Promise((resolve) => setTimeout(resolve, wait * 1000))
          continue
        }
        throw new DatacircleError(429, `Datacircle's API takes 60 calls a minute from one address. Try again in ${wait} ${wait === 1 ? 'second' : 'seconds'}.`)
      }
      let answer: any
      try {
        answer = JSON.parse(await response.text())
      } catch {
        answer = undefined
      }
      if (response.status >= 400) {
        const message = typeof answer?.error === 'string' && answer.error ? answer.error : `${response.status} ${response.statusText}`.trim()
        throw new DatacircleError(response.status, message, answer ?? {})
      }
      if (answer === undefined) throw new DatacircleError(response.status, "Datacircle's API gave no JSON.")
      return answer
    }
  }

  return { get }
}

/** The reply to one command, its words after the prefix, like "best email-finder". */
export async function answer(command: string, config: { prefix?: string, limit?: number, endpoint?: string } = {}): Promise<string> {
  const prefix = config.prefix || 'datacircle'
  const lines = config.limit ?? 5
  const { get } = client(config.endpoint || BASE_URL)
  const [verb = '', ...rest] = command.trim().split(/\s+/)
  const { text, api, sort, limit } = parse(rest.join(' '))

  /** The APIs whose name or slug holds the most of the words, the sheet's order within each. */
  async function findApis(text: string): Promise<{ apis: Answer[], all: number, matched: number }> {
    const apis: Answer[] = await get('/apis')
    const wanted = words(text)
    const found = apis
      .map((api, order) => {
        const named = `${api.api ?? ''} ${String(api.slug ?? '').replace(/-/g, ' ')}`.toLowerCase()
        return { api, order, matched: wanted.filter((word) => named.includes(word)).length }
      })
      .filter(({ matched }) => matched > 0 || wanted.length === 0)
      .sort((a, b) => b.matched - a.matched || a.order - b.order)
    return { apis: found.map(({ api }) => api), all: apis.length, matched: found[0]?.matched ?? 0 }
  }

  try {
    switch (verb.toLowerCase()) {
      case 'apis': {
        const { apis, all, matched } = await findApis(text)
        const wanted = words(text)
        if (wanted.length > 0 && matched === 0) {
          return `No API's name holds "${text}". To see a provider: ${prefix} provider ${text}`
        }
        const shown = apis.slice(0, limit ?? lines)
        const out = [wanted.length > 0
          ? `${count(apis.length)} of the ${count(all)} GTM APIs on Datacircle match "${text}":`
          : `${count(all)} GTM APIs on Datacircle. The first ${shown.length}:`]
        for (const api of shown) {
          const best = api.best ? `. Best: ${api.best.provider}, ${api.best.plan}, ${worth(api.best)}` : ''
          out.push(`${api.api} (${api.slug}): ${count(api.plans)} plans from ${count(api.providers)} providers${best}`)
        }
        if (shown.length > 0) out.push(`Who is best for one, like: ${prefix} best ${shown[0].slug}`)
        return out.join('\n')
      }
      case 'best': {
        if (!text) return `Give an API's slug, like: ${prefix} best email-finder`
        const n = Math.min(limit ?? lines, 50)
        let found: Answer
        try {
          found = await get(`/apis/${slugify(text)}/best`, { limit: n })
        } catch (error) {
          if (!(error instanceof DatacircleError && error.status === 404)) throw error
          // A name or words in place of the slug, like Employee email or email finder: the API whose name holds them all.
          const { apis, matched } = await findApis(text)
          if (apis.length === 0 || matched < words(text).length) {
            return `No API is named "${text}". ${prefix} apis gives each API's slug. To see a provider: ${prefix} provider ${text}`
          }
          found = await get(`/apis/${apis[0].slug}/best`, { limit: n })
        }
        const out = [`Who is best for ${found.api} (${found.slug}), of ${count(found.total)} plans:`]
        for (const plan of found.plans ?? []) {
          out.push(`${plan.rank ?? '-'}. ${plan.provider}, ${named(plan)}: ${worth(plan)}`)
        }
        out.push(found.bestPage ?? found.sheetPage)
        return out.join('\n')
      }
      case 'plans': {
        const n = Math.min(limit ?? lines, 50)
        const found: Answer = await get('/plans', { api, query: text, sort, limit: n })
        const plans: Answer[] = found.plans ?? []
        if (plans.length === 0) {
          const where = api ? `of ${api}` : 'on Datacircle'
          return text ? `No plan ${where} matches "${text}".` : `No plan ${where}.`
        }
        const out = [`${count(found.total)} plans match. The first ${plans.length}:`]
        for (const plan of plans) {
          const rank = typeof plan.rank === 'number' ? ` #${plan.rank}` : ''
          out.push(`${plan.provider}, ${named(plan)}, on ${plan.api}${rank}: ${worth(plan)}`)
        }
        out.push('https://datacircle.dev')
        return out.join('\n')
      }
      case 'provider': {
        if (!text) return `Give a provider's name, like: ${prefix} provider Bright Data`
        let found: Answer
        try {
          found = await get(`/providers/${slugify(text)}`)
        } catch (error) {
          if (!(error instanceof DatacircleError && error.status === 404)) throw error
          // A name whose slug is not the provider's, like a part of it: the provider of the best plan whose provider's name holds it.
          const plans: Answer = await get('/plans', { query: text, limit: 50 })
          const wanted = words(text)
          const provider = (plans.plans ?? [])
            .map((plan: Answer) => String(plan.provider ?? ''))
            .find((named: string) => wanted.every((word) => named.toLowerCase().includes(word)))
          if (!provider) return `No provider on Datacircle is named "${text}".`
          found = await get(`/providers/${slugify(provider)}`)
        }
        const apis: Answer[] = found.apis ?? []
        const rank = (api: Answer) => (typeof api.rank === 'number' ? api.rank : Infinity)
        apis.sort((a, b) => rank(a) - rank(b))
        const ranked = apis.filter((api) => typeof api.rank === 'number').length
        const shown = apis.slice(0, limit ?? lines)
        const out = [`${found.provider} has plans on ${apis.length} GTM APIs, a rank on ${ranked} of them. Its best ranks:`]
        for (const api of shown) {
          const plans: Answer[] = api.plans ?? []
          const best = plans.filter((plan) => typeof plan.rank === 'number').sort((a, b) => a.rank - b.rank)[0] ?? plans[0]
          const where = typeof api.rank === 'number' ? `#${api.rank} on ${api.api}` : `On ${api.api}, no rank yet`
          out.push(best ? `${where}: ${named(best)}, ${worth(best)}` : where)
        }
        out.push(`Its plans: ${prefix} plans ${found.provider}`)
        return out.join('\n')
      }
      default:
        return [
          'Find the best GTM APIs. We benchmark all the GTM APIs and we put the results on our website.',
          `${prefix} apis email: the GTM APIs with your words in the name`,
          `${prefix} best email-finder: the best plans for one API`,
          `${prefix} plans getprospect: the plans of a provider on every API. Add -a email-finder to see one API. Add -s price to list the cheapest plans first.`,
          `${prefix} provider Bright Data: the rank of a provider on each API`,
          'Add -l and a number to get more lines. https://datacircle.dev',
        ].join('\n')
    }
  } catch (error) {
    if (error instanceof DatacircleError) return error.message
    throw error
  }
}

/**
 * The plugin: bot.use(Datacircle()) on Wechaty 1, bot.useScoped(Datacircle()) on Wechaty 2.
 * Its answer is a function that takes the plugin off the bot.
 */
export function Datacircle(config: DatacircleConfig = {}) {
  const prefix = (config.prefix || 'datacircle').toLowerCase()
  const self = config.self ?? true
  const matchContact = matcher<ContactLike>(config.contact, (contact) => contact.name())
  const matchRoom = matcher<RoomLike>(config.room, (room) => room.topic())

  return function DatacirclePlugin(bot: BotLike, _scope?: unknown): () => void {
    // The bot's own replies come back to it as messages: they are never read as commands.
    const sent = new Set<string>()

    /** The command's words after the prefix, or undefined when the message is no command of the plugin's. */
    async function command(message: MessageLike): Promise<string | undefined> {
      // A text message: its class's Type.Text, 7 on Wechaty 1 and 2. Wechaty 1 refuses bot.Message before bot.start().
      if (message.type() !== ((message.constructor as { Type?: { Text?: number } }).Type?.Text ?? 7)) return undefined
      if (message.self() && (!self || sent.has(message.text()))) return undefined
      const room = message.room()
      if (room) {
        if (!await matchRoom(room)) return undefined
        if (config.mention && !await message.mentionSelf()) return undefined
      } else if (!message.self() && !await matchContact(message.talker())) {
        return undefined
      }
      const text = (room ? await message.mentionText() : message.text()).trim()
      const [first = '', ...rest] = text.split(/\s+/)
      if (first.toLowerCase() !== prefix) return undefined
      return rest.join(' ')
    }

    async function onMessage(message: MessageLike) {
      try {
        const words = await command(message)
        if (words === undefined) return
        const reply = await answer(words, config)
        sent.add(reply)
        if (sent.size > 100) sent.delete(sent.values().next().value as string)
        await message.say(reply)
      } catch (error) {
        console.warn('Datacircle plugin:', error)
      }
    }

    if (typeof bot.addEventListener === 'function' && typeof bot.removeEventListener === 'function') {
      const listener = (event: { detail: MessageLike }) => onMessage(event.detail)
      bot.addEventListener('message', listener)
      return () => bot.removeEventListener!('message', listener)
    }
    bot.on!('message', onMessage)
    return () => {
      bot.off?.('message', onMessage)
    }
  }
}

export default Datacircle
