import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { listBindings } from './add.mjs'

export function auditExpo(project) {
  const manifest = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'))
  const dependencies = Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })
    .filter(name => name.startsWith('expo-')).sort()
  const catalog = listBindings()
  return dependencies.map(dependency => ({
    dependency,
    recipes: catalog.filter(entry => entry.dependency === dependency).map(({ name }) => {
      const contract = JSON.parse(readFileSync(new URL('./recipes/' + name + '.json', import.meta.url), 'utf8'))
      return { name, module: contract.module, bindings: contract.bindings }
    }),
  }))
}

export function printAudit(report, say) {
  if (!report.length) return say('No expo- packages declared in dependencies or optionalDependencies.')
  for (const { dependency, recipes } of report) {
    if (!recipes.length) {
      say(dependency + ' — no built-in recipe')
      continue
    }
    say(dependency)
    for (const { name, bindings } of recipes) {
      say('  blood-native add ' + name + '  (' + bindings.map(binding => binding.as).join(', ') + ')')
    }
  }
}
