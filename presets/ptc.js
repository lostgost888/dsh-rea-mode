import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { desktopTool } from '../src/policy.js'

export const name = 'rea-ptc-root'
export const inject = ['tools', 'systemPrompt', 'ptcRuntime']
export const Config = PtcToolRegistry.Config
const roots = new WeakMap()
export const registryFor = scope => roots.get(scope)

// A restriction on inherited contributions cannot hide a later agent-local
// registration. Filter the actual binding source, not the rendered SDK text.
class ReaRegistry extends PtcToolRegistry {
  include(source) {
    return super.include({
      get: (name, scope) => desktopTool(name) ? undefined : source.get(name, scope),
      getAll: scope => source.getAll(scope).filter(tool => !desktopTool(tool.name)),
    })
  }
}

export function apply(ctx, config) {
  const scope = scopeOf(ctx)
  if (!scope || roots.has(scope)) throw Error('REA PTC 作用域冲突')
  const root = new ReaRegistry(ctx, { name: 'run_code', config, host: 'bound' })
  root.mountRoot()
  roots.set(scope, root)
  ctx.effect(() => () => { roots.delete(scope) })
}
