'use client'

import { useEffect, useRef } from 'react'

interface Star {
  x: number
  y: number
  r: number
  vx: number
  vy: number
  alpha: number
}

export default function StarField({ count = 100 }: { count?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let w = 0
    let h = 0
    let raf = 0

    const resize = () => {
      w = canvas.width = canvas.offsetWidth
      h = canvas.height = canvas.offsetHeight
    }
    resize()
    window.addEventListener('resize', resize)

    const stars: Star[] = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: Math.random() * 1.25 + 0.25,
      vx: (Math.random() - 0.5) * 0.07,
      vy: -(Math.random() * 0.1 + 0.02),
      alpha: Math.random() * 0.75 + 0.2,
    }))

    const LINK = 120

    const draw = () => {
      ctx.clearRect(0, 0, w, h)

      // Constellation lines
      for (let i = 0; i < stars.length; i++) {
        for (let j = i + 1; j < stars.length; j++) {
          const d = Math.hypot(stars[i].x - stars[j].x, stars[i].y - stars[j].y)
          if (d < LINK) {
            const a = (0.09 * (1 - d / LINK)).toFixed(3)
            ctx.beginPath()
            ctx.strokeStyle = `rgba(200,118,61,${a})`
            ctx.lineWidth = 0.5
            ctx.moveTo(stars[i].x, stars[i].y)
            ctx.lineTo(stars[j].x, stars[j].y)
            ctx.stroke()
          }
        }
      }

      // Stars
      for (const s of stars) {
        // Ember halo for bright stars
        if (s.alpha > 0.6) {
          const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r * 5)
          g.addColorStop(0, 'rgba(255,107,53,0.10)')
          g.addColorStop(1, 'transparent')
          ctx.beginPath()
          ctx.arc(s.x, s.y, s.r * 5, 0, Math.PI * 2)
          ctx.fillStyle = g
          ctx.fill()
        }

        // Core star
        ctx.beginPath()
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(247,240,224,${s.alpha.toFixed(2)})`
        ctx.fill()

        // Drift
        s.x += s.vx
        s.y += s.vy
        if (s.y < -5) { s.y = h + 5; s.x = Math.random() * w }
        if (s.x < -5) s.x = w + 5
        if (s.x > w + 5) s.x = -5
      }

      raf = requestAnimationFrame(draw)
    }

    draw()
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
    }
  }, [count])

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 w-full h-full pointer-events-none"
      style={{ opacity: 0.55 }}
    />
  )
}
