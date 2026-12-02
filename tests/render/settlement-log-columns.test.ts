import { describe, expect, it } from 'vitest'

import { settlementActionShortOf } from '@/render/settlement-log-columns'

describe('p22 战报第三列（动作短名）', () => {
  it('同属战斗阶段，炮击 / 战斗分开写', () => {
    expect(settlementActionShortOf('barrageDice', 'combat')).toBe('炮击')
    expect(settlementActionShortOf('combatDice', 'combat')).toBe('战斗')
  })

  it('空中任务结算写“轰炸”，移动写“移动”', () => {
    expect(settlementActionShortOf('airMissionResolve', 'movement')).toBe('轰炸')
    expect(settlementActionShortOf('move', 'movement')).toBe('移动')
  })

  it('动作认不出时退回阶段短名，阶段也没有才用破折号', () => {
    expect(settlementActionShortOf('notARealAction', 'reinforcement')).toBe('增援')
    expect(settlementActionShortOf('notARealAction', '')).toBe('—')
  })
})
