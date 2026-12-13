import i18n from 'i18next'

if (!i18n.isInitialized) {
  void i18n.init({
    lng: 'zh',
    fallbackLng: 'zh',
    resources: {},
    initImmediate: false
  })
}
