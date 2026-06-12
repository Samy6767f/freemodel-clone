export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startAiObserverLoop } = await import('./lib/aiObserver')
    startAiObserverLoop()
  }
}
