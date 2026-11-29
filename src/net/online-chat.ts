import type { OnlineChatMessage, OnlineRoomRecord } from './online-types'

/** 与服务端 `CHAT_KEEP` 同值的客户端保留上限；聊天表只用于显示与追新。 */
const CHAT_KEEP = 40

/**
 * 合并两份聊天记录。
 *
 * 聊天回包可能比本地已读记录旧（请求/响应交错），也可能比本地新；
 * 因此不能直接用回包覆盖本地 `chat`，而要按消息 id 合并，保留双方已有的消息。
 * 同一毫秒内的消息按 id 稳定排序，最后只保留最近 `CHAT_KEEP` 条。
 */
export function mergeChatMessages(
  current: readonly OnlineChatMessage[] | undefined,
  incoming: readonly OnlineChatMessage[] | undefined,
): readonly OnlineChatMessage[] {
  const messages = new Map<string, OnlineChatMessage>()
  for (const message of current ?? []) messages.set(message.id, message)
  for (const message of incoming ?? []) messages.set(message.id, message)
  return [...messages.values()]
    .sort((left, right) => left.at.localeCompare(right.at) || left.id.localeCompare(right.id))
    .slice(-CHAT_KEEP)
}

/**
 * 用聊天回包更新本地房间，但保留本地较新的 `seq/state/lastHash`。
 *
 * 聊天回包可能来自较早的房间版本；只拿它补齐聊天表和较新的 `updatedAt`，
 * 不能把对局状态、写房序号或状态哈希回退到聊天请求读取时的值。
 */
export function mergeChatRoom(
  latest: OnlineRoomRecord,
  incoming: OnlineRoomRecord,
): OnlineRoomRecord {
  const updatedAt = incoming.updatedAt > latest.updatedAt ? incoming.updatedAt : latest.updatedAt
  return {
    ...latest,
    chat: mergeChatMessages(latest.chat, incoming.chat),
    updatedAt,
  }
}
