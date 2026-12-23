import i18n from '.'

describe('the language of the screen', () => {
  // That English is a file of its own shows in the build: scripts/check-bundle.mjs.
  it('has the English texts by the time the change of language is done', async () => {
    expect(i18n.t('common.save')).toBe('บันทึก')

    await i18n.changeLanguage('en')
    expect(i18n.t('common.save')).toBe('Save')
    expect(document.documentElement.lang).toBe('en')
    expect(localStorage.getItem('senic.lang')).toBe('en')

    // The printed receipt is always in Thai.
    expect(i18n.getFixedT('th')('common.save')).toBe('บันทึก')

    await i18n.changeLanguage('th')
    expect(i18n.t('common.save')).toBe('บันทึก')
  })
})
