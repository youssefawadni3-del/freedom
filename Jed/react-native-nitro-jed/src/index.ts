import { NitroModules } from 'react-native-nitro-modules'

import type { NitroJed as NitroJedSpec } from './specs/NitroJed.nitro'

export const NitroJed =
  NitroModules.createHybridObject<NitroJedSpec>('NitroJed')