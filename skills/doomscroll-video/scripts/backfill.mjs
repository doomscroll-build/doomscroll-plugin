import { createReadStream, readdirSync, realpathSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { digest } from './reporting.mjs'

const CREATING = new Set(['pr', 'local', 'video', 'study', 'push', 'update'])
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const clip = (value, max) => typeof value === 'string' && value.trim() ? [...value.trim().replace(/\s+/g, ' ')].slice(0, max).join('') : undefined

/** Every session transcript under these roots (`<project>/<session>.jsonl` and its subagents' `<project>/<session>/subagents/*.jsonl`), each file once. */
export function transcriptFiles(roots) {
  const seen = new Set(), files = []
  const add = (file, sid, main) => { try { const real = realpathSync(file); if (!seen.has(real)) { seen.add(real); files.push({ file, sid, main }) } } catch { /* gone */ } }
  const list = dir => { try { return readdirSync(dir, { withFileTypes: true }) } catch { return [] } }
  for (const root of roots) for (const project of list(root)) {
    if (!project.isDirectory()) continue
    for (const entry of list(join(root, project.name))) {
      const path = join(root, project.name, entry.name)
      if (entry.isFile() && entry.name.endsWith('.jsonl') && SESSION_ID.test(entry.name.slice(0, -6))) add(path, entry.name.slice(0, -6), true)
      else if (entry.isDirectory() && SESSION_ID.test(entry.name)) for (const sub of list(join(path, 'subagents'))) if (sub.isFile() && sub.name.endsWith('.jsonl')) add(join(path, 'subagents', sub.name), entry.name, false)
    }
  }
  return files
}

/** What a tool call could have made: a PR (`gh pr create`), or DoomScroll cards (the client's create commands, PR video script, or a DoomScroll MCP tool). */
function kindOf(block) {
  if (block?.type !== 'tool_use') return
  if (/doomscroll/i.test(block.name ?? '') && /(?:create|update)_(?:video|review)$|submit_review/.test(block.name)) return 'doomscroll'
  const command = block.name === 'Bash' && typeof block.input?.command === 'string' ? block.input.command : ''
  if (/(?:^|[;&|(])\s*gh\s+pr\s+create\b/m.test(command)) return 'pr'
  const client = /doomscroll\.mjs['"]?\s+(item\s+(?:post|create|update)|[a-z-]+)/.exec(command)?.[1]
  if (client?.startsWith('item ') || CREATING.has(client) || /\bpr-video\.sh\b/.test(command)) return 'doomscroll'
}

const textOf = content => typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => typeof part?.text === 'string' ? part.text : '').join('\n') : ''
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Card locators in a tool's output: PR URLs for `gh pr create`; this origin's `?local=`, `?item=` and `?pr=` links for DoomScroll calls, else its `/watch/<id>` (`item:<id>`, which the server looks up). */
export function cardsIn(kind, output, host) {
  const found = []
  if (kind === 'pr') for (const m of output.matchAll(/https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/pull\/([1-9]\d*)\b/g)) found.push(`${m[1]}/${m[2]}/${m[3]}`)
  else {
    const link = new RegExp(`https?://${escape(host)}/\\?(local|item|pr)=([^\\s"'&<>)\\]]+)`, 'g')
    for (const m of output.matchAll(link)) {
      let value
      try { value = decodeURIComponent(m[2]) } catch { continue }
      if (m[1] === 'local' && SESSION_ID.test(value)) found.push(`local:${value.toLowerCase()}`)
      else if (m[1] === 'item' && value.length <= 1000) found.push(`item:${value}`)
      else if (m[1] === 'pr' && /^[\w-]+\/[\w.-]+\/[1-9]\d*$/.test(value)) found.push(value)
    }
  }
  if (kind !== 'pr' && !found.length) for (const m of output.matchAll(new RegExp(`https?://${escape(host)}/watch/([0-9A-Za-z]{11})(?![0-9A-Za-z])`, 'g'))) found.push(`item:${m[1]}`)
  return [...new Set(found)]
}

/** The first thing the person typed: a plain user prompt, not a command, caveat or tool result. */
function promptOf(line) {
  if (line.type !== 'user' || line.isMeta || line.isSidechain || line.isCompactSummary || line.message?.role !== 'user') return
  const content = line.message.content
  const text = typeof content === 'string' ? content : Array.isArray(content) && content.every(part => part?.type === 'text') ? textOf(content) : ''
  return /^(?:<|This session is being continued|Caveat:)/.test(text.trim()) ? undefined : clip(text, 80)
}

/**
 * Past Claude Code sessions and the cards each one made, from local transcripts only. Lines are parsed only when they can
 * matter (until the session's prompt and folder are known, a tool call that could make a card, or the result of one).
 */
export async function scanTranscripts(roots, { host }) {
  const sessions = new Map()
  for (const { file, sid, main } of transcriptFiles(roots)) {
    const session = sessions.get(sid) ?? { id: sid, cards: new Map() }
    sessions.set(sid, session)
    const pending = new Map()
    let known = !main, parsed = 0
    const lines = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })
    for await (const raw of lines) {
      const at = /"timestamp":"([^"]+)"/.exec(raw)?.[1]
      if (at && !Number.isNaN(Date.parse(at))) {
        if (!session.startedAt || at < session.startedAt) session.startedAt = at
        if (!session.lastEventAt || at > session.lastEventAt) session.lastEventAt = at
      }
      const answers = pending.size && raw.includes('"tool_result"') && [...pending.keys()].some(id => raw.includes(id))
      if (known && !answers && !(raw.includes('"tool_use"') && /gh pr create|doomscroll|pr-video\.sh/i.test(raw))) continue
      let line
      try { line = JSON.parse(raw) } catch { continue }
      if (line.type !== 'user' && line.type !== 'assistant') continue
      if (main) {
        session.cwd ??= typeof line.cwd === 'string' ? line.cwd : undefined
        if (typeof line.gitBranch === 'string' && line.gitBranch && line.gitBranch !== 'HEAD') session.branch = line.gitBranch
        session.title ??= promptOf(line)
        known = Boolean(session.cwd && (session.title || ++parsed > 500))
      }
      for (const block of Array.isArray(line.message?.content) ? line.message.content : []) {
        const kind = kindOf(block)
        if (kind) pending.set(block.id, kind)
        if (block?.type === 'tool_result' && pending.has(block.tool_use_id)) {
          for (const locator of cardsIn(pending.get(block.tool_use_id), textOf(block.content), host)) if (!session.cards.has(locator)) session.cards.set(locator, line.timestamp ?? at)
          pending.delete(block.tool_use_id)
        }
      }
    }
  }
  return [...sessions.values()].filter(session => session.cards.size && session.startedAt).map(session => ({
    sid: digest(session.id),
    title: session.title ?? clip(basename(session.cwd ?? ''), 80),
    cwdName: clip(basename(session.cwd ?? ''), 200),
    branch: clip(session.branch, 200),
    startedAt: new Date(session.startedAt).toISOString(), lastEventAt: new Date(session.lastEventAt).toISOString(),
    cards: [...session.cards].map(([locator, at]) => ({ locator, at: new Date(at ?? session.lastEventAt).toISOString() })).sort((a, b) => a.at.localeCompare(b.at)),
  })).sort((a, b) => a.startedAt.localeCompare(b.startedAt))
}

/** Default transcript roots: Claude Code's own config directory (and `$CLAUDE_CONFIG_DIR` when set). */
export const transcriptRoots = (home, env, extra = []) => [...new Set([env.CLAUDE_CONFIG_DIR && join(env.CLAUDE_CONFIG_DIR, 'projects'), join(home, '.claude', 'projects'), ...extra].filter(Boolean))]
  .filter(root => { try { return statSync(root).isDirectory() } catch { return false } })
