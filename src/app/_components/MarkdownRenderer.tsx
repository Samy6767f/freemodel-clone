'use client'

import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import CodeBlock from './CodeBlock'

/** Markdown → styled JSX, tuned for council answers.
 *  All special card fences (weather, crypto, sports, etc.) are removed —
 *  the model now answers in plain prose which is more accurate and reliable. */
export default function MarkdownRenderer({ source, isStreaming = false }: { source: string; isStreaming?: boolean }) {
  // Strip all card fences — they produced stale/wrong data. Replace with nothing
  // so the surrounding prose answer is shown cleanly.
  const CARD_FENCE_RE = /```(?:weather|crypto|currency|sports|timezone|wiki|math|calc)\n[\s\S]*?```/g
  // Also strip unlabeled ok:true JSON blocks (ghost cards from old answers)
  const RAW_JSON_FENCE_RE = /```\n\{"ok":true[\s\S]*?```/g
  const cleaned = isStreaming
    ? source
        .replace(CARD_FENCE_RE, '')
        .replace(RAW_JSON_FENCE_RE, '')
        .trim()
    : source
        .replace(CARD_FENCE_RE, '')
        .replace(RAW_JSON_FENCE_RE, '')
        .trim()

  return (
    <div className="prose-achilles">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h1 className="display text-2xl text-gold mt-6 mb-3">{children}</h1>,
          h2: ({ children }) => <h2 className="display text-xl text-gold mt-5 mb-2.5">{children}</h2>,
          h3: ({ children }) => <h3 className="font-semibold text-bronze mt-4 mb-2 tracking-tight">{children}</h3>,
          h4: ({ children }) => <h4 className="font-semibold text-ivory/90 mt-3 mb-1.5">{children}</h4>,
          p:  ({ children }) => <p  className="text-ivory/85 leading-relaxed my-2.5">{children}</p>,
          strong: ({ children }) => <strong className="text-ivory font-semibold">{children}</strong>,
          em:     ({ children }) => <em className="text-gold/90 italic">{children}</em>,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer noopener"
               className="text-gold underline decoration-bronze/40 underline-offset-2 hover:text-ivory hover:decoration-gold">
              {children}
            </a>
          ),
          ul: ({ children }) => <ul className="list-disc pl-6 my-3 space-y-1 marker:text-bronze">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal pl-6 my-3 space-y-1 marker:text-bronze">{children}</ol>,
          li: ({ children }) => <li className="text-ivory/85 leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-3 pl-4 border-l-2 border-bronze/50 text-ivory/65 italic">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-6 border-0 h-px bg-gradient-to-r from-transparent via-bronze/40 to-transparent" />,
          table: ({ children }) => (
            <div className="my-3 rounded-lg border border-border/60 overflow-hidden">
              <table className="w-full text-sm">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-bg/60 text-[10px] font-mono uppercase tracking-widest text-ivory/45">{children}</thead>,
          tr:  ({ children }) => <tr className="border-t border-border/40">{children}</tr>,
          th:  ({ children }) => <th className="text-left py-2 px-3 font-normal">{children}</th>,
          td:  ({ children }) => <td className="py-2 px-3 text-ivory/80">{children}</td>,
          code: ({ className, children, ...props }) => {
            const text = String(children).replace(/\n$/, '')
            const m = /language-(\w+)/.exec(className ?? '')
            const isFenced = Boolean(m) || text.includes('\n')
            if (!isFenced) {
              return (
                <code
                  className="font-mono text-[0.88em] px-1.5 py-0.5 rounded border border-border/60 bg-bg/60 text-gold"
                  {...props}
                >
                  {children}
                </code>
              )
            }
            return <CodeBlock lang={m?.[1] ?? 'text'}>{text}</CodeBlock>
          },
          pre: ({ children }) => <>{children}</>,
        }}
      >
        {cleaned}
      </ReactMarkdown>
    </div>
  )
}
