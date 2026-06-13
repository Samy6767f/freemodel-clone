import { requireAdmin } from '@/lib/auth'
import SkillsClient from './SkillsClient'

export default async function SkillsPage() {
  await requireAdmin()
  return (
    <div className="space-y-6">
      <div>
        <div className="eyebrow mb-2">admin · skills</div>
        <h1 className="display text-4xl">
          Skill <span className="italic text-gold">Library.</span>
        </h1>
        <p className="mt-2 text-sm text-ivory/55 max-w-2xl">
          Skills are synthesised automatically after each Observer cycle. The Doorman
          scores all test prompts and picks the most valuable one. The Synthesiser then
          generates an expert-level skill definition that is injected into the AI's
          system prompt whenever a matching user query arrives.
        </p>
      </div>
      <SkillsClient />
    </div>
  )
}
