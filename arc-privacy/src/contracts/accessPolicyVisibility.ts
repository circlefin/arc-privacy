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

// The `IAccessPolicy` visibility enums. This module imports nothing, so the genesis builder can use
// it before the Rust-generated bindings exist.

/** How AccessPolicy treats every call into and log from an enrolled contract. */
export enum ContractVisibility {
  /** Each function's and event's own policy applies. */
  PerEntry = 0,
  /**
   * Every function and event is `Public`. A query still runs only the functions whose `queryable` flag is set, so
   * stage that flag for each function that queries read.
   */
  AllPublic = 1,
  AllPrivate = 2,
}

/**
 * Who may call a function of an enrolled contract. A query also needs the function's `queryable` flag: without it, a
 * query that the level admits answers `AccessPolicyNotQueryable()`.
 */
export enum FunctionVisibility {
  Private = 0,
  Public = 1,
  /** Only a caller that is the function's subject, such as the account in `balanceOf(account)`. */
  Restricted = 2,
}

/** Who may read an event of an enrolled contract. */
export enum EventVisibility {
  Private = 0,
  Public = 1,
  /** Only an address named in the event's subject topics. */
  Restricted = 2,
}
