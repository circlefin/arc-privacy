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

import { AbiFunction, type Abi, type Hex } from 'ox'

import { InvalidContractCallError } from '../errors'
import { toAddress, toHex } from '../utils'

/** Names of the functions in `abi` that read state. */
export type ReadFunctionName<abi extends Abi.Abi> = AbiFunction.ExtractNames<abi, 'pure' | 'view'>

/** Names of the functions in `abi` that write state. */
export type WriteFunctionName<abi extends Abi.Abi> = AbiFunction.ExtractNames<abi, 'nonpayable' | 'payable'>

type FunctionArgs<abi extends Abi.Abi, name extends AbiFunction.ExtractNames<abi>> = AbiFunction.encodeData.Args<
  AbiFunction.FromAbi<abi, name>
>

/** The decoded return value of `name`: one value for one output, a tuple for several. */
export type FunctionResult<
  abi extends Abi.Abi,
  name extends AbiFunction.ExtractNames<abi>,
> = AbiFunction.decodeResult.ReturnType<AbiFunction.FromAbi<abi, name>>

/** A function call on `abi`: the function and its arguments, typed from the ABI. */
export type ContractFunction<abi extends Abi.Abi, name extends AbiFunction.ExtractNames<abi>> = {
  readonly abi: abi
  readonly functionName: name
} & (FunctionArgs<abi, name> extends readonly []
  ? { readonly args?: readonly [] | undefined }
  : { readonly args: Exclude<FunctionArgs<abi, name>, readonly []>[0] })

function argsOf(call: { readonly functionName: string; readonly args?: unknown }): readonly unknown[] {
  if (call.args === undefined) return []
  if (!Array.isArray(call.args)) {
    throw new InvalidContractCallError(`args of ${call.functionName} must be an array, got ${typeof call.args}`)
  }
  return call.args as readonly unknown[]
}

type AbiInput = {
  readonly type: string
  readonly name?: string | undefined
  readonly components?: readonly AbiInput[] | undefined
}

const ARRAY_TYPE = /^(.+)\[\d*\]$/
const BYTES_TYPE = /^bytes\d*$/

/**
 * `value` checked against its ABI `input`: an address by checksum, and `bytes` and `bytesN` as hex
 * of whole bytes. ox pads a partial byte, so `0xabc` would encode as another value. A value of the
 * wrong shape is left for ox to reject.
 */
function canonicalArgument(input: AbiInput, value: unknown, what: string): unknown {
  const array = ARRAY_TYPE.exec(input.type)
  if (array !== null) {
    if (!Array.isArray(value)) return value
    return value.map((item, index) => canonicalArgument({ ...input, type: array[1] }, item, `${what}[${index}]`))
  }
  if (input.type === 'tuple' && typeof value === 'object' && value !== null) {
    const components = input.components ?? []
    if (Array.isArray(value)) {
      return components.map((component, index) =>
        canonicalArgument(component, value[index], `${what}.${component.name || index}`),
      )
    }
    const fields = { ...(value as Record<string, unknown>) }
    for (const component of components) {
      if (component.name)
        fields[component.name] = canonicalArgument(component, fields[component.name], `${what}.${component.name}`)
    }
    return fields
  }
  if (input.type === 'address') return toAddress(value, what)
  if (BYTES_TYPE.test(input.type)) return toHex(value, what)
  return value
}

/**
 * The calldata of `call`. Throws `InvalidHexError` for an address with a bad checksum or for
 * `bytes` that are not whole bytes, and `InvalidContractCallError` if the arguments do not match
 * the function's inputs otherwise. The message leaves out ox's, which can quote private arguments.
 */
export function encodeContractFunction(call: {
  readonly abi: Abi.Abi
  readonly functionName: string
  readonly args?: unknown
}): Hex.Hex {
  const args = argsOf(call)
  const mismatch = () => new InvalidContractCallError(`args of ${call.functionName} do not match its inputs`)
  let abiFunction: AbiFunction.AbiFunction
  try {
    abiFunction = AbiFunction.fromAbi(call.abi, call.functionName as never, { args } as never)
  } catch {
    throw mismatch()
  }
  if (args.length !== abiFunction.inputs.length) throw mismatch()
  const checked = abiFunction.inputs.map((input, index) =>
    canonicalArgument(input, args[index], `${call.functionName} argument ${input.name || index}`),
  )
  try {
    return AbiFunction.encodeData(abiFunction, checked as never)
  } catch {
    throw mismatch()
  }
}

/** Decodes what `call` returned. Throws ox's error when `data` does not decode. */
export function decodeContractResult(
  call: { readonly abi: Abi.Abi; readonly functionName: string; readonly args?: unknown },
  data: Hex.Hex,
): unknown {
  const abiFunction = AbiFunction.fromAbi(call.abi, call.functionName as never, { args: argsOf(call) } as never)
  return AbiFunction.decodeResult(abiFunction, data)
}
