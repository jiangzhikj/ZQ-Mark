<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  getWeixinDevicePreset,
  type WeixinDevicePreset,
} from '@/lib/weixin-device-presets'

const props = withDefaults(
  defineProps<{
    deviceId: string
    srcdoc: string
    /** When false (e.g. parent v-show), skip measuring; recalculate when shown again. */
    active?: boolean
  }>(),
  { active: true },
)

const stageRef = ref<HTMLElement | null>(null)
const scale = ref(1)
const clockText = ref('9:41')

const device = computed<WeixinDevicePreset>(() => getWeixinDevicePreset(props.deviceId))

/** Side hardware buttons stick out ~3px each side of the shell */
const SIDE_BTN_OVERHANG = 3

const shellWidth = computed(() => device.value.width + device.value.bezel * 2)
const shellHeight = computed(() => device.value.height + device.value.bezel * 2)
const outerWidth = computed(() => shellWidth.value + SIDE_BTN_OVERHANG * 2)
const outerHeight = computed(() => shellHeight.value)

const fitStyle = computed(() => ({
  width: `${outerWidth.value * scale.value}px`,
  height: `${outerHeight.value * scale.value}px`,
}))

const frameStyle = computed(() => {
  const [a, b, c] = device.value.finish.shell
  return {
    width: `${shellWidth.value}px`,
    height: `${shellHeight.value}px`,
    left: `${SIDE_BTN_OVERHANG}px`,
    padding: `${device.value.bezel}px`,
    borderRadius: `${device.value.frameRadius}px`,
    transform: `scale(${scale.value})`,
    background: `linear-gradient(160deg, ${a} 0%, ${b} 48%, ${c} 100%)`,
    ['--wd-rim' as string]: device.value.finish.rim,
  }
})

const screenStyle = computed(() => ({
  width: `${device.value.width}px`,
  height: `${device.value.height}px`,
  borderRadius: `${device.value.screenRadius}px`,
}))

const statusStyle = computed(() => ({
  height: `${device.value.statusBarHeight}px`,
  paddingTop: device.value.notch === 'island' ? '14px' : '10px',
}))

const islandStyle = computed(() => {
  const i = device.value.island
  if (!i) return undefined
  return {
    width: `${i.width}px`,
    height: `${i.height}px`,
    top: `${i.top}px`,
  }
})

const punchStyle = computed(() => {
  const p = device.value.punch
  if (!p) return undefined
  return {
    width: `${p.size}px`,
    height: `${p.size}px`,
    top: `${p.top}px`,
    left: `${p.leftPercent}%`,
  }
})

function btnStyle(
  side: 'left' | 'right',
  spec: { top: number; height: number },
): Record<string, string> {
  return {
    top: `${spec.top}px`,
    height: `${spec.height}px`,
    ...(side === 'left' ? { left: '-3px' } : { right: '-3px' }),
  }
}

function tickClock() {
  const d = new Date()
  const h = d.getHours()
  const m = `${d.getMinutes()}`.padStart(2, '0')
  // iOS status bar traditionally uses 12h without AM/PM in mockups; keep 24h for CN familiarity
  clockText.value = `${h}:${m}`
}

function updateScale() {
  if (!props.active) return
  const el = stageRef.value
  if (!el) return
  const pad = 28
  const availW = Math.max(0, el.clientWidth - pad)
  const availH = Math.max(0, el.clientHeight - pad)
  if (!availW || !availH || !outerWidth.value || !outerHeight.value) return
  const next = Math.min(availW / outerWidth.value, availH / outerHeight.value, 1)
  scale.value = Math.round(next * 1000) / 1000
}

let ro: ResizeObserver | null = null
let clockTimer: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  tickClock()
  clockTimer = setInterval(tickClock, 30_000)
  void nextTick(updateScale)
  if (typeof ResizeObserver !== 'undefined' && stageRef.value) {
    ro = new ResizeObserver(() => updateScale())
    ro.observe(stageRef.value)
  }
  window.addEventListener('resize', updateScale)
})

onUnmounted(() => {
  ro?.disconnect()
  ro = null
  if (clockTimer) clearInterval(clockTimer)
  clockTimer = null
  window.removeEventListener('resize', updateScale)
})

watch(
  () => [props.deviceId, outerWidth.value, outerHeight.value, props.active] as const,
  () => void nextTick(updateScale),
)
</script>

<template>
  <div
    ref="stageRef"
    class="weixin-device-stage"
    role="img"
    :aria-label="`WeChat preview · ${device.width}×${device.height}`"
  >
    <div class="weixin-device-fit" :style="fitStyle">
      <div
        class="weixin-device-frame"
        :class="`weixin-device-frame--${device.family}`"
        :style="frameStyle"
      >
        <!-- Hardware side buttons -->
        <span
          v-if="device.buttons.action"
          class="weixin-device-hwbtn weixin-device-hwbtn--left"
          :style="btnStyle('left', device.buttons.action)"
          aria-hidden="true"
        />
        <span
          class="weixin-device-hwbtn weixin-device-hwbtn--left"
          :style="btnStyle('left', device.buttons.volumeUp)"
          aria-hidden="true"
        />
        <span
          class="weixin-device-hwbtn weixin-device-hwbtn--left"
          :style="btnStyle('left', device.buttons.volumeDown)"
          aria-hidden="true"
        />
        <span
          class="weixin-device-hwbtn weixin-device-hwbtn--right"
          :style="btnStyle('right', device.buttons.power)"
          aria-hidden="true"
        />

        <div class="weixin-device-screen" :style="screenStyle">
          <!-- Dynamic Island (iPhone) -->
          <div
            v-if="device.notch === 'island' && device.island"
            class="weixin-device-island"
            :style="islandStyle"
            aria-hidden="true"
          >
            <span class="weixin-device-island__cam" />
            <span class="weixin-device-island__lens" />
          </div>

          <!-- Punch-hole camera (Android) -->
          <div
            v-else-if="device.notch === 'punch' && device.punch"
            class="weixin-device-punch"
            :style="punchStyle"
            aria-hidden="true"
          />

          <!-- Status bar -->
          <div
            class="weixin-device-statusbar"
            :class="`weixin-device-statusbar--${device.family}`"
            :style="statusStyle"
            aria-hidden="true"
          >
            <span class="weixin-device-statusbar__time">{{ clockText }}</span>
            <span class="weixin-device-statusbar__trailing">
              <svg
                class="weixin-device-statusbar__signal"
                viewBox="0 0 18 12"
                width="17"
                height="11"
                aria-hidden="true"
              >
                <rect x="0" y="7" width="3" height="5" rx="0.8" fill="currentColor" />
                <rect x="4.5" y="5" width="3" height="7" rx="0.8" fill="currentColor" />
                <rect x="9" y="2.5" width="3" height="9.5" rx="0.8" fill="currentColor" />
                <rect
                  x="13.5"
                  y="0"
                  width="3"
                  height="12"
                  rx="0.8"
                  fill="currentColor"
                  opacity="0.35"
                />
              </svg>
              <svg
                class="weixin-device-statusbar__wifi"
                viewBox="0 0 16 12"
                width="16"
                height="12"
                aria-hidden="true"
              >
                <!-- iOS status-bar Wi‑Fi: three nested arcs + tip -->
                <path
                  d="M1 3.1c3.9-3.5 10.1-3.5 14 0"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                />
                <path
                  d="M3.2 5.6c2.7-2.4 6.9-2.4 9.6 0"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                />
                <path
                  d="M5.5 8.05c1.4-1.2 3.6-1.2 5 0"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                />
                <circle cx="8" cy="10.55" r="1.15" fill="currentColor" />
              </svg>
              <span class="weixin-device-statusbar__batt" :class="`is-${device.family}`">
                <i />
              </span>
            </span>
          </div>

          <iframe
            class="weixin-device-iframe"
            title="WeChat HTML preview"
            sandbox=""
            referrerpolicy="no-referrer"
            :srcdoc="srcdoc"
          />

          <!-- Home / gesture indicator -->
          <div
            v-if="device.homeIndicator"
            class="weixin-device-home"
            :class="`weixin-device-home--${device.family}`"
            aria-hidden="true"
          >
            <span class="weixin-device-home__pill" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.weixin-device-stage {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: transparent;
}

.weixin-device-fit {
  position: relative;
  flex-shrink: 0;
  overflow: visible;
}

.weixin-device-frame {
  box-sizing: border-box;
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: top left;
  box-shadow:
    0 0 0 1.5px rgba(0, 0, 0, 0.55) inset,
    0 0 0 1px var(--wd-rim, rgba(255, 255, 255, 0.12)) inset,
    0 28px 56px -12px rgba(0, 0, 0, 0.42),
    0 10px 22px -8px rgba(0, 0, 0, 0.3);
  isolation: isolate;
}

/* Side specular rails */
.weixin-device-frame::before,
.weixin-device-frame::after {
  content: '';
  position: absolute;
  top: 96px;
  bottom: 96px;
  width: 2px;
  pointer-events: none;
  z-index: 2;
  background: linear-gradient(
    to bottom,
    transparent 0%,
    rgba(255, 255, 255, 0.1) 12%,
    transparent 22%,
    transparent 78%,
    rgba(255, 255, 255, 0.06) 88%,
    transparent 100%
  );
}
.weixin-device-frame::before {
  left: 1px;
}
.weixin-device-frame::after {
  right: 1px;
}

.weixin-device-hwbtn {
  position: absolute;
  width: 3px;
  border-radius: 2px;
  background: linear-gradient(
    to bottom,
    rgba(255, 255, 255, 0.18),
    rgba(0, 0, 0, 0.55) 40%,
    rgba(0, 0, 0, 0.75)
  );
  box-shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.4);
  z-index: 3;
  pointer-events: none;
}
.weixin-device-hwbtn--left {
  border-radius: 2px 0 0 2px;
}
.weixin-device-hwbtn--right {
  border-radius: 0 2px 2px 0;
}

.weixin-device-screen {
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
  /* No inset ring — avoids a fake “content border” under the status bar */
}

/* Dynamic Island */
.weixin-device-island {
  position: absolute;
  left: 50%;
  z-index: 6;
  transform: translateX(-50%);
  background: #000;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding: 0 10px;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.04) inset;
  pointer-events: none;
}
.weixin-device-island__cam {
  width: 10px;
  height: 10px;
  margin-right: 8px;
  border-radius: 50%;
  background: radial-gradient(circle at 35% 35%, #3a4a6a 0%, #0a1020 55%, #000 100%);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08) inset;
}
.weixin-device-island__lens {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: radial-gradient(circle at 40% 35%, #1a2838 0%, #05080f 70%);
  opacity: 0.9;
}

/* Android punch-hole */
.weixin-device-punch {
  position: absolute;
  z-index: 6;
  transform: translateX(-50%);
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #2a3548 0%, #05070c 60%, #000 100%);
  box-shadow:
    0 0 0 2px #0a0a0a,
    0 0 0 3px rgba(255, 255, 255, 0.06);
  pointer-events: none;
}

/* Status bar */
.weixin-device-statusbar {
  position: relative;
  z-index: 5;
  flex-shrink: 0;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding-left: 28px;
  padding-right: 22px;
  box-sizing: border-box;
  color: #111;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.01em;
  pointer-events: none;
  background: #fff;
  border: none;
  box-shadow: none;
}
.weixin-device-statusbar--ios {
  font-size: 15px;
  font-family:
    -apple-system,
    BlinkMacSystemFont,
    'SF Pro Text',
    system-ui,
    sans-serif;
}
.weixin-device-statusbar--android {
  font-size: 13px;
  font-family: 'Roboto', system-ui, sans-serif;
  font-weight: 500;
  padding-left: 18px;
  padding-right: 14px;
}
.weixin-device-statusbar__trailing {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  fill: currentColor;
  color: inherit;
}
.weixin-device-statusbar__signal,
.weixin-device-statusbar__wifi {
  display: block;
  flex-shrink: 0;
  overflow: visible;
}
.weixin-device-statusbar__batt {
  position: relative;
  display: inline-block;
  width: 24px;
  height: 11px;
  border: 1.4px solid currentColor;
  border-radius: 3px;
  opacity: 0.95;
}
.weixin-device-statusbar__batt::after {
  content: '';
  position: absolute;
  right: -3.5px;
  top: 2.5px;
  width: 2px;
  height: 5px;
  background: currentColor;
  border-radius: 0 1px 1px 0;
  opacity: 0.85;
}
.weixin-device-statusbar__batt i {
  position: absolute;
  left: 1.5px;
  top: 1.5px;
  bottom: 1.5px;
  width: 68%;
  background: currentColor;
  border-radius: 1px;
}
.weixin-device-statusbar__batt.is-android {
  border-radius: 2px;
  width: 22px;
  height: 10px;
}

.weixin-device-iframe {
  display: block;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  border: none;
  background: #fff;
}

/* Home / gesture indicator */
.weixin-device-home {
  position: relative;
  z-index: 5;
  flex-shrink: 0;
  height: 28px;
  background: #fff;
  pointer-events: none;
}
.weixin-device-home__pill {
  position: absolute;
  left: 50%;
  bottom: 8px;
  transform: translateX(-50%);
  width: 134px;
  height: 5px;
  border-radius: 999px;
  background: #1a1a1a;
  opacity: 0.88;
}
.weixin-device-home--android .weixin-device-home__pill {
  width: 108px;
  height: 4px;
  bottom: 10px;
  opacity: 0.55;
  background: #111;
}
</style>
