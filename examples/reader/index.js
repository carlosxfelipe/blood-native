import { requireOptionalNativeModule } from 'expo'
import { services } from 'blood-native'
import 'blood-native/entry'

const posture = requireOptionalNativeModule('ReaderPosture')
if (posture) services.add('ReaderPosture', posture)
