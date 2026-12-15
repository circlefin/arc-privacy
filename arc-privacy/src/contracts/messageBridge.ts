// Copyright 2026 Circle Internet Group, Inc. All rights reserved.
//
// SPDX-License-Identifier: Apache-2.0
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//      http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { AbiEvent, Hash, Hex, type Address } from 'ox'

import type { ApsChain } from '../chains'
import type { ApsContext } from '../context'
import { InvalidResponseError, WaitTimeoutError } from '../errors'
import { TRANSIENT_RPC_ERROR_CODES } from '../query'
import { apsRpcErrorCode } from '../rpc'
import {
  answerHex,
  assertWaitOptions,
  DEFAULT_WAIT_TIMEOUT_MS,
  sleepUntilNextPoll,
  throwIfAborted,
  toBytes32,
  type WaitOptions,
} from '../utils'
import { messageBridgeAbi } from './abis'
import { readApsContractPublic, readArcContract } from './generic'

/** A cross-sector message envelope, as `IMessageBridge.Message` defines it. */
export type CrossSectorMessage = {
  readonly index: bigint
  readonly timestamp: bigint
  readonly sectorId: bigint
  readonly sender: Address.Address
  readonly target: Address.Address
  readonly payload: Hex.Hex
}

/** A decoded `MessageSent` event emitted by `MessageBridge`. */
export type MessageSent = {
  readonly sender: Address.Address
  readonly target: Address.Address
  readonly messageId: Hex.Hex
  readonly message: CrossSectorMessage
}

/**
 * Ingress state of a message ID in `MessageBridge.messageStatus`:
 * - `'unknown'`: `bytes32(0)`, not approved yet.
 * - `'approved'`: approved digest stored, not received yet (for example when batch delivery was deferred).
 * - `'received'`: `bytes32(1)`, delivered to its destination target.
 */
export type MessageBridgeStatus = 'unknown' | 'approved' | 'received'

const MESSAGE_STATUS_UNKNOWN: Hex.Hex = `0x${'00'.repeat(32)}`
const MESSAGE_STATUS_RECEIVED: Hex.Hex = `0x${'00'.repeat(31)}01`

const messageSentEvent = AbiEvent.fromAbi(messageBridgeAbi, 'MessageSent')
const messageSentSelector = AbiEvent.getSelector(messageSentEvent)

function parseMessageStatus(status: Hex.Hex): MessageBridgeStatus {
  const normalized = status.toLowerCase()
  if (normalized === MESSAGE_STATUS_UNKNOWN) return 'unknown'
  if (normalized === MESSAGE_STATUS_RECEIVED) return 'received'
  return 'approved'
}

function deriveMessageId(sectorId: bigint, index: bigint): Hex.Hex {
  return Hash.keccak256(
    Hex.concat(Hex.fromNumber(sectorId, { size: 32 }), Hex.fromNumber(index, { size: 32 })),
  ).toLowerCase() as Hex.Hex
}

async function waitForDelivery(
  sector: 'Arc' | 'APS',
  read: (id: Hex.Hex) => Promise<MessageBridgeStatus>,
  messageId: Hex.Hex,
  options: WaitOptions,
): Promise<void> {
  assertWaitOptions(options)
  const id = toBytes32(messageId, 'messageId')
  const { timeoutMs = DEFAULT_WAIT_TIMEOUT_MS, intervalMs = 1_000, signal } = options
  const deadline = Date.now() + timeoutMs
  let lastStatus: MessageBridgeStatus | undefined
  let lastErrorCode: number | undefined
  const timedOut = () => {
    const detail =
      lastErrorCode !== undefined
        ? `the last request failed with RPC error ${lastErrorCode}`
        : lastStatus === 'approved'
          ? 'the message is approved but not yet received'
          : 'the message has not been approved yet'
    return new WaitTimeoutError(
      `Timed out after ${timeoutMs}ms waiting for ${sector} delivery of message ${id}; ${detail}`,
    )
  }
  for (;;) {
    throwIfAborted(signal)
    try {
      const status = await read(id)
      throwIfAborted(signal)
      if (status === 'received') return
      lastStatus = status
      lastErrorCode = undefined
    } catch (error) {
      throwIfAborted(signal)
      const code = apsRpcErrorCode(error)
      if (code === undefined || !TRANSIENT_RPC_ERROR_CODES.has(code)) throw error
      lastErrorCode = code
    }
    await sleepUntilNextPoll(deadline, intervalMs, timedOut, signal)
  }
}

/** Helpers for the cross-sector `MessageBridge` contract on Arc and APS. */
export const messageBridge = {
  /**
   * Decodes every `MessageSent` event `MessageBridge` emitted in `logs` (from an Arc receipt or an
   * APS receipt) and checks that the indexed topics match the message tuple and derived
   * `messageId`. Throws `InvalidResponseError` for a matching log that does not decode or fails
   * consistency checks.
   */
  parseMessageSent(
    aps: { readonly chain: ApsChain },
    logs: readonly { readonly address: string; readonly topics: readonly string[]; readonly data: string }[],
  ): MessageSent[] {
    const address = aps.chain.contracts.messageBridge.toLowerCase()
    return logs
      .filter((log) => log.address.toLowerCase() === address && log.topics[0]?.toLowerCase() === messageSentSelector)
      .map((log) => {
        if (log.topics.length !== 4) {
          throw new InvalidResponseError(`a MessageSent log must have 4 topics, got ${log.topics.length}`)
        }
        const topics = log.topics.map((topic) => answerHex(topic, 'MessageSent topic', 32))
        const data = answerHex(log.data, 'MessageSent data')
        let event: MessageSent
        try {
          const { sender, target, messageId, message } = AbiEvent.decode(messageSentEvent, { topics, data })
          event = {
            sender: sender.toLowerCase() as Address.Address,
            target: target.toLowerCase() as Address.Address,
            messageId: messageId.toLowerCase() as Hex.Hex,
            message: {
              index: message.index,
              timestamp: message.timestamp,
              sectorId: message.sectorId,
              sender: message.sender.toLowerCase() as Address.Address,
              target: message.target.toLowerCase() as Address.Address,
              payload: message.payload.toLowerCase() as Hex.Hex,
            },
          }
        } catch {
          throw new InvalidResponseError('a MessageSent log does not decode as the event')
        }
        if (event.sender !== event.message.sender || event.target !== event.message.target) {
          throw new InvalidResponseError(
            `the indexed sender or target of the MessageSent log for ${event.messageId} does not match its message`,
          )
        }
        if (deriveMessageId(event.message.sectorId, event.message.index) !== event.messageId) {
          throw new InvalidResponseError(
            `the messageId of the MessageSent log (${event.messageId}) does not match keccak256(sectorId, index)`,
          )
        }
        return event
      })
  },

  /** Reads the delivery status of `messageId` on Arc's `MessageBridge` via `eth_call`. */
  async arcStatus(aps: Pick<ApsContext, 'transport' | 'chain'>, messageId: Hex.Hex): Promise<MessageBridgeStatus> {
    return parseMessageStatus(
      await readArcContract(aps, {
        address: aps.chain.contracts.messageBridge,
        abi: messageBridgeAbi,
        functionName: 'messageStatus',
        args: [toBytes32(messageId, 'messageId')],
      }),
    )
  },

  /**
   * Reads the delivery status of `messageId` on APS's `MessageBridge` via `readApsContractPublic`.
   * `MessageBridge` is `AllPublic` and `messageStatus` is queryable on APS, so no signer or permit
   * is needed. Because this is an unsigned public RPC call, the RPC node sees `messageId` and can
   * alter the answer.
   */
  async apsStatus(aps: Pick<ApsContext, 'transport' | 'chain'>, messageId: Hex.Hex): Promise<MessageBridgeStatus> {
    return parseMessageStatus(
      await readApsContractPublic(aps, {
        address: aps.chain.contracts.messageBridge,
        abi: messageBridgeAbi,
        functionName: 'messageStatus',
        args: [toBytes32(messageId, 'messageId')],
      }),
    )
  },

  /**
   * Polls `arcStatus` until `messageId` is `'received'` on Arc. Retries transient JSON-RPC errors
   * (`-32005`, `-32006`, `-32007`, `-32603`) until `timeoutMs`. Throws `WaitTimeoutError` on
   * timeout or `signal.reason` on abort.
   */
  waitForArcDelivery(
    aps: Pick<ApsContext, 'transport' | 'chain'>,
    messageId: Hex.Hex,
    options: WaitOptions = {},
  ): Promise<void> {
    return waitForDelivery('Arc', (id) => messageBridge.arcStatus(aps, id), messageId, options)
  },

  /**
   * Polls `apsStatus` until `messageId` is `'received'` on APS, with no signer or permit. Because
   * this uses public `arc_privacySector_call`, the RPC node sees `messageId` and returns an
   * unsigned status. Retries transient APS RPC errors (`-32005`, `-32006`, `-32007`, `-32603`)
   * until `timeoutMs`. Throws `WaitTimeoutError` on timeout or `signal.reason` on abort.
   */
  waitForApsDelivery(
    aps: Pick<ApsContext, 'transport' | 'chain'>,
    messageId: Hex.Hex,
    options: WaitOptions = {},
  ): Promise<void> {
    return waitForDelivery('APS', (id) => messageBridge.apsStatus(aps, id), messageId, options)
  },
}
