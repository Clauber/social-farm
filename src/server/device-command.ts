import path from 'node:path'
import type { Device } from '../lib/device.ts'

export interface DeviceCommand {
  file: string
  args: string[]
}

/**
 * Programa que controla o aparelho. Os dois aceitam os mesmos comandos e respondem no mesmo formato.
 * A ponte abre este arquivo direto pelo Node, em outra pasta, e por isso informa onde ficam os scripts.
 */
export const deviceCommand = (
  { system, serial }: Pick<Device, 'system' | 'serial'>, scripts = path.resolve(process.cwd(), 'scripts'),
): DeviceCommand => {
  if (system === 'ios') return { file: 'iph', args: serial ? ['--udid', serial] : [] }
  return { file: process.execPath, args: [path.join(scripts, 'android.mjs'), ...(serial ? ['--serial', serial] : [])] }
}
