import { afterEach, describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  applyKeepsakeEquippedTitleUpdate,
  applyKeepsakeTicketNoteUpdate,
  clearCachedKeepsakes,
  getCachedKeepsakes,
  getKeepsakesCacheMutationEpoch,
  patchCachedKeepsakes,
  setCachedKeepsakes
} from '../baishou-cloud-keepsakes.cache'
import type {
  BaiShouCloudAccountKeepsakesDto,
  BaiShouCloudRedeemedTicketDto
} from '../baishou-cloud-keepsakes.types'

interface ServerState {
  byUser: Record<
    string,
    {
      equippedTitleId: string | null
      notes: Record<string, string | null>
    }
  >
}

interface PendingGet {
  id: number
  userId: string
  page: number
  startEpoch: number
  snapshot: BaiShouCloudAccountKeepsakesDto
}

function buildServerSnapshot(
  server: ServerState,
  userId: string,
  page: number
): BaiShouCloudAccountKeepsakesDto {
  const userState = server.byUser[userId] ?? { equippedTitleId: null, notes: {} }
  const ticketIds =
    page === 1
      ? ['t-redeem-1', 'order:00000000-0000-4000-8000-000000000001']
      : ['t-redeem-2', 'order:00000000-0000-4000-8000-000000000002']
  const tickets: BaiShouCloudRedeemedTicketDto[] = ticketIds.map((id) => ({
    id,
    codeMasked: id.startsWith('order:') ? 'ORDER-ABCD' : 'BS-1111-****-2222',
    plainCode: id.startsWith('order:') ? 'BS20261204ABCD' : 'BS-1111-FULL-2222',
    planId: id.startsWith('order:') ? 'amber_quarterly' : 'sakura_yearly',
    durationDays: id.startsWith('order:') ? 93 : 365,
    adminMessage: null,
    userNote: userState.notes[id] ?? null,
    redeemedAt: '2026-12-03T10:00:00.000Z',
    ticketKind: id.startsWith('order:') ? 'payment_order' : 'redeem_code'
  }))

  return {
    equippedTitleId: userState.equippedTitleId,
    titles: [
      {
        id: 'title-pure',
        label: '纯白的约定',
        stylePreset: 'pure',
        description: '测试称号',
        grantedAt: '2026-12-01T00:00:00.000Z',
        i18nKey: 'pure_white_promise'
      },
      {
        id: 'title-sakura',
        label: '春樱之约',
        stylePreset: 'sakura',
        description: '测试称号2',
        grantedAt: '2026-12-02T00:00:00.000Z',
        i18nKey: null
      }
    ],
    redeemedTickets: tickets,
    ticketsPagination: { page, pageSize: 2, total: 4, totalPages: 2 }
  }
}

type RaceOp =
  | { type: 'startGet'; userId: 'alice' | 'bob'; page: 1 | 2 }
  | { type: 'resolveGet'; pendingIdxRatio: number }
  | {
      type: 'patchNote'
      userId: 'alice' | 'bob'
      page: 1 | 2
      ticketIdx: 0 | 1
      note: string | null
    }
  | {
      type: 'equipTitle'
      userId: 'alice' | 'bob'
      titleId: 'title-pure' | 'title-sakura' | null
    }
  | { type: 'switchOrClear'; targetUser: 'alice' | 'bob' | null }

const raceOpArb: fc.Arbitrary<RaceOp> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      type: fc.constant('startGet' as const),
      userId: fc.constantFrom<'alice' | 'bob'>('alice', 'bob'),
      page: fc.constantFrom<1 | 2>(1, 2)
    })
  },
  {
    weight: 3,
    arbitrary: fc.record({
      type: fc.constant('resolveGet' as const),
      pendingIdxRatio: fc.double({ min: 0, max: 0.999999, noNaN: true })
    })
  },
  {
    weight: 3,
    arbitrary: fc.record({
      type: fc.constant('patchNote' as const),
      userId: fc.constantFrom<'alice' | 'bob'>('alice', 'bob'),
      page: fc.constantFrom<1 | 2>(1, 2),
      ticketIdx: fc.constantFrom<0 | 1>(0, 1),
      note: fc.option(fc.constantFrom('批注A', '秋晓手账🌸', '两行\n手账', 'x'.repeat(200)), {
        nil: null
      })
    })
  },
  {
    weight: 2,
    arbitrary: fc.record({
      type: fc.constant('equipTitle' as const),
      userId: fc.constantFrom<'alice' | 'bob'>('alice', 'bob'),
      titleId: fc.constantFrom<'title-pure' | 'title-sakura' | null>(
        'title-pure',
        'title-sakura',
        null
      )
    })
  },
  {
    weight: 1,
    arbitrary: fc.record({
      type: fc.constant('switchOrClear' as const),
      targetUser: fc.constantFrom<'alice' | 'bob' | null>('alice', 'bob', null)
    })
  }
)

describe('keepsakesCacheMutationEpoch concurrent out-of-order race fast-check', () => {
  afterEach(() => {
    clearCachedKeepsakes()
  })

  it('never allows a stale in-flight GET to revert a newer PATCH note, PUT equipTitle, or account switch across 300 random schedules', () => {
    fc.assert(
      fc.property(fc.array(raceOpArb, { minLength: 3, maxLength: 30 }), (ops) => {
        clearCachedKeepsakes()
        const server: ServerState = {
          byUser: {
            alice: { equippedTitleId: null, notes: {} },
            bob: { equippedTitleId: null, notes: {} }
          }
        }
        let activeUser: 'alice' | 'bob' = 'alice'
        const pendingGets: PendingGet[] = []
        let nextGetId = 1

        // Track monotonic logical versions of every user's title and every ticket note committed to server
        const noteVersion = new Map<string, { ver: number; value: string | null }>()
        const titleVersion = new Map<string, { ver: number; value: string | null }>()
        let globalVersion = 0

        const getTicketId = (page: 1 | 2, idx: 0 | 1) =>
          page === 1
            ? idx === 0
              ? 't-redeem-1'
              : 'order:00000000-0000-4000-8000-000000000001'
            : idx === 0
              ? 't-redeem-2'
              : 'order:00000000-0000-4000-8000-000000000002'

        for (const op of ops) {
          if (op.type === 'startGet') {
            // Only start GET for currently active user (mirrors real UI session)
            const uid = activeUser
            pendingGets.push({
              id: nextGetId++,
              userId: uid,
              page: op.page,
              startEpoch: getKeepsakesCacheMutationEpoch(),
              snapshot: buildServerSnapshot(server, uid, op.page)
            })
          } else if (op.type === 'resolveGet' && pendingGets.length > 0) {
            const idx = Math.floor(op.pendingIdxRatio * pendingGets.length)
            const [req] = pendingGets.splice(idx, 1)
            if (!req) continue
            // Exact guard used by Desktop & Mobile keepsake loaders:
            // Only commit GET to SWR cache if mutationEpoch has NOT advanced since GET started
            // AND the active user hasn't changed.
            if (getKeepsakesCacheMutationEpoch() === req.startEpoch && req.userId === activeUser) {
              setCachedKeepsakes(req.userId, req.snapshot, req.page)
            }
          } else if (op.type === 'patchNote') {
            const uid = activeUser
            const ticketId = getTicketId(op.page, op.ticketIdx)
            const epochBefore = getKeepsakesCacheMutationEpoch()
            server.byUser[uid]!.notes[ticketId] = op.note
            globalVersion += 1
            noteVersion.set(`${uid}:${ticketId}`, { ver: globalVersion, value: op.note })

            patchCachedKeepsakes(
              uid,
              (prev) => applyKeepsakeTicketNoteUpdate(prev, ticketId, op.note),
              op.page
            )
            expect(getKeepsakesCacheMutationEpoch()).toBeGreaterThan(epochBefore)
          } else if (op.type === 'equipTitle') {
            const uid = activeUser
            const epochBefore = getKeepsakesCacheMutationEpoch()
            server.byUser[uid]!.equippedTitleId = op.titleId
            globalVersion += 1
            titleVersion.set(uid, { ver: globalVersion, value: op.titleId })

            patchCachedKeepsakes(uid, (prev) => applyKeepsakeEquippedTitleUpdate(prev, op.titleId))
            expect(getKeepsakesCacheMutationEpoch()).toBeGreaterThan(epochBefore)
          } else if (op.type === 'switchOrClear') {
            if (op.targetUser === null) {
              clearCachedKeepsakes()
            } else if (op.targetUser !== activeUser) {
              activeUser = op.targetUser
              // Simulate switching account via setCachedKeepsakes (without explicit clearCachedKeepsakes!)
              setCachedKeepsakes(activeUser, buildServerSnapshot(server, activeUser, 1), 1)
            }
          }

          // INVARIANT 1: For the active user, if a page is present in cache, its equippedTitleId and every ticket's userNote
          // MUST match the latest committed server state (never reverted to an older value!).
          for (const page of [1, 2] as const) {
            const cached = getCachedKeepsakes(activeUser, page)
            if (!cached) continue
            const expectedTitle = titleVersion.get(activeUser)
            if (expectedTitle) {
              expect(cached.equippedTitleId).toBe(expectedTitle.value)
            }
            for (const tk of cached.redeemedTickets) {
              const expectedNote = noteVersion.get(`${activeUser}:${tk.id}`)
              if (expectedNote) {
                expect(tk.userNote).toBe(expectedNote.value)
              }
            }
          }

          // INVARIANT 2: Inactive user must NEVER have stale cached pages remaining when activeUser has cached data
          const otherUser = activeUser === 'alice' ? 'bob' : 'alice'
          if (getCachedKeepsakes(activeUser, 1) || getCachedKeepsakes(activeUser, 2)) {
            expect(getCachedKeepsakes(otherUser, 1)).toBeNull()
            expect(getCachedKeepsakes(otherUser, 2)).toBeNull()
          }
        }

        // Record which pages were cached for activeUser BEFORE draining stale in-flight GETs
        const hadActivePage1BeforeDrain = getCachedKeepsakes(activeUser, 1) !== null
        const hadActivePage2BeforeDrain = getCachedKeepsakes(activeUser, 2) !== null

        // Now resolve ALL remaining stale in-flight GETs in arbitrary reverse order:
        // Mirrors real loaders (Desktop loadSeqRef/cleanUserId & Mobile after.user.id === snapshotUid + mutationEpoch)
        while (pendingGets.length > 0) {
          const req = pendingGets.pop()!
          if (getKeepsakesCacheMutationEpoch() === req.startEpoch && req.userId === activeUser) {
            setCachedKeepsakes(req.userId, req.snapshot, req.page)
          }
        }

        if (hadActivePage1BeforeDrain) {
          expect(getCachedKeepsakes(activeUser, 1)).not.toBeNull()
        }
        if (hadActivePage2BeforeDrain) {
          expect(getCachedKeepsakes(activeUser, 2)).not.toBeNull()
        }

        // Re-check invariants after draining all stale in-flight GETs!
        for (const page of [1, 2] as const) {
          const cached = getCachedKeepsakes(activeUser, page)
          if (!cached) continue
          const expectedTitle = titleVersion.get(activeUser)
          if (expectedTitle) {
            expect(cached.equippedTitleId).toBe(expectedTitle.value)
          }
          for (const tk of cached.redeemedTickets) {
            const expectedNote = noteVersion.get(`${activeUser}:${tk.id}`)
            if (expectedNote) {
              expect(tk.userNote).toBe(expectedNote.value)
            }
          }
        }
      }),
      { numRuns: 300, seed: 20261212 }
    )
  })

  it('bumps mutationEpoch when switching from one warm cached account to another via setCachedKeepsakes alone', () => {
    clearCachedKeepsakes()
    const server: ServerState = {
      byUser: {
        alice: { equippedTitleId: 'title-pure', notes: {} },
        bob: { equippedTitleId: 'title-sakura', notes: {} }
      }
    }
    setCachedKeepsakes('alice', buildServerSnapshot(server, 'alice', 1), 1)
    const epochBeforeSwitch = getKeepsakesCacheMutationEpoch()

    // Switch directly to Bob without explicit clearCachedKeepsakes()
    setCachedKeepsakes('bob', buildServerSnapshot(server, 'bob', 1), 1)
    expect(getKeepsakesCacheMutationEpoch()).toBeGreaterThan(epochBeforeSwitch)
    expect(getCachedKeepsakes('alice', 1)).toBeNull()
    expect(getCachedKeepsakes('bob', 1)?.equippedTitleId).toBe('title-sakura')
  })
})
