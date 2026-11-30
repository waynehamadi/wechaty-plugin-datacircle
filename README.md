# Datacircle plugin for Wechaty

Find the best GTM APIs. We benchmark all the GTM APIs and we put the results on our website.

Our website: https://datacircle.dev

This [Wechaty](https://wechaty.js.org) plugin gives your bot four chat commands. The commands call Datacircle's open API, https://api.datacircle.dev/v1. You need no key and no account. The plugin works with any puppet.

| Command | Gives | Call |
| --- | --- | --- |
| `datacircle apis [words]` | The GTM APIs on Datacircle, or the APIs with your words in the name. Each API comes with a slug and the best plan | `GET /apis` |
| `datacircle best <api>` | The best plans for one API, by score out of 100. Each plan shows a price per 1,000 and the call of the provider's API | `GET /apis/{slug}/best` |
| `datacircle plans [words]` | Plans with your words in the plan name or provider name. Search one API or every API | `GET /plans` |
| `datacircle provider <name>` | The provider's rank on each API, the best rank first | `GET /providers/{slug}` |

## Install

```bash
npm install @datacircle/wechaty-plugin
```

On Wechaty 1:

```ts
import { WechatyBuilder } from 'wechaty'
import { Datacircle } from '@datacircle/wechaty-plugin'

const bot = WechatyBuilder.build({ name: 'gtm-bot' })
bot.use(Datacircle())
await bot.start()
```

On Wechaty 2, from the `next` tag on npm:

```ts
import { Wechaty } from 'wechaty'
import { Datacircle } from '@datacircle/wechaty-plugin'

const bot = new Wechaty({ name: 'gtm-bot' })
bot.useScoped(Datacircle())
await bot.start()
```

`bot.use` and `bot.useScoped` each return a function. Call the returned function to take the plugin off. The plugin needs Node.js 18 or later. The package is an ES module.

## Use

Send a command in a chat with your bot:

```text
datacircle best email-finder
```

The bot answers:

```text
Who is best for Employee email (email-finder), of 5,456 plans:
1. GetProspect, Growth 50k (Email Finder): 84.1/100, $7.98 per 1,000
2. GetProspect, Growth 20k (Email Finder): 82.2/100, $9.95 per 1,000
3. WizLeads, Cartel (Find Work Email): 78.2/100, $4.49 per 1,000
4. DataForB2B, Growth (Enrich Profile, work email): 78.1/100, $0.10 per 1,000
5. WizLeads, Kingpin (Find Work Email): 78.1/100, $4.99 per 1,000
https://datacircle.dev/best-email-finder-api
```

More examples:

- `datacircle apis linkedin` lists the APIs with "linkedin" in the name.
- `datacircle best Employee email` gives the same answer as `datacircle best email-finder`. The plugin finds the API by name.
- `datacircle plans getprospect -a email-finder -s price` gives the GetProspect plans on the email-finder API, cheapest first.
- `datacircle provider Bright Data` gives the rank of Bright Data on each API.

Add `-l <n>` to any command to get n lines. `datacircle` alone shows every command.

## Settings

Give the settings to `Datacircle()`, like this:

```ts
bot.use(Datacircle({ room: [/GTM/, 'ROOM_ID'], mention: true }))
```

| Setting | Default | Use |
| --- | --- | --- |
| `contact` | `true` | Contacts to answer in direct chats |
| `room` | `true` | Rooms to answer in |
| `mention` | `false` | With `true`, the bot answers in a room only when someone mentions the bot |
| `self` | `true` | With `true`, the bot answers commands from the bot's own account |
| `prefix` | `datacircle` | The first word of each command |
| `limit` | `5` | Lines per reply without `-l` |
| `endpoint` | `https://api.datacircle.dev/v1` | The address of the API |

`contact` and `room` work like the matchers of [wechaty-plugin-contrib](https://github.com/wechaty/wechaty-plugin-contrib). Each one takes `true`, `false`, an ID, a RegExp, a function, or a list of IDs, RegExps and functions. The plugin tests a RegExp on the name of a contact or on the topic of a room. A function gets the contact or the room and gives `true` or `false`.

## Network

Each command makes one or two HTTPS GET requests to https://api.datacircle.dev/v1 with the `fetch` of Node.js. A request holds the words of the command and nothing more. No contact, room or message from your chats goes in a request. The API takes up to 60 calls a minute from one IP address. The API can ask the plugin to wait. For a wait of a few seconds, the plugin waits and tries once more. For a longer wait, the plugin tells the user the number of seconds to wait. The plugin stores nothing.

## Links

- Datacircle: https://datacircle.dev
- The API: https://datacircle.dev/api
- The spec of the API: https://api.datacircle.dev/v1/openapi.json
- The meaning of each field: https://datacircle.dev/fields

MIT license.
