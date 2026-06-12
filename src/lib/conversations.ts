// Conversation memory helpers — shared by playground + /v1/* endpoints.
//
// "Memory" here means: persist the user's turns and the assistant's reply
// against a Conversation row so we can prepend the prior history on the
// next call. This is the difference between "talking to a goldfish every
// turn" and "talking to Claude": flagship UX keeps context, we should too.
//
// Both API SDK callers (who pass `conversation_id` in the body) and the
// playground (which keeps the id in component state) hit the same code.

import { prisma } from './db'
import type { ChatMessage } from './providers'

const MAX_HISTORY_TURNS = 20  // last 20 messages; trims input bloat.
const MAX_HISTORY_CHARS = 24_000  // hard cap so we don't blow a model's window.

export type ConvCtx = {
  conversationId: string
  isNew: boolean
}

/** Resolve or create a conversation. Pass `requested='new'` (or omit) to
 *  always start fresh. Pass an existing id to continue it (validated to
 *  belong to the same user). Returns the id + a flag so callers know
 *  whether to emit it to the client as a new id worth remembering. */
export async function resolveConversation(opts: {
  userId: number
  apiKeyId?: number | null
  requested?: string | null
}): Promise<ConvCtx> {
  const { userId, apiKeyId, requested } = opts

  if (requested && requested !== 'new') {
    const existing = await prisma.conversation.findUnique({ where: { id: requested } })
    if (existing && existing.userId === userId) {
      return { conversationId: existing.id, isNew: false }
    }
    // Wrong owner or missing — silently mint a new one rather than 404, so
    // a stale browser tab just starts a new thread instead of breaking.
  }

  const created = await prisma.conversation.create({
    data: { userId, apiKeyId: apiKeyId ?? null },
  })
  return { conversationId: created.id, isNew: true }
}

/** Load the last N messages of a conversation, as council ChatMessage[]. */
export async function loadHistory(conversationId: string): Promise<ChatMessage[]> {
  const rows = await prisma.convMessage.findMany({
    where: { conversationId },
    orderBy: { createdAt: 'desc' },
    take: MAX_HISTORY_TURNS,
  })
  // Reverse: oldest → newest.
  rows.reverse()
  // Soft char-cap from the start of the list (drop oldest if too long).
  let total = 0
  const kept: ChatMessage[] = []
  for (let i = rows.length - 1; i >= 0; i--) {
    const len = rows[i].content.length
    if (total + len > MAX_HISTORY_CHARS) break
    total += len
    kept.unshift({ role: rows[i].role as ChatMessage['role'], content: rows[i].content })
  }
  return kept
}

/** Append a user turn + an assistant turn to a conversation. Fire-and-forget
 *  is fine for the callers — failures here just mean the next turn lacks
 *  context, not a request error. */
/** Build a compact, useful conversation title from the user's first prompt.
 *  Drops leading filler ("can you", "please", "i want to"), capitalizes, and
 *  caps at ~50 chars at a word boundary. Never sets an empty title. */
function buildTitle(userContent: string): string {
  let s = userContent.trim().replace(/\s+/g, ' ')
  if (!s) return 'New conversation'
  // Strip common filler openings.
  s = s.replace(/^(?:can\s+you\s+(?:please\s+)?|please\s+|could\s+you\s+|i\s+(?:want|need|would\s+like)\s+to\s+|hey\s+|hi[, ]\s*|help\s+me\s+|tell\s+me\s+(?:about\s+)?|what(?:'s| is)\s+|how\s+(?:do|can)\s+i\s+)/i, '')
  s = s.charAt(0).toUpperCase() + s.slice(1)
  if (s.length <= 50) return s
  // Trim at word boundary near 50 chars.
  const cut = s.slice(0, 50)
  const lastSpace = cut.lastIndexOf(' ')
  return (lastSpace > 25 ? cut.slice(0, lastSpace) : cut) + '…'
}

export async function saveTurn(opts: {
  conversationId: string
  userContent: string
  assistantContent: string
}): Promise<void> {
  const { conversationId, userContent, assistantContent } = opts
  // Skip storing when the assistant returned nothing — these are the "(no
  // answer)" empties that clutter the sidebar.
  if (!assistantContent || !assistantContent.trim()) return
  await prisma.$transaction([
    prisma.convMessage.create({
      data: { conversationId, role: 'user', content: userContent.slice(0, 100_000) },
    }),
    prisma.convMessage.create({
      data: { conversationId, role: 'assistant', content: assistantContent.slice(0, 100_000) },
    }),
    prisma.conversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    }),
  ])
  // Set the title from the FIRST user message only (idempotent — only if null).
  const conv = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { title: true } })
  if (!conv?.title) {
    await prisma.conversation.update({
      where: { id: conversationId },
      data: { title: buildTitle(userContent) },
    }).catch(() => {})
  }
}

/** Merge prior history + the caller's new messages into one ChatMessage[]
 *  ready to hand to the router/council. The caller's new messages WIN over
 *  any duplicate roles in history — clients always own their last turn. */
export function mergeWithHistory(history: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  // Strip any prior system messages out of history (we'll let the personas
  // module add the proper system at council time).
  const cleanHistory = history.filter((m) => m.role !== 'system')
  return [...cleanHistory, ...incoming]
}
