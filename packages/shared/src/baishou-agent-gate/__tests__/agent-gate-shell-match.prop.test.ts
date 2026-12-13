import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { getPbtParams } from '../../__tests__/pbt.helper'
import {
  canPermanentlyAllowShellCommand,
  isDangerousShellCommand,
  matchShellCommandPattern,
  resolveCommandPrefixPatternsFromCommand,
  tokenizeCommand
} from '../agent-gate-shell-match.util'

const FORBIDDEN_BINARIES = [
  'python',
  'python3',
  'node',
  'deno',
  'ruby',
  'perl',
  'bash',
  'sh',
  'zsh',
  'cmd',
  'powershell',
  'pwsh',
  'rm',
  'rmdir',
  'del',
  'curl',
  'wget',
  'ssh',
  'scp',
  'dd',
  'shutdown'
] as const

const safeArgTokenArb = fc.stringMatching(/^[a-zA-Z0-9._/-]{1,12}$/)

describe('agent-gate-shell-match.util (property-based)', () => {
  it('never permanently allows forbidden binaries across case, path prefixes, .exe, args, or shell wrappers', () => {
    const binaryVariantArb = fc
      .tuple(
        fc.constantFrom(...FORBIDDEN_BINARIES),
        fc.constantFrom('', '/usr/bin/', '/bin/', 'C:\\Windows\\System32\\'),
        fc.constantFrom('', '.exe', '.EXE'),
        fc.boolean()
      )
      .map(([bin, prefix, ext, upper]) => ({
        baseBin: bin,
        rendered: `${prefix}${upper ? bin.toUpperCase() : bin}${ext}`
      }))

    fc.assert(
      fc.property(
        binaryVariantArb,
        fc.array(safeArgTokenArb, { minLength: 1, maxLength: 4 }),
        fc.constantFrom('direct', 'cmd', 'powershell'),
        ({ baseBin, rendered }, args, wrapper) => {
          const inner = `${rendered} ${args.join(' ')}`
          const cmd =
            wrapper === 'cmd'
              ? `cmd /c ${inner}`
              : wrapper === 'powershell'
                ? `powershell -NoProfile -Command ${inner}`
                : inner

          expect(canPermanentlyAllowShellCommand(cmd)).toBe(false)
          expect(resolveCommandPrefixPatternsFromCommand(cmd)).toEqual([])
          expect(matchShellCommandPattern(cmd, `${baseBin} *`)).toBe(false)
        }
      ),
      getPbtParams({ numRuns: 150 })
    )
  })

  it('never permanently allows commands containing command substitution or matches wildcard allowlists against them', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('git status', 'npm test', 'mkdir foo', 'cat README.md'),
        fc.constantFrom('$(id)', '`id`', '$(whoami)'),
        (safeHead, sub) => {
          const cmd = `${safeHead} ${sub}`
          expect(canPermanentlyAllowShellCommand(cmd)).toBe(false)
          expect(resolveCommandPrefixPatternsFromCommand(cmd)).toEqual([])
          expect(matchShellCommandPattern(cmd, `${safeHead} *`)).toBe(false)
        }
      ),
      getPbtParams()
    )
  })

  it('never matches bare wildcard patterns like * or * *', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 80 }),
        fc.constantFrom('*', '* *', '  *  '),
        (cmd, wildcardPattern) => {
          expect(matchShellCommandPattern(cmd, wildcardPattern)).toBe(false)
        }
      ),
      getPbtParams()
    )
  })

  it('never throws on arbitrary random command and pattern strings', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 0, maxLength: 120 }),
        fc.string({ minLength: 0, maxLength: 60 }),
        (cmd, pattern) => {
          expect(() => tokenizeCommand(cmd)).not.toThrow()
          expect(() => isDangerousShellCommand(cmd)).not.toThrow()
          expect(() => resolveCommandPrefixPatternsFromCommand(cmd)).not.toThrow()
          expect(() => canPermanentlyAllowShellCommand(cmd)).not.toThrow()
          expect(() => matchShellCommandPattern(cmd, pattern)).not.toThrow()
        }
      ),
      getPbtParams({ numRuns: 150 })
    )
  })
})
