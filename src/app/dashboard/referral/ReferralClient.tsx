'use client'

import { useState } from 'react'

export default function ReferralClient({ link, code }: { link: string; code: string }) {
  const [copied, setCopied] = useState<'link' | 'code' | null>(null)

  async function copy(value: string, kind: 'link' | 'code') {
    await navigator.clipboard.writeText(value)
    setCopied(kind)
    setTimeout(() => setCopied(null), 1500)
  }

  return (
    <div className="mt-3 space-y-3">
      <div>
        <div className="text-xs text-zinc-500 mb-1">Referral link</div>
        <div className="flex gap-2">
          <input readOnly value={link} className="input font-mono text-sm" />
          <button onClick={() => copy(link, 'link')} className="btn btn-secondary">
            {copied === 'link' ? '✓ Copied' : 'Copy'}
          </button>
        </div>
      </div>
      <div>
        <div className="text-xs text-zinc-500 mb-1">Referral code</div>
        <div className="flex gap-2">
          <input readOnly value={code} className="input font-mono text-sm w-48" />
          <button onClick={() => copy(code, 'code')} className="btn btn-secondary">
            {copied === 'code' ? '✓ Copied' : 'Copy'}
          </button>
        </div>
      </div>
    </div>
  )
}
