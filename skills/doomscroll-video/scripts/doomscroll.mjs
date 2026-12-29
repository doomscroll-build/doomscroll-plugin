#!/usr/bin/env node
// DoomScroll agent client: submit a pull request, a local diff or any topic, poll until the video is ready, download the MP4; and use
// DoomScroll's metered voice APIs (speech, word-timed transcription) without an OpenAI key of your own.
// Dependency-free (Node 18+). Reads the key from DOOMSCROLL_API_KEY or the browser sign-in saved by `login`, and never prints it.
// MIT License. See ../../../LICENSE.
import { clientHeaders } from './release.mjs'
import { digest, reportHook, reportingSettings } from './reporting.mjs'
import { scanTranscripts, transcriptRoots } from './backfill.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, closeSync, copyFileSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { homedir, hostname } from 'node:os'
import { basename, dirname, join, resolve, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// Node gives each address 250 ms to connect; a normal connection from far away takes longer and failed with ETIMEDOUT.
net.setDefaultAutoSelectFamilyAttemptTimeout?.(5000)

const HELP = `Usage:
  doomscroll.mjs login                     Sign in through the browser (saves a key for this machine)
  doomscroll.mjs logout                    Forget the saved key
  doomscroll.mjs speak <text|-> --out <file.mp3> [--voice onyx] [--instructions <text>] [--model gpt-4o-mini-tts] [--speed 1]
  doomscroll.mjs transcribe <audio file> [--out <file.json>] [--model whisper-1] [--words]
  doomscroll.mjs pr <owner/repo#number | github PR URL> [options]
  doomscroll.mjs local [--base <ref>] [--diff-file <path|->] [--title <text>] [--description <text>] [--repo <name>] [--include <path>]... [options]
  doomscroll.mjs video <text|-> [--title <text>] [--file <path>]... [options]
                                               A video of anything: a topic, an explanation, notes or a document. DoomScroll.build
                                               picks the form. --file attaches material (up to 4, 1 MB each)
  doomscroll.mjs study <topic|-> [--title <text>] [--file <path>]... [options]
                                               A study pack: a short video per subtopic (basics first) and flashcards, all
                                               tagged #study-… in your feed. About 5 credits: 1 for the plan, 1 per video

  Change something that exists: same id, same link, next version, comments kept. --base-version is the version you looked at
  ("currentVersion" from get); when a newer one exists the change is refused and names it.
  doomscroll.mjs update <id> --base-version <n> <what to change, in words|-> [--notes <file.json>] [--screen <image>=<caption>]...
                                               [--diff-file <path|->] [--prompt <text>] [--file <path>]... [options]
                                               Next version of a video (1 credit). Material you leave out is reused; --diff-file
                                               replaces the diff, --prompt/--file the topic; a PR is read again at its newest commit
  doomscroll.mjs item update <id> --base-version <n> <manifest.json>   Next version of a review item ({"text"}, {"url"} or files)

  Anything you made, a video or a review item, by its id:
  doomscroll.mjs list [--kind video|review] [--tag <label>]... [--project <slug>] [--archived] [--limit <n>]
  doomscroll.mjs get <id>                     Its state: currentVersion, status and links, without the content
  doomscroll.mjs read <id>                    Its words: a video's transcript, or a card's text or link
  doomscroll.mjs comments <id> [--since <cursor>]   The conversation, oldest first, each comment with its version
  doomscroll.mjs reply <id> <text>            Answer in that conversation (never approves anything)
  doomscroll.mjs archive <id> | unarchive <id>   Take it out of the feed, or bring it back; nothing is deleted

  doomscroll.mjs item create <manifest.json>  Like item post, but refused when the key exists (the message names its id and version)
  doomscroll.mjs item follow <id>             Bind this session to future feedback on current bytes
  doomscroll.mjs item post <manifest.json>    Upload files and submit a stored review item (an existing key gets a new version)
  doomscroll.mjs item feedback [--project <slug>] [--since <id>] [--latest 1] [--json]   Responses after a numeric cursor; --latest 1 keeps only each reviewer's newest per item revision
  doomscroll.mjs item get <id>                Print the item as the API returns it ({"item":{revision,state,responses,...}})
  doomscroll.mjs item reply <id> <text> [--revision <sha>]   Comment on the revision you reviewed (stale = 409, no comment); default: the current one
  doomscroll.mjs item tags <id> a,b
  doomscroll.mjs item project <slug> [<scheme.json>] [--group <name>]   Set a project's verdict scheme ({"verdicts":[{id,label,tone,emoji?}]}) and/or its group (one filter chip; --group "" removes it)
  doomscroll.mjs item events [--since <seq>] [--limit <n>]   Your change log after a sequence number (raw API JSON); exit 6 when the cursor was swept
  doomscroll.mjs push [file.jsonl|-]          Push things that need you (emails, mentions, tickets...) as review cards; stdin by default.
                                               One JSON object per line: {"app","id","title","summary", "url"?, "from"?, "at"?, "tags"?, "request"?}
                                               app = lowercase slug (gmail, slack, google-drive); the card key is ext:<app>/<id>, so a
                                               re-push updates it and unchanged content is no new revision. summary is Markdown; url adds
                                               "Open in <App>"; at (ISO time of the latest activity, default now) orders the feed, and new
                                               content replaces the card only with a newer at; request defaults to true (false = FYI).
                                               Every line is checked before anything is sent. Prints one line per item:
                                               {"key","id","revision","status":"stored"|"unchanged","state","watchUrl"}
  doomscroll.mjs stack <PR URL | owner/repo#n | local:<video id> | item:<item id or key>>... [--title <text>] [--overview <job id>] [--stack <stack id>]
                                               Saves these cards as a stack on DoomScroll.build, in this order (related PRs from any
                                               account, dependent PRs base first); the same --title adds to that stack. --overview makes
                                               it one feature: that private local-change video explains every PR (PRs only, at least two);
                                               --stack adds to one or replaces its overview. Prints {"id","title","count","url"}.
  doomscroll.mjs stack backfill [--dry-run] [--root <dir>]...   Group your past Claude Code sessions' cards into their session
                                               stacks, from this machine's transcripts (sends only session digests, 80-character
                                               titles, folder and branch names, times and card links); safe to rerun
  doomscroll.mjs session name <title>          Title the stack of this Claude Code session: every card it posts is grouped there
  doomscroll.mjs status <id>
  doomscroll.mjs download <id> [--out <file.mp4>] [--gif <file.gif>]
  doomscroll.mjs video-comment <owner/repo#number | PR URL> --attachment <https://github.com/user-attachments/assets/…>
                                               Best effort: put the MP4 you uploaded to GitHub in your --comment, replacing its GIF
  doomscroll.mjs share <id>                     Let anyone with its link watch it (no sign-in), and enable its MP4 URL
  doomscroll.mjs unshare <id>                   Private again, every version
  doomscroll.mjs me
  doomscroll.mjs report on | off | status   Private lifecycle, tool outcomes and designated completion summaries (on by default)
  doomscroll.mjs gh                            Let DoomScroll.build read your PRs with your GitHub CLI sign-in (ask the user first)
  doomscroll.mjs auto on|off|status          Automatic PR videos and video offers in Claude Code (the plugin's hooks; default on)
  doomscroll.mjs ask on [--wait <s>] [--video on|off]|off|status   Send Claude Code's multiple-choice questions to your DoomScroll.build
                                               feed (the plugin's AskUserQuestion hook; default off). Each question also gets a narrated
                                               video on its card (1 credit; --video off for none). Claude waits up to --wait seconds
                                               (default 1800 with videos, 570 without, at most 1800) for your answer there, then asks in
                                               the terminal as usual. DOOMSCROLL_ASK_WAIT overrides the wait
  doomscroll.mjs watermark <video> [--out <file.mp4>] [--jingle <audio> --jingle-start <s>] [--threads <n>] [--no-outro]   Brand any video: DoomScroll.build mark at the bottom right + a short outro (--no-outro: mark only, so the video's own last frame stays last; needs ffmpeg)

Options:
  --theme classic                 Video style (classic is the only one)
  --language <id>                 en ar es fr de pt tr hi id ja ko zh (default: your DoomScroll.build setting, else en)
  --notes <file.json|->           Your write-up of the change: components, architecture, how it works (see SKILL.md)
  --screen <image>=<caption>      A screenshot of the UI the change touches (repeat, up to 4), e.g. --screen before.png="Before: no bell"
  --tag <label>                   video/local/study only: a #hashtag on the card, found by the feed's Hashtags filter (repeat, up to 8)
  --quiz | --no-quiz              Quiz cards in the app after the video (default: on for pr/local, off for video/study)
  --retention | --no-retention    2-3 open questions the voice asks at the end of the video (same defaults, independent of --quiz;
                                  not with --style manim, which cannot ask aloud)
  --style <look>                  midnight sketch-marker sketch-crayon manim (default: your DoomScroll.build setting)
  --feed review|library           video/local/study only: My Reviews (default), or only All videos, asking for no attention
  --stack <title|id>              Also put the card in this stack (a new title makes a new stack)
  --publish                      PR only: post progress, failures and the hosted video link
  --no-publish                   Keep the video private to DoomScroll.build (default)
  --shareable                    Enable a stable unguessable public MP4 link
  --private                      Disable the public MP4 link (local defaults shared; PR defaults private)
  --out <file.mp4>                Where to save the video (default doomscroll-<id>.mp4)
  --gif <file.gif>                Also save the silent GIF preview
  --or-shareable                  With --publish: when DoomScroll.build cannot publish (no write access, Stealth on), make it shareable instead
  --comment                       PR only: post one PR comment with your own gh right after submitting: the preview GIF (a
                                  "cooking" animation until the video is ready) linking to DoomScroll.build; a re-run edits it
  --auto                          PR only: you are making it on your own (after a push), not because the user asked; when the
                                  DoomScroll.build GitHub App makes this PR's videos already, nothing is queued and its link is printed
  --open                          Open the video page (also works with status; explicit waited pr/local opens by default)
  --no-open                       Do not open a browser; automatic and no-wait requests never open one
  --no-wait                       Submit and print the id and the links the video will have, without waiting
  --timeout <minutes>             Give up waiting after this long (default 60)

Sign-in (either one):
  doomscroll.mjs login   Opens a browser page; approve the code and the key is saved to ~/.config/doomscroll/credentials.json
  DOOMSCROLL_API_KEY     A key from DoomScroll.build Settings -> Agent access (wins over the saved one)

Voice for any OpenAI SDK: base URL <DOOMSCROLL_URL>/api/agent/v1 with the DoomScroll.build key as the API key
(POST /audio/speech, POST /audio/transcriptions). Every call is paid in DoomScroll.build credits.

Environment:
  DOOMSCROLL_URL       Server origin (default https://doomscroll.build)
  DOOMSCROLL_TIMEOUT_MS  Deadline of one small read (default 30000, 100..3600000): a write gets 2x, a long poll 2x, a
                       64 MiB upload part 10x, a voice call 10x, an MP4 download 20x; each covers headers and body.
                       A read (GET/HEAD) gets 3 attempts; the server's hash check of a committed upload is waited out
                       up to the upload deadline (10x); a video poll runs every 10 s (or this value when smaller)
  DOOMSCROLL_PART_BYTES  Upload part size in bytes (default 64 MiB, 1..64 MiB): smaller parts bound each PUT on slow links

Exit codes: 0 ok, 1 bad input or a refused request (the message names the HTTP status; a redirect, an empty upload file or
an invalid upload state from the server count as refused), 2 the video failed, 3 not signed in, 4 out of credits, 5 still
running after --timeout, 6 the events cursor was swept (stdout: {"error":"resync","status":410,"since","message"}; re-read
the current state, then continue from a newer cursor), 7 unreachable (a deadline, a network error, or 429/5xx on every
bounded read attempt; an upload still being verified past its deadline; a video poll rate-limited past --timeout: retry
later, nothing is assumed done). A write (reply, tags, item, voice) is sent once: its 5xx is reported as refused.
  FFMPEG, FFPROBE      ffmpeg/ffprobe binaries for watermark (default: from PATH)
  FFMPEG_THREADS       Threads for watermark's decoder and x264 encoder, like --threads (default: ffmpeg's own)

Progress goes to stderr; the final result is one JSON object on stdout.`

const LIMITS = { diff: 600_000, includes: 40, includeBytes: 100_000, includeTotal: 400_000, text: 8_000, files: 4, fileBytes: 1_000_000, fileTotal: 2_000_000 }
const fail = (message, code = 1) => { process.stderr.write(`doomscroll: ${message}\n`); process.exit(code) }
const log = message => process.stderr.write(`${message}\n`)

function parseArgs(argv) {
  const args = { _: [], include: [], screen: [], file: [], tag: [], root: [] }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') args.help = true
    else if (arg === '--no-wait') args.noWait = true
    else if (arg === '--json') args.json = true
    else if (arg === '--words') args.words = true
    else if (arg === '--publish') args.publish = true
    else if (arg === '--no-publish') args.noPublish = true
    else if (arg === '--shareable') args.shareable = true
    else if (/^--(no-)?(quiz|retention)$/.test(arg)) args[arg.replace(/^--(no-)?/, '')] = !arg.startsWith('--no-')
    else if (arg === '--private') args.private = true
    else if (arg === '--open') args.open = true
    else if (arg === '--no-open') args.noOpen = true
    else if (arg === '--auto') args.auto = true
    else if (arg === '--comment') args.comment = true
    else if (arg === '--attachment') args.attachment = argv[++i]
    else if (arg === '--or-shareable') args.orShareable = true
    else if (arg === '--hook') args.hook = true
    else if (arg === '--settle') args.settle = true
    else if (arg === '--dry-run') args.dryRun = true
    else if (arg === '--archived') args.archived = true
    else if (arg === '--no-outro') args.noOutro = true
    else if (arg.startsWith('--')) {
      const key = arg.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      const value = argv[++i]
      if (value === undefined) fail(`${arg} needs a value`)
      if (key === 'include' || key === 'screen' || key === 'file' || key === 'tag' || key === 'root') args[key].push(value); else args[key] = value
    } else args._.push(arg)
  }
  return args
}

const origin = (process.env.DOOMSCROLL_URL || 'https://doomscroll.build').replace(/\/+$/, '')
/** How the output names DoomScroll as a place: its host, e.g. doomscroll.build. */
const host = new URL(origin).host
/** The one id people and commands use for a video, whichever version; the API's `id` is the request behind this version. */
const idOf = video => video.shortId ?? video.id
const CONFIG = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'doomscroll')
const CREDENTIALS = join(CONFIG, 'credentials.json'), SETTINGS = join(CONFIG, 'settings.json'), REPORTING_OFF = join(CONFIG, 'reporting-off')
const saved = () => { try { return JSON.parse(readFileSync(CREDENTIALS, 'utf8'))[origin]?.apiKey } catch { return undefined } }
const key = process.env.DOOMSCROLL_API_KEY || saved()
/** The Claude Code session this runs in, hashed: everything it posts joins that session's stack on DoomScroll.build. */
const SESSION = process.env.CLAUDE_CODE_SESSION_ID ? digest(process.env.CLAUDE_CODE_SESSION_ID) : undefined
const headers = () => {
  if (!key) fail('not signed in. Run: doomscroll.mjs login (or export DOOMSCROLL_API_KEY from DoomScroll.build Settings -> Agent access).', 3)
  return { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(SESSION ? { 'X-DoomScroll-Session': SESSION } : {}) }
}
const bounded = (value, fallback, min, max) => { const n = Number(value); return value === undefined || value === '' ? fallback : Number.isFinite(n) && n >= min && n <= max ? Math.floor(n) : fail(`${value} is out of range ${min}..${max}`) }
const READ_MS = bounded(process.env.DOOMSCROLL_TIMEOUT_MS, 30_000, 100, 3_600_000)
/** Per-purpose deadlines, each covering headers and body of one attempt. */
const DEADLINES = { read: READ_MS, write: 2 * READ_MS, poll: 2 * READ_MS, upload: 10 * READ_MS, voice: 10 * READ_MS, download: 20 * READ_MS }
const RETRY = { attempts: 3, backoff: READ_MS / 30, recoveries: 3 }
/** Between two video status polls (10 s, or the read deadline when it is shorter, so tests run on a short clock). */
const POLL_MS = Math.min(10_000, READ_MS)
const PART_BYTES = bounded(process.env.DOOMSCROLL_PART_BYTES, 64 * 1024 * 1024, 1, 64 * 1024 * 1024)
const exitFor = status => status === 401 ? 3 : status === 402 ? 4 : 1

/**
 * One request owner for every DoomScroll call. Each attempt has a deadline that covers the headers AND the body (the
 * AbortController fires either way), scaled per purpose from DOOMSCROLL_TIMEOUT_MS. Retries are bounded and only for
 * safe reads (GET/HEAD, 5xx/429/network/deadline, Retry-After honored up to the deadline); a POST/PUT is sent once and its
 * caller decides what an ambiguous answer means. Returns {response, data} for any definite HTTP answer (a redirect is one:
 * never followed, so callers refuse it like any other non-2xx), or {transient} once a retried read ran out of attempts
 * without one (a 429/5xx on the last attempt included). `data` is parsed JSON ({} when the body is not JSON), text with
 * {text: true}, a Buffer with {raw: true}. The transient message names the resolved URL without its query and never a body.
 */
async function http(path, { method = 'GET', headers: extra = {}, body, purpose = 'read', retry = method === 'GET' || method === 'HEAD', auth = true, raw = false, text = false, deadline: limit } = {}) {
  const deadline = limit ?? DEADLINES[purpose], attempts = retry ? RETRY.attempts : 1, url = /^https?:\/\//.test(path) ? path : origin + path
  if (new URL(url).origin !== new URL(origin).origin) return { transient: 'refused unrelated request origin' }
  let last = ''
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), deadline)
    try {
      const response = await fetch(url, { method, headers: { ...(auth ? headers() : {}), ...extra, ...clientHeaders(url, origin) }, body, redirect: 'manual', signal: controller.signal })
      const bytes = method === 'HEAD' ? Buffer.alloc(0) : Buffer.from(await response.arrayBuffer())
      clearTimeout(timer)
      if (retry && (response.status === 429 || response.status >= 500)) {
        last = `HTTP ${response.status} on every one of ${attempts} attempts`
        if (attempt < attempts) await sleep(retryAfter(response, attempt))
        continue
      }
      let data = bytes
      if (!raw) { const string = bytes.toString('utf8'); if (text) data = string; else { try { data = JSON.parse(string) } catch { data = {} } } }
      return { response, data }
    } catch (error) {
      clearTimeout(timer)
      last = controller.signal.aborted ? `no complete answer within the ${deadline} ms deadline` : (error.cause?.code || error.cause?.message || error.message)
      if (attempt < attempts) await sleep(retryAfter(undefined, attempt))
    }
  }
  return { transient: `could not reach ${url.split('?')[0]}: ${last}` }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
/** Retry-After in seconds (or an HTTP date), capped at the read deadline; else exponential backoff from RETRY.backoff. */
function retryAfter(response, attempt) {
  const header = response?.headers.get('retry-after')
  const seconds = header === null || header === undefined ? NaN : /^\d+$/.test(header) ? Number(header) : (Date.parse(header) - Date.now()) / 1000
  if (Number.isFinite(seconds)) return Math.min(Math.max(seconds, 0) * 1000, DEADLINES.read)
  return RETRY.backoff * 2 ** (attempt - 1)
}

/** Opens a URL or file with the system's default app; a headless machine just keeps the printed link. */
function openInBrowser(target) {
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
  try { execFileSync(opener, [target], { stdio: 'ignore', timeout: 5000 }); return true } catch { return false }
}

/** Browser sign-in (device code): show a code, the user approves it on doomscroll, the key lands in a 0600 file, never on screen. */
async function login() {
  const post = (path, body) => http(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}), purpose: 'write', auth: false })
  const started = await post('/api/agent/device')
  if (started.transient) fail(started.transient, 7)
  const start = started.data
  if (!start.device_code) fail(`could not start sign-in: ${start.error || 'unexpected answer'}`)
  log(`Open ${start.verification_uri_complete}\nand approve the code ${start.user_code}`)
  openInBrowser(start.verification_uri_complete)
  const deadline = Date.now() + start.expires_in * 1000
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, (start.interval || 3) * 1000))
    // A deploy or a network blip must not end the sign-in: keep polling through 5xx and connection errors until the code expires.
    const { response, data } = await post('/api/agent/device/token', { device_code: start.device_code })
    if (!response || response.status === 428 || response.status >= 500) continue
    if (!response.ok) fail(data.error || `sign-in failed: ${response.status}`)
    let all = {}
    try { all = JSON.parse(readFileSync(CREDENTIALS, 'utf8')) } catch { /* first sign-in */ }
    mkdirSync(dirname(CREDENTIALS), { recursive: true, mode: 0o700 })
    writeFileSync(CREDENTIALS, JSON.stringify({ ...all, [origin]: { apiKey: data.api_key, login: data.login } }, null, 2), { mode: 0o600 })
    chmodSync(CREDENTIALS, 0o600)
    process.stdout.write(`${JSON.stringify({ signedIn: data.login, credentials: CREDENTIALS })}\n`)
    return
  }
  fail('the sign-in code expired; run login again')
}

/** Text to speech through DoomScroll (OpenAI gpt-4o-mini-tts upstream), written straight to a file. */
async function speak(text, args) {
  if (!args.out) fail('speak needs --out <file.mp3>')
  const input = text === '-' ? readFileSync(0, 'utf8') : text
  if (!input?.trim()) fail('speak needs the text, or - to read it from stdin')
  const format = args.out.split('.').pop()
  const body = { model: args.model || 'gpt-4o-mini-tts', voice: args.voice || 'onyx', input, ...(args.instructions ? { instructions: args.instructions } : {}), ...(args.speed ? { speed: Number(args.speed) } : {}), ...(['mp3', 'opus', 'aac', 'flac', 'wav', 'pcm'].includes(format) ? { response_format: format } : {}) }
  // Paid: one attempt, never retried (a lost answer may already have been charged).
  const { response, data, transient } = await http('/api/agent/v1/audio/speech', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), purpose: 'voice', raw: true })
  if (transient) fail(transient, 7)
  if (!response.ok) { let error; try { error = JSON.parse(data.toString('utf8')).error } catch { /* not JSON */ } fail(`${response.status} ${error || response.statusText}`, exitFor(response.status)) }
  writeFileSync(args.out, data)
  process.stdout.write(`${JSON.stringify({ file: args.out, creditsRemaining: Number(response.headers.get('x-doomscroll-credits-remaining')) })}\n`)
}

/** Speech to text through DoomScroll (OpenAI upstream); --words asks for word timestamps (verbose_json). */
async function transcribe(file, args) {
  if (!file || !existsSync(file)) fail('transcribe needs an audio file')
  const form = new FormData()
  form.append('file', new Blob([readFileSync(file)]), basename(file))
  form.append('model', args.model || 'whisper-1')
  if (args.words) { form.append('response_format', 'verbose_json'); form.append('timestamp_granularities[]', 'word') }
  const { response, data: text, transient } = await http('/api/agent/v1/audio/transcriptions', { method: 'POST', body: form, purpose: 'voice', text: true })
  if (transient) fail(transient, 7)
  if (!response.ok) { let error; try { error = JSON.parse(text).error } catch { /* not JSON */ } fail(`${response.status} ${error || response.statusText}`, exitFor(response.status)) }
  if (args.out) { writeFileSync(args.out, text); process.stdout.write(`${JSON.stringify({ file: args.out })}\n`) } else process.stdout.write(`${text}\n`)
}

/** A JSON API call: reads are retried, writes are sent once; an exhausted read or a lost write answer is exit 7. */
async function request(path, body, method = body ? 'POST' : 'GET') {
  const answer = await http(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, purpose: body ? 'write' : 'read' })
  if (answer.transient) fail(answer.transient, 7)
  return answer
}

async function call(path, body, method) {
  const { response, data } = await request(path, body, method)
  if (!response.ok) fail(`${response.status} ${data.error || response.statusText}`, exitFor(response.status))
  return data
}

async function download(url, file) {
  const { response, data, transient } = await http(url, { purpose: 'download', raw: true })
  if (transient) fail(transient, 7)
  if (!response.ok) fail(`download failed: ${response.status}`, exitFor(response.status))
  writeFileSync(file, data)
  return file
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const tryGit = (...args) => { try { return git(...args) } catch { return '' } }

function parsePr(value) {
  const match = /github\.com\/([\w-]+)\/([\w.-]+)\/pull\/(\d+)/.exec(value) || /^([\w-]+)\/([\w.-]+)#(\d+)$/.exec(value || '')
  if (!match) fail('give the PR as owner/repo#123 or its github.com URL')
  return { owner: match[1], repo: match[2], number: Number(match[3]) }
}

function stackItem(value) {
  if (value.startsWith('local:')) return { local: value.slice(6) }
  if (value.startsWith('item:')) return { item: value.slice(5) }
  return { pr: parsePr(value) }
}

function localChange(args) {
  let diff
  if (args.diffFile) diff = readFileSync(args.diffFile === '-' ? 0 : args.diffFile, 'utf8')
  else {
    // Everything on this branch plus uncommitted work, compared with where it left the base branch.
    const base = args.base || tryGit('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD') || 'main'
    const from = tryGit('merge-base', 'HEAD', base) || base
    diff = tryGit('diff', '--no-color', '--no-ext-diff', from)
  }
  if (!diff.trim()) fail('the diff is empty: commit or stage some changes, pass --base, or use --diff-file')
  if (diff.length > LIMITS.diff) fail(`the diff is ${diff.length} characters; the limit is ${LIMITS.diff}. Narrow it with --diff-file.`)
  if (args.include.length > LIMITS.includes) fail(`at most ${LIMITS.includes} --include files`)
  let total = 0
  const files = args.include.map(path => {
    const content = readFileSync(path, 'utf8').slice(0, LIMITS.includeBytes)
    total += content.length
    return { path: path.replace(/^\.\//, ''), content }
  })
  if (total > LIMITS.includeTotal) fail(`the --include files add up to more than ${LIMITS.includeTotal} characters`)
  const title = args.title || tryGit('log', '-1', '--format=%s') || tryGit('rev-parse', '--abbrev-ref', 'HEAD') || 'Local change'
  const top = tryGit('rev-parse', '--show-toplevel')
  const repo = args.repo || (top ? top.split(/[\\/]/).pop().replace(/[^\w.-]/g, '-') : undefined)
  return { title: title.slice(0, 300), description: (args.description || '').slice(0, 20_000), diff, ...(repo ? { repo } : {}), files }
}

/** `video <text>`: what the video is about, plus --file attachments (text when UTF-8, else base64). */
function promptRequest(text, args) {
  if (text === '-') text = readFileSync(0, 'utf8')
  text = (text || '').trim()
  if (!text) fail(command === 'study' ? 'study needs a topic: doomscroll.mjs study "How a CDN origin shield works"' : 'video needs what the video should be about: doomscroll.mjs video "How OAuth works, for a non-developer"')
  if (text.length > LIMITS.text) fail(`the text is ${text.length} characters; the limit is ${LIMITS.text}. Put long material in --file.`)
  if (args.file.length > LIMITS.files) fail(`at most ${LIMITS.files} --file attachments`)
  const names = new Set()
  let total = 0
  const files = args.file.map(path => {
    if (!existsSync(path) || !statSync(path).isFile()) fail(`--file ${path} not found`)
    const bytes = readFileSync(path)
    if (bytes.length > LIMITS.fileBytes) fail(`--file ${path} is over ${LIMITS.fileBytes / 1_000_000} MB`)
    total += bytes.length
    const name = basename(path).replace(/[^\w.-]/g, '-').replace(/^\.+/, '').slice(0, 100) || 'file'
    if (names.has(name.toLowerCase())) fail(`two --file attachments are both named ${name}`)
    names.add(name.toLowerCase())
    let decoded
    try { decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { decoded = undefined }
    if (decoded !== undefined && decoded.includes('\0')) decoded = undefined
    return decoded === undefined ? { name, data: bytes.toString('base64') } : { name, text: decoded }
  })
  if (total > LIMITS.fileTotal) fail(`the --file attachments add up to more than ${LIMITS.fileTotal / 1_000_000} MB`)
  return { text, ...(args.title ? { title: args.title.trim().slice(0, 120) } : {}), ...(files.length ? { files } : {}) }
}

async function wait(id, args) {
  const deadline = Date.now() + Number(args.timeout || 60) * 60_000
  let last = ''
  for (;;) {
    // A deploy, a network blip or a rate limit must not end the wait (the render keeps going on the server): keep polling
    // through 5xx, connection errors and 429 (its Retry-After honored, capped) until the overall deadline.
    const { response, data, transient } = await http(`/api/agent/videos/${id}`, { purpose: 'poll', retry: false })
    if (transient || response.status === 429 || response.status >= 500) {
      if (Date.now() > deadline) fail(transient || `could not reach ${origin}: ${response.status}`, 7)
      if (last !== 'blip') { log(`connection problem (${transient || response.status}), still waiting`); last = 'blip' }
      await sleep(Math.min(Math.max(POLL_MS, response?.status === 429 ? retryAfter(response, 1) : 0), deadline - Date.now()))
      continue
    }
    if (!response.ok) fail(`${response.status} ${data.error || response.statusText}`, exitFor(response.status))
    const { video } = data
    const line = `${video.status}: ${video.stage}${video.progress.percent === null ? '' : ` (${video.progress.percent}%)`}`
    if (line !== last) { log(line); last = line }
    if (video.status === 'succeeded' || video.status === 'failed') return video
    if (Date.now() > deadline) fail(`still ${video.status} after ${args.timeout || 60} minutes; check later with: doomscroll.mjs status ${id}`, 5)
    await sleep(POLL_MS)
  }
}

/** Polls a study pack until it is planned into cards (or failed), riding out outages like `wait`. */
async function waitStudy(id, args) {
  const deadline = Date.now() + Number(args.timeout || 60) * 60_000
  let last = ''
  for (;;) {
    const { response, data, transient } = await http(`/api/agent/study/${id}`, { purpose: 'poll', retry: false })
    if (transient || response.status === 429 || response.status >= 500) {
      if (Date.now() > deadline) fail(transient || `could not reach ${origin}: ${response.status}`, 7)
      await sleep(Math.min(POLL_MS, deadline - Date.now()))
      continue
    }
    if (!response.ok) fail(`${response.status} ${data.error || response.statusText}`, exitFor(response.status))
    if (data.pack.status !== last) { log(data.pack.status); last = data.pack.status }
    if (data.pack.status !== 'planning') return data.pack
    if (Date.now() > deadline) fail(`still planning after ${args.timeout || 60} minutes; the cards will still appear at ${data.pack.links.feedUrl}`, 5)
    await sleep(POLL_MS)
  }
}

/** One stderr line when the PR moved past the commit the video explains (`stale` from `GET /videos/:id`). */
function logStale(video) {
  const stale = video.stale
  if (!stale) return
  const sha = video.pr?.sha ? `${video.pr.sha.slice(0, 7)}, ` : ''
  log(`outdated: made for ${sha}${stale.rewritten ? 'the PR was rewritten since' : `the PR has ${stale.commitsBehind} newer commit${stale.commitsBehind === 1 ? '' : 's'} (+${stale.additions} -${stale.deletions})`}`)
}

async function finish(video, args, extra = {}) {
  if (video.status === 'failed') { process.stdout.write(`${JSON.stringify({ id: idOf(video), status: 'failed', error: video.error })}\n`); process.exit(2) }
  const watchUrl = video.links?.watchUrl || video.video?.watchUrl
  if (watchUrl) log(`watch it on ${host}: ${watchUrl}${video.public ? ' (anyone with the link)' : ''}`)
  logStale(video)
  const shouldOpen = !args.noOpen && !args.auto && (args.open || command === 'pr' || command === 'local' || command === 'video' || command === 'update')
  const opened = shouldOpen && watchUrl ? openInBrowser(watchUrl) : undefined
  const mp4 = await download(video.video.mp4Url, args.out || `doomscroll-${idOf(video)}.mp4`)
  const gif = args.gif ? await download(video.video.gifUrl, args.gif) : undefined
  process.stdout.write(`${JSON.stringify({ id: idOf(video), ...(video.version ? { version: video.version } : {}), status: 'succeeded', mp4, ...(gif ? { gif } : {}), previewUrl: video.video.previewUrl, watchUrl: video.video.watchUrl, publish: video.publish, shareable: video.shareable, shareUrl: video.video.shareUrl, ...(video.video.appUrl ? { appUrl: video.video.appUrl } : {}), ...(video.video.transcript ? { transcript: video.video.transcript } : {}), ...(shouldOpen ? { opened } : {}), ...(video.stale ? { stale: video.stale } : {}), ...extra })}\n`)
}

const args = parseArgs(process.argv.slice(2))
const [command, target] = args._
if (args.help || !command) { process.stdout.write(`${HELP}\n`); process.exit(command || args.help ? 0 : 1) }
const theme = args.theme || 'classic'
if (theme !== 'classic') fail('--theme must be classic')
const LANGUAGES = ['en', 'ar', 'es', 'fr', 'de', 'pt', 'tr', 'hi', 'id', 'ja', 'ko', 'zh']
if (args.language && !LANGUAGES.includes(args.language)) fail(`--language must be one of ${LANGUAGES.join(' ')}`)
if (args.publish && args.noPublish) fail('choose --publish or --no-publish, not both')
if (args.publish && (command === 'local' || command === 'video' || command === 'study')) fail('--publish is only available for pull requests')
if (args.feed && command === 'pr') fail('--feed works with video, local and study, not pr: the video is on the pull request\'s own card')
if (args.baseVersion !== undefined && command !== 'update' && command !== 'item') fail('--base-version goes with update and item update')
if (args.auto && command !== 'pr') fail('--auto is only available for pull requests')
if (args.comment && command !== 'pr') fail('--comment is only available for pull requests')
if (args.shareable && args.private) fail('choose --shareable or --private, not both')
if (args.orShareable && !args.publish) fail('--or-shareable goes with --publish')
/** What every kind of video takes; an option left out is left to DoomScroll.build's default. */
const createOptions = ({ tag, language, style, quiz, retention, feed, stack, shareable, private: hidden }) =>
  ({ ...(tag.length ? { tags: tag } : {}), ...Object.fromEntries(Object.entries({ language, style, quiz, retention, feed, stack }).filter(([, value]) => value !== undefined)), ...(shareable ? { shareable: true } : hidden ? { shareable: false } : {}) })
/** Every DoomScroll video carries this tag once branded, so branding twice is a no-op. */
const BRAND_TAG = 'Made with DoomScroll'
const OUTRO_SECONDS = 1.6
const ASSETS = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets')

/**
 * A small DoomScroll mark at the bottom right, then a TikTok-style outro: the logo pops in on black, the name fades up under it and the jingle plays.
 * `outro: false` keeps only the mark, for a video whose last frame is meant to stay on screen (a question video's answer card).
 */
function watermark(input, output, jingle, jingleStart, threads, outro = true) {
  if (!input || !existsSync(input)) fail('watermark needs a video file')
  if (threads !== undefined && !/^[1-9]\d?$/.test(threads)) fail('--threads must be a whole number from 1 to 99')
  const out = resolve(output || input.replace(/(\.[^./]+)?$/, '-doomscroll.mp4'))
  const ffmpeg = process.env.FFMPEG || 'ffmpeg', ffprobe = process.env.FFPROBE || 'ffprobe'
  const run = (bin, argv) => {
    try { return execFileSync(bin, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 10_000_000 }) }
    catch (error) { fail(error.code === 'ENOENT' ? `${bin} not found; install ffmpeg` : `${bin} failed: ${String(error.stderr || error.message).trim().split('\n').slice(-3).join(' ')}`) }
  }
  const probe = JSON.parse(run(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', input]))
  const video = probe.streams.find(stream => stream.codec_type === 'video')
  if (!video) fail(`${input} has no video stream`)
  if (probe.format.tags?.comment?.toLowerCase() === BRAND_TAG.toLowerCase()) {
    if (resolve(input) !== out) copyFileSync(input, out)
    return out
  }
  // Another sound for the outro (any audio file; only its first outro-length seconds from --jingle-start play, faded out).
  if (jingle && !existsSync(jingle)) fail(`jingle ${jingle} not found`)
  const W = video.width, H = video.height, D = Number(probe.format.duration), O = outro ? OUTRO_SECONDS : 0
  const unit = Math.min(W, H) / 1080, markWidth = Math.round(330 * unit), markY = Math.round(H * 0.42)
  // Pops past full size, then settles: 0 → 1.15 by 0.25 s, back to 1 by 0.4 s.
  const bounce = 'if(lt(t,0.25),t/0.25*1.15,if(lt(t,0.4),1.15-(t-0.25),1))'
  const hasAudio = probe.streams.some(stream => stream.codec_type === 'audio')
  const mark = [
    `[0:v]tpad=stop_duration=${O}:color=black,setsar=1[base]`,
    `[1:v]scale=${Math.round(W * 0.15 / 2) * 2}:-2,format=rgba,colorchannelmixer=aa=0.55[wm]`,
    `[base][wm]overlay=x=W-w-${Math.round(W * 0.1)}:y=H-h-${Math.round(H * 0.035)}:enable='lt(t,${D})'${outro ? '[v1]' : ':shortest=1,format=yuv420p[v]'}`,
  ]
  const outroGraph = [
    `[2:v]format=rgba,scale=w='max(2,trunc(${markWidth}*(${bounce})/2)*2)':h=-2:eval=frame,setpts=PTS-STARTPTS+${D}/TB[mark]`,
    `[v1][mark]overlay=x=(W-w)/2:y=${markY}-h/2:enable='gte(t,${D})':eof_action=pass[v2]`,
    `[3:v]format=rgba,scale=${Math.round(560 * unit / 2) * 2}:-2,fade=in:st=0.35:d=0.3:alpha=1,setpts=PTS-STARTPTS+${D}/TB[name]`,
    `[v2][name]overlay=x=(W-w)/2:y=${markY + Math.round(markWidth * 0.62)}:enable='gte(t,${D})':eof_action=pass,format=yuv420p[v]`,
    // The jingle starts with the outro; the video's own audio (if any) is padded with silence under it.
    `[4:a]atrim=0:${O},afade=t=out:st=${O - 0.3}:d=0.3,aresample=48000,aformat=channel_layouts=stereo,adelay=delays=${Math.round(D * 1000)}:all=1,volume=0.45[jingle]`,
    hasAudio ? `[0:a]aresample=48000,aformat=channel_layouts=stereo,apad=pad_dur=${O}[voice];[voice][jingle]amix=inputs=2:duration=first:normalize=0[mix]` : `[jingle]apad=whole_dur=${D + O}[mix]`,
  ]
  const noOutroAudio = [hasAudio ? '[0:a]aresample=48000,aformat=channel_layouts=stereo[mix]' : `anullsrc=r=48000:cl=stereo,atrim=0:${D}[mix]`]
  const graph = [
    ...mark,
    ...(outro ? outroGraph : noOutroAudio),
    // Loud but not squished (owner 2026-12-04): gentle loudnorm, +3 dB, a look-ahead peak limiter. Safe on an already mastered mix. Same chain as renderer LOUDNORM.
    `[mix]loudnorm=I=-11:TP=-1.5:LRA=11,volume=3dB,alimiter=limit=0.84:attack=5:release=100:level=false,aresample=48000,aformat=channel_layouts=stereo[a]`,
  ].join(';')
  const image = name => ['-loop', '1', '-framerate', '30', '-t', String(O), '-i', join(ASSETS, name)]
  const outroInputs = outro ? [...image('mark.png'), ...image('outro-text.png'), ...(jingle ? ['-ss', String(Number(jingleStart) || 0)] : []), '-i', jingle || join(ASSETS, 'jingle.m4a')] : []
  run(ffmpeg, ['-v', 'error', '-y', '-threads', threads ?? '2', '-i', input, '-loop', '1', '-framerate', '30', '-t', String(D), '-i', join(ASSETS, 'watermark.png'), ...outroInputs,
    '-filter_complex', graph, '-map', '[v]', '-map', '[a]', '-c:a', 'aac', '-b:a', '160k',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', ...(threads ? ['-threads', threads] : []), '-movflags', '+faststart', '-metadata', `comment=${BRAND_TAG}`, out])
  return out
}

/** The tmux pane this agent runs in, so a comment on its local video can reach this session; nothing outside tmux. */
function sessionSource() {
  const pane = process.env.TMUX_PANE
  if (!process.env.TMUX || !/^%\d+$/.test(pane ?? '')) return {}
  try {
    const [tmuxSession, currentPane, cwd] = execFileSync('tmux', ['display-message', '-p', '-t', pane, '#S\t#{pane_id}\t#{pane_current_path}'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim().split('\t')
    return tmuxSession && currentPane === pane && cwd ? { source: { tmuxSession, tmuxPane: pane, cwd } } : {}
  } catch { return {} }
}

/** `--screen <image>=<caption>` files as data URLs; one over 1.5 MB is shrunk to a 1080 px wide JPEG with ffmpeg when it is installed. */
function readScreens(values) {
  if (values.length > 4) fail('at most 4 --screen images')
  return values.map(value => {
    const at = value.indexOf('='), path = at < 0 ? value : value.slice(0, at), caption = (at < 0 ? '' : value.slice(at + 1)).trim()
    if (!caption) fail(`--screen ${path} needs a caption: --screen ${path}="After: the new button"`)
    if (!existsSync(path)) fail(`--screen ${path} not found`)
    let bytes = readFileSync(path), type = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp' }[path.split('.').pop().toLowerCase()]
    if (!type) fail(`--screen ${path} must be a PNG, JPEG or WebP`)
    if (bytes.length > 1_500_000) {
      try { bytes = execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-i', path, '-vf', "scale='min(1080,iw)':-2", '-frames:v', '1', '-q:v', '4', '-f', 'image2pipe', '-c:v', 'mjpeg', '-'], { maxBuffer: 50_000_000 }); type = 'jpeg' }
      catch { fail(`--screen ${path} is over 1.5 MB; shrink it (ffmpeg was not available to do it)`) }
      if (bytes.length > 1_500_000) fail(`--screen ${path} is still over 1.5 MB after shrinking`)
    }
    return { caption: caption.length > 120 ? `${caption.slice(0, 119).replace(/\s+\S*$/, '')}…` : caption, image: `data:image/${type};base64,${bytes.toString('base64')}` }
  })
}

const COMMENT_MARKER = '<!-- doomscroll-agent-video -->'
/**
 * `--comment`: one PR comment from the user's own gh, like the bot's. Its GIF URL serves a "cooking" animation while the video
 * renders and the video's preview once it is ready, so it is posted at once. A re-run edits the user's earlier one (its marker).
 */
function commentOnPr({ owner, repo, number }, video) {
  if (video.publish) return { comment: 'skipped', commentReason: 'DoomScroll.build posts this video on the PR itself' }
  const { watchUrl, previewUrl, shareUrl } = video.links ?? {}
  if (!previewUrl) return { comment: 'skipped', commentReason: 'no preview link' }
  const shared = shareUrl ? ` · [Play the MP4](${shareUrl})` : ''
  const body = `${COMMENT_MARKER}\n### 🎬 DoomScroll.build video of this PR\n\n[![DoomScroll.build video: it plays here when it is ready](${previewUrl})](${watchUrl})\n\n**[▶ Watch on ${host}](${watchUrl})**${shared}, a short narrated walkthrough of this pull request.\n\n<sub>🎬 10x your reviews! Watch your PRs as videos on [${host}](${origin}/)</sub>\n`
  const gh = (ghArgs, input) => execFileSync('gh', ghArgs, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
  try {
    // Draft PRs get no DoomScroll.build video posts; the video stays on DoomScroll.build until the PR is ready for review.
    if (gh(['api', `repos/${owner}/${repo}/pulls/${number}`, '--jq', '.draft']) === 'true') {
      log('the PR is a draft, so no comment was posted; the video stays on DoomScroll.build')
      return { comment: 'skipped', commentReason: 'the PR is a draft' }
    }
    const me = gh(['api', 'user', '--jq', '.login'])
    const mine = gh(['api', '--paginate', `repos/${owner}/${repo}/issues/${number}/comments`, '--jq', `.[] | select(.user.login == "${me}" and (.body | contains("${COMMENT_MARKER}"))) | .id`]).split('\n').filter(Boolean)
    if (mine.length) return { comment: gh(['api', '-X', 'PATCH', `repos/${owner}/${repo}/issues/comments/${mine.at(-1)}`, '--input', '-', '--jq', '.html_url'], JSON.stringify({ body })), commentEdited: true }
    return { comment: gh(['pr', 'comment', `https://github.com/${owner}/${repo}/pull/${number}`, '--body-file', '-'], body).split('\n').at(-1) }
  } catch (error) {
    const reason = error.code === 'ENOENT' ? 'gh not found' : String(error.stderr || error.message).trim().split('\n').at(-1)
    log(`could not comment on the PR: ${reason}`)
    return { comment: 'failed', commentReason: reason }
  }
}

const ATTACHMENT = /^https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}$/
/**
 * `video-comment --attachment`: GitHub plays inline only videos uploaded to GitHub itself, and it has no API for that upload,
 * so the agent uploads the MP4 through the PR's comment box in a signed-in browser and hands the URL here. The user's own
 * `--comment` then shows that player instead of the GIF (the DoomScroll links stay). Without one the GIF simply stays.
 */
function videoInComment({ owner, repo, number }, attachment) {
  if (!ATTACHMENT.test(attachment || '')) fail('--attachment must be the https://github.com/user-attachments/assets/<id> URL GitHub gave the uploaded MP4')
  const gh = (ghArgs, input) => execFileSync('gh', ghArgs, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
  try {
    const me = gh(['api', 'user', '--jq', '.login'])
    const mine = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${owner}/${repo}/issues/${number}/comments`])).flat()
      .filter(comment => comment.user?.login === me && comment.body?.includes(COMMENT_MARKER)).at(-1)
    if (!mine) fail('no DoomScroll.build comment of yours on this PR yet; run `pr … --comment` first')
    const player = /^(?:\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)|https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36})$/m
    if (!player.test(mine.body)) fail('your DoomScroll.build comment has no preview to replace')
    const url = gh(['api', '-X', 'PATCH', `repos/${owner}/${repo}/issues/comments/${mine.id}`, '--input', '-', '--jq', '.html_url'], JSON.stringify({ body: mine.body.replace(player, attachment) }))
    return { comment: url, video: 'uploaded' }
  } catch (error) {
    if (error.status === undefined && !error.stderr) throw error
    fail(`could not edit the comment: ${String(error.stderr || error.message).trim().split('\n').at(-1)}`)
  }
}

function readNotes(path) {
  if (!path) return undefined
  try { return JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8')) } catch (error) { fail(`--notes must be a JSON file: ${error.message}`) }
}


/** `--base-version <n>`: the version the caller looked at, so two agents never overwrite each other unseen. */
function baseVersion({ baseVersion: value }) {
  if (!/^[1-9]\d*$/.test(value ?? '')) fail('give --base-version <n>: the version you are changing ("currentVersion" from doomscroll.mjs get <id>)')
  return Number(value)
}

async function itemCommand(action, args) {
  const id = args._[2]
  if (action === 'feedback') {
    const query = new URLSearchParams({ since: args.since || '0' })
    if (args.project) query.set('project', args.project)
    if (args.latest !== undefined) query.set('latest', args.latest)
    return call(`/api/agent/responses?${query}`)
  }
  if (action === 'events') {
    const query = new URLSearchParams({ since: args.since || '0', ...(args.limit === undefined ? {} : { limit: args.limit }) })
    const { response, data } = await request(`/api/agent/events?${query}`)
    // 410: events after `since` were swept. Never an empty list: the caller must re-read state before continuing.
    if (response.status === 410 && data.resync) { process.stdout.write(`${JSON.stringify({ error: 'resync', status: 410, since: Number(args.since || 0), message: data.error })}\n`); process.exit(6) }
    if (!response.ok) fail(`${response.status} ${data.error || response.statusText}`, exitFor(response.status))
    return data
  }
  if (!id) fail(`item ${action} needs ${action === 'post' || action === 'create' ? 'a manifest file' : action === 'project' ? 'a project slug' : 'an item id'}`)
  if (action === 'project') {
    if (!args._[3] && args.group === undefined) fail('item project needs <slug> <scheme.json> and/or --group <name>')
    let scheme = {}
    if (args._[3]) try { scheme = JSON.parse(readFileSync(args._[3], 'utf8')) } catch (error) { fail(`the scheme must be a JSON file: ${error.message}`) }
    if (args.group !== undefined) scheme = { ...scheme, group: args.group.trim() || null }
    return call(`/api/agent/projects/${encodeURIComponent(id)}`, scheme, 'PUT')
  }
  if (action === 'follow') {
    const context = sessionSource()
    if (!context.source) fail('item follow requires an exact current tmux session')
    return call(`/api/agent/items/${encodeURIComponent(id)}/follow`, context)
  }
  if (action === 'get') {
    const found = await call(`/api/agent/items/${encodeURIComponent(id)}`)
    if (found.item?.links?.watchUrl) log(`open it on ${new URL(found.item.links.watchUrl).host}: ${found.item.links.watchUrl}`)
    return found
  }
  if (action === 'reply') {
    const text = args._.slice(3).join(' ')
    if (!text) fail('item reply needs text')
    // --revision is the revision the caller reviewed, sent as given, so the server's 409 catches a newer upload in between;
    // without it the comment goes on whatever the item's current revision is now.
    const revision = args.revision ?? (await call(`/api/agent/items/${encodeURIComponent(id)}`)).item.revision
    return call(`/api/agent/items/${encodeURIComponent(id)}/responses`, { kind: 'comment', revision, text, ...sessionSource() })
  }
  if (action === 'tags') return call(`/api/agent/items/${encodeURIComponent(id)}/tags`, { tags: (args._[3] || '').split(',').filter(Boolean) }, 'PUT')
  if (!['post', 'create', 'update'].includes(action)) fail('item takes post, create, update, follow, get, feedback, reply, tags, project or events')
  if (action === 'update' && !args._[3]) fail('usage: doomscroll.mjs item update <id> --base-version <n> <manifest.json>')
  const base = action === 'update' ? baseVersion(args) : undefined
  const file = resolve(action === 'update' ? args._[3] : id), root = dirname(file), input = JSON.parse(readFileSync(file, 'utf8'))
  const seen = new Set()
  for (const [path, sha] of [...Object.entries(input.manifest || {}), ...Object.entries(input.panelBlobs || {})]) {
    if (!/^[a-f0-9]{64}$/.test(sha)) fail(`invalid SHA-256 for ${path}`)
    if (seen.has(sha)) continue
    seen.add(sha)
    const endpoint = `/api/agent/blobs/${sha}`
    const local = resolve(root, path), rel = relative(root, local)
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`)) fail(`file outside manifest directory: ${path}`)
    const fd = openSync(local, 'r')
    try {
      const size = fstatSync(fd).size, hash = createHash('sha256'), buffer = Buffer.alloc(Math.min(size, PART_BYTES))
      if (!size) fail(`${path} is empty; the server stores no empty files`)
      for (let position = 0; position < size;) { const n = readSync(fd, buffer, 0, Math.min(buffer.length, size - position), position); if (!n) fail(`short read: ${path}`); hash.update(buffer.subarray(0, n)); position += n }
      if (hash.digest('hex') !== sha) fail(`file does not match manifest SHA-256: ${path}`)
      await uploadBlob(endpoint, path, size, offset => { const n = readSync(fd, buffer, 0, Math.min(buffer.length, size - offset), offset); if (!n) fail(`short read: ${path}`); return buffer.subarray(0, n) })
    } finally { closeSync(fd) }
  }
  let stored
  if (action === 'update') {
    // The item keeps its key; a manifest written for `item post` carries one, plus the fields an update may change.
    const { item: { title, description, tags } = {}, kind, manifest, entry, panelBlobs, revision: _revision, postedAt: _postedAt, ...rest } = input
    stored = await call(`/api/agent/items/${encodeURIComponent(id)}/versions`, { ...Object.fromEntries(Object.entries({ title, description, tags }).filter(([, value]) => value !== undefined)), ...rest, ...(manifest ? { upload: { kind, manifest, entry, ...(panelBlobs ? { panelBlobs } : {}) } } : {}), base_version: base, ...sessionSource() })
  } else if (action === 'create' && input.manifest) {
    const { kind, manifest, entry, panelBlobs, revision: _revision, ...rest } = input
    stored = await call('/api/agent/items?create=1', { ...rest, upload: { kind, manifest, entry, ...(panelBlobs ? { panelBlobs } : {}) }, ...sessionSource() })
  } else stored = await call(`/api/agent/items${action === 'create' ? '?create=1' : ''}`, { ...input, ...sessionSource() })
  if (stored.links?.watchUrl) log(`open it on ${new URL(stored.links.watchUrl).host}: ${stored.links.watchUrl}`)
  return stored
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const PUSH_FIELDS = ['app', 'id', 'title', 'summary', 'url', 'from', 'at', 'tags', 'request']
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/
/** One `push` line as the stored-item text card it becomes; throws a message naming what is wrong. */
function pushCard(line) {
  const value = JSON.parse(line)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('must be a JSON object')
  const unknown = Object.keys(value).find(field => !PUSH_FIELDS.includes(field))
  if (unknown) throw new Error(`unknown field "${unknown}" (allowed: ${PUSH_FIELDS.join(', ')})`)
  const text = (field, max, required = false) => {
    if (value[field] === undefined && !required) return undefined
    if (typeof value[field] !== 'string' || !value[field].trim() || value[field].length > max) throw new Error(`${field} must be a non-empty string of at most ${max} characters`)
    return value[field].trim()
  }
  const app = text('app', 100, true), id = text('id', 500, true), title = text('title', 500, true), summary = text('summary', 200_000, true), from = text('from', 200)
  if (!SLUG.test(app)) throw new Error('app must be a lowercase slug such as gmail or google-drive')
  if ([...id].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) throw new Error('id must not contain control characters')
  let link
  if (value.url !== undefined) {
    try { link = new URL(text('url', 4000)) } catch { /* refused below */ }
    if (!link || !['https:', 'http:'].includes(link.protocol) || link.username || link.password) throw new Error('url must be an http(s) link without credentials')
  }
  if (value.at !== undefined && (typeof value.at !== 'string' || !ISO_TIME.test(value.at) || !Number.isFinite(Date.parse(value.at)))) throw new Error('at must be an ISO time with a zone, e.g. 2026-11-05T09:30:00Z')
  if (value.tags !== undefined && (!Array.isArray(value.tags) || value.tags.length > 50 || !value.tags.every(tag => typeof tag === 'string' && tag.length <= 100 && SLUG.test(tag)))) throw new Error('tags must be at most 50 lowercase slugs')
  if (value.request !== undefined && typeof value.request !== 'boolean') throw new Error('request must be true or false')
  const name = app.split('-').map(word => word[0].toUpperCase() + word.slice(1)).join(' ')
  const card = [from && `**From:** ${from}`, summary, link && `[Open in ${name}](<${link.href}>)`].filter(Boolean).join('\n\n')
  if (Buffer.byteLength(card, 'utf8') > 256 * 1024) throw new Error('the card is over 256 KiB')
  return { item: { key: `ext:${app}/${id}`, title, ...(value.tags ? { tags: value.tags } : {}) }, text: card, request: value.request ?? true, ...(value.at ? { postedAt: value.at } : {}) }
}

/** `push`: every line is checked first, then each card is stored once through the item API (same key = same card). */
async function push(file) {
  let input
  try { input = readFileSync(file === undefined || file === '-' ? 0 : file, 'utf8') } catch (error) { fail(`cannot read ${file ?? 'stdin'}: ${error.message}`) }
  const cards = [], keys = new Set()
  input.split('\n').forEach((line, index) => {
    if (!line.trim()) return
    let card
    try { card = pushCard(line) } catch (error) { fail(`line ${index + 1}: ${error.message}`) }
    if (keys.has(card.item.key)) fail(`line ${index + 1}: ${card.item.key} appears twice`)
    keys.add(card.item.key)
    cards.push(card)
  })
  if (!cards.length) fail('nothing to push: give one JSON object per line, in a file or on stdin')
  const context = sessionSource()
  for (const card of cards) {
    const stored = await call('/api/agent/items', { ...card, ...context })
    process.stdout.write(`${JSON.stringify({ key: stored.itemKey, id: stored.itemId, revision: stored.revision, status: stored.duplicate ? 'unchanged' : 'stored', state: stored.state, watchUrl: stored.links.watchUrl })}\n`)
  }
}

/**
 * What the server has of this blob: `complete`, or the verified offset the next part must start at (0 when unknown).
 * The three upload headers must all be present and consistent with this file (a missing Upload-Offset is not 0): anything
 * else is refused before a single byte is sent.
 */
async function serverOffset(endpoint, size) {
  const { response, transient } = await http(endpoint, { method: 'HEAD', purpose: 'read' })
  if (transient) fail(transient, 7)
  if (response.status === 404) return 0
  if (response.status !== 200 && response.status !== 204) fail(`blob check failed: ${response.status}`, exitFor(response.status))
  const complete = response.headers.get('Upload-Complete'), offset = response.headers.get('Upload-Offset'), length = response.headers.get('Upload-Length')
  const valid = (complete === 'true' || complete === 'false') && /^\d+$/.test(offset ?? '') && length === String(size) && Number(offset) <= size && (complete === 'false' || Number(offset) === size)
  if (!valid) fail('the server answered the blob check with an invalid upload state')
  return complete === 'true' ? 'complete' : Number(offset)
}

/**
 * Resumable upload driven by the server's verified offset. Every part is PUT once; an ambiguous answer (deadline, network,
 * 5xx) or an offset conflict (409) re-HEADs and continues from what the server has, so committed bytes are never re-sent
 * and nothing is assumed done. `recoveries` consecutive rounds without progress give up (exit 7). Once every byte is
 * committed (offset = size, not complete) the server is hashing them: that is polled with growing pauses, never re-PUT,
 * up to the upload deadline, then exit 7.
 */
async function uploadBlob(endpoint, path, size, part) {
  let offset = await serverOffset(endpoint, size), stalls = 0, polls = 0, verifyBy = 0
  while (offset !== 'complete') {
    if (offset === size) {
      verifyBy ||= Date.now() + DEADLINES.upload
      if (Date.now() >= verifyBy) fail(`upload of ${path}: the server was still verifying the bytes ${DEADLINES.upload} ms after they were all committed`, 7)
      await sleep(Math.min(RETRY.backoff * 2 ** polls++, DEADLINES.read, verifyBy - Date.now()))
      offset = await serverOffset(endpoint, size)
      continue
    }
    verifyBy = 0; polls = 0
    const bytes = part(offset)
    const { response, data, transient } = await http(endpoint, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${offset}-${offset + bytes.length - 1}/${size}` }, body: bytes, purpose: 'upload' })
    if (response?.ok) {
      if (data.complete) return
      if (!Number.isInteger(data.offset) || data.offset <= offset || data.offset > size) fail('server returned an invalid upload offset')
      offset = data.offset; stalls = 0
      continue
    }
    if (response && response.status !== 409 && response.status < 500) fail(`${response.status} ${data.error || 'upload failed'}`, exitFor(response.status))
    const reason = transient || `${response.status} ${data.error || response.statusText}`
    const verified = await serverOffset(endpoint, size)
    if (verified !== 'complete' && verified <= offset && ++stalls >= RETRY.recoveries) fail(`upload of ${path} made no progress after ${RETRY.recoveries} recoveries (${reason})`, 7)
    if (verified === 'complete' || verified > offset) stalls = 0
    offset = verified
  }
}

/**
 * Claude Code's AskUserQuestion on DoomScroll.build (opt-in: `ask on`). The PermissionRequest hook (`ask --hook`) posts one card per
 * question with the question's options as its answer choices. Claude Code runs that event beside its open terminal menu, so nothing
 * waits: the first answer wins, there or on DoomScroll.build (never PreToolUse, which held the menu back for up to 30 minutes). Anything off (not opted in, not signed in, unreachable) or no answer
 * in time prints nothing, closes the cards as "Moved to the terminal", and Claude asks in the terminal as usual. The hook reads
 * only its own cards, so only answers it actually waits on count as delivered, and it records what it returned to Claude.
 * The PostToolUse hook (`ask --settle`) then closes each card with what Claude really got; PostToolUseFailure (a declined or
 * interrupted ask) closes them as "Cancelled". Only the question, its header, option labels, descriptions and previews, the folder's
 * name and, for the question video, Claude's last message before asking (read from the transcript, bounded) are sent.
 * Question videos (on with `ask on` unless `--video off`): each card also asks for a narrated video of the question, fire-and-forget,
 * so an answer never waits for it; the video lands on the same card when it is ready (one credit each; none = the card alone).
 * With videos on Claude waits up to 30 minutes (a video takes 10–17), so hooks.json's timeout is `hookMs` / 1000.
 */
const ASK = { project: 'claude-ask', wait: 570, videoWait: 1800, maxWait: 1800, pollMs: 2000, probeMs: 3000, max: 4, hookMs: 1_830_000, reserveMs: 10_000, settleMs: 9_000, context: 4000, tail: 2 * 1024 * 1024 }
const ASK_NOTE = { moved: 'Moved to the terminal', got: '✓ Claude got it', terminal: 'Answered in terminal', ended: 'Session ended', cancelled: 'Cancelled' }
const REDO_TEXT = 'Redo requested: please make a new version that addresses my comments.'
const scope = createHash('sha256').update(`${origin}\0${key || ''}`).digest('hex')
const ASK_STATE = join(CONFIG, 'ask', scope)
const readSettings = () => { try { return JSON.parse(readFileSync(SETTINGS, 'utf8')) } catch { return {} } }
const askWait = (seconds, fallback = ASK.wait) => Math.min(Math.max(Math.floor(Number(seconds)) || fallback, 1), ASK.maxWait)
function askSettings() {
  const ask = readSettings().ask ?? {}, video = ask.video !== false
  return { on: ask.on === true, video, wait: askWait(process.env.DOOMSCROLL_ASK_WAIT || ask.wait, video ? ASK.videoWait : ASK.wait) }
}
/** One quiet API call for the hooks: the data, or undefined on any failure (a hook must never fail Claude's tool call). A deadline means one attempt; none left means no call. */
async function quiet(path, body, deadline, extra = {}) {
  if (deadline !== undefined && deadline <= 0) return undefined
  try {
    const answer = await http(`/api/agent${path}`, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined, purpose: body ? 'write' : 'read', ...(deadline ? { deadline, retry: false } : {}) })
    return !answer.transient && answer.response.ok ? answer.data : undefined
  } catch { return undefined }
}
/** Deadlines for one hook run: each call gets its purpose's deadline, never past `until`. */
const budget = until => (purpose, by = until) => Math.min(DEADLINES[purpose], by - Date.now())
const stdinJson = () => { try { return JSON.parse(readFileSync(0, 'utf8')) } catch { return undefined } }
const folderTag = cwd => basename(String(cwd ?? '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100)
const askPrefix = input => `ext:${ASK.project}/${input.session_id || 'session'}-`
const askKey = (input, i) => `${askPrefix(input)}${input.ask}-${i}`
// PermissionRequest carries no tool_use_id, so the questions themselves tie an ask to its PostToolUse.
const askStateFile = input => join(ASK_STATE, `${createHash('sha256').update(`${input.session_id || ''}\0${JSON.stringify(input.tool_input?.questions)}`).digest('hex')}.json`)
const askDone = (card, text, deadline) => quiet(`/items/${card.id}/responses`, { kind: 'done', revision: card.revision, ...(text ? { text } : {}) }, deadline)
function askCard(input, q, i) {
  const options = q.options ?? []
  return {
    item: { key: askKey(input, i), title: String(q.header || q.question).slice(0, 200), tags: ['ask', folderTag(input.cwd)].filter(Boolean) },
    text: `${q.question}\n\n${options.map(o => `- **${o.label}**${o.description ? ` — ${o.description}` : ''}`).join('\n')}`,
    request: true,
    choices: { multi: !!q.multiSelect, options: options.map((o, n) => ({ id: `o${n + 1}`, label: String(o.label).slice(0, 80), tone: 'accept' })) },
  }
}
/**
 * Claude's own words just before this question, for its video: the assistant text of the current turn up to this tool call (read
 * from the end of the transcript), never tool input or output and never an earlier turn; the newest ASK.context characters.
 */
function askContext(input) {
  const path = input?.transcript_path
  if (typeof path !== 'string' || !path) return ''
  let lines
  try {
    const fd = openSync(path, 'r')
    try {
      const size = fstatSync(fd).size, from = Math.max(0, size - ASK.tail), bytes = Buffer.alloc(size - from)
      readSync(fd, bytes, 0, bytes.length, from)
      lines = bytes.toString('utf8').split('\n')
    } finally { closeSync(fd) }
  } catch { return '' }
  const entries = lines.flatMap(line => { try { return [JSON.parse(line)] } catch { return [] } })
  const blocks = entry => Array.isArray(entry?.message?.content) ? entry.message.content : []
  const asking = entries.findLastIndex(entry => entry?.type === 'assistant' && blocks(entry).some(block => block?.type === 'tool_use' && block.id === input.tool_use_id))
  const parts = []
  for (let i = asking < 0 ? entries.length - 1 : asking, total = 0; i >= 0 && total < ASK.context; i--) {
    const entry = entries[i]
    if (entry?.isSidechain) continue
    // A tool's result is skipped (never sent); any other user entry is the prompt that started this turn.
    if (entry?.type === 'user') { if (blocks(entry).length && blocks(entry).every(block => block?.type === 'tool_result')) continue; break }
    if (entry?.type !== 'assistant') continue
    const texts = blocks(entry).filter(block => block?.type === 'text' && typeof block.text === 'string' && block.text.trim()).map(block => block.text.trim())
    parts.unshift(...texts)
    total += texts.reduce((sum, text) => sum + text.length, 0)
  }
  const text = parts.join('\n\n')
  return text.length > ASK.context ? text.slice(-ASK.context) : text
}
/** Asks for a card's narrated video; the hook never waits on its answer, and any refusal (no credit, no video server) is silence. */
function askVideo(input, q, i, count, card, context, deadline) {
  return quiet('/videos', {
    question: {
      item: card.id, header: String(q.header ?? '').slice(0, 200), question: String(q.question ?? '').slice(0, 2000), multiSelect: !!q.multiSelect,
      options: (q.options ?? []).slice(0, 10).map(o => ({ label: String(o.label).slice(0, 200), description: String(o.description ?? '').slice(0, 1000), ...(o.preview ? { preview: String(o.preview).slice(0, 4000) } : {}) })),
      context, project: basename(String(input.cwd ?? '')).slice(0, 100), index: i + 1, of: count,
    },
  }, deadline)
}
/** The user's newest answer among a card's responses: a label, labels joined with ", ", free text, or null once cleared. */
function answerOf(responses, q) {
  const label = id => q.options?.[Number(String(id).slice(1)) - 1]?.label ?? id
  const mine = responses.filter(r => ['approve', 'verdict', 'comment', 'clear'].includes(r.kind) && !(r.kind === 'comment' && Object.values(ASK_NOTE).some(note => r.text?.startsWith(note))))
  const last = mine.sort((a, b) => a.id - b.id).at(-1)
  if (!last) return undefined
  if (last.kind === 'clear') return null
  if (last.kind === 'comment') return last.text === REDO_TEXT ? 'Please rethink this question.' : last.text
  if (last.options?.length) return last.options.map(label).join(', ')
  return last.option ? label(last.option) : undefined
}
/**
 * Closes questions no hook waits on any more: this session's earlier asks (a session blocks on one question at a time, so they
 * were interrupted) and other sessions' asks older than any hook can wait. Moved cards are already closed. Also drops leftover state files.
 */
async function askSweep(input, within) {
  const listed = await quiet(`/items?project=${ASK.project}`, undefined, within('read'))
  const session = askPrefix(input), current = `${session}${input.ask}-`, cutoff = Date.now() - (ASK.maxWait + 60) * 1000
  for (const item of listed?.items ?? []) {
    if (item.done || item.attention !== 'you' || item.key.startsWith(current)) continue
    const ours = item.key.startsWith(session)
    if (ours || Date.parse(item.postedAt) < cutoff) await askDone(item, ours ? ASK_NOTE.cancelled : ASK_NOTE.ended, within('write'))
  }
  try { for (const name of readdirSync(ASK_STATE)) if (statSync(join(ASK_STATE, name)).mtimeMs < cutoff) rmSync(join(ASK_STATE, name), { force: true }) } catch { /* no state yet */ }
}
async function askHook() {
  const start = Date.now(), { on, wait, video } = askSettings()
  if (!on || !key) return
  const input = stdinJson(), questions = input?.tool_input?.questions
  if (!Array.isArray(questions) || !questions.length || questions.length > ASK.max) return
  input.ask = input.tool_use_id || randomUUID()
  const stop = start + Math.min(wait * 1000, ASK.hookMs - ASK.reserveMs), end = start + ASK.hookMs - 1000, within = budget(stop)
  if (!await quiet('/me', undefined, Math.min(ASK.probeMs, within('read')))) return
  const cards = [], file = askStateFile(input)
  const save = extra => {
    mkdirSync(ASK_STATE, { recursive: true, mode: 0o700 })
    writeFileSync(file, JSON.stringify({ ask: input.ask, cards: cards.map(({ id, revision, q }) => ({ id, revision, question: q.question, options: (q.options ?? []).map(o => ({ label: o.label })) })), ...extra }))
  }
  // `ask --settle` removes the state once Claude has its answer: gone means the terminal answered first.
  const open = () => { try { return JSON.parse(readFileSync(file, 'utf8')).ask === input.ask } catch { return false } }
  save({})
  await askSweep(input, within)
  for (const [i, q] of questions.entries()) {
    const posted = await quiet('/items', askCard(input, q, i), within('write'))
    if (!posted) break
    cards.push({ id: posted.itemId, revision: posted.revision, q })
  }
  if (!cards.length) { rmSync(file, { force: true }); return }
  // Answered while the cards were being posted: settle did not know them yet.
  if (!open()) { for (const card of cards) await askDone(card, ASK_NOTE.terminal, within('write', end)); return }
  // Started, never awaited before the answer: the video request runs beside the poll and is only settled before the hook exits.
  const context = video && cards.length === questions.length ? askContext(input) : ''
  const videos = video && cards.length === questions.length ? Promise.allSettled(cards.map((card, i) => askVideo(input, card.q, i, cards.length, card, context, within('write')))) : Promise.resolve()
  save({})
  let settled = false
  const close = async text => { settled = true; for (const card of cards) await askDone(card, text, within('write', end)) }
  const interrupted = () => { if (settled || !open()) process.exit(0); void close(ASK_NOTE.cancelled).finally(() => process.exit(0)) }
  process.once('SIGTERM', interrupted); process.once('SIGINT', interrupted)
  const answers = new Map()
  const take = (card, responses) => { const answer = answerOf(responses.filter(r => r.itemId === card.id && r.revision === card.revision), card.q); if (answer === null) answers.delete(card); else if (answer !== undefined) answers.set(card, answer) }
  const ids = cards.map(card => card.id).join(',')
  while (cards.length === questions.length) {
    const read = await quiet(`/responses?items=${ids}`, undefined, within('read'))
    if (!open()) { await videos; return }
    if (read) for (const card of cards) take(card, read.responses)
    if (answers.size === cards.length || stop - Date.now() < ASK.pollMs) break
    await sleep(ASK.pollMs)
  }
  if (cards.length === questions.length && answers.size === cards.length) {
    settled = true
    save({ returned: Object.fromEntries(cards.map(card => [card.id, answers.get(card)])) })
    const output = { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: { ...input.tool_input, answers: Object.fromEntries(cards.map(card => [card.q.question, answers.get(card)])) } } }
    process.stdout.write(`${JSON.stringify({ hookSpecificOutput: output })}\n`)
    await videos
    return
  }
  await close(ASK_NOTE.moved)
  await videos
}
/** Closes each card with what Claude really got: the phone answer the hook returned, the terminal answer, or Cancelled. */
async function askSettle() {
  const input = stdinJson()
  if (!input || !key) return
  const file = askStateFile(input), within = budget(Date.now() + ASK.settleMs)
  let state
  try { state = JSON.parse(readFileSync(file, 'utf8')) } catch { return }
  const failed = input.hook_event_name === 'PostToolUseFailure', returned = state.returned ?? {}
  const given = input.tool_input?.answers ?? input.tool_response?.answers ?? {}
  for (const card of state.cards ?? []) {
    if (failed) { await askDone(card, ASK_NOTE.cancelled, within('write')); continue }
    const mine = given[card.question], sent = mine && mine !== returned[card.id] ? undefined : returned[card.id]
    const read = sent === undefined ? undefined : await quiet(`/items/${card.id}`, undefined, within('read'))
    if (read && answerOf(read.item.responses.filter(r => r.revision === card.revision), card) === sent) {
      await quiet(`/items/${card.id}/responses`, { kind: 'comment', revision: card.revision, text: ASK_NOTE.got }, within('write'))
      if (!read.item.done) await askDone(card, undefined, within('write'))
      continue
    }
    const text = sent !== undefined ? `${ASK_NOTE.got}: ${sent}` : given[card.question] ? `${ASK_NOTE.terminal}: ${given[card.question]}` : ASK_NOTE.terminal
    await askDone(card, text.slice(0, 2000), within('write'))
  }
  rmSync(file, { force: true })
}

if (command === 'report') {
  try {
    if (args.hook) { if (key) await reportHook({ input: stdinJson(), config: CONFIG, scope, quiet, settings: readSettings() }) }
    else {
      const settings = readSettings()
      const next = reportingSettings(settings, scope, target)
      if (next) {
        mkdirSync(CONFIG, { recursive: true, mode: 0o700 })
        writeFileSync(SETTINGS, JSON.stringify(next, null, 2), { mode: 0o600 })
        // hooks.json tests this file in the shell, so a user who turned reporting off never starts Node on every tool call.
        if (target === 'off' && !Object.values(next.reporting ?? {}).some(scoped => scoped?.on !== false)) writeFileSync(REPORTING_OFF, '', { mode: 0o600 })
        else rmSync(REPORTING_OFF, { force: true })
      }
      process.stdout.write(`${JSON.stringify({ reporting: (next || settings).reporting?.[scope]?.on !== false })}\n`)
    }
  } catch (error) { if (!args.hook) fail(error.message) }
}
else if (command === 'item') process.stdout.write(`${JSON.stringify(await itemCommand(target, args))}\n`)
else if (command === 'push') await push(target)
else if (command === 'login') await login()
else if (command === 'logout') { try { const all = JSON.parse(readFileSync(CREDENTIALS, 'utf8')); delete all[origin]; Object.keys(all).length ? writeFileSync(CREDENTIALS, JSON.stringify(all, null, 2), { mode: 0o600 }) : rmSync(CREDENTIALS) } catch { /* nothing saved */ } process.stdout.write(`${JSON.stringify({ signedOut: true })}\n`) }
else if (command === 'speak') await speak(target, args)
else if (command === 'transcribe') await transcribe(target, args)
else if (command === 'watermark') process.stdout.write(`${JSON.stringify({ watermarked: watermark(target, args.out, args.jingle ?? process.env.DOOMSCROLL_JINGLE, args.jingleStart ?? process.env.DOOMSCROLL_JINGLE_START, args.threads ?? (process.env.FFMPEG_THREADS || undefined), !args.noOutro) })}\n`)
else if (command === 'auto') {
  let settings = {}
  try { settings = JSON.parse(readFileSync(SETTINGS, 'utf8')) } catch { /* defaults */ }
  if (target === 'on' || target === 'off') {
    settings.auto = target === 'on'
    mkdirSync(CONFIG, { recursive: true, mode: 0o700 })
    writeFileSync(SETTINGS, JSON.stringify(settings, null, 2))
  } else if (target && target !== 'status') fail('auto takes on, off or status')
  process.stdout.write(`${JSON.stringify({ auto: settings.auto !== false && process.env.DOOMSCROLL_AUTO !== '0' })}\n`)
}
else if (command === 'ask') {
  if (args.hook) await askHook()
  else if (args.settle) await askSettle()
  else {
    const settings = readSettings()
    if (target === 'on' || target === 'off') {
      if (args.video !== undefined && args.video !== 'on' && args.video !== 'off') fail('--video takes on or off')
      settings.ask = { ...(settings.ask ?? {}), on: target === 'on', ...(args.wait !== undefined ? { wait: askWait(args.wait) } : {}), ...(args.video !== undefined ? { video: args.video === 'on' } : {}) }
      mkdirSync(CONFIG, { recursive: true, mode: 0o700 })
      writeFileSync(SETTINGS, JSON.stringify(settings, null, 2))
    } else if (target && target !== 'status') fail('ask takes on, off or status')
    process.stdout.write(`${JSON.stringify({ ask: askSettings() })}
`)
  }
}
else if (command === 'stack' && target === 'backfill') {
  // Retroactive grouping: each past Claude Code session on this machine and the cards it made, read from local transcripts.
  // Only the session digest, its first prompt (80 characters), folder name, branch, host name, times and card locators are sent.
  const roots = transcriptRoots(homedir(), process.env, args.root)
  if (!roots.length) fail('no Claude Code transcripts found; pass --root <dir> (a folder of project transcript folders)')
  const host = hostname().trim().slice(0, 200), sessions = (await scanTranscripts(roots, { host: new URL(origin).host })).map(session => ({ ...session, ...(host ? { host } : {}) }))
  const cards = sessions.reduce((sum, session) => sum + session.cards.length, 0)
  log(`${sessions.length} session${sessions.length === 1 ? '' : 's'} with ${cards} card${cards === 1 ? '' : 's'} in ${roots.join(', ')}`)
  if (args.dryRun) for (const session of sessions) process.stdout.write(`${JSON.stringify({ ...session, sid: session.sid.slice(0, 12) })}\n`)
  else {
    const total = { sessions: { created: 0, cards: 0 }, local: { created: 0, cards: 0 } }
    for (let i = 0; i < Math.max(sessions.length, 1); i += 100) {
      const answer = await call('/api/agent/sessions/backfill', { sessions: sessions.slice(i, i + 100) })
      for (const part of ['sessions', 'local']) for (const field of ['created', 'cards']) total[part][field] += answer[part][field]
    }
    process.stdout.write(`${JSON.stringify(total)}\n`)
  }
}
else if (command === 'stack') {
  const items = args._.slice(1).map(stackItem)
  if (!items.length) fail('stack needs the cards in review order: doomscroll.mjs stack acme/api#12 acme/api#13 --title "Auth rollout"')
  if (args.overview && items.some(item => !item.pr)) fail('a feature stack (--overview) holds pull requests only, not local: or item: cards')
  const stack = await call('/api/agent/stacks', { items, ...(args.title ? { title: args.title } : {}), ...(args.overview ? { overviewId: args.overview } : {}), ...(args.stack ? { stack: args.stack } : {}) })
  log(`open it on ${new URL(stack.url).host}: ${stack.url}`)
  process.stdout.write(`${JSON.stringify(stack)}\n`)
}
else if (command === 'session') {
  const title = args._.slice(2).join(' ').trim()
  if (target !== 'name' || !title) fail('usage: doomscroll.mjs session name "<stack title>"')
  if (!SESSION) fail('session name works inside a Claude Code session (CLAUDE_CODE_SESSION_ID is not set). Use: doomscroll.mjs stack <cards…> --title "<title>"')
  process.stdout.write(`${JSON.stringify(await call('/api/agent/sessions/name', { title }))}\n`)
}
else if (command === 'me') process.stdout.write(`${JSON.stringify(await call('/api/agent/me'))}\n`)
else if (command === 'gh') {
  // Every github.com account `gh` is signed in to; the tokens go to DoomScroll only, never to stdout.
  let text
  try { text = execFileSync('gh', ['auth', 'status', '--hostname', 'github.com', '--show-token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }
  catch (error) { fail(error.code === 'ENOENT' ? 'gh not found; install the GitHub CLI and run gh auth login' : 'gh is not signed in; run gh auth login first') }
  process.stdout.write(`${JSON.stringify(await call('/api/agent/github', { text }))}\n`)
}
else if (command === 'video-comment') process.stdout.write(`${JSON.stringify(videoInComment(parsePr(target), args.attachment))}\n`)
else if (command === 'status') {
  if (!target) fail('status needs an id')
  const { video } = await call(`/api/agent/videos/${encodeURIComponent(target)}`)
  const watchUrl = video.links?.watchUrl || video.video?.watchUrl
  if (watchUrl) { log(`watch it on ${host}: ${watchUrl}`); if (args.open && !args.noOpen) openInBrowser(watchUrl) }
  logStale(video)
  process.stdout.write(`${JSON.stringify(video)}\n`)
}
else if (command === 'share' || command === 'unshare') {
  if (!target) fail(`${command} needs an id`)
  const { video } = await call(`/api/agent/content/${encodeURIComponent(target)}/sharing`, { shareable: command === 'share' })
  if (video.shareable) log(`anyone with this link can watch it on ${host}: ${video.links.watchUrl}`)
  process.stdout.write(`${JSON.stringify({ id: idOf(video), shareable: video.shareable, shareUrl: video.video?.shareUrl ?? null, watchUrl: video.links.watchUrl })}\n`)
}
else if (command === 'list') {
  const query = new URLSearchParams(Object.entries({ kind: args.kind, project: args.project, limit: args.limit, tags: args.tag.join(',') || undefined, archived: args.archived ? '1' : undefined }).filter(([, value]) => value !== undefined))
  process.stdout.write(`${JSON.stringify(await call(`/api/agent/content?${query}`))}\n`)
}
else if (['get', 'read', 'comments', 'reply', 'archive', 'unarchive'].includes(command)) {
  if (!target) fail(`${command} needs an id`)
  const path = `/api/agent/content/${encodeURIComponent(target)}`, text = args._.slice(2).join(' ')
  if (command === 'reply' && !text) fail('reply needs text')
  const answer = command === 'get' ? await call(path) : command === 'read' ? await call(`${path}/text`)
    : command === 'comments' ? await call(`${path}/comments?since=${encodeURIComponent(args.since || '0')}`)
      : command === 'reply' ? await call(`${path}/comments`, { text, ...sessionSource() })
        : await call(`${path}/archive`, { archived: command === 'archive' })
  const url = (answer.video ?? answer.item)?.links?.watchUrl ?? answer.item?.url ?? answer.url
  if (url) log(`open it on ${host}: ${url}`)
  process.stdout.write(`${JSON.stringify(answer)}\n`)
}
else if (command === 'update') {
  const base = target ? baseVersion(args) : fail('update needs an id'), words = args._.slice(2).join(' ')
  const instructions = (words === '-' ? readFileSync(0, 'utf8') : words).trim(), notes = readNotes(args.notes), screens = readScreens(args.screen)
  if (!instructions) fail('say what to change: doomscroll.mjs update <id> --base-version <n> "Start with the outage"')
  if (args.file.length && args.prompt === undefined) fail('--file goes with --prompt "<the topic>"')
  const { video, credits, created } = await call(`/api/agent/videos/${encodeURIComponent(target)}/versions`, {
    base_version: base, instructions, ...Object.fromEntries(['language', 'style', 'quiz', 'retention'].filter(key => args[key] !== undefined).map(key => [key, args[key]])),
    ...(notes ? { notes } : {}), ...(screens.length ? { screens } : {}), ...(args.diffFile ? { change: localChange(args) } : {}), ...(args.prompt !== undefined ? { prompt: promptRequest(args.prompt, args) } : {}),
    ...(args.publish ? { publish: true } : args.noPublish ? { publish: false } : {}),
  })
  log(`${created ? 'queued' : 'already asked for:'} version ${video.version ?? video.currentVersion + 1} of ${idOf(video)} (${credits.unlimited ? 'unlimited' : `${credits.remaining} credits left`})`)
  log(`it will be on ${host}: ${video.links.watchUrl}${video.public ? ' (anyone with the link can watch)' : ''}`)
  if (args.noWait) process.stdout.write(`${JSON.stringify({ id: idOf(video), status: video.status, currentVersion: video.currentVersion, ...video.links })}\n`)
  else await finish(await wait(video.id, args), args)
}
else if (command === 'download') {
  if (!target) fail('download needs an id')
  const { video } = await call(`/api/agent/videos/${encodeURIComponent(target)}`)
  // While an update is being made, or after it failed, the short id still has the version people see.
  const saved = video.status !== 'succeeded' && /^[0-9A-Za-z]{11}$/.test(target) ? video.finished : undefined
  if (video.status !== 'succeeded' && !saved) fail(`video is ${video.status}: ${video.error || video.stage}`)
  if (saved) log(`the update is ${video.status}; downloading version ${saved.version}`)
  await finish(saved ? { ...video, status: 'succeeded', version: saved.version, video: saved } : video, args)
} else if (command === 'pr' || command === 'local' || command === 'video') {
  const notes = readNotes(args.notes), screens = readScreens(args.screen)
  if (args.tag.length && command === 'pr') fail('--tag works with video and local, not pr')
  const extras = { theme, ...createOptions(args), ...(notes ? { notes } : {}), ...(screens.length ? { screens } : {}) }
  const body = command === 'pr' ? { pr: parsePr(target), ...extras, ...sessionSource(), ...(args.publish ? { publish: true } : args.noPublish ? { publish: false } : {}), ...(args.auto ? { auto: true } : {}) }
    : command === 'video' ? { prompt: promptRequest(args._.slice(1).join(' '), args), ...extras, ...sessionSource() }
      : { change: localChange(args), ...extras, ...sessionSource() }
  let answer = args.orShareable && body.publish ? await request('/api/agent/videos', body) : undefined
  // --publish --or-shareable: publishing needs write access and Stealth off; when DoomScroll refuses, the video is made
  // shareable instead, so reviewers can still play it from the PR comment.
  if (answer && [403, 409, 503].includes(answer.response.status)) {
    log(`not published (${answer.data.error || answer.response.status}); making it shareable instead`)
    delete body.publish
    body.shareable = true
    answer = undefined
  }
  if (answer && !answer.response.ok) fail(`${answer.response.status} ${answer.data.error || answer.response.statusText}`, answer.response.status === 401 ? 3 : answer.response.status === 402 ? 4 : 1)
  const { video, credits, automatic, watchUrl, connectUrl, created } = answer?.data ?? await call('/api/agent/videos', body)
  if (!video) {
    // The DoomScroll GitHub App makes this PR's videos by itself: nothing was queued or charged.
    log(`the DoomScroll.build GitHub App makes this PR's video automatically; nothing was queued. Watch it on ${host}: ${watchUrl}`)
    if (args.open && !args.noOpen && !args.auto && !args.noWait) openInBrowser(watchUrl)
    process.stdout.write(`${JSON.stringify({ status: 'automatic', watchUrl })}\n`)
    process.exit(0)
  }
  if (created === false && video.status === 'succeeded') log(`this video already exists; to change it: doomscroll.mjs update ${idOf(video)} --base-version ${video.currentVersion} "<what to change>"`)
  else log(`${created === false ? 'already being made:' : video.currentVersion ? `queued version ${video.currentVersion + 1} of` : 'queued'} ${idOf(video)} (${credits.unlimited ? 'unlimited' : `${credits.remaining} credits left`})`)
  // Where the video will be, known now: the links go live when it is done, so a caller can hand them on without waiting.
  if (video.links?.watchUrl) log(`it will be on ${host}: ${video.links.watchUrl}${video.public ? ' (anyone with the link can watch)' : ''}`)
  const tip = { ...(automatic === false ? { tip: `Connect GitHub at ${connectUrl} and every new PR gets its video automatically.` } : {}), ...(args.comment ? commentOnPr(body.pr, video) : {}) }
  if (args.noWait) process.stdout.write(`${JSON.stringify({ id: idOf(video), status: video.status, ...(video.links ?? {}), ...tip })}\n`)
  else await finish(await wait(video.id, args), args, tip)
} else if (command === 'study') {
  const study = promptRequest(args._.slice(1).join(' '), args)
  const { pack, credits } = await call('/api/agent/study', { study, ...createOptions(args) })
  log(`study pack ${pack.id} #${pack.tag}: about ${pack.estimatedCredits} credits (${credits.unlimited ? 'unlimited' : `${credits.remaining} left`})`)
  log(`its videos and flashcards will be on ${host}: ${pack.links.feedUrl}`)
  const done = args.noWait ? pack : await waitStudy(pack.id, args)
  if (args.open && !args.noOpen && done.status !== 'failed') openInBrowser(done.links.feedUrl)
  process.stdout.write(`${JSON.stringify({ id: done.id, status: done.status, title: done.title, tag: done.tag, videos: done.videos, flashcards: done.flashcards, feedUrl: done.links.feedUrl, ...(done.error ? { error: done.error } : {}) })}\n`)
  if (done.status === 'failed') process.exit(2)
} else fail(`unknown command "${command}"\n\n${HELP}`)
