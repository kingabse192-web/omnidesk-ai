import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentPlan, advanceTaskStep, decomposeGoalHeuristically } from './planner';

test('createAgentPlan generates initial plan with goal and unique id', () => {
  const plan = createAgentPlan('Analyze screen error and fix terminal command');
  assert.ok(plan.id.startsWith('task_'));
  assert.equal(plan.goal, 'Analyze screen error and fix terminal command');
  assert.equal(plan.status, 'planning');
  assert.ok(plan.steps.length >= 2);
  assert.equal(plan.currentStepIndex, 0);
});

test('decomposeGoalHeuristically detects screen requests and adds permission requirement', () => {
  const steps = decomposeGoalHeuristically('t1', 'Please look at my screen and tell me what is happening');
  assert.ok(steps.length >= 2);
  const screenStep = steps.find(s => s.tool === 'capture_screen' || s.tool === 'screen_capture');
  assert.ok(screenStep, 'Screen capture step must be present');
  assert.equal(screenStep.requiresPermission, true);
  assert.equal(screenStep.permissionDomain, 'screen');
});

test('advanceTaskStep marks completed step and transitions to next', () => {
  const plan = createAgentPlan('Test run command', [
    {
      id: 'step_1',
      title: 'Run test',
      tool: 'terminal_execute',
      requiresPermission: false,
      status: 'pending',
      retryCount: 0,
      parameters: {},
    },
    {
      id: 'step_2',
      title: 'Verify output',
      tool: 'verify',
      requiresPermission: false,
      status: 'pending',
      retryCount: 0,
      parameters: {},
    },
  ]);

  const updated1 = advanceTaskStep(plan, { success: true, output: 'Tests passed: 5/5' });
  assert.equal(updated1.steps[0].status, 'completed');
  assert.equal(updated1.steps[0].result, 'Tests passed: 5/5');
  assert.equal(updated1.currentStepIndex, 1);
  assert.equal(updated1.status, 'running');

  const updated2 = advanceTaskStep(updated1, { success: true, output: 'All verified' });
  assert.equal(updated2.status, 'completed');
  assert.ok(updated2.completedAt);
});

test('advanceTaskStep retries on failure before failing task', () => {
  const plan = createAgentPlan('Flaky step', [
    {
      id: 'step_1',
      title: 'Flaky network call',
      tool: 'fetch',
      requiresPermission: false,
      status: 'pending',
      retryCount: 0,
      parameters: {},
    },
  ]);

  // First failure: retry
  const fail1 = advanceTaskStep(plan, { success: false, error: 'Connection refused' });
  assert.equal(fail1.status, 'running');
  assert.equal(fail1.steps[0].retryCount, 1);

  // Second failure: retry
  const fail2 = advanceTaskStep(fail1, { success: false, error: 'Connection refused' });
  assert.equal(fail2.status, 'running');
  assert.equal(fail2.steps[0].retryCount, 2);

  // Third failure: exceeded maxRetries (2) -> failed
  const fail3 = advanceTaskStep(fail2, { success: false, error: 'Connection refused' });
  assert.equal(fail3.status, 'failed');
  assert.equal(fail3.steps[0].status, 'failed');
});
