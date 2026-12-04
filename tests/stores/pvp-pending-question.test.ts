import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import type { SessionQuestion } from '@/engine/session-types'
import type { GameSession } from '@/engine/state-types'
import { useGameSessionStore } from '@/stores'

/**
 * 联机 · **待答题不得被“降级副本”抹掉**（2026-12-05 PVP 实测回归）
 *
 * ## 钉住的事故
 *   turn 5→6 翻面后，房间里的 `status` 是 `{ form:'awaiting', question: 2.3 先手 }`。
 *   接收端（非写方）本机副本一度只剩 `{ form:'awaiting' }`，它下一次发布就用这份副本
 *   **覆盖**了房间里的正确包，双端都没题可答、也都不满足推进条件 ⇒ 对局死在回合开局。
 *
 * ## 两条防线（本文件逐条断言）
 *   | 防线 | 位置 | 契约 |
 *   |---|---|---|
 *   | ① 整份替换 | `applyOnlineState` → `session.adoptSession` | 同步进来的是引擎产物，按整份会话对象落值，不做深合并 |
 *   | ② 发布前补题 | `online.ts#publishNow` → `session.restorePendingQuestion` | 房间里还有题、本机 awaiting 却丢了题 ⇒ 补回；已作答（advancing）时不复活 |
 */

const QUESTION: SessionQuestion = {
  id: 'initiative',
  kind: 'initiative',
  rule: '2.3',
  responder: 'soviet',
  prompt: '苏联方先手判定胜出：选择本回合先手或后手',
  options: [
    { id: 'first', label: '先手（本方先行动）' },
    { id: 'second', label: '后手（对手先行动）' },
  ],
  payload: { chooser: 'soviet' },
} as unknown as SessionQuestion

function stubSession(status: GameSession['status']): GameSession {
  return { status } as unknown as GameSession
}

/** 事故现场那份“只剩 form”的降级副本——类型上不合法，正是缺陷的样子 */
const DEGRADED = { form: 'awaiting' } as unknown as GameSession['status']

describe('联机 · 待答题往返', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('发布前补题：本机 awaiting 但丢了 question ⇒ 补回房间里的题', () => {
    const session = useGameSessionStore()
    session.adoptSession(stubSession(DEGRADED))
    expect(session.question).toBeUndefined()

    const restored = session.restorePendingQuestion(QUESTION)
    expect(restored).toBe(true)
    expect(session.session?.status.form).toBe('awaiting')
    expect(session.question?.id).toBe('initiative')
    expect(session.question?.responder).toBe('soviet')
  })

  it('不复活已答过的题：本机已 advancing 时补题是空操作', () => {
    const session = useGameSessionStore()
    session.adoptSession(stubSession({ form: 'advancing' }))

    expect(session.restorePendingQuestion(QUESTION)).toBe(false)
    expect(session.session?.status.form).toBe('advancing')
    expect(session.question).toBeNull()
  })

  it('本机题还在时不动它（不拿旧题盖新题）', () => {
    const session = useGameSessionStore()
    session.adoptSession(stubSession({ form: 'awaiting', question: QUESTION }))

    expect(session.restorePendingQuestion(QUESTION)).toBe(false)
    expect(session.question?.id).toBe('initiative')
  })

  it('整份替换：同步包里带的题原样落到本机，不被上一次的旧副本合并掉', () => {
    const session = useGameSessionStore()
    /* 本机先落一份“降级副本”——事故现场就是这样：status 只剩 form */
    session.adoptSession(stubSession({ form: 'advancing' }))

    /* 联机同步进来的是完整会话对象（applyOnlineState 现在整份替换） */
    session.adoptSession(stubSession({ form: 'awaiting', question: QUESTION }))

    expect(session.session?.status.form).toBe('awaiting')
    expect(session.question?.id).toBe('initiative')
  })
})
