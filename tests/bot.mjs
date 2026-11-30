// Runs a Wechaty bot on wechaty-puppet-mock with the plugin, sends each command as a contact would, and checks each reply.
// node tests/bot.mjs [--live] [the plugin's module, ../dist/index.js when left out]
// It imports wechaty and wechaty-puppet-mock from the node_modules beside it: a copy of it in a folder of Wechaty 2 tests Wechaty 2
// (bot.useScoped), this one Wechaty 1 (bot.use). --live calls https://api.datacircle.dev/v1, else a stub of it.

import http from 'node:http'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const args = process.argv.slice(2)
const live = args.includes('--live')
const here = path.dirname(fileURLToPath(import.meta.url))
const modulePath = path.resolve(args.find((arg) => !arg.startsWith('--')) || path.join(here, '../dist/index.js'))

const wechaty = await import('wechaty')
const { PuppetMock } = await import('wechaty-puppet-mock')
const { Datacircle } = await import(pathToFileURL(modulePath).href)

const plan = (rank, provider, name, score, perThousand, api = 'Employee email') =>
  ({ api, rank, provider, plan: name, score, perThousand, page: `https://datacircle.dev/p/${rank}` })

const APIS = [
  { api: 'Employee profile', slug: 'linkedin-profile', plans: 4556, providers: 425, best: plan(1, 'Reverse Contact', 'Plus', 76.9, 0.1497) },
  { api: 'Employee email', slug: 'email-finder', plans: 5456, providers: 300, best: plan(1, 'GetProspect', 'Growth 50k', 84.1, 7.98) },
  { api: 'Email validation', slug: 'email-verification', plans: 900, providers: 80, best: null },
]

const seen = []
let busy = 0

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  seen.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), agent: req.headers['user-agent'] })
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
    res.end(JSON.stringify(body))
  }
  const route = url.pathname.replace(/^\/v1/, '')
  if (route === '/apis') {
    if (busy > 0) {
      busy--
      return send(429, { error: 'too many calls' }, { 'Retry-After': '1' })
    }
    return send(200, APIS)
  }
  if (route === '/apis/email-finder/best') {
    const plans = [{ ...plan(1, 'GetProspect', 'Growth 50k', 84.1, 7.98), call: 'Email Finder' }, plan(2, 'A&B <Data>', 'Pro', 80, 0.0045), plan(3, 'Zero', 'Free', null, 0)]
    return send(200, { api: 'Employee email', slug: 'email-finder', bestPage: 'https://datacircle.dev/best-email-finder-api', total: 5456, plans: plans.slice(0, Number(url.searchParams.get('limit') || 10)) })
  }
  if (route.startsWith('/apis/')) return send(404, { error: `no API has the slug ${route.split('/')[2]}`, slugs: APIS.map((a) => a.slug) })
  if (route === '/plans') {
    if (url.searchParams.get('sort') && !['score', 'provider', 'price'].includes(url.searchParams.get('sort'))) {
      return send(400, { error: 'sort must be one of: score, provider, price' })
    }
    const query = (url.searchParams.get('query') || '').toLowerCase()
    const all = [plan(322, 'Bright Data', 'Pay as you go', 41.2, 1.5, 'Employee profile'), plan(null, 'Bright Data', 'Free Tier', null, 0, 'Employee search'), plan(5, 'Growth Labs', 'Growth', 70, 2)]
    const found = all.filter((p) => `${p.provider} ${p.plan}`.toLowerCase().includes(query))
    return send(200, { total: found.length, offset: 0, plans: found.slice(0, Number(url.searchParams.get('limit') || 10)) })
  }
  if (route === '/providers/bright-data') {
    return send(200, {
      provider: 'Bright Data', slug: 'bright-data', website: 'https://brightdata.com', apis: [
        { api: 'Employee search', slug: 'linkedin-people-search', rank: null, plans: [plan(null, 'Bright Data', 'Free Tier', null, 0)] },
        { api: 'Employee profile', slug: 'linkedin-profile', rank: 86, plans: [plan(322, 'Bright Data', 'Pay as you go', 41.2, 1.5), plan(367, 'Bright Data', 'Scale', 38.6, 1.2995)] },
        { api: 'Bilibili video', slug: 'bilibili-video', rank: 3, plans: [plan(7, 'Bright Data', 'Pay as you go', 70.5, 1.5)] },
      ],
    })
  }
  if (route.startsWith('/providers/')) return send(404, { error: `no provider has the slug ${route.split('/')[2]}` })
  send(404, { error: 'no such path' })
})

/** A bot of this Wechaty with the plugin on it, as its README says: bot.use on Wechaty 1, bot.useScoped on Wechaty 2. */
function build(puppet, plugin) {
  if (wechaty.WechatyBuilder) {
    const bot = wechaty.WechatyBuilder.build({ puppet })
    const off = bot.use(plugin)
    return { bot, off, version: `wechaty ${wechaty.VERSION ?? bot.version()}, bot.use`, listen: (fn) => bot.on('message', fn) }
  }
  const bot = new wechaty.Wechaty({ puppet })
  const off = bot.useScoped(plugin)
  return { bot, off, version: `wechaty ${wechaty.VERSION ?? bot.version()}, bot.useScoped`, listen: (fn) => bot.addEventListener('message', (event) => fn(event.detail)) }
}

async function main() {
  let endpoint = 'https://api.datacircle.dev/v1'
  if (!live) {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    endpoint = `http://127.0.0.1:${server.address().port}/v1`
  }

  const puppet = new PuppetMock()
  const mocker = puppet.mocker
  const plugin = Datacircle({
    endpoint,
    contact: [/^Alice$/, 'carol-id'],
    room: [/GTM/],
    ...(process.env.MENTION ? { mention: true } : {}),
  })
  const { bot, off, version, listen } = build(puppet, plugin)
  console.log(`${version}, ${live ? 'live API' : 'stub API'}\n`)

  // Each reply of the bot, by the conversation it went to.
  const replies = []
  let waiting = null
  listen((message) => {
    if (!message.self()) return
    const where = message.room()?.id ?? message.listener()?.id
    replies.push({ where, text: message.text() })
    waiting?.()
  })

  await bot.start()
  const me = mocker.createContact({ name: 'Datacircle bot' })
  await mocker.login(me)
  const alice = mocker.createContact({ name: 'Alice' })
  const bob = mocker.createContact({ name: 'Bob' })
  const carol = mocker.createContact({ id: 'carol-id', name: 'Carol' })
  const team = mocker.createRoom({ topic: 'GTM team', memberIdList: [me.id, alice.id, bob.id] })
  const family = mocker.createRoom({ topic: 'Family', memberIdList: [me.id, alice.id] })
  await new Promise((resolve) => setTimeout(resolve, 200))

  /** Sends text from one contact to a conversation and gives the bot's reply there, or undefined after a wait. */
  async function ask(from, text, where, mentions = []) {
    const before = replies.length
    const reply = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(undefined), live ? 15000 : 3000)
      waiting = () => {
        const found = replies.slice(before).find((r) => r.where === where.id)
        if (found) {
          clearTimeout(timer)
          resolve(found.text)
        }
      }
    })
    from.say(text, mentions).to(where)
    const text2 = await reply
    console.log(`${from.payload.name} in ${where.payload.topic ?? 'a direct chat'}> ${text}\n${text2 ?? '(no reply)'}\n`)
    return text2
  }

  if (process.env.MENTION) {
    // mention: true. In a room the bot answers only when mentioned. mentionText() takes the mention out.
    assert.equal(await ask(alice, 'datacircle apis', team), undefined)
    const mentioned = await ask(alice, '@Datacircle bot datacircle apis', team, [me])
    assert.match(mentioned, /GTM APIs on Datacircle/)
    // A direct chat has no mention.
    assert.match(await ask(alice, 'datacircle apis', alice), /GTM APIs on Datacircle/)
    return finish(bot, off)
  }

  if (live) {
    const apis = await ask(alice, 'datacircle apis', alice)
    assert.match(apis, /^\d{2,4} GTM APIs on Datacircle\. The first 5:/)
    assert.equal(apis.split('\n').length, 7)
    const best = await ask(alice, 'datacircle best email-finder', team)
    assert.match(best, /^Who is best for Employee email \(email-finder\), of [\d,]+ plans:\n1\. .+\/100/)
    assert.match(best, /https:\/\/datacircle\.dev\/best-email-finder-api$/)
    const byName = await ask(alice, 'datacircle best Employee email -l 2', team)
    assert.match(byName, /^Who is best for Employee email \(email-finder\)/)
    assert.equal(byName.split('\n').length, 4)
    const plans = await ask(bob, 'datacircle plans getprospect -a email-finder -s price', team)
    assert.match(plans, /^[\d,]+ plans match\. The first \d+:\nGetProspect, .+ on Employee email/)
    const provider = await ask(carol, 'datacircle provider Bright Data', carol)
    assert.match(provider, /^Bright Data has plans on \d+ GTM APIs, a rank on \d+ of them/)
    const help = await ask(alice, 'datacircle', alice)
    assert.match(help, /^Find the best GTM APIs\./)
    const unknown = await ask(alice, 'datacircle best no such api at all', alice)
    assert.match(unknown, /^No API is named/)
    return finish(bot, off)
  }

  // Each command, in a direct chat and in a room the plugin is given.
  const apis = await ask(alice, 'datacircle apis', alice)
  assert.equal(apis.split('\n')[0], '3 GTM APIs on Datacircle. The first 3:')
  assert.match(apis, /Employee email \(email-finder\): 5,456 plans from 300 providers\. Best: GetProspect, Growth 50k, 84\.1\/100, \$7\.98 per 1,000/)
  assert.match(apis, /Email validation \(email-verification\): 900 plans from 80 providers$/m)
  assert.match(await ask(alice, 'datacircle apis email', alice), /^2 of the 3 GTM APIs on Datacircle match "email":\nEmployee email/)
  assert.match(await ask(alice, 'datacircle apis tiktok', alice), /^No API's name holds "tiktok"\. To see a provider: datacircle provider tiktok/)

  const best = await ask(bob, 'datacircle best email-finder', team)
  assert.equal(best, [
    'Who is best for Employee email (email-finder), of 5,456 plans:',
    '1. GetProspect, Growth 50k (Email Finder): 84.1/100, $7.98 per 1,000',
    '2. A&B <Data>, Pro: 80/100, $0.0045 per 1,000',
    '3. Zero, Free: no score yet, $0 per 1,000',
    'https://datacircle.dev/best-email-finder-api',
  ].join('\n'))
  assert.match(await ask(bob, 'DataCircle best Employee email -l 1', team), /^Who is best for Employee email \(email-finder\), of 5,456 plans:\n1\. GetProspect/)
  assert.match(await ask(bob, 'datacircle best', team), /^Give an API's slug/)
  assert.match(await ask(bob, 'datacircle best nothing like it', team), /^No API is named "nothing like it"/)

  const plans = await ask(alice, 'datacircle plans bright -s price -l 1', alice)
  assert.equal(plans, ['2 plans match. The first 1:', 'Bright Data, Pay as you go, on Employee profile #322: 41.2/100, $1.50 per 1,000', 'https://datacircle.dev'].join('\n'))
  assert.match(await ask(alice, 'datacircle plans bright -s cheapest', alice), /^sort must be one of: score, provider, price$/)
  assert.match(await ask(alice, 'datacircle plans zzz -a email-finder', alice), /^No plan of email-finder matches "zzz"\.$/)

  const provider = await ask(carol, 'datacircle provider Bright Data', carol)
  assert.equal(provider.split('\n')[0], 'Bright Data has plans on 3 GTM APIs, a rank on 2 of them. Its best ranks:')
  assert.match(provider, /^#3 on Bilibili video: Pay as you go, 70\.5\/100, \$1\.50 per 1,000\n#86 on Employee profile: Pay as you go, 41\.2\/100/m)
  assert.match(provider, /^On Employee search, no rank yet: Free Tier, no score yet, \$0 per 1,000\nIts plans: datacircle plans Bright Data$/m)
  // A part of the name: the provider whose name holds it.
  assert.match(await ask(carol, 'datacircle provider bright', carol), /^Bright Data has plans on 3 GTM APIs/)
  assert.match(await ask(carol, 'datacircle provider nobody', carol), /^No provider on Datacircle is named "nobody"\.$/)

  const help = await ask(alice, 'datacircle', alice)
  assert.match(help, /^Find the best GTM APIs\. We benchmark all the GTM APIs and we put the results on our website\.\ndatacircle apis email/)

  // A 429 of a second is waited for once.
  busy = 1
  assert.match(await ask(alice, 'datacircle apis', alice), /^3 GTM APIs on Datacircle/)
  // A longer one is told to the user.
  busy = 2
  assert.match(await ask(alice, 'datacircle apis', alice), /^Datacircle's API takes 60 calls a minute from one address\. Try again in 1 second\.$/)
  busy = 0

  // What the plugin is not given gets no answer: Bob in a direct chat, the Family room, a message with no command, the bot's own replies.
  const asked = seen.length
  assert.equal(await ask(bob, 'datacircle apis', bob), undefined)
  assert.equal(await ask(alice, 'datacircle apis', family), undefined)
  assert.equal(await ask(alice, 'what is datacircle apis', team), undefined)
  assert.equal(seen.length, asked, 'no call for a message the plugin is not given')

  // The bot's own account sends a command: it gets an answer, and the answer is never read as a command again.
  const repliesBefore = replies.length
  me.say('datacircle best email-finder').to(team)
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const own = replies.slice(repliesBefore).map((r) => r.text)
  assert.equal(own.length, 2, 'the command and one answer')
  assert.match(own[1], /^Who is best for Employee email/)

  assert.ok(seen.every((call) => call.agent === 'datacircle-wechaty/0.1.0'), 'the User-Agent of each call')
  assert.deepEqual(seen.find((call) => call.path === '/v1/plans' && call.query.sort === 'price').query, { query: 'bright', sort: 'price', limit: '1' })

  // The plugin comes off: no answer after its uninstaller ran.
  return finish(bot, off, async () => {
    assert.equal(await ask(alice, 'datacircle apis', alice), undefined)
  })
}

async function finish(bot, off, after) {
  if (after) {
    // bot.use on Wechaty 1 and bot.useScoped on Wechaty 2 each return a function that takes the plugin off.
    off()
    await after()
  }
  await bot.stop()
  server.close()
  console.log('ok')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
