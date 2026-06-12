'use client'

export type WikiCardData = {
  ok: boolean
  title?: string
  description?: string
  extract?: string
  thumbnail?: string | null
  url?: string
  error?: string
}

export default function WikiCard({ data }: { data: WikiCardData }) {
  if (!data?.ok || !data.title) {
    return (
      <div className="my-3 rounded-xl border border-border/60 bg-bg/60 px-4 py-3 text-sm text-ivory/70">
        No Wikipedia article found.
      </div>
    )
  }

  return (
    <div className="my-3 rounded-2xl border border-border/60 bg-bg/60 overflow-hidden">
      <div className="flex gap-4 p-4">
        {/* Thumbnail */}
        {data.thumbnail && (
          <div className="flex-shrink-0">
            <img
              src={data.thumbnail}
              alt={data.title}
              className="w-20 h-20 object-cover rounded-xl border border-border/40 bg-bg/80"
              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
            />
          </div>
        )}

        {/* Text */}
        <div className="flex-1 min-w-0">
          <div className="text-gold font-semibold text-base leading-tight">{data.title}</div>
          {data.description && (
            <div className="text-xs text-bronze/80 mt-0.5 italic">{data.description}</div>
          )}
          {data.extract && (
            <p className="text-ivory/70 text-sm leading-relaxed mt-2 line-clamp-3">{data.extract}</p>
          )}
        </div>
      </div>

      {data.url && (
        <div className="border-t border-border/40 px-4 py-2 flex items-center justify-between">
          <div className="text-[10px] text-ivory/35 font-mono uppercase tracking-widest">Wikipedia</div>
          <a
            href={data.url}
            target="_blank"
            rel="noreferrer noopener"
            className="text-[10px] text-gold/60 hover:text-gold underline underline-offset-2"
          >
            Read more →
          </a>
        </div>
      )}
    </div>
  )
}
