/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

// The required `test` job in .github/workflows/ci.yml has to start when a
// pull request is retargeted onto main (`edited` + changes.base) and must
// stay quiet for title or body edits. GitHub evaluates those questions with
// expressions in the workflow; the strings below are those expressions, and
// the functions are the same policy in Node so a table can fail without
// waiting for a live webhook.

export const PULL_REQUEST_ACTIVITY_TYPES = ['opened', 'synchronize', 'reopened', 'edited'];

export const REQUIRED_TEST_JOB_IF =
  "github.event_name != 'pull_request' || github.event.action != 'edited' || github.event.changes.base != null";

export const REQUIRED_TEST_JOB_NAME =
  "${{ github.event.action == 'edited' && github.event.changes.base == null && 'ignored-pr-edit' || 'test' }}";

export const CONCURRENCY_GROUP =
  "ci-${{ github.workflow }}-${{ github.ref }}${{ github.event.action == 'edited' && github.event.changes.base == null && format('-{0}', github.run_id) || '' }}";

export const REQUIRED_CHECK_NAME = 'test';
export const IGNORED_EDIT_CHECK_NAME = 'ignored-pr-edit';

/**
 * @param {{ eventName?: string, action?: string, changes?: { base?: unknown } | null }} event
 */
export function isUnrelatedPullRequestEdit(event = {}) {
  return (
    event.eventName === 'pull_request' && event.action === 'edited' && event.changes?.base == null
  );
}

/**
 * @param {{ eventName?: string, action?: string, changes?: { base?: unknown } | null }} event
 */
export function shouldRunRequiredTestJob(event = {}) {
  return !isUnrelatedPullRequestEdit(event);
}

/**
 * @param {{
 *   eventName?: string,
 *   action?: string,
 *   changes?: { base?: unknown } | null,
 *   workflow?: string,
 *   ref?: string,
 *   runId?: string | number,
 * }} event
 */
export function concurrencyGroup(event = {}) {
  const workflow = event.workflow ?? 'CI';
  const ref = event.ref ?? 'refs/pull/1/merge';
  const base = `ci-${workflow}-${ref}`;
  return isUnrelatedPullRequestEdit(event) ? `${base}-${event.runId}` : base;
}

/**
 * @param {{ eventName?: string, action?: string, changes?: { base?: unknown } | null }} event
 */
export function reportedCheckName(event = {}) {
  return isUnrelatedPullRequestEdit(event) ? IGNORED_EDIT_CHECK_NAME : REQUIRED_CHECK_NAME;
}

/**
 * Unrelated edits still set cancel-in-progress, but they sit in a unique
 * group, so they cannot cancel a valid pull-request run.
 *
 * @param {{ eventName?: string, action?: string, changes?: { base?: unknown } | null }} event
 */
export function sharesPullRequestConcurrency(event = {}) {
  return event.eventName === 'pull_request' && !isUnrelatedPullRequestEdit(event);
}
