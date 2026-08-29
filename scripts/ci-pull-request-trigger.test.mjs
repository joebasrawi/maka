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

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import {
  CONCURRENCY_GROUP,
  IGNORED_EDIT_CHECK_NAME,
  PULL_REQUEST_ACTIVITY_TYPES,
  REQUIRED_CHECK_NAME,
  REQUIRED_TEST_JOB_IF,
  REQUIRED_TEST_JOB_NAME,
  concurrencyGroup,
  isUnrelatedPullRequestEdit,
  reportedCheckName,
  sharesPullRequestConcurrency,
  shouldRunRequiredTestJob,
} from './ci-pull-request-trigger.mjs';

const WORKFLOW_DIR = new URL('../.github/workflows/', import.meta.url);
const BASE_CHANGE = { base: { ref: { from: 'fix/other' } } };
const TITLE_CHANGE = { title: { from: 'old title' } };
const BODY_CHANGE = { body: { from: 'old body' } };

function readWorkflow(name) {
  return readFileSync(new URL(name, WORKFLOW_DIR), 'utf8');
}

describe('pull-request trigger policy', () => {
  it('runs the required job for every event that is not an unrelated edit', () => {
    for (const event of [
      { eventName: 'push' },
      { eventName: 'workflow_dispatch' },
      { eventName: 'pull_request', action: 'opened' },
      { eventName: 'pull_request', action: 'synchronize' },
      { eventName: 'pull_request', action: 'reopened' },
      { eventName: 'pull_request', action: 'edited', changes: BASE_CHANGE },
      { eventName: 'pull_request', action: 'edited', changes: { ...TITLE_CHANGE, ...BASE_CHANGE } },
    ]) {
      assert.equal(shouldRunRequiredTestJob(event), true, JSON.stringify(event));
      assert.equal(isUnrelatedPullRequestEdit(event), false, JSON.stringify(event));
      assert.equal(reportedCheckName(event), REQUIRED_CHECK_NAME, JSON.stringify(event));
      assert.equal(
        sharesPullRequestConcurrency(event),
        event.eventName === 'pull_request',
        JSON.stringify(event),
      );
    }
  });

  it('does not run, share concurrency, or report test for title or body edits', () => {
    for (const changes of [
      TITLE_CHANGE,
      BODY_CHANGE,
      { ...TITLE_CHANGE, ...BODY_CHANGE },
      {},
      null,
    ]) {
      const event = { eventName: 'pull_request', action: 'edited', changes };
      assert.equal(shouldRunRequiredTestJob(event), false, JSON.stringify(changes));
      assert.equal(isUnrelatedPullRequestEdit(event), true, JSON.stringify(changes));
      assert.equal(reportedCheckName(event), IGNORED_EDIT_CHECK_NAME, JSON.stringify(changes));
      assert.equal(sharesPullRequestConcurrency(event), false, JSON.stringify(changes));
    }
  });

  it('keeps a retarget in the same concurrency group as a later synchronize', () => {
    const ref = 'refs/pull/4161/merge';
    const retarget = concurrencyGroup({
      eventName: 'pull_request',
      action: 'edited',
      changes: BASE_CHANGE,
      ref,
      runId: 'retarget',
    });
    const synchronize = concurrencyGroup({
      eventName: 'pull_request',
      action: 'synchronize',
      ref,
      runId: 'sync',
    });
    const titleEdit = concurrencyGroup({
      eventName: 'pull_request',
      action: 'edited',
      changes: TITLE_CHANGE,
      ref,
      runId: 'title',
    });

    assert.equal(retarget, `ci-CI-${ref}`);
    assert.equal(synchronize, retarget);
    assert.equal(titleEdit, `ci-CI-${ref}-title`);
    assert.notEqual(titleEdit, retarget);
  });

  it('does not isolate push or dispatch runs from each other', () => {
    assert.equal(
      concurrencyGroup({ eventName: 'push', ref: 'refs/heads/main', runId: '1' }),
      concurrencyGroup({ eventName: 'push', ref: 'refs/heads/main', runId: '2' }),
    );
    assert.equal(sharesPullRequestConcurrency({ eventName: 'push' }), false);
    assert.equal(
      sharesPullRequestConcurrency({ eventName: 'pull_request', action: 'opened' }),
      true,
    );
  });
});

describe('core CI workflow wiring', () => {
  const workflow = readWorkflow('ci.yml');

  it('subscribes to edited without dropping the default pull-request types', () => {
    assert.match(
      workflow,
      new RegExp(
        `pull_request:\\n {4}branches: \\[main\\]\\n(?: {4}#.*\\n)* {4}types: \\[${PULL_REQUEST_ACTIVITY_TYPES.join(', ')}\\]\\n`,
        'u',
      ),
    );
  });

  it('guards the required job and names title/body edits off the test check', () => {
    assert.match(workflow, new RegExp(`^ {4}if: ${escapeRegExp(REQUIRED_TEST_JOB_IF)}$`, 'mu'));
    assert.match(workflow, new RegExp(`^ {4}name: ${escapeRegExp(REQUIRED_TEST_JOB_NAME)}$`, 'mu'));
  });

  it('isolates unrelated edits from the pull-request concurrency group', () => {
    assert.match(workflow, new RegExp(`^ {2}group: ${escapeRegExp(CONCURRENCY_GROUP)}$`, 'mu'));
    assert.match(
      workflow,
      new RegExp(
        `^ {2}cancel-in-progress: ${escapeRegExp("${{ github.event_name == 'pull_request' }}")}$`,
        'mu',
      ),
    );
  });

  it('keeps test as the only job, so no parallel required check is introduced', () => {
    const afterJobs = workflow.slice(workflow.indexOf('\njobs:\n'));
    const jobIds = [...afterJobs.matchAll(/^ {2}([a-z][\w-]*):/gmu)].map((match) => match[1]);
    assert.deepEqual(jobIds, ['test']);
    assert.equal(
      readdirSync(WORKFLOW_DIR).filter(
        (name) => name.includes('retarget') || name.includes('edited'),
      ).length,
      0,
    );
  });

  it('is exercised by the install-free planner step', () => {
    const start = workflow.indexOf('      - name: Test CI planner\n');
    assert.ok(start >= 0);
    const step = workflow.slice(start, workflow.indexOf('\n      - ', start + 1));
    assert.match(step, /scripts\/ci-pull-request-trigger\.test\.mjs/u);
    assert.doesNotMatch(step, /\n\s+if:/u);
  });
});

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
