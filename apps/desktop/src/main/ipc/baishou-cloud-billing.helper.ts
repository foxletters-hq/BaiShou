import i18n from 'i18next'
import {
  BaiShouCloudApiError,
  formatRecoveryKey,
  isBaiShouCloudAddonPlanId,
  mergeCloudOrderRecord,
  reencryptEnvelopeWithNewMasterPassword,
  unlockEnvelopeWithMasterPassword,
  unlockEnvelopeWithRecoveryKey,
  type BaiShouCloudCreateCheckoutInput,
  type BaiShouCloudKeyEnvelopeDto,
  type BaiShouCloudOrderRecordDto,
  type BaiShouCloudPayChannel,
  type BaiShouCloudRecoveryKeyVerifyPayload,
  type BaiShouCloudSessionStateDto,
  type BaiShouCloudUpdateAccountPasswordInput,
  type BaiShouCloudUpdateAccountPasswordResultDto
} from '@baishou/shared'
import { baishouCloudSessionStore } from '../services/baishou-cloud-session.store'
import { refreshActiveBaiShouCloudSyncServiceIfNeeded } from './incremental-sync-service.factory'

export async function updateDesktopAccountPassword(
  payload: BaiShouCloudUpdateAccountPasswordInput
): Promise<BaiShouCloudUpdateAccountPasswordResultDto & { session: BaiShouCloudSessionStateDto }> {
  const snapshotUserId = baishouCloudSessionStore.getData().user?.id ?? null
  const client = baishouCloudSessionStore.createApiClient()
  let res: BaiShouCloudUpdateAccountPasswordResultDto
  try {
    res = await client.updateAccountPassword(payload)
  } catch (err) {
    if (err instanceof BaiShouCloudApiError && err.code === 'AUTH_PASSWORD_NOT_SET') {
      throw new Error('AUTH_PASSWORD_NOT_SET')
    }
    throw err
  }
  const curUser = baishouCloudSessionStore.getData().user
  if (curUser && (!snapshotUserId || curUser.id === snapshotUserId)) {
    baishouCloudSessionStore.updateUser({ ...curUser, hasPassword: true })
  }
  return { ...res, session: baishouCloudSessionStore.getSessionState() }
}

export async function rotateDesktopMasterPassword(payload: {
  newMasterPassword: string
  currentMasterPassword?: string
  recoveryKey?: string
}): Promise<{ keyVersion: number; recoveryKey: string }> {
  const client = baishouCloudSessionStore.createApiClient()
  const { envelope } = await client.getKeyEnvelope()
  if (!envelope) {
    throw new Error(
      i18n.t(
        'official_cloud.err_no_envelope_setup_first',
        '当前账户尚未设置云同步加密密码，请先完成设置'
      )
    )
  }

  let dekHex = ''
  if (payload.recoveryKey && payload.recoveryKey.trim()) {
    const unlocked = unlockEnvelopeWithRecoveryKey(envelope, payload.recoveryKey.trim())
    dekHex = unlocked.dekHex
  } else if (payload.currentMasterPassword !== undefined && payload.currentMasterPassword !== '') {
    const unlocked = await unlockEnvelopeWithMasterPassword(envelope, payload.currentMasterPassword)
    dekHex = unlocked.dekHex
  } else {
    throw new Error(
      i18n.t(
        'official_cloud.err_unlock_before_change',
        '请先验证原加密密码或输入应急恢复码后再设置新密码'
      )
    )
  }

  const rotated = await reencryptEnvelopeWithNewMasterPassword({
    envelope,
    dekHex,
    newMasterPassword: payload.newMasterPassword
  })

  let saved: Awaited<ReturnType<typeof client.upsertKeyEnvelope>>
  try {
    saved = await client.upsertKeyEnvelope(rotated.request)
  } catch (err) {
    if (err instanceof BaiShouCloudApiError && err.status === 409) {
      const latest = await client.getKeyEnvelope()
      if (!latest.envelope) throw err
      const retried = await reencryptEnvelopeWithNewMasterPassword({
        envelope: latest.envelope,
        dekHex,
        newMasterPassword: payload.newMasterPassword
      })
      saved = await client.upsertKeyEnvelope(retried.request)
    } else {
      throw err
    }
  }

  baishouCloudSessionStore.setDekHex(dekHex)
  baishouCloudSessionStore.setCachedKeyEnvelope(saved.envelope)
  await refreshActiveBaiShouCloudSyncServiceIfNeeded()
  return {
    keyVersion: saved.envelope.keyVersion,
    recoveryKey: rotated.recoveryKey
  }
}

export async function verifyAndGetDesktopRecoveryKey(
  payload: BaiShouCloudRecoveryKeyVerifyPayload | null | undefined
): Promise<{ recoveryKey: string }> {
  const dekHex = baishouCloudSessionStore.getDekHex()
  if (dekHex.length !== 64) {
    throw new Error(
      i18n.t(
        'official_cloud.err_unlock_before_recovery',
        '当前设备尚未验证云同步加密密码，无法读取应急恢复码'
      )
    )
  }

  if (!payload || typeof payload !== 'object' || !('mode' in payload)) {
    throw new Error(
      i18n.t('official_cloud.err_recovery_verify_required', '查看应急恢复码前必须先通过身份验证')
    )
  }

  if (payload.mode === 'account_password') {
    const password = typeof payload.password === 'string' ? payload.password : ''
    if (!password) {
      throw new Error(i18n.t('official_cloud.toast_enter_password', '请输入登录密码'))
    }
    const client = baishouCloudSessionStore.createApiClient()
    try {
      await client.verifyIdentity({ mode: 'password', password })
    } catch (err) {
      if (err instanceof BaiShouCloudApiError && err.code === 'AUTH_PASSWORD_NOT_SET') {
        throw new Error('AUTH_PASSWORD_NOT_SET')
      }
      throw err
    }
  } else if (payload.mode === 'email_code') {
    const code = typeof payload.code === 'string' ? payload.code.trim() : ''
    if (!/^\d{6}$/.test(code)) {
      throw new Error(
        i18n.t('official_cloud.err_recovery_verify_invalid_code', '请输入 6 位数字邮箱验证码')
      )
    }
    const client = baishouCloudSessionStore.createApiClient()
    await client.verifyIdentity({ mode: 'code', code })
  } else if (payload.mode === 'master_password') {
    const masterPassword = typeof payload.masterPassword === 'string' ? payload.masterPassword : ''
    if (!masterPassword) {
      throw new Error(
        i18n.t('official_cloud.err_recovery_verify_enter_master_pwd', '请输入云同步加密密码')
      )
    }
    let targetEnvelope: BaiShouCloudKeyEnvelopeDto | null = null
    try {
      const client = baishouCloudSessionStore.createApiClient()
      const remote = await client.getKeyEnvelope()
      if (remote.envelope) {
        targetEnvelope = remote.envelope
        baishouCloudSessionStore.setCachedKeyEnvelope(remote.envelope)
      }
    } catch {
      // 断网离线场景优雅回退至本机缓存的加密信封
    }
    if (!targetEnvelope) {
      targetEnvelope = baishouCloudSessionStore.getCachedKeyEnvelope()
    }
    if (!targetEnvelope) {
      throw new Error(
        i18n.t(
          'official_cloud.err_recovery_verify_envelope_missing',
          '未找到云端或本地加密密钥配置，请联网刷新后重试或改用账号身份验证'
        )
      )
    }
    const unlocked = await unlockEnvelopeWithMasterPassword(targetEnvelope, masterPassword)
    if (unlocked.dekHex.trim().toLowerCase() !== dekHex.trim().toLowerCase()) {
      throw new Error(
        i18n.t(
          'official_cloud.err_recovery_verify_dek_mismatch',
          '验证通过的密钥与本机当前加密状态不一致，请刷新页面后重试'
        )
      )
    }
  } else {
    throw new Error(
      i18n.t('official_cloud.err_recovery_verify_required', '查看应急恢复码前必须先通过身份验证')
    )
  }

  return { recoveryKey: formatRecoveryKey(dekHex) }
}

export async function createDesktopCloudCheckout(payload: BaiShouCloudCreateCheckoutInput) {
  const client = baishouCloudSessionStore.createApiClient()
  const checkout = await client.createCheckout(payload)
  const existing = baishouCloudSessionStore
    .listOrderRecords()
    .find((item) => item.outTradeNo === checkout.outTradeNo)
  const isPaid = checkout.status === 'paid' || existing?.status === 'paid'
  const resolvedStatus = isPaid ? 'paid' : (checkout.status ?? 'pending')
  if (checkout.status === 'paid') {
    if (!isBaiShouCloudAddonPlanId(checkout.planId)) {
      baishouCloudSessionStore.setSubscriptionStatus('active')
    }
    await refreshActiveBaiShouCloudSyncServiceIfNeeded()
  }
  const nowIso = new Date().toISOString()
  baishouCloudSessionStore.upsertOrderRecord({
    outTradeNo: checkout.outTradeNo,
    planId: checkout.planId,
    channel: checkout.channel ?? existing?.channel ?? null,
    requestedChannel:
      checkout.requestedChannel ?? payload.channel ?? existing?.requestedChannel ?? null,
    amountCents: checkout.amountCents,
    status: resolvedStatus,
    paidAt: isPaid ? (existing?.paidAt ?? nowIso) : (existing?.paidAt ?? null),
    createdAt: existing?.createdAt ?? nowIso
  })
  return checkout
}

function resolveOrderPollChannel(
  item: Pick<BaiShouCloudOrderRecordDto, 'channel' | 'requestedChannel'>
): BaiShouCloudPayChannel | undefined {
  if (item.requestedChannel === 'wechat' || item.requestedChannel === 'alipay') {
    return item.requestedChannel
  }
  if (item.channel === 'wechat' || item.channel === 'alipay') {
    return item.channel
  }
  return undefined
}

export async function getDesktopCloudOrderStatus(
  outTradeNo: string,
  channel?: BaiShouCloudPayChannel
) {
  const client = baishouCloudSessionStore.createApiClient()
  const status = await client.getOrderStatus(outTradeNo, channel)
  if (status.status === 'paid') {
    if (!isBaiShouCloudAddonPlanId(status.planId)) {
      baishouCloudSessionStore.setSubscriptionStatus('active')
    }
    await refreshActiveBaiShouCloudSyncServiceIfNeeded()
  }
  const existing = baishouCloudSessionStore
    .listOrderRecords()
    .find((item) => item.outTradeNo === outTradeNo)
  const resolvedRequestedChannel =
    status.requestedChannel ?? existing?.requestedChannel ?? channel ?? null
  if (
    !existing ||
    existing.status !== status.status ||
    existing.paidAt !== status.paidAt ||
    existing.channel !== status.channel ||
    existing.requestedChannel !== resolvedRequestedChannel
  ) {
    baishouCloudSessionStore.upsertOrderRecord({
      ...status,
      requestedChannel: resolvedRequestedChannel
    })
  }
  return status
}

export async function listDesktopCloudOrders(): Promise<BaiShouCloudOrderRecordDto[]> {
  const session = baishouCloudSessionStore.getSessionState()
  if (!session.loggedIn) {
    return baishouCloudSessionStore.listOrderRecords()
  }

  const client = baishouCloudSessionStore.createApiClient()
  if (typeof client.listOrders === 'function') {
    try {
      const remoteRes = await client.listOrders()
      if (Array.isArray(remoteRes?.orders) && remoteRes.orders.length > 0) {
        const localByNo = new Map(
          baishouCloudSessionStore.listOrderRecords().map((item) => [item.outTradeNo, item])
        )
        for (const remoteItem of [...remoteRes.orders].reverse()) {
          if (!remoteItem?.outTradeNo) continue
          baishouCloudSessionStore.upsertOrderRecord(
            mergeCloudOrderRecord(remoteItem, localByNo.get(remoteItem.outTradeNo))
          )
        }
      }
    } catch {
      // 离线或弱网时静默回退本地缓存
    }
  }

  const records = baishouCloudSessionStore.listOrderRecords()
  const pendingItems = records.filter(
    (item) =>
      item.status === 'pending' && item.channel !== 'redeem' && item.channel !== 'redeem_code'
  )
  if (pendingItems.length === 0) {
    return records
  }

  const POLL_CONCURRENCY = 4
  let mutated = false
  let activated = false

  for (let i = 0; i < pendingItems.length; i += POLL_CONCURRENCY) {
    const batch = pendingItems.slice(i, i + POLL_CONCURRENCY)
    const settled = await Promise.allSettled(
      batch.map(async (item) => {
        const ch = resolveOrderPollChannel(item)
        return {
          item,
          refreshed: await client.getOrderStatus(item.outTradeNo, ch)
        }
      })
    )
    for (const entry of settled) {
      if (entry.status !== 'fulfilled') continue
      const { item, refreshed } = entry.value
      if (refreshed.status === 'paid') {
        if (!isBaiShouCloudAddonPlanId(refreshed.planId)) {
          baishouCloudSessionStore.setSubscriptionStatus('active')
        }
        activated = true
      }
      const nextRequestedChannel = refreshed.requestedChannel ?? item.requestedChannel ?? null
      if (
        refreshed.status !== item.status ||
        refreshed.paidAt !== item.paidAt ||
        refreshed.channel !== item.channel ||
        nextRequestedChannel !== item.requestedChannel
      ) {
        baishouCloudSessionStore.upsertOrderRecord({
          ...refreshed,
          requestedChannel: nextRequestedChannel
        })
        mutated = true
      }
    }
  }

  if (activated) {
    await refreshActiveBaiShouCloudSyncServiceIfNeeded()
  }

  return mutated ? baishouCloudSessionStore.listOrderRecords() : records
}

export async function redeemDesktopCloudCode(code: string) {
  const client = baishouCloudSessionStore.createApiClient()
  const result = await client.redeemCode(code)
  if (!isBaiShouCloudAddonPlanId(result.planId) && result.status) {
    baishouCloudSessionStore.setSubscriptionStatus(result.status)
  }
  await refreshActiveBaiShouCloudSyncServiceIfNeeded()
  const nowIso = new Date().toISOString()
  baishouCloudSessionStore.upsertOrderRecord({
    outTradeNo: `REDEEM-${Date.now()}`,
    planId: result.planId,
    channel: 'redeem_code',
    amountCents: 0,
    status: 'paid',
    paidAt: nowIso,
    createdAt: nowIso
  })
  return result
}
