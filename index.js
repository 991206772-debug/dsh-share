/**
 * Host half of `@local/dsh-share`.
 *
 * Owns four read-only routes and nothing else:
 *
 *   GET  /dsh-share/api/analysis?sessionId=…&lang=zh|en      → the analysis as JSON
 *   GET  /dsh-share/page?sessionId=…&lang=…[&download=1]     → the standalone page
 *   GET  /dsh-share/md?sessionId=…&lang=…[&download=1]       → the same page as Markdown
 *   POST /dsh-share/api/lan/start | /api/lan/stop            → a token-addressed LAN link
 *
 * The analysis is a deterministic fold over the session log — no model call, no
 * extra state, and the same input always produces the same page. The session log
 * is the only source: `snapshotEvents()` is the whole conversation (including a
 * fork's inherited prefix), so the result is reconstructable and honest.
 *
 * ## Why there are two kinds of share
 *
 * The Harness web server binds a loopback address, so `/dsh-share/page` is
 * reachable only from this machine: `127.0.0.1` means "the computer I am on", so
 * a colleague pasting that link into their own browser reaches *their* machine.
 * A link someone else can actually open therefore needs a listener they can
 * reach, which is what `/api/lan/start` provides: a short-lived HTTP server on
 * the LAN interfaces that serves one frozen snapshot under an unguessable token.
 * The file download stays the answer when the reader is not on this network.
 */
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { homedir, networkInterfaces } from 'node:os'

export const inject = ['webServer']

const ROUTE_PREFIX = '/dsh-share'
const MAX_PROMPTS = 24
const PROMPT_CHARS = 700
const CONCLUSION_CHARS = 2600
/** One transcript message, and the whole transcript, stay readable to render. */
const MAX_MESSAGE_CHARS = 40000
const MAX_TRANSCRIPT_CHARS = 300000

/**
 * The `user/message` sources that belong in a shared conversation.
 *
 * The Harness records everything it feeds the model as a user message, so a
 * plain "user/message" filter would either publish the runtime context and the
 * skill catalogue (noise that says nothing about the conversation) or drop the
 * teammate reports (the substance of a multi-agent session). This table keeps
 * exactly the three that are part of the conversation a person had:
 *
 *   user             — the person typing
 *   agent-message    — a teammate's message arriving in this Session
 *   subagent-settled — a background subagent's closing report
 *
 * Everything else (`user-approval`, `runtime-context`, `skill-catalog`,
 * `time-context`) is harness scaffolding and is left out.
 */
const CONVERSATION_SOURCES = {
  user: 'human',
  'agent-message': 'teammate',
  'subagent-settled': 'notice',
}
/** How long a LAN link lives, and the ceiling for what a caller may ask for. */
const LAN_DEFAULT_MINUTES = 30
const LAN_MAX_MINUTES = 12 * 60
const LAN_MAX_SHARES = 8
const MAX_BODY_BYTES = 64 * 1024

/** Tools whose arguments name the path they touched, and how to label that. */
const FILE_TOOL_OPS = {
  read: 'read',
  read_image: 'read',
  write: 'write',
  edit: 'write',
  multi_edit: 'write',
  apply_patch: 'write',
  notebook_edit: 'write',
  glob: 'search',
  grep: 'search',
  ls: 'search',
}

/** Every spelling a file tool has used for "the path I am about to touch". */
const PATH_KEYS = ['file_path', 'filePath', 'path', 'Path', 'target_file', 'notebook_path', 'absolute_path', 'AbsolutePath']

const TODO_TOOL = 'todo_write'

const SKILL_TOOL_RE = /^(?:skill|use_skill|load_skill|read_skill|invoke_skill|run_skill)$/i
const SKILL_PREFIX_RE = /^skill[_:\-.]/i
const SKILL_FILE_RE = /(?:^|[\\/])skills[\\/](?:[^\\/]+[\\/])*([^\\/]+)[\\/]SKILL\.md$/i
const MCP_DOUBLE_RE = /^mcp__([a-z0-9_.-]+?)__(.+)$/i
const MCP_SINGLE_RE = /^mcp_([a-z0-9.-]+?)_(.+)$/i
const MCP_COLON_RE = /^([a-z0-9_.-]{2,}):([a-z0-9_.-]+)$/i
const NON_MCP_SCHEMES = /^(?:https?|ftp|file|mailto|data|javascript|about|urn)$/i
const AGENT_TOOL_RE = /^(?:agent|subagent|task|spawn_agent|spawn_teammate|delegate_task|invoke_subagent|send_message|manage_subagents|list_agents|list_subagent_models|wait_agent|interrupt_agent|swarm|team_.*|delegation_.*)$/i
const COMMAND_TOOL_RE = /^(?:bash|shell|exec|exec_command|run_command|command|terminal|powershell|pwsh|cmd|execute_command)$/i

function cleanSummaryText(value, max = 120) {
  const raw = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (!raw) return ''
  // Drop the whole argument rather than guessing where a quoted credential ends.
  if (/(?:authorization|cookie|password|passwd|access[_-]?key|api[_-]?key|token|secret)["']?\s*(?:[:=]|\s)|\bbearer\s+|:\/\/[^\s/]+:[^\s/]+@/i.test(raw)) return '•••'
  return truncate(collapsePathsInText(raw), max)
}

/**
 * Classify one tool call into one of 5 capability categories:
 * skill, mcp, agent, command, builtin.
 * Never retains raw tool outputs; all paths/commands/params are redacted.
 */
function classifyToolCall(name, args) {
  const rawName = String(name ?? 'unknown')
  const safeArgs = args && typeof args === 'object' ? args : {}
  const targetPath = pathOf(safeArgs)

  // 1. Skill
  if (SKILL_TOOL_RE.test(rawName) || SKILL_PREFIX_RE.test(rawName)) {
    const skillName = cleanSummaryText(
      safeArgs.skill ?? safeArgs.skill_name ?? safeArgs.skillName ?? safeArgs.name ?? '',
    )
    const detail = targetPath
      ? collapsePath(targetPath)
      : cleanSummaryText(safeArgs.section ?? safeArgs.query ?? safeArgs.topic ?? safeArgs.description ?? '')
    return {
      category: 'skill',
      displayName: skillName || rawName,
      server: '',
      detail,
    }
  }
  const isReadTool = FILE_TOOL_OPS[rawName] === 'read' || /^(?:read|read_file|view_file|cat|open_file)$/i.test(rawName)
  if (isReadTool && targetPath) {
    const skillMatch = SKILL_FILE_RE.exec(targetPath)
    if (skillMatch) {
      return {
        category: 'skill',
        displayName: cleanSummaryText(skillMatch[1]),
        server: '',
        detail: collapsePath(targetPath),
      }
    }
  }

  // 2. MCP
  let mcpServer = ''
  let mcpTool = ''
  const isKnownNonMcp = Boolean(FILE_TOOL_OPS[rawName]) || COMMAND_TOOL_RE.test(rawName) || AGENT_TOOL_RE.test(rawName)
  let match = MCP_DOUBLE_RE.exec(rawName)
  if (match) {
    mcpServer = match[1]
    mcpTool = match[2]
  } else if ((match = MCP_SINGLE_RE.exec(rawName))) {
    mcpServer = match[1]
    mcpTool = match[2]
  } else if ((match = MCP_COLON_RE.exec(rawName)) && !NON_MCP_SCHEMES.test(match[1])) {
    mcpServer = match[1]
    mcpTool = match[2]
  } else if (!isKnownNonMcp) {
    const argSrv = cleanSummaryText(safeArgs.mcpServer ?? safeArgs.ServerName ?? safeArgs.serverName ?? safeArgs.server ?? '')
    if (argSrv) {
      mcpServer = argSrv
      mcpTool = cleanSummaryText(safeArgs.ToolName ?? safeArgs.toolName ?? safeArgs.tool ?? '') || rawName
    }
  }
  if (mcpServer) {
    const mcpArgs = safeArgs.Arguments && typeof safeArgs.Arguments === 'object' ? safeArgs.Arguments : safeArgs
    const mcpPath = pathOf(mcpArgs) || targetPath
    const mcpDetail = mcpPath
      ? collapsePath(mcpPath)
      : cleanSummaryText(
        mcpArgs.query ??
          mcpArgs.Query ??
          mcpArgs.sql ??
          mcpArgs.url ??
          mcpArgs.Url ??
          mcpArgs.title ??
          mcpArgs.Title ??
          mcpArgs.task ??
          mcpArgs.Task ??
          mcpArgs.action ??
          mcpArgs.Uri ??
          mcpArgs.uri ??
          mcpArgs.toolSummary ??
          safeArgs.toolSummary ??
          '',
      )
    return {
      category: 'mcp',
      displayName: mcpTool || rawName,
      server: mcpServer,
      detail: mcpDetail,
    }
  }

  // Agentrix can run a shell via delegation_execute. It is one call, not two.
  if (rawName === 'delegation_execute' && COMMAND_TOOL_RE.test(safeArgs.tool)) {
    const command = classifyToolCall(safeArgs.tool, parseArgs(safeArgs.arguments))
    return { ...command, displayName: `${rawName} / ${command.displayName}` }
  }

  // 3. Agent / Subagent collaboration
  if (AGENT_TOOL_RE.test(rawName)) {
    const role = cleanSummaryText(
      safeArgs.role ??
        safeArgs.Role ??
        safeArgs.subagent_type ??
        safeArgs.agent ??
        safeArgs.TypeName ??
        safeArgs.typeName ??
        safeArgs.Recipient ??
        safeArgs.recipient ??
        safeArgs.name ??
        safeArgs.Name ??
        '',
      60,
    )
    const taskHint = cleanSummaryText(
      safeArgs.title ??
        safeArgs.Title ??
        safeArgs.description ??
        safeArgs.Description ??
        safeArgs.goal ??
        safeArgs.operation ??
        safeArgs.mode ??
        safeArgs.verdict ??
        safeArgs.toolSummary ??
        safeArgs.action ??
        safeArgs.task ??
        safeArgs.Task ??
        safeArgs.Prompt ??
        safeArgs.prompt ??
        safeArgs.Message ??
        safeArgs.message ??
        '',
      90,
    )
    const detail = role && taskHint && role !== taskHint
      ? truncate(`${role} · ${taskHint}`, 120)
      : (role || taskHint)
    return {
      category: 'agent',
      displayName: rawName,
      server: '',
      detail,
    }
  }

  // 4. Command / Shell execution
  if (COMMAND_TOOL_RE.test(rawName)) {
    const cmdDetail = cleanSummaryText(
      safeArgs.command ?? safeArgs.cmd ?? safeArgs.CommandLine ?? safeArgs.script ?? safeArgs.toolSummary ?? '',
      120,
    )
    return {
      category: 'command',
      displayName: rawName,
      server: '',
      detail: cmdDetail,
    }
  }

  // 5. Builtin (files, search, web, todos, others)
  let builtinDetail = ''
  if (rawName === TODO_TOOL) {
    const list = Array.isArray(safeArgs.todos) ? safeArgs.todos : []
    builtinDetail = list.length ? `${list.length} items` : ''
  } else if (targetPath) {
    builtinDetail = collapsePath(targetPath)
  } else {
    builtinDetail = cleanSummaryText(
      safeArgs.pattern ??
        safeArgs.Pattern ??
        safeArgs.query ??
        safeArgs.Query ??
        safeArgs.url ??
        safeArgs.Url ??
        safeArgs.toolSummary ??
        safeArgs.title ??
        safeArgs.action ??
        '',
      120,
    )
  }
  return {
    category: 'builtin',
    displayName: rawName,
    server: '',
    detail: builtinDetail,
  }
}

// ---------------------------------------------------------------------------
// Markdown
//
// The conversation is Markdown — models write it, and the teammate reports are
// full of headings, tables and bold claims. A share page that shows `**this**`
// literally is not a copy of the conversation, it is a mangled one. So the text
// is parsed once here into block tokens; the HTML page renders those tokens to
// HTML and the React panel renders the same tokens to elements. One parser, so
// the two surfaces can never disagree about what a message says.
// ---------------------------------------------------------------------------

/** Inline tokens: text, strong, em, code, link. */
function parseInline(text) {
  const tokens = []
  const source = String(text ?? '')
  let index = 0
  let plain = ''

  const flush = () => {
    if (plain) {
      tokens.push({ type: 'text', value: plain })
      plain = ''
    }
  }

  while (index < source.length) {
    const rest = source.slice(index)

    // `code` first: its body must not be interpreted as emphasis.
    const code = /^`([^`\n]+)`/.exec(rest)
    if (code) {
      flush()
      tokens.push({ type: 'code', value: code[1] })
      index += code[0].length
      continue
    }

    const strong = /^\*\*([^*]+)\*\*/.exec(rest) || /^__([^_]+)__/.exec(rest)
    if (strong) {
      flush()
      tokens.push({ type: 'strong', value: strong[1] })
      index += strong[0].length
      continue
    }

    const em = /^\*([^*\n]+)\*/.exec(rest) || /^_([^_\n]+)_/.exec(rest)
    if (em) {
      flush()
      tokens.push({ type: 'em', value: em[1] })
      index += em[0].length
      continue
    }

    const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest)
    if (link) {
      flush()
      tokens.push({ type: 'link', value: link[1], href: link[2] })
      index += link[0].length
      continue
    }

    plain += source[index]
    index += 1
  }

  flush()
  return tokens
}

const TABLE_DIVIDER = /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/

/** Split a `| a | b |` row into trimmed cells. */
function tableCells(line) {
  let body = String(line).trim()
  if (body.startsWith('|')) body = body.slice(1)
  if (body.endsWith('|')) body = body.slice(0, -1)
  return body.split('|').map((cell) => cell.trim())
}

/**
 * Common Mermaid diagram keywords and opening signatures.
 * Supports flowchart, graph, sequenceDiagram, classDiagram, stateDiagram,
 * erDiagram, gantt, pie, gitGraph, journey, quadrantChart, requirementDiagram,
 * c4, mindmap, timeline, zenuml, sankey, kanban, block, packet, xychart, architecture.
 */
const MERMAID_START_REGEX =
  /^(?:flowchart(?:\s+(?:TD|TB|BT|RL|LR)\b|\s*;|\s*$)|graph(?:\s+(?:TD|TB|BT|RL|LR)\b|\s*;|\s*$)|sequenceDiagram(?:\s*;|\s*$)|classDiagram(?:-v2)?(?:\s*;|\s*$)|stateDiagram(?:-v2)?(?:\s*;|\s*$)|erDiagram(?:\s*;|\s*$)|journey(?:\s*;|\s*$)|gantt(?:\s*;|\s*$)|pie(?:\s+title\b|\s+showData\b|\s*;|\s*$)|quadrantChart(?:\s*;|\s*$)|requirementDiagram(?:\s*;|\s*$)|gitGraph(?:\s*:|\s*;|\s*$)|c4(?:Context|Container|Component|Dynamic|Deployment)(?:\s*;|\s*$)|mindmap(?:\s*;|\s*$)|timeline(?:\s+title\b|\s*;|\s*$)|zenuml(?:\s*;|\s*$)|sankey(?:-beta)?(?:\s*;|\s*$)|kanban(?:\s*;|\s*$)|block(?:-beta)?(?:\s*;|\s*$)|xychart(?:-beta)?(?:\s*;|\s*$)|packet(?:-beta)?(?:\s*;|\s*$)|architecture(?:-beta)?(?:\s*;|\s*$))/i

/** Check whether a code block represents a Mermaid diagram. */
function isMermaidCode(lang, code) {
  const normLang = (lang || '').trim().toLowerCase()
  if (normLang === 'mermaid') return true

  // If a diagram type was given directly as the code fence language (e.g. ```flowchart)
  if (
    /^(?:flowchart|graph|sequencediagram|classdiagram|statediagram|erdiagram|journey|gantt|pie|quadrantchart|requirementdiagram|gitgraph|mindmap|timeline|zenuml|sankey|kanban|c4\w*)$/i.test(
      normLang,
    )
  ) {
    return true
  }

  // If a known non-mermaid language was explicitly declared, do not infer
  if (normLang && normLang !== 'text' && normLang !== 'txt') {
    return false
  }

  if (!code || typeof code !== 'string') return false

  let text = code.trimStart()
  // Strip YAML frontmatter: ^---\r?\n[\s\S]*?\r?\n---\s*
  if (text.startsWith('---')) {
    const match = /^---\r?\n[\s\S]*?\r?\n---\s*/.exec(text)
    if (match) {
      text = text.slice(match[0].length)
    }
  }

  const lines = text.split('\n')
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    if (line.startsWith('%%')) continue
    return MERMAID_START_REGEX.test(line)
  }
  return false
}

/**
 * Parse Markdown into block tokens.
 *
 * Deliberately small: headings, paragraphs, lists, fenced code, quotes, tables
 * and rules — everything a conversation actually contains. Anything else stays
 * literal text, which is the honest result for a syntax this does not know.
 */
function parseMarkdown(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  let paragraph = []
  let index = 0

  const flushParagraph = () => {
    if (!paragraph.length) return
    blocks.push({ type: 'p', inline: parseInline(paragraph.join('\n')) })
    paragraph = []
  }

  while (index < lines.length) {
    const line = lines[index]

    // ```lang … ``` — verbatim, no inline parsing inside.
    const fence = /^\s*```([^\s`]*)\s*$/.exec(line)
    if (fence) {
      flushParagraph()
      const body = []
      index += 1
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        body.push(lines[index])
        index += 1
      }
      index += 1
      const rawLang = fence[1] || ''
      const codeVal = body.join('\n')
      const isMermaid = isMermaidCode(rawLang, codeVal)
      const lang = isMermaid ? (rawLang || 'mermaid') : rawLang
      blocks.push({
        type: 'code',
        lang,
        value: codeVal,
        ...(isMermaid ? { isMermaid: true } : {}),
      })
      continue
    }

    const heading = /^\s*(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      flushParagraph()
      blocks.push({
        type: 'h',
        level: Math.min(6, heading[1].length),
        inline: parseInline(heading[2].trim()),
      })
      index += 1
      continue
    }

    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      flushParagraph()
      blocks.push({ type: 'hr' })
      index += 1
      continue
    }

    // A table needs a header row and a divider row to be a table at all.
    if (line.includes('|') && index + 1 < lines.length && TABLE_DIVIDER.test(lines[index + 1]) && lines[index + 1].includes('-')) {
      flushParagraph()
      const head = tableCells(line)
      index += 2
      const rows = []
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        rows.push(tableCells(lines[index]))
        index += 1
      }
      blocks.push({
        type: 'table',
        head: head.map((cell) => parseInline(cell)),
        rows: rows.map((cells) => cells.map((cell) => parseInline(cell))),
      })
      continue
    }

    const quote = /^\s*>\s?(.*)$/.exec(line)
    if (quote) {
      flushParagraph()
      const body = [quote[1]]
      index += 1
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        body.push(lines[index].replace(/^\s*>\s?/, ''))
        index += 1
      }
      blocks.push({ type: 'quote', inline: parseInline(body.join('\n')) })
      continue
    }

    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
    if (bullet) {
      flushParagraph()
      const items = []
      while (index < lines.length) {
        const match = /^\s*[-*+]\s+(.*)$/.exec(lines[index])
        if (!match) break
        items.push(parseInline(match[1]))
        index += 1
      }
      blocks.push({ type: 'ul', items })
      continue
    }

    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (ordered) {
      flushParagraph()
      const items = []
      while (index < lines.length) {
        const match = /^\s*\d+[.)]\s+(.*)$/.exec(lines[index])
        if (!match) break
        items.push(parseInline(match[1]))
        index += 1
      }
      blocks.push({ type: 'ol', items })
      continue
    }

    if (!line.trim()) {
      flushParagraph()
      index += 1
      continue
    }

    paragraph.push(line)
    index += 1
  }

  flushParagraph()
  return blocks
}

// ---------------------------------------------------------------------------
// Privacy: paths a reader must not receive
//
// The conversation is full of absolute paths — `@C:\Users\<name>\Desktop\x.docx`,
// tool arguments, the working directory, the session log location. A share page
// goes to somebody else, so those become `~` and `<user>` before anything is
// parsed: a path is the user's identity (their account name, their folder
// layout), not part of what they meant to say.
//
// Redaction happens once, at ingestion, so the page, the panel, the Markdown
// export and the download filename all inherit it — there is no second place
// able to put the real path back.
// ---------------------------------------------------------------------------

const HOME = (() => {
  try {
    return homedir()
  } catch {
    return ''
  }
})()

/**
 * Paths that carry an account name, in the spellings the platforms use.
 *
 * Separators are `[\\/]+` rather than a single character on purpose: a path
 * quoted inside a JSON string reaches this code with its separators doubled
 * (`D:\\Users\\me`), and that spelling is exactly as identifying as the plain one.
 */
const SEP = '[\\\\/]+'

const PRIVATE_PATHS = [
  // C:\Users\<name>, D:/Users/<name> — any drive, any separator run.
  new RegExp(`[A-Za-z]:${SEP}Users${SEP}[^\\\\/\\s"'<>|]+`, 'gi'),
  // \\?\C:\Users\<name> and \\server\Users\<name>
  new RegExp(`\\\\\\\\[?]?[^\\\\/\\s"'<>|]+${SEP}[^\\\\/\\s"'<>|]*${SEP}Users${SEP}[^\\\\/\\s"'<>|]+`, 'gi'),
  // /home/<name> and /Users/<name>
  /(^|[\s"'(\[])\/home\/[^/\s"'<>|]+/g,
  /(^|[\s"'(\[])\/Users\/[^/\s"'<>|]+/g,
]

/**
 * The account name itself, when it appears as a standalone word.
 *
 * Replacing whole paths is not enough: the name also shows up in prose — a
 * quoted file name, a command's output, a sentence about "C:\Users\me". A share
 * page must not carry the operator's account name at all, so any free-standing
 * occurrence becomes `<user>`.
 */
const ACCOUNT_NAME = (() => {
  if (!HOME) return ''
  const parts = HOME.split(/[\\/]+/).filter(Boolean)
  const last = parts[parts.length - 1] ?? ''
  // Only a name distinctive enough to be safe to match on its own: a two-letter
  // login would otherwise rewrite ordinary prose.
  return last.length >= 3 ? last : ''
})()

/**
 * Replace the reader-independent parts of a path with `~`.
 *
 * The home directory itself is replaced first: it is the longest spelling of the
 * same fact, and doing it first means a path under it becomes `~/Desktop/x.docx`
 * rather than `<user>\Desktop\x.docx`.
 */
function redactPaths(text) {
  let value = String(text ?? '')
  if (!value) return value
  if (HOME) {
    const escaped = HOME
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      // Both separator spellings of the same home directory, escaped or not.
      .replace(/\\\\/g, `[\\\\/]+`)
      .replace(/\//g, `[\\\\/]+`)
    value = value.replace(new RegExp(escaped, 'gi'), '~')
  }
  // Path shapes next: this is what turns `D:\Users\me` into `~` on a drive that
  // is not the home drive.
  for (const pattern of PRIVATE_PATHS) {
    value = value.replace(pattern, (match, lead) => {
      const prefix = typeof lead === 'string' ? lead : ''
      return prefix ? `${prefix}~` : '~'
    })
  }
  // Finally the bare account name. It runs last on purpose: by now every real
  // path has become `~`, so a standalone replacement can only hit the name used
  // as a word — a quoted filename, a command's output, a sentence about the
  // user — and it cannot eat the `<name>` inside a path that still needs folding.
  if (ACCOUNT_NAME) {
    const escaped = ACCOUNT_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    value = value.replace(new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, 'gi'), '<user>')
  }
  return value
}

/** A path for display: home-relative, and its separators normalised. */
function displayPath(path) {
  return redactPaths(String(path ?? '').trim())
}

/**
 * Collapse a path so it identifies the file but not the machine's owner.
 *
 * A home path keeps only its file name (`~/报告.md`): the account name and the
 * folder layout under it say who owns the computer, which is not part of the
 * conversation. Any other absolute path keeps its last two segments
 * (`…/test/报告.md`), which still tells the reader which file is meant.
 */
function collapsePath(path) {
  const value = redactPaths(String(path ?? '').trim()).replace(/[\\/]{2,}/g, (run) => run[0])
  if (!value) return ''
  const parts = value.split(/[\\/]+/).filter((part) => part && part !== '~')
  if (value.startsWith('~')) return parts.length ? `~/${parts[parts.length - 1]}` : '~'
  if (parts.length <= 2) return value
  return `…/${parts.slice(-2).join('/')}`
}

/**
 * The same collapse applied to prose.
 *
 * A message mentions files inline ("已写到 `D:\…\报告.md`"), so leaving prose
 * alone would leak exactly what the file card hides. Only path text changes.
 */
/**
 * Characters a path may plausibly start right after. `@` is the file-mention
 * sigil the Harness uses, so `@~\Desktop\x.docx` must collapse like any other
 * path; the rest are quotes and brackets.
 */
const PATH_LEAD = `^|[\\s"'(（【[\`@]`

function collapsePathsInText(text) {
  const value = redactPaths(String(text ?? ''))
  if (!value) return value
  const lead = new RegExp(`(${PATH_LEAD})(~[\\\\/]+(?:[^\\\\/\\s"'<>|，。；：、）\`]+[\\\\/]+)*[^\\\\/\\s"'<>|，。；：、）\`]+)`, 'g')
  return value
    // Home paths, already rewritten to `~\…` or `~/…` by `redactPaths`.
    .replace(lead, (match, before, path) => `${before}${collapsePath(path)}`)
    // Windows drive paths. Separators may be doubled: a path quoted inside a
    // JSON string reaches this code as `D:\\tools\\test`. The negative
    // lookbehind keeps a URL scheme (`http:`) from being read as a drive.
    .replace(
      /(?<![\w])[A-Za-z]:[\\/]+(?:[^\\/\s"'<>|，。；：、）]+[\\/]+)*[^\\/\s"'<>|，。；：、）]+/g,
      (match) => collapsePath(match),
    )
    // POSIX paths: a leading `/` plus at least two segments, and never inside a
    // URL (where the character before `/` is `:` or a word, not whitespace).
    .replace(
      new RegExp(`(${PATH_LEAD})(\\/(?:[^/\\s"'<>|，。；：、）\`]+\\/)+[^/\\s"'<>|，。；：、）\`]+)`, 'g'),
      (match, before, path) => `${before}${collapsePath(path)}`,
    )
}

/**
 * A sentence safe to use as a title or a filename.
 *
 * A first message is often "`@C:\…\制度.docx` 这个有什么坑", so the path — even
 * home-relative — is not part of what the conversation is about, and it must
 * not end up as the share page's headline or in the downloaded file's name.
 *
 * A `@`-mention is one whitespace-delimited token in practice, so it is removed
 * whole rather than matched up to punctuation: file names contain `、` and `，`,
 * which no "path ends at CJK punctuation" rule can tell apart from prose.
 */
function stripPathMentions(text) {
  return String(text ?? '')
    // File/folder mentions: `@A:\…`, `@/home/…`, `@~/…` — any token containing a
    // separator, which prose almost never does.
    .replace(/(^|\s)@\S*[\\/]\S*/g, '$1')
    // Bare `@file.ext` mentions (when already collapsed to basename).
    .replace(/(^|\s)@[^\s\\/]+\.[a-z0-9]{1,8}(?=\s|$)/gi, '$1')
    // Absolute paths that were written without the leading `@`.
    .replace(/(^|\s)[A-Za-z]:[\\/]\S*/g, '$1')
    .replace(/(^|\s)\/(?:home|Users|tmp|var|etc|opt)\/\S*/g, '$1')
    .replace(/(^|\s)~\S*[\\/]\S*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Extract the bare filename stem from the first `@`-mentioned path so a prompt
 * like `@…/docs/示例需求文档.md 开发这个需求` does not collapse to
 * a meaningless headline ("开发这个需求"). Directory segments and account names
 * are never kept — only the sanitized file stem.
 */
function extractMentionStem(text) {
  const match = /(?:^|\s)@([^\s]+)/.exec(String(text ?? ''))
  if (!match) return ''
  const raw = match[1].replace(/[\\]+/g, '/').replace(/\/+$/, '')
  const base = raw.split('/').pop() ?? ''
  if (!base || base === '~' || base === '…' || base === '...') return ''
  return base.replace(/\.(?:md|markdown|txt|docx?|pdf|xlsx?|pptx?|json|ya?ml|js|ts|tsx|jsx|java|py|html|css|sql)$/i, '').trim()
}

/** Build a clean, informative headline from the first human prompt. */
function topicFromPrompt(text) {
  const line = firstLine(text)
  const stripped = stripPathMentions(line)
  const stem = extractMentionStem(line)
  const generic = /^(?:开发|实现|看看|看下|分析|评审|审查|修改|优化|处理|总结|整理|检查|修复|做一下|帮我(?:看|改|做|分析|开发|整理|实现))?(?:这个|这份|该|此)?(?:需求|文档|文件|页面|问题|功能|代码)?[。！!？?]*$/
  if (stem && (!stripped || stripped.length < 12 || generic.test(stripped))) {
    return stripped && stripped !== stem ? `${stem} · ${stripped}` : stem
  }
  return stripped || stem || line
}

// ---------------------------------------------------------------------------
// Small text helpers
// ---------------------------------------------------------------------------

/**
 * How one `user/message` belongs in a shared conversation.
 *
 * The Harness records everything it feeds the model as a user message, so the
 * kinds are not decoration: they are who is speaking. `user` is the person;
 * `agent-message` and `subagent-settled` are teammates reporting back — often
 * the longest and most substantive part of a multi-agent session; the rest is
 * harness scaffolding (runtime context, skill catalogue, time context, approval
 * notices) that is still kept, but labelled so a reader knows nobody said it.
 *
 * Nothing is dropped: this decides a role, not a filter.
 */
function conversationRole(event) {
  const kind = event?.data?.source?.kind
  if (typeof kind !== 'string' || !kind) return 'human'
  return CONVERSATION_SOURCES[kind] ?? 'context'
}

/** Prose of one message: text blocks only — reasoning and tool traffic are not an answer. */
function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n').trim()
}

function truncate(text, max) {
  const value = String(text ?? '').trim()
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

/** The first non-empty line, which is what a title can be made of. */
function firstLine(text) {
  for (const line of String(text ?? '').split('\n')) {
    const value = line.replace(/^[#>\s*-]+/, '').trim()
    if (value) return value
  }
  return ''
}

/** Tool arguments are model output: valid JSON is the normal case, not a promise. */
function parseArgs(raw) {
  if (raw && typeof raw === 'object') return raw
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

function pathOf(args) {
  if (!args || typeof args !== 'object') return ''
  for (const key of PATH_KEYS) {
    const value = args[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

/** Own-property lookup: a model-authored status can be `constructor`. */
function pick(map, key) {
  if (!map || typeof map !== 'object') return undefined
  if (!Object.prototype.hasOwnProperty.call(map, key)) return undefined
  return typeof map[key] === 'string' ? map[key] : undefined
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// ---------------------------------------------------------------------------
// Labels: the artifact is written in the language the reader asked for
// ---------------------------------------------------------------------------

const LABELS = {
  zh: {
    docTitle: '对话分享',
    sessionNotFound: '找不到这条对话，请确认它是否还在历史记录中。',
    sessionNotLoaded: '请先在 DSH 中打开这条对话，再重试。',
    sessionReadFailed: '无法读取这条对话的本机记录，请稍后重试。',
    summary: '共 {turns} 轮 · {prompts} 次核心提问（{range}），写入 {writeFiles} 个文件。',
    summaryCompact: '共 {turns} 轮 · {prompts} 次核心提问（{range}）。',
    generated: '生成时间',
    session: '会话',
    duration: '整体跨度',
    activeDuration: '执行用时',
    idleDuration: '轮间间隔',
    timeWindow: '起止时间段',
    crossDay: '跨午夜分段协作',
    sameDay: '当日协作时段',
    userMessages: '核心提问',
    assistantMessages: '助手回复',
    toolCalls: '工具调用',
    transcript: '对话回放',
    role: { human: '提问者', assistant: '助手', teammate: '队友', notice: '子代理完成', context: '系统上下文' },
    truncated: '已截断',
    autoPrefix: '自主续跑',
    transcriptDroppedNote: '受单文件导出体积上限保护，末尾已省略 {count} 条记录；以上为本次导出的完整范围。',
    capSkill: '技能',
    capAgent: '子代理与协作',
    capCommand: '命令',
    capBuiltin: '内置工具',
    capFailed: '失败',
    capTotalCalls: '总调用',
    capTimeCol: '时刻',
    capTurnCol: '轮次',
    capTypeCol: '分类',
    capNameCol: '能力 / 工具',
    capDetailCol: '脱敏摘要',
    capDurCol: '耗时',
    capStatusCol: '状态',
    capOk: '成功',
    capPending: '未收到结果',
    capErr: '失败',
    footer: '只读快照 · 由 DSH「分享会话」生成',
    ops: { read: '读取', write: '写入', search: '检索' },
    status: { pending: '待办', in_progress: '进行中', completed: '已完成', cancelled: '已取消' },
    reason: {
      completed: '正常结束',
      aborted: '已中断',
      blocked: '被拦截',
      error: '出错',
      'max-tokens': '超出长度',
      interrupted: '被打断',
      forked: '已分叉',
    },
    seconds: '秒',
    minutes: '分',
  },
  en: {
    docTitle: 'Conversation share',
    sessionNotFound: 'This conversation was not found in your history.',
    sessionNotLoaded: 'Open this conversation in DSH first, then retry.',
    sessionReadFailed: 'Could not read this conversation from local history. Please try again later.',
    summary: '{turns} turn(s) · {prompts} prompt(s) ({range}) · {writeFiles} file(s) written.',
    summaryCompact: '{turns} turn(s) · {prompts} prompt(s) ({range}).',
    generated: 'Generated',
    session: 'Session',
    duration: 'Total span',
    activeDuration: 'Execution time',
    idleDuration: 'Idle gaps',
    timeWindow: 'Time window',
    crossDay: 'Overnight session',
    sameDay: 'Same-day window',
    userMessages: 'Prompts',
    assistantMessages: 'Replies',
    toolCalls: 'Tool calls',
    transcript: 'Conversation replay',
    role: { human: 'Prompt', assistant: 'Assistant', teammate: 'Teammate', notice: 'Subagent done', context: 'System context' },
    truncated: 'truncated',
    autoPrefix: 'Autonomous continuation',
    transcriptDroppedNote: '{count} trailing message(s) were omitted to stay within the single-file export budget.',
    capSkill: 'Skills',
    capAgent: 'Collaboration',
    capCommand: 'Commands',
    capBuiltin: 'Built-in',
    capFailed: 'Failed',
    capTotalCalls: 'Total calls',
    capTimeCol: 'Time',
    capTurnCol: 'Turn',
    capTypeCol: 'Type',
    capNameCol: 'Capability / Tool',
    capDetailCol: 'Redacted summary',
    capDurCol: 'Duration',
    capStatusCol: 'Status',
    capOk: 'OK',
    capPending: 'No result',
    capErr: 'Error',
    footer: 'Read-only snapshot · generated by DSH conversation share',
    ops: { read: 'read', write: 'write', search: 'search' },
    status: { pending: 'pending', in_progress: 'in progress', completed: 'done', cancelled: 'cancelled' },
    reason: {
      completed: 'completed',
      aborted: 'aborted',
      blocked: 'blocked',
      error: 'error',
      'max-tokens': 'max tokens',
      interrupted: 'interrupted',
      forked: 'forked',
    },
    seconds: 's',
    minutes: 'm',
  },
}

function labelsFor(lang) {
  return LABELS[String(lang ?? '').toLowerCase().startsWith('en') ? 'en' : 'zh']
}

// ---------------------------------------------------------------------------
// Only a fixed category may leave the Host when there is no public reason.
const errorKinds = {
  timeout: [/timed? ?out|timeout|超时/i, '超时', 'Timed out'],
  access: [/access denied|permission denied|权限不足|无权限/i, '权限不足', 'Access denied'],
  field: [/unknown column|invalid column name|ORA-00904|列名无效|字段不存在|不存在的字段/i, '字段不存在', 'Unknown column'],
  table: [/no such table|table .*doesn.t exist|ORA-00942|表或视图不存在/i, '未找到表或视图', 'Table or view not found'],
  match: [/target_not_found|old_string.*not found|未找到匹配|not found in file|无法定位.*替换|未找到要替换/i, '未匹配到编辑目标', 'Edit target not found'],
  file: [/no such file or directory|ENOENT|FS_NOT_FOUND|文件不存在|找不到.*文件/i, '路径不存在', 'Path not found'],
  multiple: [/strict mode violation|匹配到多个元素/i, '元素匹配不唯一', 'Multiple elements matched'],
  element: [/element not found|未找到.*元素|no element matches/i, '未找到页面元素', 'Element not found'],
  syntax: [/sql syntax|syntax error|语法错误/i, '语法错误', 'Syntax error'],
  connection: [/connection refused|ECONNREFUSED|拒绝连接/i, '连接被拒绝', 'Connection refused'],
}
function classifyError(content) {
  const text = textOf(content).slice(0, 4000)
  return Object.keys(errorKinds).find(k => errorKinds[k][0].test(text))
}
function errorLabel(kind, labels) {
  return errorKinds[kind]?.[labels === LABELS.en ? 2 : 1] || ''
}

// The analysis: one deterministic pass over the session log
// ---------------------------------------------------------------------------

/**
 * Fold the log into what a reader other than the operator needs.
 *
 * Every field is derived from committed events: a turn boundary comes from
 * `turn/start`/`turn/end`, prose from message events, and the working set from
 * tool calls. Nothing is inferred about intent — the page states what happened.
 */
function analyze(session) {
  let events = []
  try {
    events = [...session.snapshotEvents()]
  } catch {
    try {
      events = [...session.ownEvents()]
    } catch {
      events = []
    }
  }
  const header = session?.header ?? {}
  const createdAt = Number(header.createdAt) || Number(events[0]?.time) || Date.now()

  let endedAt = createdAt
  let humanMessages = 0
  let userMessages = 0
  let assistantMessages = 0
  const usageTotals = () => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, totalTokens: 0 })
  const tokens = usageTotals()
  const byTurn = new Map()
  const failedByArgs = new Map()
  let lastReplyTurn
  let todoSeq = 0
  let lastReply = ''
  let topic = ''

  const prompts = []
  const turns = []
  const errors = []
  const tools = new Map()
  const files = new Map()
  const callRecordsById = new Map()
  const allCalls = []
  let callSeq = 0
  let totalCapDurationMs = 0
  let totalCapErrors = 0
  const capCounts = { skill: 0, mcp: 0, agent: 0, command: 0, builtin: 0 }
  const skillAgg = new Map()
  const mcpAgg = new Map()
  const agentAgg = new Map()
  const commandAgg = new Map()
  const builtinAgg = new Map()
  let todos = []
  /**
   * Every message in the log, in order, with its role. This is the conversation
   * itself — the page's transcript section is a rendering of exactly this array,
   * so "the share is missing half the conversation" cannot happen again.
   */
  const transcript = []
  let transcriptChars = 0
  let transcriptDropped = 0

  const appendToTranscript = (role, text, time, meta) => {
    const body = collapsePathsInText(text).trim()
    if (!body) return
    const remaining = MAX_TRANSCRIPT_CHARS - transcriptChars
    if (remaining <= 0) {
      transcriptDropped += 1
      return
    }
    const kept = body.length > Math.min(remaining, MAX_MESSAGE_CHARS)
      ? body.slice(0, Math.min(remaining, MAX_MESSAGE_CHARS))
      : body
    transcriptChars += kept.length
    transcript.push({
      role,
      text: kept,
      truncated: kept.length < body.length,
      time: Number(time) || 0,
      turn: meta?.turn,
      step: meta?.step,
      source: meta?.source,
    })
  }

  for (const event of events) {
    const time = Number(event?.time) || 0
    if (time > endedAt) endedAt = time

    const turnId = Number(event?.data?.turn) || turns.at(-1)?.turn
    const turn = byTurn.get(turnId)
    switch (event?.type) {
      case 'turn/start': {
        const entry = {
          turn: Number(event.data?.turn) || turns.length + 1,
          startedAt: time,
          endedAt: 0,
          reason: '',
          prompt: '',
          toolCalls: 0, mcp: 0, errors: 0, successfulWrites: 0,
          ...usageTotals(),
        }
        turns.push(entry)
        byTurn.set(entry.turn, entry)
        break
      }
      case 'turn/end': {
        const current = turn
        if (current) {
          current.endedAt = time
          current.reason = String(event.data?.reason?.kind ?? '')
        }
        break
      }
      case 'user/message': {
        const text = collapsePathsInText(textOf(event.data?.content ?? event.data?.message?.content))
        const role = conversationRole(event)
        // Every kind is kept; only a human turn feeds the thread and the title,
        // because those answer "what did the person ask for".
        if (role === 'human') {
          humanMessages += 1
          userMessages += 1
          if (text && prompts.length < MAX_PROMPTS) {
            prompts.push({
              text: truncate(text, PROMPT_CHARS),
              time,
              turn: turnId,
            })
          }
          const current = turn
          if (text && current && !current.prompt) current.prompt = truncate(firstLine(text), 140)
        } else {
          userMessages += 1
        }
        appendToTranscript(role, text, time, {
          turn: turnId,
          source: String(event.data?.source?.kind ?? ''),
        })
        break
      }
      case 'assistant/message': {
        const text = collapsePathsInText(textOf(event.data?.message?.content)).trim()
        if (text) {
          assistantMessages += 1
          lastReply = text
          lastReplyTurn = turnId
        }
        appendToTranscript('assistant', text, time, {
          turn: turnId,
          step: Number(event.data?.step) || undefined,
        })
        const usage = event.data?.usage
        if (usage) {
          const input = Number(usage.inputTokens) || 0
          const output = Number(usage.outputTokens) || 0
          const cached = Number(usage.cacheReadTokens) || 0
          const total = Number(usage.totalTokens ?? (input + output + cached)) || 0
          for (const dest of turn ? [tokens, turn] : [tokens]) {
            dest.inputTokens += input
            dest.outputTokens += output
            dest.cacheReadTokens += cached
            dest.totalTokens += total
          }
        }
        break
      }
      case 'tool/call': {
        const name = String(event.data?.name ?? 'unknown')
        const callId = String(event.data?.callId ?? '')
        const record = tools.get(name) ?? { name, count: 0, errors: 0 }
        record.count += 1
        tools.set(name, record)

        const args = parseArgs(event.data?.arguments)
        const classified = classifyToolCall(name, args)
        const currentTurn = turnId
        if (turn) {
          turn.toolCalls += 1
          if (classified.category === 'mcp') turn.mcp += 1
        }
        capCounts[classified.category] += 1

        let aggPrimary = null
        let aggSecondary = null
        if (classified.category === 'skill') {
          let entry = skillAgg.get(classified.displayName)
          if (!entry) {
            entry = { name: classified.displayName, count: 0, errors: 0, durationMs: 0, turnsSet: new Set() }
            skillAgg.set(classified.displayName, entry)
          }
          entry.count += 1
          if (currentTurn !== undefined) entry.turnsSet.add(currentTurn)
          aggPrimary = entry
        } else if (classified.category === 'mcp') {
          let srv = mcpAgg.get(classified.server)
          if (!srv) {
            srv = { server: classified.server, count: 0, errors: 0, pending: 0, durationMs: 0, toolsMap: new Map() }
            mcpAgg.set(classified.server, srv)
          }
          srv.count += 1
          srv.pending += 1
          const toolKey = classified.displayName
          let tEntry = srv.toolsMap.get(toolKey)
          if (!tEntry) {
            tEntry = { name: classified.displayName, rawName: name, count: 0, errors: 0, durationMs: 0 }
            srv.toolsMap.set(toolKey, tEntry)
          }
          tEntry.count += 1
          aggPrimary = srv
          aggSecondary = tEntry
        } else {
          const targetMap = classified.category === 'agent'
            ? agentAgg
            : (classified.category === 'command' ? commandAgg : builtinAgg)
          let entry = targetMap.get(classified.displayName)
          if (!entry) {
            entry = { name: classified.displayName, count: 0, errors: 0, durationMs: 0 }
            targetMap.set(classified.displayName, entry)
          }
          entry.count += 1
          aggPrimary = entry
        }

        // Keep exact arguments private. A parallel call already in flight cannot
        // be a retry of a failure that has not yet been reported.
        const key = turn && JSON.stringify([currentTurn, name, event.data?.arguments])
        const callRecord = {
          _key: key,
          _retryOf: failedByArgs.get(key),
          _turn: turn,
          seq: ++callSeq,
          callId,
          time,
          turn: currentTurn,
          category: classified.category,
          name,
          displayName: classified.displayName,
          server: classified.server,
          detail: classified.detail,
          durationMs: 0,
          status: 'pending',
          errorCode: '',
          errorReason: '',
          _aggPrimary: aggPrimary,
          _aggSecondary: aggSecondary,
        }
        allCalls.push(callRecord)
        if (callId) callRecordsById.set(callId, callRecord)

        const op = pick(FILE_TOOL_OPS, name)
        const target = pathOf(args)
        if (op && target && classified.category !== 'skill') {
          const windows = /^(?:[a-z]:|[\\/]{2})/i.test(target) || target.includes('\\')
          const normalized = windows ? target.replace(/[\\/]+/g, '/').toLowerCase() : target
          const file = files.get(normalized) ?? {
            id: files.size + 1, path: collapsePath(target), ops: new Set(), count: 0,
            reads: 0, searches: 0, writes: 0, failedWrites: 0, pendingWrites: 0,
          }
          file.ops.add(op)
          file.count += 1
          if (op === 'write') file.pendingWrites += 1
          if (op === 'read') file.reads += 1
          if (op === 'search') file.searches += 1
          files.set(normalized, file)
          callRecord.fileId = file.id
          callRecord.fileOp = op
          callRecord._file = file
        }
        if (name === TODO_TOOL && Array.isArray(args?.todos)) {
          callRecord._todos = args.todos.flatMap((item) => {
            const content = cleanSummaryText(item?.content, 200)
            if (!content) return []
            const status = pick(LABELS.zh.status, item.status) ? item.status : 'pending'
            return [{ content, status, turn: currentTurn }]
          })
        }
        break
      }
      case 'tool/result': {
        const callId = String(event.data?.message?.toolCallId ?? '')
        const callRecord = callId ? callRecordsById.get(callId) : undefined
        // The log can contain replacement results for a previously settled call.
        if (!callRecord || callRecord.status !== 'pending') break
        const error = event.data?.error
        const hasError = Boolean(error) || event.data?.message?.isError === true
        const code = hasError ? cleanSummaryText(error?.code) : ''
        const reason = hasError ? cleanSummaryText(error?.reason ?? error?.name, 240) : ''
        if (hasError && !reason) callRecord.errorKind = classifyError(event.data?.message?.content)
        if (callRecord.fileOp === 'write') {
          const file = callRecord._file
          file.pendingWrites -= 1
          if (hasError) file.failedWrites += 1
          else {
            file.writes += 1
            if (callRecord._turn) callRecord._turn.successfulWrites += 1
          }
        }
        if (!hasError && callRecord._todos && callRecord.seq > todoSeq) {
          todoSeq = callRecord.seq
          const previous = new Map(todos.map(item => [item.content, item]))
          todos = callRecord._todos.map(item => {
            const old = previous.get(item.content)
            return old?.status === item.status ? old : item
          })
        }
        if (hasError) {
          if (callRecord._turn) callRecord._turn.errors += 1
          if (callRecord._key) failedByArgs.set(callRecord._key, callRecord)
          errors.push({ seq: callRecord.seq, name: callRecord.name, code, reason })
        } else if (callRecord._retryOf && !callRecord._retryOf.retrySeq) {
          callRecord._retryOf.retrySeq = callRecord.seq
          if (failedByArgs.get(callRecord._key) === callRecord._retryOf) failedByArgs.delete(callRecord._key)
        }
        if (callRecord.category === 'mcp') callRecord._aggPrimary.pending -= 1
        callRecord.status = hasError ? 'error' : 'ok'
        const dur = time && callRecord.time && time >= callRecord.time ? time - callRecord.time : 0
        callRecord.durationMs = dur
        totalCapDurationMs += dur
        if (callRecord._aggPrimary) callRecord._aggPrimary.durationMs += dur
        if (callRecord._aggSecondary) callRecord._aggSecondary.durationMs += dur
        if (hasError) {
          callRecord.errorCode = code
          callRecord.errorReason = reason
          totalCapErrors += 1
          tools.get(callRecord.name).errors += 1
          if (callRecord._aggPrimary) callRecord._aggPrimary.errors += 1
          if (callRecord._aggSecondary) callRecord._aggSecondary.errors += 1
        }
        break
      }
      default:
        break
    }
  }

  // The topic is what the reader will scan first; keep the bare document stem
  // when the prompt opens with `@path + generic verb` so the headline stays meaningful.
  if (prompts.length) {
    topic = truncate(topicFromPrompt(prompts[0].text), 80)
  } else {
    topic = displayPath(header.cwd ?? '')
  }

  const toolList = [...tools.values()].sort((left, right) => right.count - left.count)
  const toolCalls = toolList.reduce((sum, entry) => sum + entry.count, 0)

  const fileList = [...files.values()]
    .map(file => ({ ...file, ops: [...file.ops].sort(), hasWrite: file.writes > 0 }))
    .sort((a, b) => b.writes - a.writes || b.count - a.count)
  const writeFileCount = fileList.filter(file => file.hasWrite).length
  const successfulWrites = fileList.reduce((n, file) => n + file.writes, 0)

  // Sort checklist items so open items (in_progress, pending) always appear first.
  const todoRank = { in_progress: 0, pending: 1, completed: 2, cancelled: 3 }
  const sortedTodos = [...todos].sort((left, right) => {
    const lr = left.status in todoRank ? todoRank[left.status] : 1
    const rr = right.status in todoRank ? todoRank[right.status] : 1
    return lr - rr
  })
  const openTodos = sortedTodos.filter((item) => item.status === 'in_progress' || item.status === 'pending').length
  const completedTodos = sortedTodos.filter((item) => item.status === 'completed').length

  // Reconcile actual session time span, active turn intervals and idle gaps.
  const spanStart = turns[0]?.startedAt || createdAt
  const spanEnd = Math.max(spanStart, turns.at(-1)?.endedAt
    ? turns.reduce((latest, entry) => Math.max(latest, entry.endedAt), 0)
    : endedAt)
  const durationMs = Math.max(0, spanEnd - spanStart)

  const normalizedTimeline = turns.map((entry, index, list) => {
    const start = Math.max(spanStart, Number(entry.startedAt) || spanStart)
    const nextStart = index + 1 < list.length ? Number(list[index + 1].startedAt) || 0 : 0
    const rawEnd = Number(entry.endedAt) || (nextStart && nextStart > start ? nextStart : spanEnd)
    const end = Math.min(spanEnd, Math.max(start, rawEnd))
    return {
      ...entry,
      ended: Boolean(entry.endedAt),
      startedAt: start,
      endedAt: end,
      durationMs: Math.max(0, end - start),
    }
  })

  // Merge active intervals to compute exact active vs. idle durations.
  let activeDurationMs = 0
  if (normalizedTimeline.length) {
    const sortedIntervals = normalizedTimeline
      .map((entry) => [entry.startedAt, entry.endedAt])
      .sort((a, b) => a[0] - b[0])
    let [curStart, curEnd] = sortedIntervals[0]
    for (let i = 1; i < sortedIntervals.length; i += 1) {
      const [nextStart, nextEnd] = sortedIntervals[i]
      if (nextStart <= curEnd) {
        curEnd = Math.max(curEnd, nextEnd)
      } else {
        activeDurationMs += Math.max(0, curEnd - curStart)
        curStart = nextStart
        curEnd = nextEnd
      }
    }
    activeDurationMs += Math.max(0, curEnd - curStart)
  }
  activeDurationMs = Math.min(durationMs, activeDurationMs)
  const idleDurationMs = Math.max(0, durationMs - activeDurationMs)

  // Annotate idle gap before each turn so readers see real pauses between turns.
  const timeline = normalizedTimeline.map((entry, index) => {
    const prevEnd = index > 0 ? normalizedTimeline[index - 1].endedAt : spanStart
    const gapBeforeMs = index > 0 ? Math.max(0, entry.startedAt - prevEnd) : 0
    return { ...entry, gapBeforeMs }
  })

  // Keep the complete sequence. The report paginates without losing positions.
  const sortAggDesc = (a, b) => (b.count - a.count) || (b.errors - a.errors) || a.name.localeCompare(b.name)
  const capSkills = [...skillAgg.values()]
    .map((entry) => ({
      name: entry.name,
      count: entry.count,
      errors: entry.errors,
      durationMs: entry.durationMs,
      turns: [...entry.turnsSet].sort((a, b) => a - b),
    }))
    .sort(sortAggDesc)
  const capMcps = [...mcpAgg.values()]
    .map((srv) => ({
      server: srv.server,
      count: srv.count,
      errors: srv.errors,
      pending: srv.pending,
      durationMs: srv.durationMs,
      tools: [...srv.toolsMap.values()].sort(sortAggDesc),
    }))
    .sort((a, b) => (b.count - a.count) || (b.errors - a.errors) || a.server.localeCompare(b.server))
  const capAgents = [...agentAgg.values()].sort(sortAggDesc)
  const capCommands = [...commandAgg.values()].sort(sortAggDesc)
  const capBuiltins = [...builtinAgg.values()].sort(sortAggDesc)

  const serializedCalls = allCalls.map((c) => ({
    fileId: c.fileId,
    fileOp: c.fileOp,
    retrySeq: c.retrySeq,
    seq: c.seq,
    time: c.time,
    turn: c.turn,
    category: c.category,
    name: c.name,
    displayName: c.displayName,
    server: c.server,
    detail: c.detail,
    durationMs: c.durationMs,
    status: c.status,
    errorCode: c.errorCode,
    errorReason: c.errorReason,
    errorKind: c.errorKind,
  }))
  const callsTotal = allCalls.length
  const callsOmitted = Math.max(0, callsTotal - serializedCalls.length)

  return {
    generatedAt: Date.now(),
    session: {
      id: String(session?.id ?? header.id ?? ''),
      topic,
      cwd: collapsePath(header.cwd ?? ''),
      createdAt: spanStart,
      endedAt: spanEnd,
      durationMs,
      activeDurationMs,
      idleDurationMs,
      prompts: prompts.length,
      humanMessages,
      userMessages,
      assistantMessages,
      turns: turns.length,
      toolCalls,
      fileCount: files.size,
      writeFileCount,
      successfulWrites,
      readFileCount: fileList.filter(f => f.reads || f.searches).length,
      openTodos,
      completedTodos,
      ...tokens,
    },
    prompts,
    lastReplyTurn,
    conclusion: truncate(lastReply, CONCLUSION_CHARS),
    /**
     * The whole conversation, in order, parsed once for both renderers.
     * `text` is the source Markdown (the export writes it back verbatim);
     * `blocks` is the same content already parsed, so the panel never parses.
     */
    transcript: transcript.map((entry) => ({
      role: entry.role,
      time: entry.time,
      turn: entry.turn,
      step: entry.step,
      source: entry.source,
      truncated: entry.truncated,
      text: entry.text,
      blocks: parseMarkdown(entry.text),
    })),
    transcriptChars,
    transcriptDropped,
    /** The last reply, pre-parsed for the panel; `conclusion` stays plain text. */
    conclusionBlocks: parseMarkdown(truncate(lastReply, CONCLUSION_CHARS)),
    todos: sortedTodos,
    tools: toolList,
    capabilities: {
      totalCalls: callsTotal,
      totalErrors: totalCapErrors,
      totalDurationMs: totalCapDurationMs,
      counts: capCounts,
      skills: capSkills,
      mcps: capMcps,
      agents: capAgents,
      commands: capCommands,
      builtins: capBuiltins,
      calls: serializedCalls,
      callsTotal,
      callsOmitted,
    },
    files: fileList,
    timeline,
    errors,
  }
}

/** `12s`, `3m 04s`, `8h 34m` — compact, consistent spacing across surfaces. */
function durationText(ms, labels) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000))
  const isEn = labels === LABELS.en
  if (total < 60) return `${Math.round(total)}${labels.seconds}`
  if (total < 3600) {
    const minutes = Math.floor(total / 60)
    const seconds = Math.round(total % 60)
    if (minutes >= 5 && seconds === 0) return `${minutes}${labels.minutes}`
    return isEn
      ? `${minutes}m ${String(seconds).padStart(2, '0')}s`
      : `${minutes}分${seconds ? `${String(seconds).padStart(2, '0')}秒` : ''}`
  }
  const hours = Math.floor(Math.round(total / 60) / 60)
  const minutes = Math.round(total / 60) % 60
  if (isEn) return `${hours}h ${String(minutes).padStart(2, '0')}m`
  return `${hours}小时${minutes ? `${minutes}分` : ''}`
}

function callDuration(ms, labels) {
  return ms > 0 && ms < 1000 ? ms + 'ms' : durationText(ms, labels)
}

function pad2(value) {
  return String(value).padStart(2, '0')
}

function hmText(time) {
  if (!Number.isFinite(Number(time)) || !time) return ''
  const d = new Date(Number(time))
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function mdText(time) {
  if (!Number.isFinite(Number(time)) || !time) return ''
  const d = new Date(Number(time))
  return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`
}

function sameCalendarDay(a, b) {
  const da = new Date(Number(a) || 0)
  const db = new Date(Number(b) || 0)
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate()
}

/** Human-readable start → end window, explicitly flagging cross-day sessions. */
function timeRangeInfo(startMs, endMs, labels) {
  const s = Number(startMs) || Date.now()
  const e = Math.max(s, Number(endMs) || s)
  const crossDay = !sameCalendarDay(s, e)
  const startHm = hmText(s)
  const endHm = hmText(e)
  const full = crossDay
    ? `${mdText(s)} ${startHm} → ${mdText(e)} ${endHm}`
    : `${mdText(s)} ${startHm}–${endHm}`
  const short = crossDay ? `${startHm}–${endHm}` : `${startHm}–${endHm}`
  return {
    crossDay,
    startHm,
    endHm,
    full,
    short,
    caption: crossDay ? labels.crossDay : labels.sameDay,
  }
}

/** Demote headings inside embedded Markdown so document outline stays clean. */
function shiftMarkdownHeadings(text, minLevel = 4) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n')
  let inFence = false
  let minFound = 7
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const m = /^(\s*)(#{1,6})\s+/.exec(line)
    if (m && m[2].length < minFound) minFound = m[2].length
  }
  if (minFound >= minLevel || minFound === 7) return String(text ?? '')
  const delta = minLevel - minFound
  inFence = false
  return lines
    .map((line) => {
      if (/^\s*```/.test(line)) {
        inFence = !inFence
        return line
      }
      if (inFence) return line
      return line.replace(/^(\s*)(#{1,6})(\s+)/, (full, indent, hashes, sp) => {
        const nextLevel = Math.min(6, hashes.length + delta)
        return `${indent}${'#'.repeat(nextLevel)}${sp}`
      })
    })
    .join('\n')
}

function clockText(time) {
  if (!Number.isFinite(Number(time)) || !time) return ''
  try {
    const d = new Date(Number(time))
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  } catch {
    return ''
  }
}

function stampText(time) {
  try {
    const d = new Date(Number(time) || Date.now())
    return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  } catch {
    return ''
  }
}

// ---------------------------------------------------------------------------
// Artifacts: Markdown for copying, HTML for the link
// ---------------------------------------------------------------------------

/** `{key}` placeholders, so a label stays one sentence per language. */
function fill(template, values) {
  return String(template ?? '').replace(/\{(\w+)\}/g, (match, key) =>
    key in values ? String(values[key]) : match,
  )
}

/** The sentence a reader meets first: real time window + active/idle split + output. */
function summaryText(analysis, labels) {
  const session = analysis.session
  const range = timeRangeInfo(session.createdAt, session.endedAt, labels)
  const promptCount = session.humanMessages
  if (session.idleDurationMs >= 60 * 1000 && session.turns > 0) {
    return fill(labels.summary, {
      span: durationText(session.durationMs, labels),
      range: range.full,
      turns: session.turns,
      prompts: promptCount,
      active: durationText(session.activeDurationMs, labels),
      idle: durationText(session.idleDurationMs, labels),
      writeFiles: session.writeFileCount ?? 0,
    })
  }
  return fill(labels.summaryCompact, {
    span: durationText(session.durationMs, labels),
    range: range.full,
    turns: session.turns,
    prompts: promptCount,
    files: session.fileCount,
  })
}

function renderMarkdown(analysis, labels) {
  const { session, capabilities: cap, timeline, todos, transcript, files } = analysis
  const t = (zh, en) => (labels === LABELS.en ? en : zh)
  const round = (n) => (n ? 'R' + pad2(n) : '—')
  const cell = (value) =>
    String(value ?? '')
      .replace(/\r?\n+/g, ' ')
      .replace(/\|/g, '\\|')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .trim() || '—'
  const lines = ['# ' + cell(session.topic || labels.docTitle), '', '> ' + summaryText(analysis, labels), '']
  const title = (text) => lines.push('## ' + text, '')
  const table = (head, rows) => {
    const row = (values) => '| ' + values.map(cell).join(' | ') + ' |'
    lines.push(row(head), row(head.map(() => '---')), ...rows.map(row), '')
  }
  const groups = {
    skill: labels.capSkill,
    mcp: 'MCP',
    agent: labels.capAgent,
    command: labels.capCommand,
    builtin: labels.capBuiltin,
  }
  const failures = cap.calls.filter((c) => c.status === 'error')
  const retry = (c) =>
    c.retrySeq
      ? '#' + c.retrySeq + t(' 同参重试成功', ' succeeded on retry')
      : t('未见同参成功重试', 'No successful identical retry recorded')
  const duration = (ms) => callDuration(ms, labels)
  const input = t('输入', 'Input'),
    output = t('输出', 'Output'),
    cache = t('缓存读取', 'Cache reads')
  const window = timeRangeInfo(session.createdAt, session.endedAt, labels)
  table(
    [
      labels.timeWindow,
      labels.activeDuration,
      labels.duration,
      labels.idleDuration,
      labels.userMessages,
      labels.assistantMessages,
    ],
    [
      [
        window.full,
        duration(session.activeDurationMs),
        duration(session.durationMs),
        duration(session.idleDurationMs),
        session.humanMessages,
        session.assistantMessages,
      ],
    ],
  )
  if (analysis.conclusion) {
    title(t('最后回复', 'Last reply') + (analysis.lastReplyTurn ? ' · ' + round(analysis.lastReplyTurn) : ''))
    lines.push(shiftMarkdownHeadings(analysis.conclusion, 3), '')
  }
  if (todos.length) {
    title(t('待办记录', 'Checklist'))
    for (const item of todos) {
      const mark = item.status === 'completed' ? '[x] ' : item.status === 'cancelled' ? '' : '[ ] '
      lines.push(
        '- ' + mark + cell(item.content) + ' · ' + pick(labels.status, item.status) + ' · ' + round(item.turn),
      )
    }
    lines.push('')
  }
  title(t('执行概览', 'Execution overview'))
  lines.push(
    `- ${labels.capTotalCalls} ${cap.totalCalls} · ${labels.capFailed} ${cap.totalErrors} · ${labels.capPending} ${
      cap.calls.filter((c) => c.status === 'pending').length
    }`,
    '- ' +
      Object.entries(groups)
        .map(([k, v]) => v + ' ' + cap.counts[k])
        .join(' · '),
    `- ${t('成功写入', 'Successful writes')} ${session.successfulWrites} · ${t('写入文件数', 'Files written')} ${
      session.writeFileCount
    }`,
    `- Token ${session.totalTokens} · ${input} ${session.inputTokens} · ${output} ${session.outputTokens} · ${cache} ${session.cacheReadTokens}`,
    '',
  )
  if (timeline.length) {
    title(t('每轮工作量', 'Work by turn'))
    table(
      [
        labels.capTurnCol,
        t('提问', 'Request'),
        labels.timeWindow,
        labels.capDurCol,
        labels.toolCalls,
        'MCP',
        labels.capFailed,
        t('成功写入', 'Writes'),
        input,
        output,
        cache,
        'Token',
        labels.capStatusCol,
      ],
      timeline.map((r) => [
        round(r.turn),
        r.prompt || labels.autoPrefix,
        timeRangeInfo(r.startedAt, r.endedAt, labels).full,
        duration(r.durationMs),
        r.toolCalls,
        r.mcp,
        r.errors,
        r.successfulWrites,
        r.inputTokens,
        r.outputTokens,
        r.cacheReadTokens,
        r.totalTokens,
        r.ended
          ? pick(labels.reason, r.reason) || r.reason || t('已结束', 'Ended')
          : t('未记录结束', 'No end recorded'),
      ]),
    )
  }
  if (cap.skills.length || cap.mcps.length) {
    title(t('技能与 MCP 服务', 'Skills and MCP servers'))
    for (const skill of cap.skills) {
      lines.push(
        `- ${cell(skill.name)} × ${skill.count} · ${skill.turns.map(round).join(', ')} · ${labels.capFailed} ${
          skill.errors
        } · ${duration(skill.durationMs)}`,
      )
    }
    lines.push('')
    if (cap.mcps.length) {
      table(
        [
          t('服务', 'Server'),
          labels.capTotalCalls,
          labels.capFailed,
          labels.capPending,
          t('成功率', 'Success rate'),
          t('工具与次数', 'Calls by tool'),
        ],
        cap.mcps.map((s) => [
          s.server,
          s.count,
          s.errors,
          s.pending,
          (((s.count - s.pending - s.errors) * 100) / s.count).toFixed(1) + '%',
          s.tools
            .map(
              (tool) =>
                tool.name +
                ' × ' +
                tool.count +
                (tool.errors ? ' (' + labels.capFailed + ' ' + tool.errors + ')' : ''),
            )
            .join(' · '),
        ]),
      )
    }
  }
  if (failures.length) {
    title(t('失败追踪', 'Failure tracking'))
    lines.push(
      t(
        '只匹配同一轮中，失败后用相同工具和原始参数发起的成功调用。单次调用失败不能说明任务失败。',
        'A retry must start after a failure with the same turn, tool and original arguments. A failed call does not establish the outcome of the task.',
      ),
      '',
    )
    table(
      ['#', labels.capTurnCol, labels.capNameCol, t('原因', 'Reason'), t('后续记录', 'Follow-up')],
      failures.map((c) => [
        c.seq,
        round(c.turn),
        c.name,
        [c.errorCode, c.errorReason || errorLabel(c.errorKind, labels)].filter(Boolean).join(' · '),
        retry(c),
      ]),
    )
  }
  if (transcript.length || analysis.transcriptDropped) {
    title(labels.transcript)
    for (const entry of transcript) {
      const role = pick(labels.role, entry.role) ?? entry.role
      const meta = [
        role,
        clockText(entry.time),
        entry.turn && round(entry.turn),
        entry.role !== 'human' && entry.source,
        entry.truncated && labels.truncated,
      ]
        .filter(Boolean)
        .join(' · ')
      const folded = entry.role === 'context' || entry.role === 'notice'
      lines.push(
        folded ? '<details><summary>' + escapeHtml(meta) + '</summary>' : '### ' + cell(meta),
        '',
        shiftMarkdownHeadings(entry.text, 4),
        '',
      )
      if (folded) lines.push('</details>', '')
    }
    if (analysis.transcriptDropped)
      lines.push(fill(labels.transcriptDroppedNote, { count: analysis.transcriptDropped }), '')
  }
  if (files.length) {
    title(t('文件操作', 'File operations'))
    table(
      [
        '#',
        t('文件', 'File'),
        t('写入成功', 'Written'),
        t('写入失败', 'Write errors'),
        t('写入待确认', 'Pending writes'),
        labels.ops.read,
        labels.ops.search,
      ],
      files.map((f) => [f.id, f.path, f.writes, f.failedWrites, f.pendingWrites, f.reads, f.searches]),
    )
  }
  if (cap.calls.length) {
    title(t('调用明细', 'Call details'))
    table(
      [
        '#',
        labels.capTimeCol,
        labels.capTurnCol,
        labels.capTypeCol,
        labels.capNameCol,
        labels.capDetailCol,
        labels.capDurCol,
        labels.capStatusCol,
      ],
      cap.calls.map((c) => [
        c.seq,
        (window.crossDay ? mdText(c.time) + ' ' : '') + clockText(c.time),
        round(c.turn),
        groups[c.category],
        [c.server, c.displayName].filter(Boolean).join(' / '),
        [c.fileId && 'F' + c.fileId, c.detail, c.errorCode, c.errorReason || errorLabel(c.errorKind, labels)]
          .filter(Boolean)
          .join(' · '),
        c.status === 'pending' ? '—' : duration(c.durationMs),
        c.status === 'error'
          ? labels.capErr + ' · ' + retry(c)
          : c.status === 'pending'
            ? labels.capPending
            : labels.capOk,
      ]),
    )
  }
  lines.push(
    '---',
    `*${labels.footer} · ${labels.generated} ${stampText(analysis.generatedAt)} · ${labels.session} ${cell(
      session.id,
    )}${session.cwd ? ' · ' + cell(session.cwd) : ''}*`,
  )
  return lines.join('\n').trim() + '\n'
}

// Only the shared renderer belongs in a saved document. The desktop adapter
// below the marker owns all Host requests and cannot run in a shared file.
const clientSource = readFileSync(new URL('./client.js', import.meta.url), 'utf8')
const desktopOffset = clientSource.indexOf('// DSH desktop entry')
const reportScript = clientSource.slice(0, desktopOffset).replace(/<\/script/gi, '<\\/script')

function reportPayload(analysis, labels) {
  return {
    messages: {
      reason: labels.reason,
      role: labels.role,
      status: labels.status,
      truncated: labels.truncated,
      errors: Object.fromEntries(Object.keys(errorKinds).map((k) => [k, errorLabel(k, labels)])),
    },
    ok: true,
    lang: labels === LABELS.en ? 'en' : 'zh',
    labels: labels.docTitle,
    summary: summaryText(analysis, labels),
    analysis,
    markdown: renderMarkdown(analysis, labels),
    fileNames: { html: fileNameFor(analysis, labels, 'html'), md: fileNameFor(analysis, labels, 'md') },
  }
}

function renderPage(analysis, labels) {
  if (desktopOffset < 0) throw new Error('Missing report renderer')
  const payload = reportPayload(analysis, labels)
  const data = JSON.stringify(payload).replace(/</g, '\\u003c')
  return `<!DOCTYPE html>
<html lang="${payload.lang === 'en' ? 'en' : 'zh-CN'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(analysis.session.topic || labels.docTitle)} · DSH</title>
<style>body{margin:0}#share{height:100dvh}</style></head>
<body><div id="share"></div>
<script type="application/json" id="share-data">${data}</script>
<script>${reportScript}
mountRecap(document.getElementById('share'), JSON.parse(document.getElementById('share-data').textContent))
</script></body></html>`
}

// ---------------------------------------------------------------------------
// HTTP plumbing
// ---------------------------------------------------------------------------

function sendJson(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(body))
}

/**
 * Send a document, optionally as a download with a readable name.
 *
 * `Content-Disposition` carries both an ASCII fallback and the RFC 5987 UTF-8
 * form: every current browser reads `filename*`, and an old client falls back to
 * a transliterated name instead of a mangled one.
 */
function sendDocument(response, status, contentType, body, filename, fallbackName) {
  const headers = {
    'content-type': `${contentType}; charset=utf-8`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  }
  if (filename) {
    const ascii = (fallbackName || 'dsh-share').replace(/[^\x20-\x7e]+/g, '').replace(/["\\]/g, '')
    headers['content-disposition'] =
      `attachment; filename="${ascii || 'dsh-share'}"; filename*=UTF-8''${encodeURIComponent(filename)}`
  }
  response.writeHead(status, headers)
  response.end(body)
}

function sendHtml(response, status, html, filename, fallbackName) {
  sendDocument(response, status, 'text/html', html, filename, fallbackName)
}

/** Read a bounded JSON body; resolves `undefined` for an empty one. */
async function readJsonBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('request body is too large')
    chunks.push(chunk)
  }
  if (!chunks.length) return undefined
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}function requestUrl(request) {
  try {
    return new URL(request?.url ?? '/', 'http://localhost')
  } catch {
    return new URL('/', 'http://localhost')
  }
}

/** The live Session object, or undefined when nothing with that id is loaded. */
function lookupSession(ctx, sessionId) {
  try {
    const store = ctx.get('sessions')
    if (!store || typeof store.get !== 'function') return undefined
    return store.get(sessionId)
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------
// Download names
// ---------------------------------------------------------------------------

/** `20261031-0812` — sortable, no separators a filesystem would argue about. */
function stampForFile(time) {
  const date = new Date(Number(time) || Date.now())
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`
}

/**
 * The name a downloaded artifact gets.
 *
 * The reader keeps this file, so it is named for what it is: the product, the
 * conversation's own topic, and when it was made. Only characters Windows,
 * macOS and Linux all reject are removed — the rest of the topic survives, which
 * is the point.
 */
function fileNameFor(analysis, labels, extension) {
  const topic = String(analysis.session.topic || analysis.session.id || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48)
    .replace(/[. ]+$/, '')
  const base = topic ? `${labels.docTitle}-${topic}` : `${labels.docTitle}-${analysis.session.id}`
  return `${base}-${stampForFile(analysis.generatedAt)}.${extension}`
}

/**
 * The ASCII name an old client falls back to.
 *
 * `Content-Disposition` sends both forms: modern browsers use `filename*` and
 * get the real, readable name. A client that only reads `filename` must still
 * receive something sane, so the transliteration keeps the product and the date
 * and drops what it cannot represent — never a run of dashes where the topic was.
 */
function asciiFileName(filename, labels) {
  const extension = /\.([a-z0-9]+)$/i.exec(filename)?.[1] ?? 'html'
  const stamp = /(\d{8}-\d{4})/.exec(filename)?.[1] ?? ''
  const stem = String(labels.docTitle).replace(/[^\x20-\x7e]+/g, '').trim() || 'share'
  const slug = stem.replace(/["\\]/g, '').replace(/\s+/g, '-')
  return [slug, stamp].filter(Boolean).join('-') + '.' + extension
}

// ---------------------------------------------------------------------------
// LAN addressing
// ---------------------------------------------------------------------------

/**
 * IPv4 addresses another device on the same network could reach.
 *
 * Loopback and link-local are useless to a reader. `198.18.0.0/15` is a
 * benchmarking range some proxy tools hand out; it routes nowhere, so offering
 * it would produce a link that looks right and never loads.
 */
function lanAddresses() {
  const found = []
  let interfaces = {}
  try {
    interfaces = networkInterfaces()
  } catch {
    return found
  }
  for (const list of Object.values(interfaces)) {
    for (const info of list ?? []) {
      if (!info || info.family !== 'IPv4' || info.internal) continue
      const address = String(info.address ?? '')
      if (!address || address.startsWith('127.') || address.startsWith('169.254.')) continue
      if (address.startsWith('198.18.') || address.startsWith('198.19.')) continue
      const isPrivate = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)
      if (!found.some((entry) => entry.address === address)) found.push({ address, isPrivate })
    }
  }
  // A private LAN address is the one a colleague can plausibly reach; a public
  // one is worth listing but is rarely the intended target.
  found.sort((left, right) => Number(right.isPrivate) - Number(left.isPrivate))
  return found.map((entry) => entry.address)
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export function apply(ctx) {
  /**
   * Resolve the request into the one thing every route needs: an analysis and
   * the labels for the reader's language. Returns undefined after answering an
   * error, so each handler stays a flat sequence of checks.
   *
   * `fail` is the route's own error responder: the JSON route answers JSON, the
   * page route answers HTML, because a person opens that one in a browser.
   */
  const resolve = async (response, params, fail = (status, message) => {
    sendJson(response, status, { ok: false, error: message })
  }) => {
    const sessionId = (params.get('sessionId') ?? '').trim()
    const labels = labelsFor(params.get('lang') ?? 'zh')
    if (!sessionId) {
      fail(400, 'sessionId is required')
      return undefined
    }
    try {
      const session = lookupSession(ctx, sessionId)
      if (session) return { analysis: analyze(session), labels }
      const query = ctx.get('sessionQuery')
      if (typeof query?.inspectSession !== 'function') {
        fail(404, labels.sessionNotLoaded)
        return undefined
      }
      // The Host releases a prepared session as soon as the callback returns.
      // Only the detached analysis may leave the read-only inspection.
      const analysis = await query.inspectSession(sessionId, analyze)
      return { analysis, labels }
    } catch (error) {
      if (error?.code === 'SESSION_QUERY_SESSION_NOT_FOUND') fail(404, labels.sessionNotFound)
      else fail(500, labels.sessionReadFailed)
      return undefined
    }
  }

  const wantsDownload = (params) =>
    ['1', 'true', 'yes'].includes(String(params.get('download') ?? '').toLowerCase())

  const analysisRoute = async (request, response) => {
    if (request.method !== 'GET') {
      response.writeHead(405, { allow: 'GET' })
      response.end()
      return
    }
    const params = requestUrl(request).searchParams
    const resolved = await resolve(response, params)
    if (!resolved) return
    let payload
    try {
      const { analysis } = resolved
      payload = reportPayload(analysis, resolved.labels)
    } catch (error) {
      // Everything the handler renders stays inside the guard: a throw after it
      // would escape into the HTTP stack and leave the request unanswered.
      sendJson(response, 500, { ok: false, error: `cannot build the analysis: ${error?.message ?? error}` })
      return
    }
    sendJson(response, 200, payload)
  }

  // A person opens the page and Markdown routes in a browser, so even their
  // errors are HTML/text: raw JSON in a tab looks like the plugin is broken.
  const failAsDocument = (response, contentType) => (status, message) => {
    sendDocument(
      response,
      status,
      contentType,
      `<!DOCTYPE html><meta charset="utf-8"><title>${escapeHtml(String(status))}</title>` +
        `<p style="font:15px/1.6 system-ui,sans-serif;margin:48px auto;max-width:640px">${escapeHtml(message)}</p>`,
    )
  }

  const pageRoute = async (request, response) => {
    if (request.method !== 'GET') {
      response.writeHead(405, { allow: 'GET' })
      response.end()
      return
    }
    const fail = failAsDocument(response, 'text/html')
    const params = requestUrl(request).searchParams
    const resolved = await resolve(response, params, fail)
    if (!resolved) return
    try {
      const { analysis } = resolved
      const body = renderPage(analysis, resolved.labels)
      const name = wantsDownload(params) ? fileNameFor(analysis, resolved.labels, 'html') : undefined
      sendHtml(response, 200, body, name, name ? asciiFileName(name, resolved.labels) : undefined)
    } catch (error) {
      fail(500, `cannot render the share page: ${error?.message ?? error}`)
    }
  }

  const markdownRoute = async (request, response) => {
    if (request.method !== 'GET') {
      response.writeHead(405, { allow: 'GET' })
      response.end()
      return
    }
    const fail = failAsDocument(response, 'text/plain')
    const params = requestUrl(request).searchParams
    const resolved = await resolve(response, params, fail)
    if (!resolved) return
    try {
      const { analysis } = resolved
      const body = renderMarkdown(analysis, resolved.labels)
      const name = wantsDownload(params) ? fileNameFor(analysis, resolved.labels, 'md') : undefined
      sendDocument(
        response,
        200,
        'text/markdown',
        body,
        name,
        name ? asciiFileName(name, resolved.labels) : undefined,
      )
    } catch (error) {
      fail(500, `cannot render the Markdown: ${error?.message ?? error}`)
    }
  }

  // ---- LAN sharing --------------------------------------------------------
  //
  // The Harness listener is loopback-only, so `/page` cannot serve a colleague.
  // This is the smallest listener that can: it serves exactly one frozen HTML
  // snapshot per token, on the LAN interfaces, and dies with its expiry or when
  // the last share is stopped. The snapshot is frozen at start time on purpose —
  // a link somebody else opened must not change under them, and revoking the
  // link must actually revoke the content.

  /** token → { html, fileName, expiresAt, timer } */
  const shares = new Map()
  let server = null
  let boundPort = 0
  let boundAddress = ''

  const baseUrlFor = (address) => `http://${address}:${boundPort}`

  const stopShare = (token) => {
    const share = shares.get(token)
    if (!share) return false
    clearTimeout(share.timer)
    shares.delete(token)
    if (shares.size === 0) closeServer()
    return true
  }

  const closeServer = () => {
    const current = server
    server = null
    boundPort = 0
    boundAddress = ''
    if (!current) return
    try {
      current.close()
    } catch {
      /* already closing */
    }
    // A connection still open keeps `close()` pending; drop it rather than leak
    // a listener nobody can reach any more.
    try {
      current.closeAllConnections?.()
    } catch {
      /* not available on this Node */
    }
  }

  const respondNotFound = (response) => {
    sendDocument(response, 404, 'text/html', '<!DOCTYPE html><meta charset="utf-8"><p>link expired or unknown</p>')
  }

  const serveShare = (request, response) => {
    if (request.method !== 'GET') {
      response.writeHead(405, { allow: 'GET' })
      response.end()
      return
    }
    const url = requestUrl(request)
    const params = url.searchParams
    // `/dsh-share/s/<token>`; a bare `/` is not a share and must not leak one.
    const match = /^\/dsh-share\/s\/([A-Za-z0-9_-]{8,})$/.exec(url.pathname)
    const token = match ? match[1] : ''
    const share = token ? shares.get(token) : undefined
    if (!share || share.expiresAt <= Date.now()) {
      if (share) stopShare(token)
      respondNotFound(response)
      return
    }
    sendHtml(
      response,
      200,
      share.html,
      wantsDownload(params) ? share.fileName : undefined,
      wantsDownload(params) ? share.asciiFileName : undefined,
    )
  }

  /** Start the listener once, on all interfaces, with an OS-assigned port. */
  const ensureServer = () =>
    new Promise((resolvePromise, rejectPromise) => {
      if (server) {
        resolvePromise({ port: boundPort, address: boundAddress })
        return
      }
      const created = createServer((request, response) => {
        try {
          serveShare(request, response)
        } catch (error) {
          try {
            sendDocument(response, 500, 'text/html', `<!DOCTYPE html><meta charset="utf-8"><p>${escapeHtml(String(error?.message ?? error))}</p>`)
          } catch {
            /* the socket is already gone */
          }
        }
      })
      created.on('error', (error) => {
        server = null
        boundPort = 0
        boundAddress = ''
        rejectPromise(error)
      })
      created.listen({ port: 0, host: '0.0.0.0', exclusive: true }, () => {
        const info = created.address()
        if (!info || typeof info === 'string') {
          try {
            created.close()
          } catch {
            /* nothing to close */
          }
          rejectPromise(new Error('the LAN listener has no port'))
          return
        }
        server = created
        boundPort = info.port
        // `0.0.0.0` is not an address a reader can type; the useful base is the
        // first real interface, and `/api/analysis` reports them all.
        boundAddress = '0.0.0.0'
        resolvePromise({ port: boundPort, address: boundAddress })
      })
    })

  const lanStartRoute = async (request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(405, { allow: 'POST' })
      response.end()
      return
    }
    let body
    try {
      body = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: `invalid request body: ${error?.message ?? error}` })
      return
    }
    const params = new URLSearchParams()
    if (body?.sessionId) params.set('sessionId', String(body.sessionId))
    if (body?.lang) params.set('lang', String(body.lang))
    const resolved = await resolve(response, params)
    if (!resolved) return
    if (shares.size >= LAN_MAX_SHARES) {
      sendJson(response, 429, { ok: false, error: `at most ${LAN_MAX_SHARES} links at a time; stop one first` })
      return
    }
    const minutes = Math.min(
      LAN_MAX_MINUTES,
      Math.max(1, Number(body?.minutes) || LAN_DEFAULT_MINUTES),
    )
    let html
    let fileName
    let asciiName
    try {
      const { analysis } = resolved
      html = renderPage(analysis, resolved.labels)
      fileName = fileNameFor(analysis, resolved.labels, 'html')
      asciiName = asciiFileName(fileName, resolved.labels)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: `cannot render the share page: ${error?.message ?? error}` })
      return
    }
    let bound
    try {
      bound = await ensureServer()
    } catch (error) {
      sendJson(response, 500, {
        ok: false,
        error: `cannot listen for LAN readers: ${error?.message ?? error}`,
      })
      return
    }
    const token = randomBytes(18).toString('base64url')
    const expiresAt = Date.now() + minutes * 60 * 1000
    const timer = setTimeout(() => stopShare(token), expiresAt - Date.now())
    if (typeof timer.unref === 'function') timer.unref()
    shares.set(token, {
      html,
      fileName,
      asciiFileName: asciiName,
      expiresAt,
      timer,
      sessionId: resolved.analysis.session.id,
    })

    const addresses = lanAddresses()
    sendJson(response, 200, {
      ok: true,
      token,
      port: bound.port,
      minutes,
      expiresAt,
      addresses,
      // The first address is the best guess; the rest are offered as alternatives
      // because a machine with WSL, a VPN and Wi-Fi exposes several.
      url: addresses.length ? `${baseUrlFor(addresses[0])}/dsh-share/s/${token}` : '',
      urls: addresses.map((address) => `${baseUrlFor(address)}/dsh-share/s/${token}`),
      downloadUrl: addresses.length
        ? `${baseUrlFor(addresses[0])}/dsh-share/s/${token}?download=1`
        : '',
    })
  }

  const lanStopRoute = async (request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(405, { allow: 'POST' })
      response.end()
      return
    }
    let body
    try {
      body = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: `invalid request body: ${error?.message ?? error}` })
      return
    }
    const token = String(body?.token ?? '').trim()
    if (!token) {
      sendJson(response, 400, { ok: false, error: 'token is required' })
      return
    }
    sendJson(response, 200, { ok: true, stopped: stopShare(token), remaining: shares.size })
  }

  const lanStatusRoute = (request, response) => {
    if (request.method !== 'GET') {
      response.writeHead(405, { allow: 'GET' })
      response.end()
      return
    }
    sendJson(response, 200, {
      ok: true,
      listening: Boolean(server),
      port: boundPort,
      addresses: server ? lanAddresses() : [],
      shares: [...shares.entries()].map(([token, share]) => ({
        token,
        expiresAt: share.expiresAt,
        fileName: share.fileName,
        sessionId: share.sessionId,
        urls: lanAddresses().map((address) => `${baseUrlFor(address)}/dsh-share/s/${token}`),
      })),
    })
  }

  ctx.effect(() => {
    const disposers = [
      ctx.webServer.register({ kind: 'exact', path: `${ROUTE_PREFIX}/api/analysis`, handler: analysisRoute }),
      ctx.webServer.register({ kind: 'exact', path: `${ROUTE_PREFIX}/page`, handler: pageRoute }),
      ctx.webServer.register({ kind: 'exact', path: `${ROUTE_PREFIX}/md`, handler: markdownRoute }),
      ctx.webServer.register({ kind: 'exact', path: `${ROUTE_PREFIX}/api/lan/start`, handler: lanStartRoute }),
      ctx.webServer.register({ kind: 'exact', path: `${ROUTE_PREFIX}/api/lan/stop`, handler: lanStopRoute }),
      ctx.webServer.register({ kind: 'exact', path: `${ROUTE_PREFIX}/api/lan/status`, handler: lanStatusRoute }),
    ]
    return () => {
      for (const dispose of disposers) {
        try {
          dispose?.()
        } catch {
          /* already gone */
        }
      }
      for (const token of [...shares.keys()]) stopShare(token)
      closeServer()
    }
  }, 'dsh-share: routes')
}
