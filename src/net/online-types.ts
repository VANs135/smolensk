import type { SaveHotseatMode } from '@/engine/save-file'
import type { Side } from '@/data'

/**
 * 联机协议（页面侧）
 *
 * 第一版不把规则引擎搬到服务端：房间只保存一份**完整对局状态**，双方各自在本机拥有
 * 同一份 store 状态。写房间用 `seq` 做 CAS，读房间用轮询；谁的操作在自己的回合内，
 * 谁才提交。玩家可信、无服务端反作弊（用户 2026-11-27 口径）。
 *
 * v4：增加 2v2 `team-pvp` 四席房与每席 `seatSecret`；协议头随之升到 4。
 */
export const ONLINE_PROTOCOL_VERSION = 4

/** 联机里的阵营与引擎 `Side` 同义；单独取别名方便协议层阅读。 */
export type OnlineSide = Side

/** 房间模式；缺省 `duel` 兼容旧双人房。 */
export type OnlineRoomMode = 'duel' | 'team-pvp'

/**
 * 2v2 防空拦截的应答模式。
 *
 * `primary`（默认）：只问守方固定北席，一人表态后直接收束；
 * `both`：北席先答，再问同方另一席；两席都接受仍由北席二选一。
 */
export type OnlineTeamInterceptionMode = 'primary' | 'both'

export const DEFAULT_ONLINE_TEAM_INTERCEPTION_MODE: OnlineTeamInterceptionMode = 'primary'

export const ONLINE_SEATS = [
  'axis-hoth',
  'axis-guderian',
  'soviet-western',
  'soviet-reserve',
] as const

export type OnlineSeatId = (typeof ONLINE_SEATS)[number]

/** 席位静态信息：阵营、南北指挥与界面标签。 */
export const ONLINE_SEAT_META: Readonly<
  Record<
    OnlineSeatId,
    { side: OnlineSide; command: 'north' | 'south'; label: string; commandLabel: string }
  >
> = {
  'axis-hoth': {
    side: 'axis',
    command: 'north',
    label: '第3装甲集群（霍特）',
    commandLabel: '轴心北',
  },
  'axis-guderian': {
    side: 'axis',
    command: 'south',
    label: '第2装甲集群（古德里安）',
    commandLabel: '轴心南',
  },
  'soviet-western': {
    side: 'soviet',
    command: 'north',
    label: '西方面军',
    commandLabel: '苏联北',
  },
  'soviet-reserve': {
    side: 'soviet',
    command: 'south',
    label: '预备方面军',
    commandLabel: '苏联南',
  },
}

/** 房间公开席位：不含 `secret`。 */
export interface OnlineTeamSeat {
  seatId: OnlineSeatId
  /** 真人玩家；AI / 同方兼控席为 null（座位仍算已占用） */
  playerId: string | null
  side: OnlineSide
  command: 'north' | 'south'
  /** 房主客户端代打的 AI 席；只会在整方都无人时出现 */
  ai?: boolean
  /** 同方唯一人类代打本方另一席（在线版「单人控两席」） */
  proxy?: boolean
  /** `proxy` 席由哪一席的人类代打；AI 席不发送 */
  proxyOf?: OnlineSeatId
}

/** 该席是否已有操作者（真人 / AI / 同方兼控都算）；空席才返回 false。 */
export function onlineTeamSeatOccupied(seat: OnlineTeamSeat): boolean {
  return typeof seat.playerId === 'string' || seat.ai === true || seat.proxy === true
}

/**
 * 同方另一名**独立操作者**的席（真人或 AI 补位席）；没有就返回主席本身。
 *
 * 14.5 两席询问（`ask-primary` → `ask-secondary`）要问的是“两个能各自表态的人”：
 * · AI 补位席 `playerId` 是 null、以 `ai: true` 占座 —— 它是独立的对手方，必须问；
 *   旧判据只看 `playerId`，AI 席会被当成不存在，第一席一放弃就直接收束（真机已复现）。
 * · 同方兼控席（`proxy`）是同一个真人在操作两席，仍按单席问一次。
 */
export function teamOtherActorSeat(
  seatId: OnlineSeatId,
  seats: readonly OnlineTeamSeat[],
): OnlineSeatId {
  const side = ONLINE_SEAT_META[seatId].side
  const other = seats.find(
    (seat) =>
      ONLINE_SEAT_META[seat.seatId].side === side &&
      seat.seatId !== seatId &&
      (typeof seat.playerId === 'string' || seat.ai === true),
  )
  return other?.seatId ?? seatId
}

/**
 * 拦截询问的第二席。
 *
 * `primary` 模式把第一应答席（守方固定北席）本身当作“第二席”，
 * `teamInterceptionAfterResponse` 会因此直接收束为 `done`；`both` 模式才返回
 * 同方另一名独立操作者。旧房间没有 `interceptionMode` 字段时按 `both` 处理，
 * 避免存档里的 `ask-secondary` 被新默认值截断。
 */
export function teamInterceptionSecondarySeat(
  mode: OnlineTeamInterceptionMode | undefined,
  primarySeatId: OnlineSeatId,
  otherSeatId: OnlineSeatId,
): OnlineSeatId {
  return mode === 'primary' ? primarySeatId : otherSeatId
}

/** 普通环节第一窗口的基准方向：A/C 北、D 南、E 北、F 南、G 北。 */
const TEAM_FIRST_WINDOW_BASE: Readonly<Partial<Record<string, 'north' | 'south'>>> = {
  aircraftRefit: 'north',
  movement: 'north',
  supply: 'south',
  reaction: 'north',
  combat: 'south',
  exploitation: 'north',
}

/**
 * 2v2 普通环节第一窗口席的南北方向。
 *
 * A/C/E/G 基准北席、D/F 基准南席；同一阵营每过一个自己的玩家回合同方向反向一次。
 * `turn` 是双方各行动一次的完整对局回合，因此每一方的第 N 个玩家回合就是 `turn = N`，
 * 不能用先手方把两个阵营折进同一个 `ceil/floor` 序列。B 增援段不走这里，由
 * `reinforcementSeatId` 单窗口完成；H/PreTurn 等共享步骤默认北席。
 */
export function teamFirstWindowCommand(input: {
  side: OnlineSide
  phase: string
  turn: number
}): 'north' | 'south' {
  const base = TEAM_FIRST_WINDOW_BASE[input.phase] ?? 'north'
  if (input.turn % 2 === 0) return base === 'north' ? 'south' : 'north'
  return base
}

/** 防空拦截时某一席的应答与提名。 */
export interface OnlineTeamInterceptionResponse {
  seatId: OnlineSeatId
  declared: boolean
  /** `declared=true` 时提名的 1 架战斗机 */
  fighterId?: string
}

/** 2v2 叠加在主窗口上的交互指针；同一时间只允许一个。 */
export interface OnlineTeamInteraction {
  /** 交互实例 id；同一次交互的多次写入保持不变 */
  id?: string
  /** `combat` / `barrage` / `interception` 等，由客户端定义 */
  kind?: string
  initiatorSeatId: OnlineSeatId
  targetSeatId: OnlineSeatId
  /**
   * 参与本交互、需要看到同一份信息的席位。
   *
   * 战斗含攻方席、守方主席与混编守方从席；拦截含任务席、守方固定北席，`both`
   * 模式再加同方另一席。旧记录可省略；服务端只做席位合法性校验，不解释业务。
   */
  participantSeatIds?: OnlineSeatId[]
  /** 联合进攻时实际参战的所有攻方席（含发起席）；单席时省略 */
  attackerSeatIds?: OnlineSeatId[]
  /** 当前有权写房的席；防守方选择时为守方席 */
  activeSeatId: OnlineSeatId
  /** 既有战斗/轰炸步骤，或拦截询问步骤（`ask-primary` / `ask-secondary` / `choose-interceptor` / `done`） */
  step?: string
  /** 防空拦截时两席的应答与提名；按 `ask-primary`、`ask-secondary` 顺序保存 */
  interceptionResponses?: OnlineTeamInterceptionResponse[]
  /** 防空拦截时实际提名/驾驶拦截机的席 */
  interceptorSeatId?: OnlineSeatId
  /** 实际升空的 1 架拦截机 */
  interceptorUnitId?: string
}

/**
 * 防空拦截的一席应答。
 *
 * `ask-primary` 只接受第一应答席（守方固定北席）；`ask-secondary` 只接受同方
 * 另一席。两席都问是 `both` 模式；`primary` 模式把 `secondarySeatId` 传成第一
 * 应答席，第一次应答后直接收束为 `done`。两席都接受时进入 `choose-interceptor`，
 * 仍只升空 1 架。
 */
export function teamInterceptionAfterResponse(
  interaction: OnlineTeamInteraction,
  response: OnlineTeamInterceptionResponse,
  targetSeatId: OnlineSeatId,
  secondarySeatId: OnlineSeatId,
): OnlineTeamInteraction {
  const responses = [...(interaction.interceptionResponses ?? []), response]
  const accepted = responses.filter((item) => item.declared && item.fighterId !== undefined)
  const hasSecondary = secondarySeatId !== targetSeatId
  const nextStep =
    interaction.step === 'ask-primary' && hasSecondary
      ? 'ask-secondary'
      : interaction.step === 'ask-primary'
        ? 'done'
        : accepted.length >= 2
          ? 'choose-interceptor'
          : 'done'
  const onlyAccepted = nextStep === 'done' ? accepted[0] : undefined
  return {
    ...interaction,
    step: nextStep,
    activeSeatId: nextStep === 'ask-secondary' ? secondarySeatId : targetSeatId,
    interceptionResponses: responses,
    ...(onlyAccepted === undefined
      ? {}
      : {
          interceptorSeatId: onlyAccepted.seatId,
          interceptorUnitId: onlyAccepted.fighterId,
        }),
  }
}

/**
 * 两席都接受后由守方固定北席二选一；仍只升空 1 架。
 *
 * 若两席提名同一架，按北席的提名记（先找北席自己的应答）。
 */
export function teamInterceptionAfterChoice(
  interaction: OnlineTeamInteraction,
  fighterId: string,
  targetSeatId: OnlineSeatId,
): OnlineTeamInteraction {
  const responses = interaction.interceptionResponses ?? []
  const chosen =
    responses.find((item) => item.seatId === targetSeatId && item.fighterId === fighterId) ??
    responses.find((item) => item.fighterId === fighterId)
  return {
    ...interaction,
    step: 'done',
    activeSeatId: targetSeatId,
    ...(chosen === undefined
      ? {}
      : { interceptorSeatId: chosen.seatId, interceptorUnitId: fighterId }),
  }
}

/**
 * 2v2 轰炸每一步由哪一席操作。
 *
 * 10.0a 的列横移/地形与结果损失由**目标玩家**作答；宣布、付补给与掷骰由发起/开火席操作。
 * `done` 已无待办，仍归目标席收口，避免把最后一帧写权交回发起席。
 */
export function teamBarrageActiveSeat(
  step: string | undefined,
  initiatorSeatId: OnlineSeatId,
  targetSeatId: OnlineSeatId,
): OnlineSeatId {
  return step === 'shifts' || step === 'outcome' || step === 'done' ? targetSeatId : initiatorSeatId
}

/** 战斗交互里与席位判定有关的最小投影；避免 net 层依赖完整引擎状态。 */
export interface TeamCombatSeatState {
  step: string | undefined
  declaredAttackerArUnitId?: string
  supply?: {
    attacker: {
      paid: boolean
      requiredT: number
    }
  }
  resolution: {
    stage: string
  }
}

/**
 * 战斗主导席的上下文。
 *
 * `attackerSeatIds` / `defenderSeatIds` 是**按参战单位逐个列出**的席位（同一席会重复出现），
 * 主导席按单位数量判定；空数组表示该方没有参战单位，退回主位席。
 */
export interface TeamCombatSeatContext {
  attackerSeatIds?: readonly OnlineSeatId[]
  defenderSeatIds?: readonly OnlineSeatId[]
  retreatSide?: 'attacker' | 'defender' | null
  /**
   * 9.5 战斗补给是**两步**：攻方先确认，守方再确认。引擎只在两侧都确认后才落
   * `state.supply`，故在那之前 `state.supply` 为空；本机 store 的确认标记用来把那半个
   * 步骤判成“攻方已交棒”，否则指针会一直挂在本来的攻方席上（实测：真人攻确认后
   * 引擎等守方，而交互应答席仍是攻方席 ⇒ AI 守方永远拿不到窗口）。
   */
  attackerSupplyConfirmed?: boolean
  defenderSupplyConfirmed?: boolean
}

/**
 * 一方参战单位更多的席主导该方全部战果；只有单位数相同时才由主位席处理。
 *
 * 平局时若主位席本身在并列最多席里，就归主位；主位席不在并列最多席里（例如主位席没有
 * 参战单位）则按固定四席顺序取第一个最多席，避免把写权交给一个零单位席。
 */
export function teamCombatDominantSeat(
  seatIds: readonly OnlineSeatId[],
  mainSeatId: OnlineSeatId,
): OnlineSeatId {
  if (seatIds.length === 0) return mainSeatId
  const counts = new Map<OnlineSeatId, number>()
  for (const seatId of seatIds) counts.set(seatId, (counts.get(seatId) ?? 0) + 1)
  let max = 0
  for (const count of counts.values()) max = Math.max(max, count)
  const leaders = [...counts.entries()]
    .filter(([, count]) => count === max)
    .map(([seatId]) => seatId)
  if (leaders.length === 1) return leaders[0]!
  if (leaders.includes(mainSeatId)) return mainSeatId
  return ONLINE_SEATS.find((seatId) => leaders.includes(seatId)) ?? mainSeatId
}

/**
 * 2v2 战斗的当前应答席。
 *
 * 9.2 与 10.0a 同口径：每方由**该方参战单位更多的玩家**统一处理该方全部战果
 * （强制损失、选项损失、撤退、推进），不按单位拥有席拆子窗口；只有该方内部
 * 单位数量并列最多时才由该方主位席处理。`initiatorSeatId` / `targetSeatId` 只作为两方的主位兜底。
 */
export function teamCombatActiveSeat(
  state: TeamCombatSeatState,
  initiatorSeatId: OnlineSeatId,
  targetSeatId: OnlineSeatId,
  context: TeamCombatSeatContext = {},
): OnlineSeatId {
  const attackerSeatId = teamCombatDominantSeat(context.attackerSeatIds ?? [], initiatorSeatId)
  const defenderSeatId = teamCombatDominantSeat(context.defenderSeatIds ?? [], targetSeatId)
  if (state.step === 'declareTerrain') return defenderSeatId
  if (state.step === 'combatSupply') {
    const attackerDone =
      context.attackerSupplyConfirmed === true ||
      (state.supply !== undefined &&
        (state.supply.attacker.paid || state.supply.attacker.requiredT === 0))
    return attackerDone ? defenderSeatId : attackerSeatId
  }
  if (state.step === 'declareAr') {
    return state.declaredAttackerArUnitId === undefined ? attackerSeatId : defenderSeatId
  }
  const stage = state.resolution.stage
  if (stage === 'attackerLosses' || stage === 'attackerOptions') return attackerSeatId
  if (stage === 'defenderLosses' || stage === 'defenderOptions') return defenderSeatId
  if (state.step === 'retreat') {
    return context.retreatSide === 'defender' ? defenderSeatId : attackerSeatId
  }
  return attackerSeatId
}

/** 2v2 对局状态里的窗口指针；服务端只读它做写房闸门。 */
export interface OnlineTeamWindowState {
  /** 初设阶段唯一可写席 */
  setupSeatId?: OnlineSeatId
  /** B 增援段唯一可写席（首版尚未接线） */
  reinforcementSeatId?: OnlineSeatId
  /** 开局后当前环节窗口席 */
  turnSeatId?: OnlineSeatId | null
  /** 1=环节第一窗口，2=同方第二窗口 */
  windowIndex?: 1 | 2
  /** 本环节两窗口均已完成 */
  segmentDone?: boolean
  /** 环节指纹 `turn|side|phase`；变化时重置窗口 */
  segmentKey?: string
  /** 本方初设确认标记 */
  setupReadySides?: Partial<Record<OnlineSide, boolean>>
  /** 叠加在当前主窗口上的交互 */
  interaction?: OnlineTeamInteraction
  /** 已完成、供顶栏横幅续显的上一次拦截（不参与写权判定） */
  lastInteraction?: OnlineTeamInteraction
}

/**
 * 房间阶段
 *
 * `lobby`：已在开始台建房，但还没进入初设。此时没有会话，只同步“选了哪个剧本”；
 * `setup`：房主已进入初设，房间带完整初设状态。双方各自布设本方，按
 *   `setup.setupSideCursor` 的先后手交棒；此时 `session.session` 仍为 null；
 * `game`：双方完成初设并开局，房间带完整对局状态，双方进入棋桌。
 */
export type OnlineStage = 'lobby' | 'setup' | 'game'

/**
 * 选剧本前建立的空房间
 *
 * 用户 2026-11-27 口径：PVP 房间改在选剧本前创建，方便对方在大厅找房并加入。
 * 房间此时只同步房间头与已选剧本，不复制任何本机盘面。
 */
export interface OnlineLobbyState {
  stage: 'lobby'
  protocol: number
  dataVersion: string
  /** 已选剧本；未进入初设前为 null */
  scenarioId: string | null
}

/**
 * 初设 / 对局的公共状态
 *
 * 为什么不是只发 `SaveFile`：战斗现场（`combatState` / `combatInputs` / 守方地形与损失选择）
 * 明确不在存档内，而守方必须在自己的设备上完成这些步骤。故这里连同工作台/初设/模式一起
 * 复制。它只要求双方使用同一构建与同一 `DATA_VERSION`；不承诺跨版本回放。
 *
 * `setup` 阶段同样带完整状态：对方要能在自己的设备上完成本方初设，而不是看房主单机布完。
 */
export interface OnlineLiveStateBase {
  /** 协议版本；双方不一致直接拒收 */
  protocol: number
  /** 数据契约版本；不同构建的算子/剧本表不能互读 */
  dataVersion: string
  /** 剧本 id（冗余校验，防止把别的局塞进当前房间） */
  scenarioId: string
  /** `useGameSessionStore().$state` 的可序列化副本（不含本地存储适配器） */
  session: Record<string, unknown>
  /** `useWorkbenchStore().$state` 的可序列化副本（已剔除纯本地界面字段） */
  workbench: Record<string, unknown>
  /** `useSetupStore().$state` 的可序列化副本 */
  setup: Record<string, unknown>
  /** 对局组织方式；观察方由各客户端自己的 `mySide` 固定，不发 `viewerSide` */
  hotseat: {
    mode: SaveHotseatMode | null
    aiSide: Side | null
    setupLocked: boolean
    scriptedSide: Side | null
  }
  /** 2v2 窗口指针；`duel` 房间不发送。 */
  team?: OnlineTeamWindowState
}

/** 初设进行中：`session.session` 必须为 null，双方按初设游标各自布设本方。 */
export interface OnlineSetupState extends OnlineLiveStateBase {
  stage: 'setup'
}

/** 开局后：`session.session` 必须是活动会话。 */
export interface OnlineGameState extends OnlineLiveStateBase {
  stage: 'game'
}

/** 已经带完整对局内容的状态（`setup` / `game`）；`lobby` 不在此列。 */
export type OnlineLiveState = OnlineSetupState | OnlineGameState

export type OnlineState = OnlineLobbyState | OnlineLiveState

/**
 * 大厅里可见的房间摘要
 *
 * 只放公开信息：房间名、房主 ID、已加入的客人 ID、阶段与人数。**房间密码、写房令牌
 * 与房主/客人座位凭证都不在此列**；密码只在加入时提交并由服务端校验。
 */
export interface OnlineRoomSummary {
  code: string
  /** 房间名 */
  name: string
  /** `duel` 缺省；`team-pvp` 为四席房 */
  mode: OnlineRoomMode
  /** 房主自设的显示 ID */
  hostId: string
  /** 已加入的客人 ID；未加入为 null（team-pvp 不使用） */
  guestId: string | null
  hostSide: OnlineSide
  guestSide: OnlineSide
  scenarioId: string | null
  stage: OnlineStage
  playerCount: number
  /** 当前是否还能加入（未满且未过期） */
  joinable: boolean
  /** `team-pvp` 的公开席位表；`duel` 不发送 */
  seats?: readonly OnlineTeamSeat[]
  /**
   * `team-pvp` 防空拦截应答模式；旧房间行缺省按 `both` 兼容。
   * 新房间默认 `primary`（守方固定北席一人应答）。
   */
  interceptionMode?: OnlineTeamInterceptionMode
  /** `team-pvp` 的唯一观察者/裁判席公开 ID；空位为 null */
  observerId?: string | null
  updatedAt: string
}

/** 2v2 房间聊天的一条消息；只随房间行下发，不进入对局 `state`。 */
export interface OnlineChatMessage {
  /** 服务端分配的消息 ID（同一房间内单调唯一） */
  id: string
  /** 发送席；四席房必有 */
  seatId: OnlineSeatId
  /** 发送玩家显示 ID（落座时由服务端抄写，客户端不能伪造） */
  playerId: string
  text: string
  /** ISO 时间戳 */
  at: string
}

/** 房间行；服务端无需理解对局内容。令牌只发给已通过密码校验的客户端。 */
export interface OnlineRoomRecord extends OnlineRoomSummary {
  /** 写房令牌；只在创建或加入成功后下发 */
  token: string
  /** 单调递增；每次成功写房间 +1 */
  seq: number
  /** 2v2 房间的聊天记录；与对局 `state` 分开，发消息不推进 `seq` */
  chat?: readonly OnlineChatMessage[]
  /** 最后一次成功写入的阵营（只作诊断/界面显示） */
  writerSide: OnlineSide
  /** 最后一次成功写入的席位（team-pvp 专用） */
  writerSeatId?: OnlineSeatId | null
  /** 当前叠加的交互窗口；无交互或双人房不发送 */
  interaction?: OnlineTeamInteraction
  /** 对 `state` 的稳定哈希，用于跳过无变化的整包 */
  stateHash: string
  state: OnlineState
  /**
   * 房主座位凭证；只在建房响应和房主重连响应下发，
   * 不进入 `OnlineRoomSummary`，也不下发给客人。
   */
  hostSecret?: string
  /**
   * 客人座位凭证；只在首次加入/客人重连响应下发，
   * 不进入 `OnlineRoomSummary`，也不下发房主。
   */
  guestSecret?: string | null
  /** `team-pvp`：本次响应对应的席 */
  seatId?: OnlineSeatId
  /** `team-pvp`：该席的私有重连凭证；只在建房/加入/重连响应下发 */
  seatSecret?: string
  /** `team-pvp`：观察者/裁判席的私有重连凭证；只在观察者加入/重连响应下发 */
  observerSecret?: string
}

export interface CreateRoomInput {
  /** 玩家自设的房间名 */
  name: string
  /** 玩家自设的房间密码；服务端只存哈希 */
  password: string
  /** 房主显示 ID */
  hostId: string
  scenarioId: string | null
  hostSide: OnlineSide
  /** 建房模式；缺省 `duel` */
  mode?: OnlineRoomMode
  /** `team-pvp` 房主自选席；必须与 `hostSide` 同阵营 */
  hostSeatId?: OnlineSeatId
  /** `team-pvp` 防空拦截应答模式；缺省 `primary` */
  interceptionMode?: OnlineTeamInterceptionMode
  state: OnlineState
  stateHash: string
}

export interface JoinRoomInput {
  code: string
  /** 房主私下分享的房间密码 */
  password: string
  /** 加入者显示 ID */
  playerId: string
  /**
   * `team-pvp` 加入身份：缺省按四席加入；`observer` 为不占席的只读观察者，
   * 满房也能加入，只能读取房间与聊天。
   */
  role?: 'player' | 'observer'
  /** 房主重连凭证；只有房主原标签/原浏览器持有 */
  hostSecret?: string
  /** 已落座客人重连凭证；新客人首次加入时由服务端生成并返回 */
  guestSecret?: string
  /** `team-pvp` 显式选席 */
  seatId?: OnlineSeatId
  /** `team-pvp` 已落座席的重连凭证 */
  seatSecret?: string
  /** `team-pvp` 观察者重连凭证 */
  observerSecret?: string
}

export interface WriteRoomInput {
  code: string
  token: string
  expectedSeq: number
  state: OnlineState
  stateHash: string
  writerSide: OnlineSide
  /** `team-pvp` 写房席 */
  writerSeatId?: OnlineSeatId
  /** `team-pvp` 该席凭证 */
  seatSecret?: string
}

/** 房间阶段类型守卫；界面与 store 共用，不靠 `stage` 字符串散落判断。 */
export function isOnlineSetupState(state: OnlineState): state is OnlineSetupState {
  return state.stage === 'setup'
}

export function isOnlineGameState(state: OnlineState): state is OnlineGameState {
  return state.stage === 'game'
}

/** 已经带完整对局内容（初设或开局后）；`lobby` 不在此列。 */
export function isOnlineLiveState(state: OnlineState): state is OnlineLiveState {
  return state.stage === 'setup' || state.stage === 'game'
}

/**
 * 空席补位声明（AI / 同方兼控）
 *
 * `ai`：房主替**整方无人**的席位补 AI，凭证由房主凭证授权；
 * `proxy`：同方唯一人类替本方另一空席出牌，凭证由该人类本席授权。
 * 两种补位都不会在公开席位里出现真人 `playerId`，但座位算已占用。
 */
export interface SeatAgentClaimInput {
  code: string
  token: string
  seatId: OnlineSeatId
  kind: 'ai' | 'proxy'
  /** `kind=ai` 必填。房主凭证（团队房即房主席的 `seatSecret`）。 */
  hostSecret?: string
  /** `kind=proxy` 必填。发起代打的同方人类本席凭证。 */
  seatSecret?: string
}

/** 房间读写抽象；本机双标签与 HTTP 中继共用同一套 store 逻辑。 */
export interface LeaveRoomInput {
  code: string
  password: string
  playerId: string
  /** `team-pvp` 离房身份：`observer` 时只释放观察席 */
  role?: 'player' | 'observer'
  /** 房主离开时必填；客人离开时忽略 */
  hostSecret?: string
  /** 客人离开时必填；房主离开时忽略 */
  guestSecret?: string
  /** `team-pvp` 离席凭证 */
  seatSecret?: string
  /** `team-pvp` 观察者离房凭证 */
  observerSecret?: string
}

/** 轮询游标：`seq` 覆盖对局写入，`updatedAt` 覆盖加入/离开等元信息变化。 */
export interface RoomPollCursor {
  seq: number
  updatedAt: string
}

export interface RoomTransport {
  readonly kind: 'local' | 'remote'
  listRooms(): Promise<OnlineRoomSummary[]>
  createRoom(input: CreateRoomInput): Promise<OnlineRoomRecord>
  joinRoom(input: JoinRoomInput): Promise<OnlineRoomRecord>
  /** 带 `since` 时，若房间自该游标后无变化则返回 null（服务端/本机都不回整包）。 */
  readRoom(code: string, token: string, since?: RoomPollCursor): Promise<OnlineRoomRecord | null>
  writeRoom(input: WriteRoomInput): Promise<OnlineRoomRecord>
  /** 当前环节窗口席提交交棒；第二窗口完成后 `segmentDone=true`。 */
  advanceWindow(
    code: string,
    token: string,
    seatId: OnlineSeatId,
    seatSecret: string,
  ): Promise<OnlineRoomRecord>
  /** B 增援段由 `reinforcementSeatId` 提交完成。 */
  completeReinforcement(
    code: string,
    token: string,
    seatId: OnlineSeatId,
    seatSecret: string,
  ): Promise<OnlineRoomRecord>
  /** 本方初设席确认本方完成。 */
  markReady(
    code: string,
    token: string,
    seatId: OnlineSeatId,
    seatSecret: string,
    side: OnlineSide,
  ): Promise<OnlineRoomRecord>
  /** 2v2 房间发一条聊天；服务端按席位凭证落发送人，不推进 `seq`。 */
  appendChat(
    code: string,
    token: string,
    seatId: OnlineSeatId,
    seatSecret: string,
    text: string,
  ): Promise<OnlineRoomRecord>
  /** 把空席补成 AI / 同方兼控席；响应里带回该席 `seatSecret`（只给发起方）。 */
  claimSeat(input: SeatAgentClaimInput): Promise<OnlineRoomRecord>
  /** 撤销补位，席位回到空席；只允许发起方本人。 */
  releaseSeat(input: SeatAgentClaimInput): Promise<OnlineRoomRecord>
  leaveRoom(input: LeaveRoomInput): Promise<void>
}

/** 写冲突：`latest` 是服务端当前行，调用方据此决定重放还是接受。 */
export class RoomConflictError extends Error {
  readonly latest: OnlineRoomRecord

  constructor(latest: OnlineRoomRecord) {
    super('roomSeqConflict:房间已被对方先写入')
    this.name = 'RoomConflictError'
    this.latest = latest
  }
}

/** 协议/传输错误，`code` 供界面给可理解文案（不透传原始网络错误）。 */
export class OnlineError extends Error {
  readonly code:
    | 'roomNotFound'
    | 'badToken'
    | 'badHostClaim'
    | 'badGuestClaim'
    | 'badSeatClaim'
    | 'badObserverClaim'
    | 'badPassword'
    | 'roomFull'
    | 'observerTaken'
    | 'roomNameTaken'
    | 'seatRequired'
    | 'seatTaken'
    | 'playerIdTaken'
    | 'seatSideMismatch'
    | 'notYourWindow'
    | 'notSetupSeat'
    | 'notReinforcementSeat'
    | 'notInteractionSeat'
    | 'invalidInteractionInitiator'
    | 'invalidInteractionInput'
    | 'interactionActive'
    | 'interactionAlreadyActive'
    | 'reinforcementDone'
    | 'teamRoomRequired'
    | 'transportUnavailable'
    | 'protocolMismatch'
    | 'dataVersionMismatch'
    | 'scenarioMismatch'
    | 'emptyState'
    | 'invalidInput'
    | 'invalidChatText'
    | 'seatAgentMixedSide'
    | 'seatAgentNotOwner'
    | 'seatAgentStageLocked'

  constructor(code: OnlineError['code'], message: string) {
    super(message)
    this.name = 'OnlineError'
    this.code = code
  }
}

export const ONLINE_SIDE_LABEL: Readonly<Record<OnlineSide, string>> = {
  axis: '轴心国',
  soviet: '苏联',
}

export function otherOnlineSide(side: OnlineSide): OnlineSide {
  return side === 'axis' ? 'soviet' : 'axis'
}

/** 从对局状态读当前写房窗口席；缺省/非法值返回 null（表示不限制）。 */
export function onlineTeamWindowSeatId(state: OnlineState | null | undefined): OnlineSeatId | null {
  if (state === null || state === undefined) return null
  if (state.stage !== 'setup' && state.stage !== 'game') return null
  const team = state.team
  if (team === undefined) return null
  if (state.stage === 'setup') {
    const setup = state.setup as Record<string, unknown> | undefined
    const cursor = setup?.['setupSideCursor']
    if (cursor === 'axis' || cursor === 'soviet') {
      const explicit = team.setupSeatId
      if (explicit !== undefined && ONLINE_SEAT_META[explicit].side === cursor) return explicit
      return cursor === 'axis' ? 'axis-hoth' : 'soviet-western'
    }
    return team.setupSeatId ?? null
  }
  const candidate = team.reinforcementSeatId ?? team.turnSeatId
  return candidate !== null &&
    candidate !== undefined &&
    (ONLINE_SEATS as readonly string[]).includes(candidate)
    ? candidate
    : null
}

/** 该玩家在团队房里的席位；双人房/未落座返回 null。 */
export function onlineSeatOfPlayer(
  room: OnlineRoomSummary | OnlineRoomRecord | null,
  playerId: string,
): OnlineTeamSeat | null {
  if (room === null || room.mode !== 'team-pvp') return null
  return room.seats?.find((seat) => seat.playerId === playerId) ?? null
}

/** 当前交互指针；房间顶层优先，其次读状态里的 `team.interaction`。 */
export function onlineTeamInteractionOf(
  room: OnlineRoomRecord | OnlineRoomSummary | null,
): OnlineTeamInteraction | null {
  if (room === null || room.mode !== 'team-pvp') return null
  const record = room as OnlineRoomRecord
  if (typeof record.interaction === 'object' && record.interaction !== null) {
    return record.interaction
  }
  const state = record.state as OnlineState | undefined
  if (state === undefined || state === null) return null
  return 'team' in state ? (state.team?.interaction ?? null) : null
}
