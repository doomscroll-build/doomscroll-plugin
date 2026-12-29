# DoomScroll.build for coding agents

Ask your coding agent for a video of your PR or your changes. It gets back a narrated explainer, made on the servers of
[DoomScroll.build](https://doomscroll.build), and a link to watch it there.

## Install

For Claude Code:

```bash
npx --yes skills add doomscroll-build/doomscroll-plugin -g -y -a claude-code
```

Works with Claude Code, Codex, Cursor, Gemini CLI and [more](https://skills.sh). Then ask your agent:

> Make a DoomScroll.build video of my changes

The first time, one page opens in your browser: sign in with GitHub and click Approve. You get 5 free videos a day.

As a plugin instead (Claude Code, Cursor and the other agents `npx plugins targets` lists; the same skill, the same
one-page sign-in): `npx --yes plugins add doomscroll-build/doomscroll-plugin -y`, or in Claude Code
`/plugin marketplace add doomscroll-build/doomscroll-plugin` then `/plugin install doomscroll@doomscroll`.

### Automatic videos (the Claude Code plugin)

The plugin adds three small hooks. They only add a line of context for your agent: they call nothing and send nothing themselves. A fourth, opt-in hook answers Claude's questions from your feed (below).

- **After `gh pr create` or a `git push` to a branch with an open PR**, your agent makes that PR's video in the background with `scripts/pr-video.sh` (one credit, never twice for the same commit), posts one PR comment from your own `gh` whose GIF shows "cooking" until the video is ready, and gives you the link. If the DoomScroll.build GitHub App already makes your PR videos, the agent just hands you that video's link and nothing is charged.
- **After a long explanation**, it asks "Would you like to see this explanation as an animated video?"
- **When you hand over a batch of tasks or overnight work**, it asks once whether to add the results to your DoomScroll.build feed as videos.

When you ask for a video yourself, the agent shows its page link right away. When the video is ready, the agent shows the link again and opens the page once before downloading, unless you pass `--no-open`. Automatic and `--no-wait` requests never open a browser. `status <id> --open` opens a ready page without downloading again. Turn the automatic part off with
`node <skill>/scripts/doomscroll.mjs auto off` (or `DOOMSCROLL_AUTO=0`); `auto on` brings it back. The skill alone (`npx skills add`) has no hooks.

### Answer Claude's questions from your phone (opt-in)

`node <skill>/scripts/doomscroll.mjs ask on` sends each multiple-choice question Claude Code asks you (AskUserQuestion) to your
DoomScroll.build feed as a card: tap an option, pick several and Send, type your own answer, or Decide for me. Each card also
gets a short narrated video of the question (1 credit; `ask on --video off` for none), which ends on the options; your answer
never waits for it. The question also opens in your terminal right away, and the first answer wins, there or on
your phone. The card takes answers for up to 30 minutes with videos, 570 s without (`ask on --wait <seconds>`, at most 1800), and shows where your answer got to: Sent → Claude has it → Claude continued.
After that, signed out or offline, the terminal menu simply stays open. Nothing ever blocks the terminal. Only the question, its options (with previews), the folder's name and, for the video, Claude's last
message before asking are sent. `ask off` turns it off (the default).

### Private session reporting (on by default)

The plugin's reporting hooks are on once you sign in, for this DoomScroll.build account and server. `node <skill>/scripts/doomscroll.mjs report off` turns them off, `report on` turns them back on, and `report status` shows the setting. Standalone skills install no hooks, so they never report.

- **Live sessions.** Each session start, prompt, permission request, turn end and exit sends one heartbeat, plus at most one every 10 minutes while tools run, so the Sessions sheet on DoomScroll.build shows it as live (an event under an hour ago), idle or ended, with its status (working, permission needed, turn ended, waiting for background work). A heartbeat carries a hash of the session id, the working folder's name (never its path), the git branch (read from `.git/HEAD`), the computer's host name and the first 80 characters of the session's first prompt as its title. It never sends tool names, inputs, outputs, commands, errors, transcripts, environment variables or credentials.
- **Stacks.** Everything a session posts (videos, review cards, completion summaries) is grouped in that session's stack: the CLI sends the hashed `CLAUDE_CODE_SESSION_ID` as `X-DoomScroll-Session` on every call. `doomscroll.mjs session name "<title>"` names the stack.
- **Completion summaries.** A separate review card (`request: true`) is sent only when Claude's final message has a `## DoomScroll completion` section. It contains at most 4 KiB of that section and 10 public HTTPS links. Local, credential-bearing and query links are dropped. If the section is missing, only the heartbeat is sent. A summary can still include sensitive project text, so write it with that in mind.
- **Questions.** These use the existing `ask on` bridge described above. Reporting never creates a second question card.

Each report makes one quiet request with a 2-second limit, or 1.1 seconds at session end, and a failure never interrupts Claude. Nothing is queued for later delivery and no background process is started. Reports never include prompts beyond that first-prompt title, transcripts, transcript paths, full working directories or terminal routing. The skill alone (`npx skills add`) installs none of these hooks.

### Or connect the MCP server

Optional and separate from the skill, for clients without a terminal. One URL, `https://doomscroll.build/mcp`; your client opens a browser to sign in with GitHub (OAuth, no key to paste).

- **Claude (web, desktop, mobile)**: [**Add to Claude**](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=DoomScroll.build&connectorUrl=https%3A%2F%2Fdoomscroll.build%2Fmcp) (opens Claude's connector dialog already filled in: click Add, then Connect)
- **Claude Code**: `claude mcp add --transport http --scope user doomscroll https://doomscroll.build/mcp`, then `/mcp` to sign in
- **Codex**: in `~/.codex/config.toml` add `[mcp_servers.doomscroll]` with `url = "https://doomscroll.build/mcp"`, then `codex mcp login doomscroll`
- **Gemini CLI**: `gemini mcp add -s user --transport http doomscroll https://doomscroll.build/mcp`, then `/mcp auth doomscroll`
- **Qwen Code**: `qwen mcp add --transport http doomscroll https://doomscroll.build/mcp`
- **Cursor**: in `~/.cursor/mcp.json`: `{"mcpServers": {"doomscroll": {"url": "https://doomscroll.build/mcp"}}}`

The install command above targets the Claude Code skill only. Neither it nor the plugin registers the MCP server. For another agent, select that current agent with the installer's `-a` option and use global installation only if that agent supports it. Do not default to all agents globally.

Tools, by what they do (`guide` has the full instructions, one topic at a time):

- Create: `create_video`, `create_review`, `create_study`, `create_review_stack`
- Change what exists (the next version, same id and link): `update_video`, `update_review`
- Read: `list_items`, `get_item`, `read_item`
- Comments: `read_comments`, `reply_comment`, and `review_events` for everything that changed
- Share and tidy: `set_sharing`, `archive_item`, `unarchive_item`, `set_review_tags`, `set_review_project`, `name_session`, `account`

`update_*` takes the version you looked at (`base_version`) and refuses when a newer one exists. Earlier names (`get_video`, `set_video_sharing`, `submit_review`,
`get_review`, `list_reviews`, `review_feedback`, `respond_to_review`) still work but are no longer listed.

A local-change video is public only to anyone with its unguessable link by default; a PR video defaults private. Either can be changed later. No OAuth in your client?
Send `Authorization: Bearer <key>` with a key from Settings → Agent access.

## What happens

1. Your agent reads the change and the code around it, and writes notes: every component, how they connect, what
   changed and what could break. For a change you can see, it walks through the real UI and captures before/after
   screenshots (a screen recording becomes up to 4 key frames).
2. DoomScroll.build turns the PR or diff plus the notes and screenshots into a 1–2 minute portrait video, in any of 12 languages:
   one animated diagram of the real components, in chapters (Currently → The change → After → Blast radius with a risk level and worst case), cutting
   to your screenshots, ending on what merging means and any small improvements worth making.
3. Your agent downloads the MP4, or explicitly requests PR publication with `publish: true` / `--publish`. DoomScroll.build posts
   status, its hosted preview/link and failure guidance using your GitHub account. No organization App installation is needed.
   Default requests remain private. Stealth mode must be off and repository write access is required. Videos are never uploaded to GitHub.

Each video costs one credit, refunded if it fails. The PR or diff and the notes are sent to DoomScroll.build and its AI
providers, so don't send code you can't share with them. Revoke access any time in DoomScroll.build **Settings → Agent
access**.

## API

Every video and review item has one short id (`shortId`, 11 characters, case sensitive) and one link, `https://doomscroll.build/watch/<id>`, for all
its versions. Every `<id>` below is that id; the longer ids from earlier answers keep working.

The skill's script (`skills/doomscroll-video/scripts/doomscroll.mjs`, Node 18+, no dependencies) calls a small
bearer-token API (`Authorization: Bearer <key>`). The key comes from `doomscroll.mjs login` or `DOOMSCROLL_API_KEY`. Every request to the configured DoomScroll.build origin, including sign-in, polls, downloads and upload parts, sends `X-DoomScroll-Client: doomscroll-cli`, `X-DoomScroll-Version` (the plugin release) and `X-DoomScroll-Distribution` (`claude-plugin` or `standalone`). The client refuses any request for another origin. `.claude-plugin/plugin.json` is the release source of truth. `node hooks/generate-release.mjs` regenerates the standalone `scripts/release.json`, and `--check` fails when the two differ.

| Request | What it does |
| --- | --- |
| `POST /api/agent/videos` `{"pr": {"owner", "repo", "number", "sha"?}, "theme"?, "language"?, "style"?, "quiz"?, "retention"?, "stack"?, "notes"?, "screens"?, "shareable"?, "publish"?, "auto"?, "source"?: {"tmuxSession", "tmuxPane", "cwd"}}` | Video of a GitHub PR (default: its head commit; sharing defaults off). One video per PR commit: a published one (e.g. the DoomScroll.build bot's) or your own is returned instead of a new one, at no charge. `auto: true` (you are making it unasked) answers `200 {"video": null, "automatic": true, "watchUrl"}` when the GitHub App will make it. With `screens` it makes and publishes the video itself instead, replacing the App's screenless one of that commit. `automatic: false` plus `connectUrl` means GitHub is not connected for automatic videos |
| `POST /api/agent/videos` `{"change": {"title", "description"?, "diff", "repo"?, "files"?: [{"path", "content"}]}, "theme"?, "language"?, "style"?, "quiz"?, "retention"?, "feed"?, "stack"?, "notes"?, "screens"?, "tags"?, "shareable"?, "source"?: {"tmuxSession", "tmuxPane", "cwd"}}` | Video of a unified diff (sharing defaults on; ≤ 600 KB, ≤ 300 files, ≤ 40 excerpts of ≤ 100 KB). `source` (sent by the client inside tmux) is where comments on the video can be delivered |
| `POST /api/agent/videos` `{"prompt": {"text", "title"?, "content"?, "files"?: [{"name", "text" \| "data"}]}, "language"?, "style"?, "quiz"?, "retention"?, "feed"?, "stack"?, "notes"?, "screens"?, "tags"?, "shareable"?, "source"?}` | Video of anything that is not a code change (a topic, an explanation, notes, a document); DoomScroll.build picks the form. `text` ≤ 8,000 characters, `title` ≤ 120 (default: the first line), `content` Markdown ≤ 200 KB, ≤ 4 `files` (plain file names; UTF-8 `text` or base64 `data`, ≤ 1 MB each, ≤ 2 MB in all). Stored and shared like a local change; `doomscroll.mjs video` sends it |
| `POST /api/agent/study` `{"study": {"text", "title"?, "content"?, "files"?}, "language"?, "style"?, "quiz"?, "retention"?, "feed"?, "stack"?, "tags"?, "shareable"?}` | A study pack (same limits as `prompt`): the planner writes 3–5 subtopics from the basics up, then each gets a video and 3–5 flashcards (text cards with the answer in a `back` panel), all tagged `study-<slug>`. Answers `202 {"pack": {"id", "title", "tag", "status": "planning", "estimatedCredits", "links": {"feedUrl"}}}`; 1 credit for the plan (refunded if planning fails) plus 1 per video; the other options apply to every video of the pack. `doomscroll.mjs study` sends it |
| `GET /api/agent/study/<id>` | `{"pack": {"id", "title", "tag", "status": "planning" \| "ready" \| "failed", "videos", "flashcards", "error"?, "links"}}` |
| `GET /api/agent/videos/<id>` | Status/progress, `publish`, `shareable`, `links`, and when ready authenticated downloads plus `video.transcript` (`{chapters: [{name, start, end}], segments: [{start, end, text, chapter}]}` in seconds, or null), and `stale` (`{commitsBehind, additions, deletions, rewritten, headSha}` when the PR has commits newer than the video's, else null) |
| `POST /api/agent/videos/<id>/versions` `{"base_version", "instructions", "notes"?, "screens"?, "change"? \| "prompt"?, "language"?, "style"?, "quiz"?, "retention"?, "publish"?}` | The next version of a video, at the same id and link (1 credit, refunded if it fails). `base_version` is its `currentVersion`; `409` names the current one when it moved on, or says a version is already being made. What you leave out is reused; a PR is read at its newest commit. `doomscroll.mjs update` sends it |
| `GET /api/agent/content?kind=&tags=a,b&project=&archived=1&limit=` | `{items: [{id, kind: "video" \| "review", title, version, status, url, tags, archived, updatedAt}]}`: your videos and review items, newest first (`list`) |
| `GET /api/agent/content/<id>`, `GET /api/agent/content/<id>/text` | Its state (`get`); its transcript, text or link (`read`) |
| `GET /api/agent/content/<id>/comments?since=<cursor>`, `POST /api/agent/content/<id>/comments` `{"text"}` | The conversation, each comment with its version, and a reply (`comments`, `reply`). A pull request's comments are on GitHub |
| `POST /api/agent/content/<id>/archive` `{"archived": true\|false}` | Out of the feed, or back (`archive`, `unarchive`); your own videos and review items, not pull requests |
| `POST /api/agent/content/<id>/sharing`, `POST /api/agent/videos/<id>/sharing` `{"shareable": true\|false}` | Let anyone with its link watch it, or make every version private again (`share`, `unshare`) |
| `GET /api/agent/events?since=<id>&limit=<n>` | What changed for this key's login after event `since` (exclusive; default 0, ≤ 500 per page), oldest first, as `{events: [{id, type, source, subject, time, task, media, data}]}`: `task.queued` / `task.stage` / `task.failed` / `task.succeeded` (`media` = the finished video's token) and `submission.created` (`data.duplicate`). Events are kept 30 days; `410 {resync: true}` means `since` is older than what is kept, so re-read your videos and continue from the newest id |
| `POST /api/agent/items` `{"item": {"key": "ext:<project>/<id>", "title", "description"?, "tags"?}, "text" \| "url": {"url", "excerpt"?}, "request"?, "postedAt"?, "source"?}` | A Markdown or link review card (≤ 256 KiB) for any key owner; `doomscroll.mjs push` sends these. Same key = same card; unchanged content answers `duplicate` with no new revision |
| `doomscroll.mjs ask on\|off\|status`, `ask --hook`, `ask --settle` | Claude Code questions as feed cards: `POST /api/agent/items` with `"choices": {"multi"?, "options": [{"id", "label", "tone": "accept"}]}` (the card's own answer set), then `GET /api/agent/responses?items=<id,…>` (only those cards, and only they count as delivered) for your answer: `approve`/`verdict` with `option`, a multi-select `verdict` with `options`, or a `comment`. `limit=<n>` keeps the newest n. Each card's video: `POST /api/agent/videos` with `{"question": {"item", "header", "question", "multiSelect", "options": [{"label", "description", "preview"?}], "context", "project", "index", "of"}}` |
| `doomscroll.mjs report on\|off\|status`, `report --hook` | Private (on by default) heartbeats through `POST /api/agent/sessions/heartbeat` `{"sid", "event", "status", "client": "claude-code", "cwdName"?, "branch"?, "host"?, "title"?}` (answers `{"stack"}`), and designated completion cards through `POST /api/agent/items` (`ext:claude-completion/<hash>-<turn>-<hash>`, `request: true`) |
| `X-DoomScroll-Session: <sha256 of the session id>` on any call | The card the call posts (item, video, PR video) joins that session's stack; the session counts as live for an hour |
| `POST /api/agent/sessions/name` `{"title"}` | Titles the calling session's stack (needs `X-DoomScroll-Session`); `doomscroll.mjs session name` sends it |
| `POST /api/agent/sessions/backfill` `{"sessions": [{"sid", "title"?, "cwdName"?, "branch"?, "host"?, "startedAt", "lastEventAt", "cards": [{"locator", "at"}]}]}` | Groups past sessions' cards into their session stacks (≤ 500 sessions per call; reruns add nothing, a title you set is kept) and the caller's local videos by the terminal they came from. Answers `{"sessions": {"created", "cards"}, "local": {"created", "cards"}}`. `doomscroll.mjs stack backfill [--dry-run] [--root <dir>]` reads this machine's Claude Code transcripts and sends only session digests, 80-character first prompts, folder and branch names, the host name, times and card locators |
| `GET /api/agent/me` | The key's GitHub login, credits and `connection` (`automatic`: the GitHub App makes your PR videos by itself; `installations`, `finished`, `failed`, `connectUrl`) |
| `POST /api/agent/stacks` `{"items": [{"pr": {"owner", "repo", "number"}} \| {"local": "<video id>"} \| {"item": "<itemId or key>"}], "title"?, "stack"?, "overviewId"?}` | Saves 1–50 existing cards (PRs from any account) as a stack in this order, shown in the feed's Stacks filter and top bar; the same title (or `stack` id) adds to that stack. `overviewId` (a private local-change video) makes it one feature: title required on creation, at least two distinct PRs, shown as one overview card. Pass `stack` and `overviewId` to append or replace the overview. Answers `{"id", "title", "count", "url"}` (and `overviewId` for a feature); each viewer sees what their own accounts can open. `doomscroll.mjs stack` sends it (`--overview <job id>`, `--stack <stack id>`) |
| `POST /api/agent/github` `{"text"}` | The user's GitHub CLI tokens (`gh auth status --show-token` output, sent by `doomscroll.mjs gh` after the user agrees), so DoomScroll.build reads orgs where the App is not installed; answers `{connected, skipped}` |
| `POST /api/agent/v1/audio/speech`, `POST /api/agent/v1/audio/transcriptions` | OpenAI-compatible voice, metered in credits |
| `POST /api/agent/device`, `POST /api/agent/device/token` | Browser sign-in by device code |
| `POST /mcp` | The MCP server (Streamable HTTP; OAuth 2.1 with dynamic client registration and PKCE, or the key) |

`doomscroll.mjs pr <PR> --comment` posts one PR comment with your own `gh` right after submitting: the `previewUrl` GIF (a
"cooking" animation until the video is ready, then its preview) linking to `watchUrl` ("▶ Watch on doomscroll.build"); a re-run edits it, and it is skipped
when DoomScroll.build posts on the PR itself. `scripts/pr-video.sh [--pr <url>] [options]` runs that for the current branch's PR
with `--publish --or-shareable --no-wait` (published on the PR when you can write to it and Stealth is off, else shareable
with a "Play the MP4" link in the comment) and prints the watch link.

## Your inbox in DoomScroll.build

Your agent already reads your email, chat, docs and tickets. The same skill (its `skills/doomscroll-video/inbox.md` guide, read only when you ask for this) has it collect what needs you,
push each item to DoomScroll.build as a short card, and then do exactly what you comment there (reply, accept, mark done),
with its own tools. Ask it: *Sync my inbox to DoomScroll.build* (or run that on `/loop 30m`).

```sh
node doomscroll.mjs push inbox.jsonl   # or - for stdin; one {"app","id","title","summary","url"?,"from"?,"at"?,"tags"?,"request"?} per line
```

Each line becomes a Markdown card keyed `ext:<app>/<id>` in project `<app>`, so a re-push updates the same card and
unchanged content is no new revision. Every line is checked before anything is sent; each item prints
`{"key","id","revision","status":"stored"|"unchanged","state","watchUrl"}`. Your comments come back through
`item events` (`source` `user:…` is you; the agent's own replies are `api:…`). DoomScroll.build never reads those accounts itself.

`doomscroll.mjs watermark <video>` adds the same watermark, outro and jingle to any video with your local ffmpeg (logo in
`skills/doomscroll-video/assets/`).

Every video answer carries `links` from the moment it is queued: where the video will be. `watchUrl` is the page to show the user as a clickable link: `https://doomscroll.build/watch/<id>`, the same for every version. `public: true` means anyone holding it can watch without signing in (a published PR video or one shared by link); a private video asks its owner to sign in; `appUrl` is always the in-app card (`/?pr=…` or `/?local=…`); `previewUrl` is the public silent GIF; `shareUrl` the raw public MP4 when sharing is on. They go live when it is done (until then the watch page says the video is still cooking), so a workflow can pass them on without waiting.

`publish`: PR-only explicit opt-in, default `false`. Repeating a completed private request with publication enabled reuses its saved video without another render or credit. This does not enable public MP4 sharing. Installing the MCP server or the skill alone does not submit PRs; only the Claude Code plugin's hooks do, and `auto off` stops them.

`shareable`: local changes default `true`; PR videos default `false`. Shared, anyone can open `watchUrl`, and `video.shareUrl` is its MP4. Change it later with `doomscroll.mjs share <id>` / `unshare <id>` or `set_sharing`. `tags` (prompt and change videos and study packs; `--tag` in the client): up to 8 labels you choose, shown as #hashtags on the card and found by the feed's Hashtags filter; each becomes a lowercase slug of at most 32 characters (`#Release Notes` → `release-notes`), and another tag set makes another video. `quiz` (`--quiz` / `--no-quiz`): multiple-choice cards the viewer answers in the app after the video. `retention` (`--retention` / `--no-retention`): the voice asks 2–3 open-ended questions at the end of the video. They are independent; both default on for pull requests and code changes and off for topics and study packs, and `retention: true` with `style: manim` is refused, since that look cannot ask aloud. Setting one to another value than an existing video's makes another video. `feed` (`--feed`, not for pull requests, whose card is the pull request's own): `review` (default, My Reviews) or `library` (asks for no attention; only in All videos). `stack` (`--stack`): the title of one of your stacks (a new title makes one) or its id. `screens`: up to 4 `{caption, image}` screenshots of the UI the change touches (image = a base64 data URL, PNG/JPEG/WebP ≤ 1.5 MB); the video cuts to each one. `theme`: `classic` (the default and only skin; omit it). `style` (the look): `midnight`, `sketch-marker`, `sketch-crayon` or `manim` (3Blue1Brown style); default: your DoomScroll.build Settings → Look, else `midnight`; another look makes another video. `language`: one of `en ar es fr de pt tr hi id ja ko zh` (default:
your DoomScroll.build setting). `notes`: `summary`, `why`, `howItWorks`, `architecture`, `risks`, `audience` (text), `flows`
(≤ 10 strings) and `components` (≤ 20 of `{name, kind, role?, change?, tech?}`); the skill explains each field.

## License

MIT, see [LICENSE](LICENSE).


## Stored review items

Any account can post text and URL cards (`push` above); allow-listed accounts can also upload video, audio, image and
HTML bundles, all without rendering them.
The JSON file is the `POST /api/agent/items` body. Its `manifest` maps relative file paths to
SHA-256 hashes; files live relative to that JSON file. `panelBlobs` uses the same format.
The client uploads missing bytes in resumable parts, verifies local hashes, then submits.
One file uses its SHA as the revision; a bundle uses the SHA of its sorted manifest JSON.
Panels and tags are annotations, not reviewed bytes. `postedAt` preserves source chronology.

```sh
node doomscroll.mjs item create manifest.json          # refused when the key exists
node doomscroll.mjs item update <id> --base-version 1 manifest.json   # the next version of that item
node doomscroll.mjs item post manifest.json            # either of the two, whichever applies
node doomscroll.mjs item follow <id>
node doomscroll.mjs item feedback --project demo --since 0 --latest 1 --json
node doomscroll.mjs item get <id>                     # the raw {item}: current revision, state, responses
node doomscroll.mjs item reply <id> "Ready for another look" --revision <sha>   # the revision you reviewed; a newer one = 409, no comment
node doomscroll.mjs item tags <id> audio,ready
node doomscroll.mjs item project demo scheme.json     # {"verdicts":[{"id":"ship","label":"Ship","tone":"accept"}]}
node doomscroll.mjs item project demo --group acme    # one "acme" filter chip for all its projects; --group "" removes it
node doomscroll.mjs item events --since 0 --limit 100  # raw API JSON; exit 6 + {"error":"resync",...} when the cursor was swept
```

Every call has a deadline covering headers and body (`DOOMSCROLL_TIMEOUT_MS`, default 30000 for one small read; writes
and long polls 2x, a 64 MiB upload part and voice calls 10x, an MP4 download 20x). Reads (GET/HEAD) get 3 bounded
attempts honoring `Retry-After` (capped at the read deadline); 429/5xx on all of them is exit 7, never a refusal. A reply,
tag edit, item or voice call is sent once, and its 5xx is reported as refused (exit 1). A redirect is never followed and is
refused. An upload part whose answer is lost re-reads the server's verified offset (`HEAD`) and resumes there, never
re-sending committed bytes; three recoveries without progress give up (exit 7). The `HEAD` must carry all three upload
headers consistent with the file, or the upload is refused before any byte is sent. Once every byte is committed the server
hashes them: the client polls with growing pauses, never re-PUTs, up to the upload deadline (10x), then exit 7. An empty
file is refused as bad input before any request for that file. `item reply` without `--revision` reads the item's current revision
first; with it, exactly that revision is sent and a stale one is the server's 409 (no comment is created). While a video
renders, `pr`/`local` poll every 10 s (or `DOOMSCROLL_TIMEOUT_MS` when smaller) and ride out 429 (`Retry-After` honored,
capped) and 5xx until `--timeout`, then exit 7; the paid create request is never repeated. `DOOMSCROLL_PART_BYTES`
shrinks upload parts on slow links. Exit codes: 1 refused or bad input, 2 video failed, 3 not signed in, 4 out of credits,
5 still running, 6 events cursor swept (re-read state, continue from a newer cursor), 7 unreachable after the bounded
attempts or deadlines (retry later; nothing is assumed done).

| Route | Contract |
|---|---|
| `HEAD /api/agent/blobs/:sha256` | 200 complete, 204 partial, 404 unknown to this account; `Upload-Offset`, `Upload-Length`, `Upload-Complete` headers |
| `PUT /api/agent/blobs/:sha256` | Raw `application/octet-stream`, `Content-Range: bytes start-end/total`, parts up to 64 MiB; `{sha256,bytes,offset,complete}` |
| `POST /api/agent/items` | `{item:{key,title,description?,tags?},manifest,entry,kind,revision?,panels?,panelBlobs?,request?,postedAt?,source?}`; `kind` is video/audio/image/html/text/url; answers `{submissionId,itemKey,itemId,mediaId,revision,duplicate,links,state}`; `links.watchUrl` is the item's doomscroll.build page (`/watch/<id>`, sign-in gated): show it to the user. A key that exists gets a new version; with `?create=1` it is a 409 naming the item instead |
| `POST /api/agent/items/:id/versions` | `{base_version, text? \| url? \| upload?: {kind,manifest,entry,panelBlobs?}, title?, description?, tags?, panels?, request?, choices?}`; the next version, keeping every field left out; 409 names the current version when `base_version` is not it |
| `POST /api/agent/items/:id/follow` | `{source:{tmuxSession,tmuxPane,cwd}}`; explicitly bind this session to future feedback on current bytes; answers `{item,revision,following:true,state,done}` |
| `GET /api/agent/items/:id` | `{item}` with revisions, media, responses, derived pending/accepted/blocked state and `links.watchUrl` |
| `GET /api/agent/items?tags=a,b&project=demo` | `{items}`; tags use AND |
| `PUT /api/agent/items/:id/tags` | `{tags:["a","b"]}`; answers `{item}` |
| `PUT /api/agent/projects/:name` | `{verdicts?:[{id,label,emoji?,tone}], group?: string\|null}`; tone accept/revise/reject; an omitted field keeps its value, `group:null` ungroups; answers `{project:{name,verdicts,group?}}` |
| `POST /api/agent/items/:id/responses` | `{kind,revision,option?,text?,source?}`; kind approve/verdict/comment/like/done/clear; optional source identifies an API sender and prevents self-echo; stale revision 409; answers `{response,state,duplicate}` |
| `GET /api/agent/responses?project=demo&since=0&latest=1` | `{responses}`; durable history, numeric response-ID cursor, each row includes current derived state |
| `GET /api/agent/tags` | `{tags:[{tag,count}]}` |
| `GET /api/agent/events?since=0&limit=100` | `{events:[{id,type,source,subject,time,data}]}` (CloudEvents fields, `id` = sequence); 410 `{error,resync:true}` when `since` is older than the retained log |

Keys are `ext:<project>/<subject>` or `local:<sha>`. Requesting a review requires `request:true`.
A new upload returns 201; replay/joined returns 200 without a charge. `clear` withdraws a verdict;
likes and Done are not verdicts. Stored cards appear in My Reviews when enabled on the server. Uploaded HTML stays
inert until activation and requires a separately configured cookieless content host.

### Feedback notifications

Inside tmux, `item post`, `pr`, and `local` attach the exact session, pane, and pane working directory. `item follow` explicitly attaches an existing item at its current revision. Reads and help do not subscribe. `item reply` includes the sender context without creating a binding, so its own feedback is not echoed back.

When the operator enables source delivery, comments and approvals notify the attached session through the existing HTTP adapter. Registered HTTPS callbacks use signed event webhooks. Delivery is at least once; a received message is not proof the workflow acted on it. Old imports without a destination cannot resume a session automatically. Follow returns current state so a caller does not wait for an approval that happened before it attached.

`approve` is acceptance of exact reviewed bytes and completes that review. A configured project needs an accept-tone option; a project without options needs no option. `clear` withdraws it. Legacy `done` and `like` never become approvals. A blocking review remains authoritative even when another reviewer approved.
