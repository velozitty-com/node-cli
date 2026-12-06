import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { Machine } from '../src/state/machine.js'
import { NodeState } from '../src/constants.js'

describe('Lifecycle machine', () => {
  it('follows the canonical registration path', () => {
    const machine = new Machine(NodeState.BOOT)

    assert.equal(machine.transition(NodeState.HELLO), true)
    assert.equal(machine.transition(NodeState.STARTING), true)
    assert.equal(machine.transition(NodeState.ONLINE), true)
    assert.equal(machine.state, NodeState.ONLINE)
    assert.deepEqual(machine.history, [NodeState.BOOT, NodeState.HELLO, NodeState.STARTING, NodeState.ONLINE])
  })

  it('rejects illegal transitions without changing state', () => {
    const machine = new Machine(NodeState.ONLINE)

    assert.equal(machine.transition(NodeState.ENROLL), false)
    assert.equal(machine.transition(NodeState.STARTING), false)
    assert.equal(machine.state, NodeState.ONLINE)
    assert.equal(machine.canTransition(NodeState.DRAINING), true)
  })

  it('reports routing eligibility', () => {
    const machine = new Machine(NodeState.HELLO)
    assert.equal(machine.isRoutable(), false)

    machine.transition(NodeState.STARTING)
    assert.equal(machine.isRoutable(), true)

    machine.transition(NodeState.DRAINING)
    assert.equal(machine.isRoutable(), false)
  })

  it('throws for unknown states', () => {
    assert.throws(() => new Machine('UNKNOWN'), TypeError)
    assert.throws(() => new Machine(NodeState.BOOT).transition('UNKNOWN'), TypeError)
  })
})
