export type WeixinDeviceNotch = 'island' | 'punch' | 'none'
export type WeixinDeviceFamily = 'ios' | 'android'

export type WeixinDeviceLabelKey =
  | 'iphone15'
  | 'iphone15ProMax'
  | 'androidCompact'
  | 'wechatClassic'

export interface WeixinDeviceButtons {
  /** Silent / Action button (iPhone left, top) */
  action?: { top: number; height: number }
  volumeUp: { top: number; height: number }
  volumeDown: { top: number; height: number }
  power: { top: number; height: number }
}

export interface WeixinDevicePreset {
  id: string
  /** i18n key under ai.weixinHtml.devices.* */
  labelKey: WeixinDeviceLabelKey
  family: WeixinDeviceFamily
  /** Logical CSS px (screen content viewport before chrome chrome insets) */
  width: number
  height: number
  frameRadius: number
  screenRadius: number
  bezel: number
  notch: WeixinDeviceNotch
  /** Frame body finish */
  finish: {
    /** Outer shell gradient stops */
    shell: [string, string, string]
    /** Accent for inset rim */
    rim: string
  }
  island?: { width: number; height: number; top: number }
  punch?: { size: number; top: number; leftPercent: number }
  buttons: WeixinDeviceButtons
  statusBarHeight: number
  homeIndicator: boolean
}

export const WEIXIN_DEVICE_STORAGE_KEY = 'zq-weixin-preview-device'

export const WEIXIN_DEVICE_PRESETS: WeixinDevicePreset[] = [
  {
    id: 'iphone-15',
    labelKey: 'iphone15',
    family: 'ios',
    width: 393,
    height: 852,
    frameRadius: 55,
    screenRadius: 47,
    bezel: 12,
    notch: 'island',
    finish: {
      shell: ['#3a3a3c', '#1c1c1e', '#0a0a0a'],
      rim: 'rgba(255,255,255,0.14)',
    },
    island: { width: 126, height: 37, top: 11 },
    buttons: {
      action: { top: 148, height: 32 },
      volumeUp: { top: 200, height: 56 },
      volumeDown: { top: 268, height: 56 },
      power: { top: 230, height: 92 },
    },
    statusBarHeight: 54,
    homeIndicator: true,
  },
  {
    id: 'iphone-15-pro-max',
    labelKey: 'iphone15ProMax',
    family: 'ios',
    width: 430,
    height: 932,
    frameRadius: 58,
    screenRadius: 50,
    bezel: 12,
    notch: 'island',
    finish: {
      // Black titanium
      shell: ['#2c2c2e', '#141416', '#050505'],
      rim: 'rgba(255,255,255,0.12)',
    },
    island: { width: 130, height: 37, top: 12 },
    buttons: {
      action: { top: 160, height: 34 },
      volumeUp: { top: 214, height: 60 },
      volumeDown: { top: 286, height: 60 },
      power: { top: 250, height: 100 },
    },
    statusBarHeight: 54,
    homeIndicator: true,
  },
  {
    id: 'android-compact',
    labelKey: 'androidCompact',
    family: 'android',
    width: 412,
    height: 915,
    frameRadius: 36,
    screenRadius: 28,
    bezel: 10,
    notch: 'punch',
    finish: {
      shell: ['#2c2c2e', '#161618', '#050505'],
      rim: 'rgba(255,255,255,0.10)',
    },
    punch: { size: 14, top: 14, leftPercent: 50 },
    buttons: {
      volumeUp: { top: 190, height: 52 },
      volumeDown: { top: 252, height: 52 },
      power: { top: 220, height: 72 },
    },
    statusBarHeight: 36,
    homeIndicator: true,
  },
  {
    id: 'wechat-classic',
    labelKey: 'wechatClassic',
    family: 'ios',
    width: 375,
    height: 812,
    frameRadius: 48,
    screenRadius: 40,
    bezel: 11,
    notch: 'none',
    finish: {
      shell: ['#48484a', '#2c2c2e', '#111113'],
      rim: 'rgba(255,255,255,0.12)',
    },
    buttons: {
      volumeUp: { top: 170, height: 48 },
      volumeDown: { top: 230, height: 48 },
      power: { top: 210, height: 80 },
    },
    statusBarHeight: 44,
    homeIndicator: true,
  },
]

export const DEFAULT_WEIXIN_DEVICE_ID = WEIXIN_DEVICE_PRESETS[0].id

export function getWeixinDevicePreset(id: string | null | undefined): WeixinDevicePreset {
  const found = WEIXIN_DEVICE_PRESETS.find((d) => d.id === id)
  return found ?? WEIXIN_DEVICE_PRESETS[0]
}

export function loadWeixinDeviceId(): string {
  try {
    const raw = localStorage.getItem(WEIXIN_DEVICE_STORAGE_KEY)
    if (raw && WEIXIN_DEVICE_PRESETS.some((d) => d.id === raw)) return raw
  } catch {
    /* ignore */
  }
  return DEFAULT_WEIXIN_DEVICE_ID
}

export function saveWeixinDeviceId(id: string): void {
  if (!WEIXIN_DEVICE_PRESETS.some((d) => d.id === id)) return
  try {
    localStorage.setItem(WEIXIN_DEVICE_STORAGE_KEY, id)
  } catch {
    /* ignore */
  }
}
