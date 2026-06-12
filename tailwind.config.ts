import type { Config } from 'tailwindcss'

const config: Config = {
  content: ['./src/**/*.{ts,tsx,js,jsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Deep, slightly-warm black so the bronze/gold accents glow
        bg:      '#08070a',
        panel:   '#0f0e12',
        panel2:  '#15131a',
        border:  '#26222d',
        borderHi:'#3a3344',
        muted:   '#8a8595',
        // Achilles palette — bronze + ember + parchment
        accent:  '#ff6b35',   // ember
        bronze:  '#c8763d',   // bronze
        gold:    '#f0c87d',   // gold leaf
        ivory:   '#f7f0e0',   // parchment text
        success: '#34d399',
        danger:  '#f87171',
        info:    '#8ab4f8',
      },
      fontFamily: {
        sans:    ['var(--font-sans)', 'ui-sans-serif', 'system-ui', '-apple-system', 'sans-serif'],
        mono:    ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
        display: ['var(--font-display)', 'serif'],
      },
      backgroundImage: {
        // Subtle parchment grain that doesn't overpower text
        grain: "url(\"data:image/svg+xml;utf8,<svg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.8 0 0 0 0 0.5 0 0 0 0 0.25 0 0 0 0.04 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")",
        radial: 'radial-gradient(circle at 30% 20%, rgba(255,107,53,0.18), transparent 50%), radial-gradient(circle at 80% 60%, rgba(200,118,61,0.12), transparent 60%)',
      },
      boxShadow: {
        glow:     '0 0 0 1px rgba(255,107,53,0.30), 0 8px 40px -4px rgba(255,107,53,0.15)',
        glowGold: '0 0 0 1px rgba(240,200,125,0.30), 0 8px 40px -4px rgba(240,200,125,0.15)',
        card:     '0 1px 0 rgba(255,255,255,0.04) inset, 0 8px 30px -8px rgba(0,0,0,0.6)',
      },
      keyframes: {
        pulseGlow: {
          '0%,100%': { boxShadow: '0 0 0 0 rgba(255,107,53,0.5)' },
          '50%':     { boxShadow: '0 0 0 8px rgba(255,107,53,0)' },
        },
        shimmer: {
          '0%':   { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        floaty: {
          '0%,100%': { transform: 'translateY(0)' },
          '50%':     { transform: 'translateY(-4px)' },
        },
        sweep: {
          '0%':   { transform: 'translateX(-100%)' },
          '100%': { transform: 'translateX(200%)' },
        },
      },
      animation: {
        'pulse-glow': 'pulseGlow 2s ease-in-out infinite',
        'shimmer':    'shimmer 2.4s linear infinite',
        'floaty':     'floaty 4s ease-in-out infinite',
        'sweep':      'sweep 2.2s ease-in-out infinite',
      },
    },
  },
  plugins: [],
}

export default config
