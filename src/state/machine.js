/**
 * Node lifecycle state transition guard.
 * Enforces the canonical seven-state graph and rejects illegal transitions.
 *
 * @see docs/01-architecture-and-lifecycle.md
 */

import { NodeState } from '../constants.js'

// Static

const TRANSITIONS = Object.freeze({
  [NodeState.ENROLL]: Object.freeze([NodeState.BOOT]),
  [NodeState.BOOT]: Object.freeze([NodeState.HELLO]),
  [NodeState.HELLO]: Object.freeze([NodeState.STARTING, NodeState.OFFLINE]),
  [NodeState.STARTING]: Object.freeze([NodeState.ONLINE, NodeState.DRAINING, NodeState.HELLO, NodeState.OFFLINE]),
  [NodeState.ONLINE]: Object.freeze([NodeState.DRAINING, NodeState.HELLO, NodeState.OFFLINE]),
  [NodeState.DRAINING]: Object.freeze([NodeState.OFFLINE]),
  [NodeState.OFFLINE]: Object.freeze([NodeState.HELLO])
})

// Object

export class Machine {

  // Object

  /**
   * Creates a lifecycle machine.
   *
   * @param {string} [initial=NodeState.BOOT] - Initial state
   */
  constructor(initial = NodeState.BOOT) {
    // Verifications
    if (!Object.values(NodeState).includes(initial)) {
      throw new TypeError('unknown lifecycle state: ' + initial)
    }

    this.state = initial
    this.history = [initial]
  }

  // Public Methods

  /**
   * Applies a transition or rejects it.
   *
   * @param {string} next - Target state
   * @returns {boolean} True when the transition was applied
   */
  transition(next) {
    // Verifications
    if (!Object.values(NodeState).includes(next)) {
      throw new TypeError('unknown lifecycle state: ' + next)
    }

    if (!TRANSITIONS[this.state].includes(next)) {
      return false
    }

    this.state = next
    this.history.push(next)
    return true
  }

  /**
   * Reports whether a transition is legal from the current state.
   *
   * @param {string} next - Target state
   * @returns {boolean} True when legal
   */
  canTransition(next) {
    return Object.values(NodeState).includes(next) && TRANSITIONS[this.state].includes(next)
  }

  /**
   * Reports routing eligibility.
   *
   * @returns {boolean} True when the node accepts public traffic
   */
  isRoutable() {
    return this.state === NodeState.ONLINE || this.state === NodeState.STARTING
  }

  /**
   * Serializes the machine for diagnostics.
   *
   * @returns {{state: string, history: string[]}} Snapshot
   */
  toJSON() {
    return { state: this.state, history: [...this.history] }
  }

}
