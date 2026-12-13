import { afterEach, describe, expect, it } from 'vitest'
import { SimulatedSyncDevice } from './helpers/simulated-sync-device'
import { SharedCloudStore } from './helpers/shared-cloud-store'

const DIARY_MD = 'Personal/Journals/2026/11/2026-11-28.md'
const DIARY_IMG = 'Personal/Journals/2026/11/attachment/photo_1.jpg'

describe('ThreeWaySyncService asset-before-document ordering', () => {
  let cloud: SharedCloudStore
  let devices: SimulatedSyncDevice[] = []

  afterEach(() => {
    for (const device of devices) {
      device.destroy()
    }
    devices = []
    cloud?.clear()
  })

  function instrumentClient(device: SimulatedSyncDevice, events: string[]) {
    const client = (
      device.service as unknown as {
        cloudClient: {
          uploadFile: (localPath: string, remotePath: string) => Promise<void>
          downloadFile: (remotePath: string, localPath: string) => Promise<void>
        }
      }
    ).cloudClient

    const origUpload = client.uploadFile.bind(client)
    client.uploadFile = async (localPath: string, remotePath: string) => {
      events.push(`upload:start:${remotePath}`)
      if (remotePath.includes('/attachment/')) {
        await new Promise((resolve) => setTimeout(resolve, 40))
      }
      await origUpload(localPath, remotePath)
      events.push(`upload:end:${remotePath}`)
    }

    const origDownload = client.downloadFile.bind(client)
    client.downloadFile = async (remotePath: string, localPath: string) => {
      events.push(`download:start:${remotePath}`)
      if (remotePath.includes('/attachment/')) {
        await new Promise((resolve) => setTimeout(resolve, 40))
      }
      await origDownload(remotePath, localPath)
      events.push(`download:end:${remotePath}`)
    }
  }

  it('finishes uploading and downloading diary images before the referencing markdown', async () => {
    cloud = new SharedCloudStore()
    devices = []

    const mobileDevice = new SimulatedSyncDevice({ deviceId: 'mobile-sim', cloudStore: cloud })
    const desktopDevice = new SimulatedSyncDevice({ deviceId: 'desktop-sim', cloudStore: cloud })
    devices.push(mobileDevice, desktopDevice)

    const uploadEvents: string[] = []
    const downloadEvents: string[] = []
    instrumentClient(mobileDevice, uploadEvents)
    instrumentClient(desktopDevice, downloadEvents)

    await mobileDevice.writeFile(DIARY_IMG, 'x'.repeat(64 * 1024))
    await mobileDevice.writeFile(DIARY_MD, '![photo_1.jpg](attachment/photo_1.jpg)\n')

    const uploadRes = await mobileDevice.sync()
    expect(uploadRes.uploaded).toEqual(expect.arrayContaining([DIARY_IMG, DIARY_MD]))

    const uploadImgEnd = uploadEvents.indexOf(`upload:end:${DIARY_IMG}`)
    const uploadMdStart = uploadEvents.indexOf(`upload:start:${DIARY_MD}`)
    expect(uploadImgEnd).toBeGreaterThanOrEqual(0)
    expect(uploadMdStart).toBeGreaterThan(uploadImgEnd)

    const downloadRes = await desktopDevice.sync()
    expect(downloadRes.downloaded).toEqual(expect.arrayContaining([DIARY_IMG, DIARY_MD]))

    const downloadImgEnd = downloadEvents.indexOf(`download:end:${DIARY_IMG}`)
    const downloadMdStart = downloadEvents.indexOf(`download:start:${DIARY_MD}`)
    expect(downloadImgEnd).toBeGreaterThanOrEqual(0)
    expect(downloadMdStart).toBeGreaterThan(downloadImgEnd)
    expect(desktopDevice.fileExists(DIARY_IMG)).toBe(true)
    expect(desktopDevice.fileExists(DIARY_MD)).toBe(true)
  })
})
