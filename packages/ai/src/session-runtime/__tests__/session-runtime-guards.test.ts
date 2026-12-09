import { describe, it, expect } from 'vitest'
import {
  clampMaxSteps,
  createDoomLoopTracker,
  createDoomLoopCallGate,
  shouldObserveDoomLoopToolCall,
  needsProviderTurnContinuation
} from '../index'

describe('session-runtime guards', () => {
  it('clamps maxSteps', () => {
    expect(clampMaxSteps(0)).toBe(Number.POSITIVE_INFINITY)
    expect(clampMaxSteps(100)).toBe(100)
    expect(clampMaxSteps(7)).toBe(7)
  })

  it('trips doom-loop on repeated fingerprint', () => {
    const tracker = createDoomLoopTracker(3)
    expect(tracker.observe('t', { a: 1 }).tripped).toBe(false)
    expect(tracker.observe('t', { a: 1 }).count).toBe(2)
    expect(tracker.observe('t', { a: 1 }).tripped).toBe(true)
    expect(tracker.observe('t', { a: 1 }).count).toBe(4)
  })

  it('resets doom-loop fingerprint counter', () => {
    const tracker = createDoomLoopTracker(2)
    expect(tracker.observe('t', { a: 1 }).tripped).toBe(false)
    expect(tracker.observe('t', { a: 1 }).tripped).toBe(true)
    tracker.reset()
    expect(tracker.observe('t', { a: 1 }).tripped).toBe(false)
    expect(tracker.observe('t', { a: 1 }).tripped).toBe(true)
  })

  it('does not trip doom-loop when fingerprint changes', () => {
    const tracker = createDoomLoopTracker(3)
    expect(tracker.observe('t', { a: 1 }).tripped).toBe(false)
    expect(tracker.observe('t', { a: 1 }).tripped).toBe(false)
    expect(tracker.observe('t', { a: 2 }).tripped).toBe(false)
    expect(tracker.observe('t', { a: 2 }).count).toBe(2)
  })

  it('should skip doom-loop observation while a tool call is still partial or empty', () => {
    expect(shouldObserveDoomLoopToolCall({ partial: true, input: { url: 'https://a' } })).toBe(
      false
    )
    expect(shouldObserveDoomLoopToolCall({ input: {} })).toBe(false)
    expect(shouldObserveDoomLoopToolCall({})).toBe(false)
    expect(shouldObserveDoomLoopToolCall({ input: { url: 'https://a' } })).toBe(true)
  })

  it('should not trip when three webpage reads start in parallel with empty args', () => {
    const tracker = createDoomLoopTracker(3)
    const gate = createDoomLoopCallGate((name, args) => tracker.observe(name, args).tripped)
    gate.onToolCall({ toolCallId: 'a', toolName: 'url_read', input: {}, partial: true })
    gate.onToolCall({ toolCallId: 'b', toolName: 'url_read', input: {}, partial: true })
    gate.onToolCall({ toolCallId: 'c', toolName: 'url_read', input: {} })
    expect(gate.onToolResult('a')).toBe(false)
    expect(gate.onToolResult('b')).toBe(false)
    expect(gate.onToolResult('c')).toBe(false)
  })

  it('should trip only after the same complete call returns three times', () => {
    const tracker = createDoomLoopTracker(3)
    const gate = createDoomLoopCallGate((name, args) => tracker.observe(name, args).tripped)
    const args = { url: 'https://weather.example/forecast' }
    gate.onToolCall({ toolCallId: '1', toolName: 'url_read', input: args })
    expect(gate.onToolResult('1')).toBe(false)
    gate.onToolCall({ toolCallId: '2', toolName: 'url_read', input: args })
    expect(gate.onToolResult('2')).toBe(false)
    gate.onToolCall({ toolCallId: '3', toolName: 'url_read', input: args })
    expect(gate.onToolResult('3')).toBe(true)
  })

  it('should not trip when three webpage reads return different urls', () => {
    const tracker = createDoomLoopTracker(3)
    const gate = createDoomLoopCallGate((name, args) => tracker.observe(name, args).tripped)
    gate.onToolCall({ toolCallId: '1', toolName: 'url_read', input: { url: 'https://a' } })
    gate.onToolCall({ toolCallId: '2', toolName: 'url_read', input: { url: 'https://b' } })
    gate.onToolCall({ toolCallId: '3', toolName: 'url_read', input: { url: 'https://c' } })
    expect(gate.onToolResult('1')).toBe(false)
    expect(gate.onToolResult('2')).toBe(false)
    expect(gate.onToolResult('3')).toBe(false)
  })

  it('needs continuation for tool-calls under maxSteps', () => {
    expect(
      needsProviderTurnContinuation({
        finishReason: 'tool-calls',
        hadToolCalls: true,
        turnIndex: 0,
        maxSteps: 10
      })
    ).toBe(true)
    expect(
      needsProviderTurnContinuation({
        finishReason: 'tool_calls',
        hadToolCalls: true,
        turnIndex: 0,
        maxSteps: 10
      })
    ).toBe(true)
  })

  it('continues only for unknown/empty finishReason when hadToolCalls', () => {
    expect(
      needsProviderTurnContinuation({
        finishReason: 'unknown',
        hadToolCalls: true,
        turnIndex: 0,
        maxSteps: 10
      })
    ).toBe(true)
    expect(
      needsProviderTurnContinuation({
        finishReason: '',
        hadToolCalls: true,
        turnIndex: 0,
        maxSteps: 10
      })
    ).toBe(true)
    expect(
      needsProviderTurnContinuation({
        finishReason: 'stop',
        hadToolCalls: true,
        turnIndex: 0,
        maxSteps: 10
      })
    ).toBe(false)
    expect(
      needsProviderTurnContinuation({
        finishReason: 'stop',
        hadToolCalls: false,
        turnIndex: 0,
        maxSteps: 10
      })
    ).toBe(false)
  })

  it('should continue a single-step turn after stop when tools already ran', () => {
    expect(
      needsProviderTurnContinuation({
        finishReason: 'stop',
        hadToolCalls: true,
        turnIndex: 0,
        maxSteps: 10,
        singleStepTurn: true
      })
    ).toBe(true)
    expect(
      needsProviderTurnContinuation({
        finishReason: 'end-turn',
        hadToolCalls: true,
        turnIndex: 0,
        maxSteps: 10,
        singleStepTurn: true
      })
    ).toBe(true)
    expect(
      needsProviderTurnContinuation({
        finishReason: 'stop',
        hadToolCalls: false,
        turnIndex: 0,
        maxSteps: 10,
        singleStepTurn: true
      })
    ).toBe(false)
  })

  it('stops continuation when aborted, doom-loop, or maxSteps reached', () => {
    expect(
      needsProviderTurnContinuation({
        finishReason: 'tool-calls',
        hadToolCalls: true,
        turnIndex: 0,
        maxSteps: 10,
        aborted: true
      })
    ).toBe(false)
    expect(
      needsProviderTurnContinuation({
        finishReason: 'tool-calls',
        hadToolCalls: true,
        turnIndex: 0,
        maxSteps: 10,
        doomLoopTripped: true
      })
    ).toBe(false)
    expect(
      needsProviderTurnContinuation({
        finishReason: 'tool-calls',
        hadToolCalls: true,
        turnIndex: 9,
        maxSteps: 10
      })
    ).toBe(false)
  })
})
