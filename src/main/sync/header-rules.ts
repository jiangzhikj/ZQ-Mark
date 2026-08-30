import type { Session } from 'electron'
import type { HeaderRule } from '../../../vendor/sync/core/types'

type HeaderListener = (
  details: Electron.OnBeforeSendHeadersListenerDetails,
  callback: (response: Electron.BeforeSendResponse) => void,
) => void

interface ActiveRule {
  id: string
  urlFilter: string
  headers: Record<string, string>
  pattern: RegExp
}

/**
 * Multiplexed header injection.
 * Electron only keeps the LAST onBeforeSendHeaders listener, so all rules
 * must share a single listener that matches URLs against the rule map.
 */
export class HeaderRulesManager {
  private rules = new Map<string, ActiveRule>()
  private counter = 0
  private bound = false
  private listener: HeaderListener

  constructor(private session: Session) {
    this.listener = (details, callback) => {
      const requestHeaders = { ...details.requestHeaders }
      for (const rule of Array.from(this.rules.values())) {
        if (rule.pattern.test(details.url)) {
          for (const header of Object.keys(rule.headers)) {
            requestHeaders[header] = rule.headers[header]
          }
        }
      }
      callback({ requestHeaders })
    }
  }

  async add(rule: HeaderRule): Promise<string> {
    const id = rule.id || `rule_${Date.now()}_${this.counter++}`
    this.rules.set(id, {
      id,
      urlFilter: rule.urlFilter,
      headers: { ...rule.headers },
      pattern: this.urlFilterToRegExp(rule.urlFilter),
    })
    this.ensureBound()
    return id
  }

  async remove(ruleId: string): Promise<void> {
    this.rules.delete(ruleId)
    if (this.rules.size === 0) {
      this.unbind()
    }
  }

  async clear(): Promise<void> {
    this.rules.clear()
    this.unbind()
  }

  /**
   * Headers that Chrome declarativeNetRequest would SET for this URL.
   * webRequest does not fire for session/net.fetch, so the runtime applies these itself.
   */
  headersFor(url: string): Record<string, string> {
    const out: Record<string, string> = {}
    for (const rule of Array.from(this.rules.values())) {
      if (rule.pattern.test(url)) {
        Object.assign(out, rule.headers)
      }
    }
    return out
  }

  private ensureBound(): void {
    if (this.bound) return
    this.session.webRequest.onBeforeSendHeaders({ urls: ['*://*/*'] }, this.listener)
    this.bound = true
  }

  private unbind(): void {
    if (!this.bound) return
    this.session.webRequest.onBeforeSendHeaders(null as any)
    this.bound = false
  }

  /** Convert Chrome-style urlFilter (*://host/path*) to RegExp */
  private urlFilterToRegExp(urlFilter: string): RegExp {
    const escaped = urlFilter
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
    return new RegExp(`^${escaped}$`, 'i')
  }
}
