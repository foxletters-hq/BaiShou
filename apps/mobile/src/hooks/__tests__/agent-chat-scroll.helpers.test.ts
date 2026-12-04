import { describe, expect, it } from 'vitest'
import {
  isHeightDominatedByAnchor,
  resolveContentResizeFollowAction,
  resolveMomentumScrollBegin,
  shouldReenterFollowingAfterGesture,
  shouldShowScrollToBottomButton,
  shouldTreatScrollAsUserLeave
} from '../agent-chat-scroll.decisions'

describe('resolveMomentumScrollBegin', () => {
  it('should ignore momentum begin when programmatic smooth scroll is in progress', () => {
    expect(
      resolveMomentumScrollBegin({
        isSmoothScrolling: true,
        hasMetrics: true,
        nearContentBottom: false
      })
    ).toBe('ignore')
  })

  it('should exit following when user momentum starts away from the bottom', () => {
    expect(
      resolveMomentumScrollBegin({
        isSmoothScrolling: false,
        hasMetrics: true,
        nearContentBottom: false
      })
    ).toBe('exit_following')
  })

  it('should only track momentum when the user is already near the bottom', () => {
    expect(
      resolveMomentumScrollBegin({
        isSmoothScrolling: false,
        hasMetrics: true,
        nearContentBottom: true
      })
    ).toBe('track')
  })
})

describe('shouldTreatScrollAsUserLeave', () => {
  it('should not treat jitter during programmatic smooth scroll as leaving the bottom', () => {
    expect(
      shouldTreatScrollAsUserLeave({
        isSmoothScrolling: true,
        deltaY: -12,
        isUserDragging: false,
        nearBottom: false
      })
    ).toBe(false)
  })

  it('should treat an upward swipe as leaving when not programmatically scrolling', () => {
    expect(
      shouldTreatScrollAsUserLeave({
        isSmoothScrolling: false,
        deltaY: -12,
        isUserDragging: false,
        nearBottom: false
      })
    ).toBe(true)
  })
})

describe('shouldShowScrollToBottomButton', () => {
  it('should hide the button when idle but still near the bottom', () => {
    expect(
      shouldShowScrollToBottomButton({
        followMode: 'idle',
        nearBottom: true
      })
    ).toBe(false)
  })

  it('should show the button only after leaving the bottom while idle', () => {
    expect(
      shouldShowScrollToBottomButton({
        followMode: 'idle',
        nearBottom: false
      })
    ).toBe(true)
  })

  it('should hide the button while still following', () => {
    expect(
      shouldShowScrollToBottomButton({
        followMode: 'following',
        nearBottom: false
      })
    ).toBe(false)
  })
})

describe('isHeightDominatedByAnchor', () => {
  it('returns true only when contentHeight is pinned at the anchor floor', () => {
    expect(isHeightDominatedByAnchor(1200, 1200)).toBe(true)
    expect(isHeightDominatedByAnchor(1201, 1200)).toBe(true)
  })

  it('returns false once real content grows taller than the anchor floor', () => {
    expect(isHeightDominatedByAnchor(1650, 1200)).toBe(false)
    expect(isHeightDominatedByAnchor(1200, undefined)).toBe(false)
  })
})

describe('resolveContentResizeFollowAction', () => {
  it('pins to bottom immediately during initial session switch layout window', () => {
    expect(
      resolveContentResizeFollowAction({
        userLockedAway: false,
        followMode: 'following',
        isUserDragging: false,
        isInInitialBottomPin: true,
        isStreaming: false,
        isStreamBridgeActive: false,
        isRevealing: false
      })
    ).toBe('initial_pin')
  })

  it('never jumps to bottom after generation finishes even if still in following mode', () => {
    expect(
      resolveContentResizeFollowAction({
        userLockedAway: false,
        followMode: 'following',
        isUserDragging: false,
        isInInitialBottomPin: false,
        isStreaming: false,
        isStreamBridgeActive: false,
        isRevealing: false
      })
    ).toBe('none')
  })

  it('does not auto-scroll once user has locked away or started dragging', () => {
    expect(
      resolveContentResizeFollowAction({
        userLockedAway: true,
        followMode: 'idle',
        isUserDragging: false,
        isInInitialBottomPin: true,
        isStreaming: true,
        isStreamBridgeActive: true,
        isRevealing: true
      })
    ).toBe('none')
    expect(
      resolveContentResizeFollowAction({
        userLockedAway: false,
        followMode: 'following',
        isUserDragging: true,
        isInInitialBottomPin: true,
        isStreaming: true,
        isStreamBridgeActive: false,
        isRevealing: false
      })
    ).toBe('none')
  })

  it('smooth-follows while actively streaming and following', () => {
    expect(
      resolveContentResizeFollowAction({
        userLockedAway: false,
        followMode: 'following',
        isUserDragging: false,
        isInInitialBottomPin: false,
        isStreaming: true,
        isStreamBridgeActive: false,
        isRevealing: false
      })
    ).toBe('smooth_follow')
  })
})

describe('shouldReenterFollowingAfterGesture', () => {
  it('does not re-enter following after an upward drag even if still within bottom threshold', () => {
    expect(
      shouldReenterFollowingAfterGesture({
        nearContentBottom: true,
        offsetY: 380,
        dragStartOffsetY: 405,
        wasLockedAwayBeforeDrag: false,
        isStreamingActive: true
      })
    ).toBe(false)
  })

  it('does not re-enter following when holding/tapping in place during streaming', () => {
    expect(
      shouldReenterFollowingAfterGesture({
        nearContentBottom: true,
        offsetY: 400,
        dragStartOffsetY: 400,
        wasLockedAwayBeforeDrag: false,
        isStreamingActive: true
      })
    ).toBe(false)
  })

  it('re-enters following when user explicitly scrolls down to the real bottom', () => {
    expect(
      shouldReenterFollowingAfterGesture({
        nearContentBottom: true,
        offsetY: 960,
        dragStartOffsetY: 700,
        wasLockedAwayBeforeDrag: true,
        isStreamingActive: true
      })
    ).toBe(true)
  })

  it('stays idle when user scrolls down slightly but is still away from bottom', () => {
    expect(
      shouldReenterFollowingAfterGesture({
        nearContentBottom: false,
        offsetY: 460,
        dragStartOffsetY: 400,
        wasLockedAwayBeforeDrag: true,
        isStreamingActive: true
      })
    ).toBe(false)
  })
})
