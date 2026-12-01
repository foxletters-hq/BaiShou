import i18n from 'i18next'
import { EventEmitter, NativeModule, SharedObject } from './src/test-stubs/expo-modules-core'
;(globalThis as typeof globalThis & { __DEV__?: boolean }).__DEV__ = true
if (!Reflect.has(globalThis, 'expo')) {
  Reflect.set(globalThis, 'expo', {
    EventEmitter,
    NativeModule,
    SharedObject,
    modules: {}
  })
}

if (!i18n.isInitialized) {
  void i18n.init({
    lng: 'zh',
    fallbackLng: 'zh'
  })
}
