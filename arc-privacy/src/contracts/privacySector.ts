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

import { AbiEvent, Hash, type Hex } from 'ox'

import type { ApsChain } from '../chains'
import type { ArcTransactionRequest } from '../context'
import { InvalidResponseError } from '../errors'
import type { ApsGasTier } from '../generated'
import { answerHex } from '../utils'
import { privacySectorAbi } from './abis'
import { encodeContractFunction } from './encoding'

/** A decoded `TransactSubmitted` event: the record of one accepted `transact`. */
export type TransactSubmitted = {
  readonly commitment: Hex.Hex
  readonly ciphertext: Hex.Hex
  readonly gasTier: number
  readonly gasLimit: bigint
}

const transactSubmitted = AbiEvent.fromAbi(privacySectorAbi, 'TransactSubmitted')
const transactSubmittedSelector = AbiEvent.getSelector(transactSubmitted)

/** Helpers for the PrivacySector precompile on Arc. */
export const privacySector = {
  /**
   * The Arc call that submits `ciphertext`: `transact` on the PrivacySector precompile. Only a
   * plain EOA can send it; calls from contracts, delegated EOAs, `STATICCALL`, or `DELEGATECALL`
   * revert. It succeeds on Arc even when the enclave later drops or rejects the payload.
   */
  transactRequest(aps: { readonly chain: ApsChain }, ciphertext: Hex.Hex, gasTier: ApsGasTier): ArcTransactionRequest {
    return {
      to: aps.chain.contracts.privacySector,
      data: encodeContractFunction({
        abi: privacySectorAbi,
        functionName: 'transact',
        args: [{ ciphertext }, gasTier],
      }),
    }
  },

  /**
   * Decodes every `TransactSubmitted` event the PrivacySector precompile emitted in `logs`. Throws
   * `InvalidResponseError` for such a log that does not decode, or whose commitment is not
   * `keccak256` of its ciphertext. The precompile never emits that log, so only a node that alters
   * logs can return it.
   */
  parseTransactSubmitted(
    aps: { readonly chain: ApsChain },
    logs: readonly { readonly address: string; readonly topics: readonly string[]; readonly data: string }[],
  ): TransactSubmitted[] {
    const address = aps.chain.contracts.privacySector.toLowerCase()
    return logs
      .filter(
        (log) => log.address.toLowerCase() === address && log.topics[0]?.toLowerCase() === transactSubmittedSelector,
      )
      .map((log) => {
        const topics = log.topics.map((topic) => answerHex(topic, 'TransactSubmitted topic'))
        const data = answerHex(log.data, 'TransactSubmitted data')
        let event: TransactSubmitted
        try {
          const { commitment, ciphertext, gasTier, gasLimit } = AbiEvent.decode(transactSubmitted, { topics, data })
          event = { commitment, ciphertext, gasTier, gasLimit }
        } catch {
          throw new InvalidResponseError('a TransactSubmitted log does not decode as the event')
        }
        if (Hash.keccak256(event.ciphertext) !== event.commitment) {
          throw new InvalidResponseError(
            `the ciphertext of the TransactSubmitted log for ${event.commitment} does not hash to its commitment`,
          )
        }
        return event
      })
  },
}
