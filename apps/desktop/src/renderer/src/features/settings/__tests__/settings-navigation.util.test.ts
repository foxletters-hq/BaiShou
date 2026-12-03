import { describe, expect, it, beforeEach } from 'vitest'
import {
  locationToReturnPath,
  rememberSettingsReturnPath,
  resolveSettingsReturnPath,
  settingsOverlayRoutesLocation
} from '../settings-navigation.util'

describe('settings-navigation.util', () => {
  beforeEach(() => {
    sessionStorage.clear()
  })

  it('remembers a content detail path and returns it from settings', () => {
    rememberSettingsReturnPath('/memory/graph')
    expect(resolveSettingsReturnPath()).toBe('/memory/graph')
  })

  it('ignores settings and hub paths when remembering return', () => {
    rememberSettingsReturnPath('/memory/graph')
    rememberSettingsReturnPath('/settings/general')
    rememberSettingsReturnPath('/hub/general')
    expect(resolveSettingsReturnPath()).toBe('/memory/graph')
  })

  it('builds a return path from location search', () => {
    expect(locationToReturnPath({ pathname: '/chat', search: '?assistantId=a1' })).toBe(
      '/chat?assistantId=a1'
    )
  })

  it('keeps the settings overlay location while visible', () => {
    const location = { pathname: '/settings/general', search: '', hash: '', key: 's1' }
    expect(settingsOverlayRoutesLocation(true, location)).toBe(location)
  })

  it('moves overlay routes off /settings/* when hidden so SettingsPage unmounts', () => {
    const location = { pathname: '/settings/general', search: '', hash: '', key: 's1' }
    const idle = settingsOverlayRoutesLocation(false, location)
    expect(idle.pathname.startsWith('/settings')).toBe(false)
    expect(idle.pathname.startsWith('/hub')).toBe(false)
  })
})
