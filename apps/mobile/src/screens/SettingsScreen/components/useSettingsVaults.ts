import { useCallback, useState } from 'react'
import type { TFunction } from 'i18next'
import { normalizeVaultNameForCompare } from '@baishou/core-mobile'
import { validateWorkspaceName } from '@baishou/shared'
import type { VaultInfo } from '@baishou/ui/native'
import type { BaishouContextValue } from '../../../providers/baishou-provider/types'

type Toast = {
  showSuccess: (message: string) => void
  showError: (message: string) => void
  showWarning?: (message: string) => void
}

/** 设置页的 Vault 列表与切换/删除/创建动作 */
export function useSettingsVaults(
  services: BaishouContextValue['services'],
  dbReady: boolean,
  toast: Toast,
  t: TFunction,
  vaultSwitching = false
) {
  const [vaults, setVaults] = useState<VaultInfo[]>([])
  const [activeVault, setActiveVault] = useState<VaultInfo | null>(null)

  const loadVaults = useCallback(async () => {
    if (!services || !dbReady) return
    try {
      const allVaults = await services.vaultService.getAllVaults()
      const active = await services.vaultService.getActiveVault()
      setVaults(
        allVaults.map((v) => ({
          name: v.name,
          path: v.path,
          createdAt: v.createdAt,
          lastAccessedAt: v.lastAccessedAt
        }))
      )
      if (active) {
        setActiveVault({
          name: active.name,
          path: active.path,
          createdAt: active.createdAt,
          lastAccessedAt: active.lastAccessedAt
        })
      } else {
        setActiveVault(null)
      }
    } catch (e) {
      console.warn('Load vaults failed', e)
    }
  }, [dbReady, services])

  const handleSwitchVault = async (name: string) => {
    if (!services || !dbReady || vaultSwitching) return
    const targetNorm = normalizeVaultNameForCompare(name.trim())
    if (activeVault && normalizeVaultNameForCompare(activeVault.name) === targetNorm) return
    try {
      await services.switchVault(name)
      const afterActive = await services.vaultService.getActiveVault()
      await loadVaults()
      if (!afterActive || normalizeVaultNameForCompare(afterActive.name) !== targetNorm) {
        toast.showError(t('workspace.switch_failed', '切换小窝失败，请重试'))
        return
      }
      toast.showSuccess(t('common.save_success'))
    } catch {
      toast.showError(t('workspace.switch_failed', '切换小窝失败，请重试'))
    }
  }

  const handleDeleteVault = async (name: string) => {
    if (!services || !dbReady || vaultSwitching) return
    try {
      await services.deleteVault(name)
      await loadVaults()
    } catch {
      toast.showError(t('common.errors.save_failed'))
    }
  }

  const handleCreateVault = async (name: string) => {
    if (!services || !dbReady || vaultSwitching) return
    const validation = validateWorkspaceName(
      name,
      vaults.map((v) => v.name)
    )
    if (!validation.ok) {
      const warn = toast.showWarning ?? toast.showError
      warn(
        validation.reason === 'duplicate'
          ? t('workspace.name_exists', '已经有同名小窝啦，换一个名字试试。')
          : t('workspace.name_invalid', '小窝名称不能包含特殊字符，且不能以点号结尾。')
      )
      return
    }
    try {
      await services.switchVault(validation.name)
      const afterActive = await services.vaultService.getActiveVault()
      await loadVaults()
      if (
        !afterActive ||
        normalizeVaultNameForCompare(afterActive.name) !==
          normalizeVaultNameForCompare(validation.name)
      ) {
        toast.showError(t('workspace.create_failed', '创建失败'))
        return
      }
      toast.showSuccess(t('common.save_success'))
    } catch {
      toast.showError(t('workspace.create_failed', '创建失败'))
    }
  }

  return {
    vaults,
    activeVault,
    loadVaults,
    handleSwitchVault,
    handleDeleteVault,
    handleCreateVault
  }
}
