import {
  adapterRegistry,
  type PlatformAdapter,
  ZhihuAdapter,
  JuejinAdapter,
  WeiboAdapter,
  WeixinAdapter,
  CSDNAdapter,
  BilibiliAdapter,
  BaijiahaoAdapter,
  YuqueAdapter,
  Cto51Adapter,
  OschinaAdapter,
  CnblogsAdapter,
  JianshuAdapter,
  SmzdmAdapter,
  ToutiaoAdapter,
  DouyinAdapter,
  XiaohongshuAdapter,
} from '../../../vendor/sync/core'
import type { RuntimeInterface } from '../../../vendor/sync/core/runtime/interface'
import { createElectronRuntime, getElectronRuntime } from './electron-runtime'

type AdapterConstructor = new () => PlatformAdapter

const ADAPTER_CLASSES: AdapterConstructor[] = [
  WeixinAdapter,
  ZhihuAdapter,
  WeiboAdapter,
  XiaohongshuAdapter,
  JuejinAdapter,
  CSDNAdapter,
  JianshuAdapter,
  ToutiaoAdapter,
  DouyinAdapter,
  BilibiliAdapter,
  BaijiahaoAdapter,
  YuqueAdapter,
  Cto51Adapter,
  OschinaAdapter,
  CnblogsAdapter,
  SmzdmAdapter,
]

let initialized = false

export function initAdapterRegistry(runtime?: RuntimeInterface): void {
  if (initialized) return

  const rt = runtime ?? createElectronRuntime()
  adapterRegistry.setRuntime(rt)

  for (const AdapterClass of ADAPTER_CLASSES) {
    try {
      const instance = new AdapterClass()
      adapterRegistry.register({
        meta: instance.meta,
        factory: (_runtime) => new AdapterClass(),
        preprocessConfig: (instance as { preprocessConfig?: Record<string, unknown> })
          .preprocessConfig as any,
      })
    } catch (e) {
      console.error('[Sync] Failed to register adapter:', e)
    }
  }

  initialized = true
}

/** Drop cached adapter instances so tokens are re-fetched after cookie clear / re-login */
export function resetAdapterInstances(): void {
  const rt = getElectronRuntime()
  adapterRegistry.setRuntime(rt)
}

export async function getRegisteredAdapter(
  platformId: string,
): Promise<PlatformAdapter | null> {
  initAdapterRegistry(getElectronRuntime())
  return adapterRegistry.get(platformId)
}

export function getAllRegisteredMeta() {
  initAdapterRegistry(getElectronRuntime())
  return adapterRegistry.getAllMeta()
}

export function getPlatformPreprocessConfigs(platformIds: string[]) {
  initAdapterRegistry(getElectronRuntime())
  return adapterRegistry.getPreprocessConfigs(platformIds)
}

export function getRegisteredPlatformIds(): string[] {
  initAdapterRegistry(getElectronRuntime())
  return adapterRegistry.getRegisteredIds()
}

export { adapterRegistry }
