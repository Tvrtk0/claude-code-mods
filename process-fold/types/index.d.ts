// What the plan-steps wrap_up call said of a finished turn, as asked.
export type Wrap = {
  done: string[]
  tested: string
  forYou: string
  next: string[]
}

export type FoldTurn = {
  id: string
  done: boolean
  // Each step's text that came before more tool calls, whitespace collapsed.
  interim: string[]
  // The turn's answer: the last step's text, whitespace collapsed.
  final: string
  tools: string[]
  // Absent on a turn that made no wrap_up call, and on turns stored before it was kept.
  wrap?: Wrap
  // The plan as the turn last set it; absent on a turn with none.
  plan?: PlanStep[]
}

export type FoldMode = 'fold' | 'show'

export type PlanStep = {
  title: string
  status: 'pending' | 'active' | 'done' | 'failed'
  // For a done or failed step: one short line of what it found or changed.
  result?: string
}

// The plan as the plan-steps tool last set it, and the turn that set it.
export type Plan = { turn: string; steps: PlanStep[] }

declare module 'claude-code' {
  interface PluginState {
    'process-fold': {
      turns: Shaped<FoldTurn[]>
      mode: Shaped<FoldMode>
      plan: Shaped<Plan | null>
      // What the running turn does now: its last line between tools, or its last tool.
      doing: Shaped<string>
      // The finished turns whose plan is unfolded above their answer.
      open: Shaped<string[]>
      // The working line's loader frame and the time since the running turn began.
      tick: Shaped<{ frame: number; elapsedMs: number }>
      // Tokens the running turn's answers have written so far.
      tokens: Shaped<{ turn: string; n: number }>
    }
  }
}
